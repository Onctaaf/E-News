import { strings } from '@src/resources/strings';
import { FrameState } from '@models/FrameState';
import { EditionStore, StoredEdition } from '@services/EditionStore';
import { editionDate } from '@services/EditionState';
import { ClockTime, localParts, parseClockTime, toIsoSeconds, zonedTimeToUtc } from '@utils/ZonedTime';

/** The frame can wake this much before its slot. A slot this close is not handed out again. */
export const EARLY_WAKE_WINDOW_MS = 45 * 60 * 1000;
/** Extra wake-up when the day's edition is not ready at pull time. */
export const RETRY_DELAY_MS = 30 * 60 * 1000;
/** Every wake-up costs battery, so a failing day gets a few retries and then waits for tomorrow. */
export const MAX_RETRIES_PER_DAY = 3;
/** How long after its wake time a missing pull is reported. */
export const PULL_GRACE_MS = 90 * 60 * 1000;
/** How long after a SHOW reply a missing download or confirmation is reported. */
export const CONFIRM_GRACE_MS = 15 * 60 * 1000;

export interface FrameStateStore {
    readFrameState(): FrameState;
    writeFrameState(state: FrameState): void;
}

export interface FramePullOptions {
    timeZone: string;
    /** Daily pull time, `HH:MM` in `timeZone`. */
    pullTime: string;
    /** Base URL the frame downloads from, without a trailing slash. */
    publicUrl: string;
    /** When set, pulls from any other device are refused. */
    deviceId?: string;
}

export interface PullRequest {
    deviceId?: string;
    pullId?: string;
    battery?: number | null;
}

export interface SignalRequest {
    pullId?: string;
    success: boolean;
}

/** HTTP status and JSON body for the frame. */
export interface FrameReply {
    httpStatus: number;
    body: {
        status: number;
        type?: 'SHOW' | 'ERROR';
        message: string;
        data?: {
            next_cron_time: string;
            image_url?: string;
        };
    };
}

export interface FrameProblem {
    severity: 'warning' | 'error';
    message: string;
}

/**
 * Decides what the frame is told on each `/eink_pull`: which image to show, if any, and
 * when to wake next. No sockets here; `frameServer.ts` does the HTTP.
 *
 * Every accepted pull is answered with a `next_cron_time` in the future. Without one the
 * frame has no next wake and must be re-armed by hand.
 */
export class FramePullService {
    private readonly pullTime: ClockTime;

    constructor(
        private readonly editions: EditionStore,
        private readonly state: FrameStateStore,
        private readonly options: FramePullOptions,
    ) {
        const pullTime = parseClockTime(options.pullTime);
        if (!pullTime) {
            throw new Error(strings.framePullTimeInvalid(options.pullTime));
        }
        this.pullTime = pullTime;
    }

    isKnownDevice(deviceId: string | undefined): boolean {
        return !this.options.deviceId || deviceId === this.options.deviceId;
    }

    /** The first daily slot that is at least `minLeadMs` after `now`. */
    nextPullTime(now: Date, minLeadMs = EARLY_WAKE_WINDOW_MS): Date {
        const today = localParts(this.options.timeZone, now);
        for (let dayOffset = 0; ; dayOffset++) {
            const slot = this.slotOn(today.year, today.month, today.day + dayOffset);
            if (slot.getTime() - now.getTime() >= minLeadMs) {
                return slot;
            }
        }
    }

    handlePull(request: PullRequest, now: Date = new Date()): FrameReply {
        if (!request.deviceId || !request.pullId) {
            return errorReply(400, strings.frameReplyMissingParameters);
        }
        if (!this.isKnownDevice(request.deviceId)) {
            return errorReply(400, strings.frameReplyUnknownDevice);
        }

        const state = this.state.readFrameState();
        const today = editionDate(this.options.timeZone, now);
        const current = this.editions.current();
        const todayReady = current !== null && current.date >= today;
        const fresh = current !== null && state.shownEdition !== current.name;

        const nextWake = this.nextWake(state, today, todayReady, now);
        const nextCronTime = toIsoSeconds(nextWake);
        const at = now.toISOString();

        state.lastPull = {
            at,
            deviceId: request.deviceId,
            pullId: request.pullId,
            battery: request.battery ?? null,
            reply: fresh ? 'show' : 'none',
            edition: fresh && current ? current.name : null,
            nextCronTime,
        };
        if (fresh && current) {
            state.offered = { name: current.name, pullId: request.pullId, at };
        }
        this.save(state);

        const battery = request.battery ?? null;
        if (!this.options.deviceId) {
            console.log(strings.frameDeviceNotPinned(request.deviceId));
        }
        if (fresh && current) {
            console.log(strings.framePullShow(current.name, battery, nextCronTime));
            return {
                httpStatus: 200,
                body: {
                    status: 200,
                    type: 'SHOW',
                    message: strings.frameReplyShow,
                    data: {
                        next_cron_time: nextCronTime,
                        image_url: `${this.options.publicUrl}/frame/${current.name}`,
                    },
                },
            };
        }
        console.log(strings.framePullNothing(battery, nextCronTime, todayReady));
        return this.nothingReply(nextWake);
    }

