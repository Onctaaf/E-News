import fs from 'fs';
import { AppConfig, FrameServerSettings, resolvePlaylistUi } from '@src/config';
import { strings } from '@src/resources/strings';
import { Bloomin8Client } from '@services/Bloomin8Client';
import { Bloomin8UploadPublisher } from '@services/DisplayPublisher';
import { editionDate } from '@services/EditionState';
import { EditionStore } from '@services/EditionStore';
import { EARLY_WAKE_WINDOW_MS, FramePullService, FrameStateStore, PlaylistSource } from '@services/FramePullService';
import { DISPLAY_HEIGHT, DISPLAY_WIDTH } from '@services/ImageService';
import { tokenMatches } from '@utils/Token';
import { toIsoSeconds } from '@utils/ZonedTime';

export interface ArmOptions {
    /** First pull this many minutes from now. For rehearsals. */
    inMinutes?: number;
    /** First pull at this UTC ISO time. */
    at?: string;
}

export type FrameCommand =
    | { name: 'status' | 'disarm' | 'push' | 'help' }
    | { name: 'arm'; options: ArmOptions }
    | { name: 'invalid'; message: string };

export function parseFrameArgs(args: string[]): FrameCommand {
    const [command, ...rest] = args;
    if (!command || command === 'help' || command === '--help') {
        return { name: 'help' };
    }
    if (command === 'status' || command === 'disarm' || command === 'push') {
        return { name: command };
    }
    if (command !== 'arm') {
        return { name: 'invalid', message: strings.cliUnknownCommand(command) };
    }

    const options: ArmOptions = {};
    for (let index = 0; index < rest.length; index++) {
        const value = rest[index + 1];
        if (rest[index] === '--in') {
            const minutes = Number(value);
            if (!value || !Number.isFinite(minutes) || minutes <= 0) {
                return { name: 'invalid', message: strings.cliBadMinutes };
            }
            options.inMinutes = minutes;
            index++;
        } else if (rest[index] === '--at') {
            if (!value || !Number.isFinite(Date.parse(value))) {
                return { name: 'invalid', message: strings.cliBadTime };
            }
            options.at = value;
            index++;
        } else {
            return { name: 'invalid', message: strings.cliUnknownCommand(rest[index]) };
        }
    }
    return { name: 'arm', options };
}

export interface FrameCommandDeps {
    config: AppConfig;
    /** Missing when `BLOOMIN8_HOST` is not set. */
    client?: Bloomin8Client;
    /** Missing when the pull server settings are incomplete; `settingsError` says why. */
    settings?: FrameServerSettings;
    settingsError?: string;
    editions: EditionStore;
    state: FrameStateStore;
    /** Set when the photo slot is on. Status reads the last pick from it; arm does not. */
    playlist?: PlaylistSource;
    print: (line: string) => void;
    now?: () => Date;
}

/**
 * The operator commands behind `npm run frame`. Each returns a process exit code.
 * They talk to the frame's own API, which only answers while the frame is awake.
 */
export class FrameCommands {
    constructor(private readonly deps: FrameCommandDeps) {}

    async status(): Promise<number> {
        const { print, settings, editions } = this.deps;
        const now = this.now();

        print(strings.cliStatusLocal);
        print(strings.cliStatusEdition(editions.current()?.name ?? null));
        const state = this.deps.state.readFrameState();
        if (state.lastPull) {
            print(strings.cliStatusLastPull(state.lastPull.at, state.lastPull.battery, state.lastPull.edition));
            print(strings.cliStatusNextPull(state.lastPull.nextCronTime));
            print(strings.cliStatusDeviceId(state.lastPull.deviceId));
            print(strings.cliStatusShown(state.shownEdition ?? null));
        } else {
            print(strings.cliStatusNoPull);
        }
        const playlistOn = Boolean(this.deps.config.playlistPullTime);
        print(strings.cliStatusPlaylist(playlistOn));
        if (playlistOn && settings) {
            const playlist = this.service(settings).playlistStatus(now);
            print(strings.cliStatusPhotoWake(playlist.nextWake ? toIsoSeconds(playlist.nextWake) : null));
            print(strings.cliStatusLastPhoto(playlist.lastId));
            try {
                resolvePlaylistUi(this.deps.config, settings);
            } catch (error) {
                print(strings.cliStatusConfigProblem(messageOf(error)));
            }
        } else {
            print(strings.cliStatusPhotoWake(null));
            print(strings.cliStatusLastPhoto(null));
        }
        if (settings) {
            const problems = this.service(settings).problems(now);
            for (const problem of problems) {
                print(strings.cliStatusProblem(problem.severity, problem.message));
            }
            if (problems.length === 0) {
                print(strings.cliStatusNoProblems);
            }
        } else {
            print(strings.cliStatusConfigProblem(this.deps.settingsError ?? ''));
        }

        print(strings.cliStatusDevice);
        const client = this.deps.client;
        if (!client) {
            print(`  ${strings.frameHostMissing}`);
            return 1;
        }
        try {
            const info = await client.deviceInfo();
            print(strings.cliStatusDeviceName(info.name ?? '?', info.version ?? '?', info.screen_model ?? '?'));
            if (typeof info.width === 'number' && typeof info.height === 'number') {
                const matches = info.width === DISPLAY_WIDTH && info.height === DISPLAY_HEIGHT;
                print(strings.cliStatusResolution(info.width, info.height, matches));
            }
            print(strings.cliStatusBattery(typeof info.battery === 'number' ? info.battery : null));
            if (typeof info.free_size === 'number') {
                print(strings.cliStatusStorage(Math.floor(info.free_size / (1024 * 1024)), info.fs_ready !== false));
            }
        } catch (error) {
            print(`  ${messageOf(error)}`);
            return 0; // a sleeping frame is its normal state, not a failure of this command
        }
        try {
            const pull = await client.pullSettings();
            print(strings.cliStatusPull(pull.upstream_on === true));
            if (settings) {
                print(strings.cliStatusUpstream(pull.upstream_url ?? '', pull.upstream_url === settings.publicUrl));
                // Only whether it matches: the token itself must not end up in a terminal or log.
                print(strings.cliStatusToken(tokenMatches(pull.token, settings.token)));
            }
            print(strings.cliStatusNextWake(
                pull.next_cron_time ? toIsoSeconds(new Date(pull.next_cron_time * 1000)) : null,
            ));
            if (typeof pull.time === 'number' && pull.time > 0) {
                print(strings.cliStatusClock(Math.round(pull.time - now.getTime() / 1000)));
            }
        } catch (error) {
            print(strings.cliStatusPullUnsupported(messageOf(error)));
        }
        return 0;
    }

