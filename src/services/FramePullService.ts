import { strings } from '@src/resources/strings';
import { FrameSlot, FrameState } from '@models/FrameState';
import { EditionStore } from '@services/EditionStore';
import { editionDate } from '@services/EditionState';
import { ClockTime, localParts, parseClockTime, toIsoSeconds, zonedTimeToUtc } from '@utils/ZonedTime';

/** The frame can wake this much before its slot. A slot this close is not handed out again by `arm`. */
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

/** What the photo slot can hand the pull service. No sockets. */
export interface PlaylistSource {
    /** Copy the next photo to a new dated name. Null when the pool is empty. */
    offer(date: string): PlaylistOffer | null;
    /** The offered playlist file by exact name, or null. */
    published(name: string): { name: string; path: string } | null;
    isEmpty(): boolean;
    lastId(): string | null;
}

export interface PlaylistOffer {
    id: string;
    name: string;
    path: string;
}

export interface ServableImage {
    name: string;
    path: string;
}

export interface FramePullOptions {
    timeZone: string;
    /** Daily paper slot, `HH:MM` in `timeZone`. */
    pullTime: string;
    /** Afternoon photo slot. Unset leaves every wake on the paper slot. */
    photoTime?: string;
    /** Base URL the frame downloads from, without a trailing slash. */
    publicUrl: string;
    /** When set, pulls from any other device are refused. */
    deviceId?: string;
    /** Read only when `photoTime` is set. */
    playlist?: PlaylistSource;
}

export interface PullRequest {
    deviceId?: string;
    pullId?: string;
    /** The wake time the frame was given. Decides the slot when it matches one. */
    cronTime?: string;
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
 * The frame only knows the next absolute time we put in `next_cron_time`. With a photo
 * slot configured, a paper pull chains to today's photo when that time is still ahead,
 * and a photo pull chains to the next paper. One photo stays up for the rest of the day.
 *
 * Every accepted pull is answered with a `next_cron_time` in the future. Without one the
 * frame has no next wake and must be re-armed by hand.
 */
export class FramePullService {
    private readonly pullTime: ClockTime;
    private readonly photoTime: ClockTime | null;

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
        if (!options.photoTime) {
            this.photoTime = null;
        } else {
            const photoTime = parseClockTime(options.photoTime);
            if (!photoTime) {
                throw new Error(strings.playlistPullTimeInvalid(options.photoTime));
            }
            if (photoTime.hour === pullTime.hour && photoTime.minute === pullTime.minute) {
                throw new Error(strings.playlistPullTimeSame);
            }
            this.photoTime = photoTime;
        }
    }

    isKnownDevice(deviceId: string | undefined): boolean {
        return !this.options.deviceId || deviceId === this.options.deviceId;
    }

    /** The first daily slot that is at least `minLeadMs` after `now`. */
    nextPullTime(now: Date, minLeadMs = EARLY_WAKE_WINDOW_MS): Date {
        const today = localParts(this.options.timeZone, now);
        for (let dayOffset = 0; ; dayOffset++) {
            for (const slot of this.slotsOn(today.year, today.month, today.day + dayOffset)) {
                if (slot.getTime() - now.getTime() >= minLeadMs) {
                    return slot;
                }
            }
        }
    }