    /** The reply for "no new image". Also the safe answer when handling a pull fails. */
    nothingReply(nextWake: Date): FrameReply {
        return {
            // HTTP 200 on purpose: a real 204 has no body, and the frame needs next_cron_time.
            httpStatus: 200,
            body: {
                status: 204,
                message: strings.frameReplyNothing,
                data: { next_cron_time: toIsoSeconds(nextWake) },
            },
        };
    }

    handleSignal(request: SignalRequest, now: Date = new Date()): FrameReply {
        if (!request.pullId) {
            return errorReply(400, strings.frameReplyMissingParameters);
        }
        const state = this.state.readFrameState();
        const ok: FrameReply = { httpStatus: 200, body: { status: 200, message: strings.frameReplySignal } };
        if (!state.offered || state.offered.pullId !== request.pullId) {
            if (state.lastPull && state.lastPull.pullId === request.pullId) {
                // A signal for a pull that was told there is nothing new: nothing to record.
                return ok;
            }
            console.warn(strings.frameSignalUnknown(request.pullId));
            return errorReply(404, strings.frameReplyUnknownPull);
        }

        state.signal = { pullId: request.pullId, success: request.success, at: now.toISOString() };
        if (request.success) {
            state.shownEdition = state.offered.name;
            console.log(strings.frameConfirmed(state.offered.name));
        } else {
            // Offer the same edition again on the next pull.
            if (state.shownEdition === state.offered.name) {
                state.shownEdition = null;
            }
            console.error(strings.frameReportedFailure(state.offered.name));
        }
        this.save(state);

        return ok;
    }

    /** The edition behind `/frame/:name`, or null when that name may not be served. */
    servable(name: string): StoredEdition | null {
        const current = this.editions.current();
        if (current && current.name === name) {
            return current;
        }
        // A new edition can be published between a pull and its download.
        const offered = this.state.readFrameState().offered;
        if (offered && offered.name === name) {
            return this.editions.find(name);
        }
        return null;
    }

    /**
     * A finished download counts as shown, so a frame that never calls `/eink_signal` is
     * not sent the same image on every wake. A failed signal undoes it.
     */
    recordDownload(name: string, now: Date = new Date()): void {
        const state = this.state.readFrameState();
        state.downloaded = { name, at: now.toISOString() };
        state.shownEdition = name;
        this.save(state);
        console.log(strings.frameDownloaded(name));
    }

    /** Things an operator should know about: a frame that stopped pulling or did not confirm. */
    problems(now: Date = new Date()): FrameProblem[] {
        const state = this.state.readFrameState();
        const found: FrameProblem[] = [];

        if (!state.lastPull) {
            found.push({ severity: 'warning', message: strings.frameNeverPulled });
            return found;
        }
        const expected = Date.parse(state.lastPull.nextCronTime);
        if (Number.isFinite(expected) && now.getTime() - expected > PULL_GRACE_MS) {
            found.push({ severity: 'error', message: strings.frameMissedPull(state.lastPull.nextCronTime) });
        }

        const offered = state.offered;
        if (offered) {
            const signal = state.signal && state.signal.pullId === offered.pullId ? state.signal : undefined;
            const downloaded = state.downloaded !== undefined
                && state.downloaded.name === offered.name
                && state.downloaded.at >= offered.at;
            const overdue = now.getTime() - Date.parse(offered.at) > CONFIRM_GRACE_MS;

            if (signal && !signal.success) {
                found.push({ severity: 'error', message: strings.frameReportedFailure(offered.name) });
            } else if (!signal && overdue && !downloaded) {
                found.push({ severity: 'error', message: strings.frameNotDownloaded(offered.name) });
            } else if (!signal && overdue) {
                found.push({ severity: 'warning', message: strings.frameNotConfirmed(offered.name) });
            }
        }
        return found;
    }

    private nextWake(state: FrameState, today: string, todayReady: boolean, now: Date): Date {
        const local = localParts(this.options.timeZone, now);
        const slotToday = this.slotOn(local.year, local.month, local.day);
        const editionDue = now.getTime() >= slotToday.getTime() - EARLY_WAKE_WINDOW_MS;

        if (!todayReady && editionDue) {
            const used = state.retry && state.retry.date === today ? state.retry.count : 0;
            if (used < MAX_RETRIES_PER_DAY) {
                state.retry = { date: today, count: used + 1 };
                return new Date(now.getTime() + RETRY_DELAY_MS);
            }
        }
        return this.nextPullTime(now);
    }

    private slotOn(year: number, month: number, day: number): Date {
        // Normalise a day past the end of the month before asking for the local time.
        const calendar = new Date(Date.UTC(year, month - 1, day));
        return zonedTimeToUtc(
            this.options.timeZone,
            calendar.getUTCFullYear(),
            calendar.getUTCMonth() + 1,
            calendar.getUTCDate(),
            this.pullTime.hour,
            this.pullTime.minute,
        );
    }

    private save(state: FrameState): void {
        try {
            this.state.writeFrameState(state);
        } catch (error) {
            // The frame still needs its answer; losing bookkeeping is the smaller problem.
            const message = error instanceof Error ? error.message : String(error);
            console.error(strings.frameStateWriteFailed(message));
        }
    }
}

function errorReply(httpStatus: number, message: string): FrameReply {
    return { httpStatus, body: { status: httpStatus, type: 'ERROR', message } };
}