    async arm(options: ArmOptions = {}): Promise<number> {
        const ready = this.requireFrame();
        if (!ready) {
            return 1;
        }
        const { client, settings } = ready;
        const now = this.now();

        let first: Date;
        if (options.at !== undefined) {
            first = new Date(options.at);
            if (!Number.isFinite(first.getTime()) || first.getTime() <= now.getTime()) {
                this.deps.print(strings.cliBadTime);
                return 1;
            }
        } else if (options.inMinutes !== undefined) {
            first = new Date(now.getTime() + options.inMinutes * 60 * 1000);
        } else {
            // A slot inside the early-wake window is already spoken for. At 08:00 that is
            // today's photo; at 01:00 it is today's paper.
            first = this.service(settings).nextPullTime(now, EARLY_WAKE_WINDOW_MS);
        }
        const cronTime = toIsoSeconds(first);

        try {
            await client.configurePull({
                upstreamOn: true,
                upstreamUrl: settings.publicUrl,
                token: settings.token,
                cronTime,
            });
            const applied = await client.pullSettings();
            if (applied.upstream_on !== true || applied.upstream_url !== settings.publicUrl) {
                this.deps.print(strings.cliArmNotApplied);
                return 1;
            }
        } catch (error) {
            this.deps.print(messageOf(error));
            return 1;
        }
        this.deps.print(strings.cliArmed(settings.publicUrl, cronTime));
        this.deps.print(strings.cliArmReminder);
        return 0;
    }

    async disarm(): Promise<number> {
        const client = this.deps.client;
        if (!client) {
            this.deps.print(strings.frameHostMissing);
            return 1;
        }
        try {
            await client.configurePull({ upstreamOn: false });
        } catch (error) {
            this.deps.print(messageOf(error));
            return 1;
        }
        this.deps.print(strings.cliDisarmed);
        return 0;
    }

    /** Manual fallback: upload the current edition straight to an awake frame. */
    async push(): Promise<number> {
        const { client, config, editions, print } = this.deps;
        if (!client) {
            print(strings.frameHostMissing);
            return 1;
        }
        const now = this.now();
        const current = editions.current();
        const image = current
            ? { path: current.path, date: current.date }
            : { path: config.outputPath, date: editionDate(config.editionTz, now) };
        if (!fs.existsSync(image.path)) {
            print(strings.cliNoEdition);
            return 1;
        }

        const publisher = new Bloomin8UploadPublisher(client, {
            gallery: config.bloomin8Gallery,
            showNow: config.bloomin8ShowNow,
            now: () => now,
        });
        try {
            await publisher.publish({
                path: image.path,
                width: DISPLAY_WIDTH,
                height: DISPLAY_HEIGHT,
                contentType: 'image/jpeg',
                editionDate: image.date,
            });
        } catch (error) {
            print(messageOf(error));
            return 1;
        }
        return 0;
    }

    private requireFrame(): { client: Bloomin8Client; settings: FrameServerSettings } | null {
        const { client, settings, print } = this.deps;
        if (!client) {
            print(strings.frameHostMissing);
            return null;
        }
        if (!settings) {
            print(this.deps.settingsError ?? '');
            return null;
        }
        return { client, settings };
    }

    private service(settings: FrameServerSettings): FramePullService {
        return new FramePullService(this.deps.editions, this.deps.state, {
            timeZone: settings.timeZone,
            pullTime: settings.pullTime,
            photoTime: settings.photoTime,
            publicUrl: settings.publicUrl,
            deviceId: settings.deviceId,
            playlist: this.deps.playlist,
        });
    }

    private now(): Date {
        return this.deps.now ? this.deps.now() : new Date();
    }
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