    /** Next photo slot, for `status`. Null when the feature is off. */
    playlistStatus(now: Date): { enabled: boolean; nextWake: Date | null; lastId: string | null } {
        if (!this.photoTime) {
            return { enabled: false, nextWake: null, lastId: null };
        }
        return {
            enabled: true,
            nextWake: this.nextClockAfter(now, this.photoTime, true),
            lastId: this.options.playlist?.lastId() ?? null,
        };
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
        const kind = this.dueSlot(request, state, now);
        if (kind === 'photo') {
            return this.handlePhoto(request, state, today, now);
        }

        const current = this.editions.current();
        const todayReady = current !== null && current.date >= today;
        const nextWake = this.nextWake(state, today, todayReady, now, kind === 'oneoff' ? 'oneoff' : 'paper');
        return this.answerEdition(request, state, now, nextWake, todayReady);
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

    /**
     * The file behind `/frame/:name`, or null when that name may not be served.
     * The current edition, the edition last offered, or the playlist file last offered.
     */
    servable(name: string): ServableImage | null {
        if (name.includes('/') || name.includes('\\') || name.includes('..')) {
            return null;
        }
        const current = this.editions.current();
        if (current && current.name === name) {
            return current;
        }
        const offered = this.state.readFrameState().offered;
        if (!offered || offered.name !== name) {
            return null;
        }
        const edition = this.editions.find(name);
        if (edition) {
            return edition;
        }
        if (this.photoTime && offered.slot === 'photo') {
            return this.options.playlist?.published(name) ?? null;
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
        if (this.photoTime && (!this.options.playlist || this.options.playlist.isEmpty())) {
            found.push({ severity: 'warning', message: strings.playlistEmpty(this.photoLabel()) });
        }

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

    /**
     * The slot this wake belongs to. The appointment wins over the wall clock, so a
     * paper wake that arrives inside the photo's early window is still the paper.
     * A time that matches neither slot is a retry (still the paper) or a one-off
     * `arm --in` / `arm --at` (show the paper, then chain to the next real slot).
     */
    private dueSlot(request: PullRequest, state: FrameState, now: Date): FrameSlot | 'oneoff' {
        if (!this.photoTime) {
            return 'paper';
        }
        const fromFrame = parseInstant(request.cronTime);
        const scheduled = parseInstant(state.lastPull?.nextCronTime);
        const appointment = fromFrame ?? scheduled;
        if (!appointment) {
            return this.slotFromClock(now);
        }
        if (this.matchesClock(appointment, this.photoTime)) {
            return 'photo';
        }
        if (this.matchesClock(appointment, this.pullTime)) {
            return 'paper';
        }
        const sameAsScheduled = scheduled !== null
            && Math.abs(appointment.getTime() - scheduled.getTime()) < 2000;
        // A +30 minute retry is not a slot time, but it is a time we handed out for the paper.
        if (sameAsScheduled && state.lastPull?.slot !== 'photo') {
            return 'paper';
        }
        return 'oneoff';
    }

    private slotFromClock(now: Date): FrameSlot | 'oneoff' {
        const local = localParts(this.options.timeZone, now);
        const candidates: Date[] = [];
        for (let dayOffset = 0; dayOffset <= 1; dayOffset++) {
            candidates.push(...this.slotsOn(local.year, local.month, local.day + dayOffset));
        }
        const upcoming = candidates
            .filter(slot => {
                const lead = slot.getTime() - now.getTime();
                return lead >= 0 && lead <= EARLY_WAKE_WINDOW_MS;
            })
            .sort((a, b) => a.getTime() - b.getTime());
        if (upcoming.length === 0 || !this.photoTime) {
            return 'oneoff';
        }
        // The earlier slot wins when both are inside the window, so an early paper wake
        // is not taken over by the photo.
        return this.matchesClock(upcoming[0], this.photoTime) ? 'photo' : 'paper';
    }

    private handlePhoto(request: PullRequest, state: FrameState, today: string, now: Date): FrameReply {
        const nextWake = this.nextPaperStrictlyAfter(now);
        const nextCronTime = toIsoSeconds(nextWake);
        const publication = this.safeOffer(today);
        const at = now.toISOString();
        state.lastPull = {
            at,
            deviceId: request.deviceId ?? '',
            pullId: request.pullId ?? '',
            battery: request.battery ?? null,
            reply: publication ? 'show' : 'none',
            edition: publication ? publication.name : null,
            nextCronTime,
            slot: 'photo',
        };
        if (publication) {
            state.offered = { name: publication.name, pullId: request.pullId ?? '', at, slot: 'photo' };
        }
        this.save(state);

        const battery = request.battery ?? null;
        if (!this.options.deviceId && request.deviceId) {
            console.log(strings.frameDeviceNotPinned(request.deviceId));
        }
        if (publication) {
            console.log(strings.framePullShow(publication.name, battery, nextCronTime));
            return {
                httpStatus: 200,
                body: {
                    status: 200,
                    type: 'SHOW',
                    message: strings.frameReplyShow,
                    data: {
                        next_cron_time: nextCronTime,
                        image_url: `${this.options.publicUrl}/frame/${publication.name}`,
                    },
                },
            };
        }
        if (!this.options.playlist || this.options.playlist.isEmpty()) {
            console.log(strings.framePullPhotoEmpty(battery, nextCronTime));
        } else {
            console.log(strings.framePullNothing(battery, nextCronTime, true));
        }
        return this.nothingReply(nextWake);
    }

    private safeOffer(date: string): PlaylistOffer | null {
        if (!this.options.playlist) {
            return null;
        }
        try {
            return this.options.playlist.offer(date);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            console.error(strings.playlistOfferFailed(message));
            return null;
        }
    }

    private answerEdition(
        request: PullRequest,
        state: FrameState,
        now: Date,
        nextWake: Date,
        todayReady: boolean,
    ): FrameReply {
        const current = this.editions.current();
        const fresh = current !== null && state.shownEdition !== current.name;
        const nextCronTime = toIsoSeconds(nextWake);
        const at = now.toISOString();
        state.lastPull = {
            at,
            deviceId: request.deviceId ?? '',
            pullId: request.pullId ?? '',
            battery: request.battery ?? null,
            reply: fresh ? 'show' : 'none',
            edition: fresh && current ? current.name : null,
            nextCronTime,
            slot: 'paper',
        };
        if (fresh && current) {
            state.offered = { name: current.name, pullId: request.pullId ?? '', at, slot: 'paper' };
        }
        this.save(state);

        const battery = request.battery ?? null;
        if (!this.options.deviceId && request.deviceId) {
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

    private nextWake(
        state: FrameState,
        today: string,
        todayReady: boolean,
        now: Date,
        kind: 'paper' | 'oneoff',
    ): Date {
        if (!this.photoTime) {
            if (!todayReady && this.editionDue(now)) {
                const used = state.retry && state.retry.date === today ? state.retry.count : 0;
                if (used < MAX_RETRIES_PER_DAY) {
                    state.retry = { date: today, count: used + 1 };
                    return new Date(now.getTime() + RETRY_DELAY_MS);
                }
            }
            return this.nextPullTime(now);
        }
        // arm --in / arm --at shows the paper, then the next real slot. It does not spend a retry.
        if (kind === 'oneoff') {
            return this.nextSlotStrictlyAfter(now);
        }
        if (!todayReady && this.editionDue(now)) {
            const used = state.retry && state.retry.date === today ? state.retry.count : 0;
            const retryAt = new Date(now.getTime() + RETRY_DELAY_MS);
            const photo = this.photoIfAhead(now);
            // A retry must stay before the photo. Landing on that slot would replace it.
            if (used < MAX_RETRIES_PER_DAY && (!photo || retryAt.getTime() < photo.getTime())) {
                state.retry = { date: today, count: used + 1 };
                return retryAt;
            }
            if (photo) {
                return photo;
            }
        }
        return this.wakeAfterPaper(now);
    }

    /** After the paper has been dealt with: today's photo if it is still ahead, otherwise the next paper. */
    private wakeAfterPaper(now: Date): Date {
        const photo = this.photoIfAhead(now);
        if (photo) {
            return photo;
        }
        return this.nextPaperStrictlyAfter(now);
    }

    private photoIfAhead(now: Date): Date | null {
        if (!this.photoTime) {
            return null;
        }
        const local = localParts(this.options.timeZone, now);
        const slot = this.instantOn(local.year, local.month, local.day, this.photoTime);
        return slot.getTime() > now.getTime() ? slot : null;
    }

    private nextPaperStrictlyAfter(now: Date): Date {
        return this.nextClockAfter(now, this.pullTime, false);
    }

    private nextSlotStrictlyAfter(now: Date): Date {
        const local = localParts(this.options.timeZone, now);
        for (let dayOffset = 0; ; dayOffset++) {
            for (const slot of this.slotsOn(local.year, local.month, local.day + dayOffset)) {
                if (slot.getTime() > now.getTime()) {
                    return slot;
                }
            }
        }
    }

    /** `includeNow` keeps a slot that is due this instant, for the status line. */
    private nextClockAfter(now: Date, clock: ClockTime, includeNow: boolean): Date {
        const local = localParts(this.options.timeZone, now);
        for (let dayOffset = 0; ; dayOffset++) {
            const slot = this.instantOn(local.year, local.month, local.day + dayOffset, clock);
            if (includeNow ? slot.getTime() >= now.getTime() : slot.getTime() > now.getTime()) {
                return slot;
            }
        }
    }

    private editionDue(now: Date): boolean {
        const local = localParts(this.options.timeZone, now);
        const slotToday = this.instantOn(local.year, local.month, local.day, this.pullTime);
        return now.getTime() >= slotToday.getTime() - EARLY_WAKE_WINDOW_MS;
    }

    private matchesClock(instant: Date, clock: ClockTime): boolean {
        const local = localParts(this.options.timeZone, instant);
        return local.hour === clock.hour && local.minute === clock.minute && local.second === 0;
    }

    private slotsOn(year: number, month: number, day: number): Date[] {
        const paper = this.instantOn(year, month, day, this.pullTime);
        if (!this.photoTime) {
            return [paper];
        }
        const photo = this.instantOn(year, month, day, this.photoTime);
        return paper.getTime() <= photo.getTime() ? [paper, photo] : [photo, paper];
    }

    private instantOn(year: number, month: number, day: number, clock: ClockTime): Date {
        // Normalise a day past the end of the month before asking for the local time.
        const calendar = new Date(Date.UTC(year, month - 1, day));
        return zonedTimeToUtc(
            this.options.timeZone,
            calendar.getUTCFullYear(),
            calendar.getUTCMonth() + 1,
            calendar.getUTCDate(),
            clock.hour,
            clock.minute,
        );
    }

    private photoLabel(): string {
        const clock = this.photoTime;
        if (!clock) {
            return '';
        }
        return `${String(clock.hour).padStart(2, '0')}:${String(clock.minute).padStart(2, '0')}`;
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

function parseInstant(value: string | undefined): Date | null {
    if (!value) {
        return null;
    }
    const parsed = Date.parse(value);
    if (!Number.isFinite(parsed)) {
        return null;
    }
    return new Date(parsed);
}

function errorReply(httpStatus: number, message: string): FrameReply {
    return { httpStatus, body: { status: httpStatus, type: 'ERROR', message } };
}
