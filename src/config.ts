import net from 'net';
import path from 'path';
import dotenv from 'dotenv';
import { projectRoot } from '@src/projectRoot';
import { strings } from '@src/resources/strings';
import { normalizeIp } from '@utils/NetworkGuard';
import { parseClockTime } from '@utils/ZonedTime';

dotenv.config();

export interface FeedConfig {
    url: string;
    category: string;
}

export interface AppConfig {
    editionCron: string;
    editionTz: string;
    outputPath: string;
    /** Published editions the frame downloads from. Sits next to `outputPath`. */
    editionsDir: string;
    dataDir: string;
    seedVolumePath: string;
    seedSeenTitlesPath: string;
    /** Base URL of the frame, for example `http://192.168.1.50`. */
    bloomin8Host?: string;
    bloomin8Gallery: string;
    bloomin8ShowNow: boolean;
    /** Shared secret the frame sends in `X-Access-Token`. */
    bloomin8PullToken?: string;
    /** When set, only this frame may pull. */
    bloomin8DeviceId?: string;
    frameServerBind?: string;
    frameServerPort: number;
    /** Base URL the frame uses to reach this machine. Defaults to bind address and port. */
    framePublicUrl?: string;
    /** Daily pull time, `HH:MM` in `editionTz`. */
    framePullTime: string;
    /**
     * Afternoon photo, `HH:MM` in `editionTz`. Unset when the feature is off:
     * the frame then sleeps from the paper slot until the next morning.
     */
    playlistPullTime?: string;
    /** Source pool. Prepared files live in `ready/` underneath. */
    playlistDir: string;
    /** Dated JPEGs the frame downloads. Not the edition store. */
    playlistPublishDir: string;
    playlistUiPort: number;
    /** Passphrase for the phone page. Not the pull token. */
    playlistUiToken?: string;
    /** Only `off` is implemented: the panel dithers the JPEG itself. */
    playlistDither: string;
    port: number;
    feeds: FeedConfig[];
}

export const MIN_PULL_TOKEN_LENGTH = 32;
/** A passphrase a person can type on a phone. The pull token is a separate secret. */
export const MIN_PLAYLIST_TOKEN_LENGTH = 8;
/** One phone photo, with room to spare. */
export const PLAYLIST_UPLOAD_LIMIT = 30 * 1024 * 1024;

function optional(value: string | undefined): string | undefined {
    const trimmed = value?.trim();
    return trimmed ? trimmed : undefined;
}

/** `192.168.1.50`, `192.168.1.50/` and `http://192.168.1.50` all become `http://192.168.1.50`. */
export function normalizeBaseUrl(raw: string): string {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`;
    const url = new URL(withScheme);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new Error(strings.urlInvalid(raw));
    }
    return `${url.protocol}//${url.host}`;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
    const root = projectRoot();
    const outputPath = env.OUTPUT_PATH
        ? path.resolve(root, env.OUTPUT_PATH)
        : path.join(root, 'output', 'frontpage.jpg');

    return {
        editionCron: env.EDITION_CRON || '0 7 * * *',
        editionTz: env.EDITION_TZ || 'Europe/Amsterdam',
        outputPath,
        editionsDir: path.join(path.dirname(outputPath), 'editions'),
        dataDir: env.DATA_DIR
            ? path.resolve(root, env.DATA_DIR)
            : path.join(root, 'data'),
        seedVolumePath: path.join(root, 'src', 'services', 'volume.txt'),
        seedSeenTitlesPath: path.join(root, 'src', 'services', 'seenTitles.json'),
        bloomin8Host: optional(env.BLOOMIN8_HOST),
        bloomin8Gallery: env.BLOOMIN8_GALLERY || 'default',
        bloomin8ShowNow: env.BLOOMIN8_SHOW_NOW !== '0',
        bloomin8PullToken: optional(env.BLOOMIN8_PULL_TOKEN),
        bloomin8DeviceId: optional(env.BLOOMIN8_DEVICE_ID),
        frameServerBind: optional(env.FRAME_SERVER_BIND),
        frameServerPort: Number(env.FRAME_SERVER_PORT || 8080),
        framePublicUrl: optional(env.FRAME_PUBLIC_URL),
        framePullTime: optional(env.FRAME_PULL_TIME) ?? '07:30',
        // Unset means the documented default. A blank value is the off switch.
        playlistPullTime: 'PLAYLIST_PULL_TIME' in env ? optional(env.PLAYLIST_PULL_TIME) : '11:00',
        playlistDir: env.PLAYLIST_DIR
            ? path.resolve(root, env.PLAYLIST_DIR)
            : path.join(root, 'playlist'),
        playlistPublishDir: path.join(path.dirname(outputPath), 'playlist'),
        playlistUiPort: Number(env.PLAYLIST_UI_PORT || 8091),
        playlistUiToken: optional(env.PLAYLIST_UI_TOKEN),
        playlistDither: optional(env.PLAYLIST_DITHER) ?? 'off',
        port: Number(env.PORT || 3000),
        feeds: [
            { url: 'https://feeds.nos.nl/nosnieuwspolitiek', category: 'Politiek' },
            { url: 'https://feeds.nos.nl/nossportformule1', category: 'Formule 1' },
            { url: 'https://feeds.nos.nl/nossportschaatsen', category: 'Schaatsen' },
            { url: 'https://feeds.nos.nl/nosnieuwsalgemeen', category: 'Algemeen' },
        ],
    };
}

export interface FrameServerSettings {
    token: string;
    bind: string;
    port: number;
    /** Base URL handed to the frame, without a trailing slash. */
    publicUrl: string;
    pullTime: string;
    /** Set when the afternoon photo slot is on. */
    photoTime?: string;
    timeZone: string;
    deviceId?: string;
    /** The frame's address when `BLOOMIN8_HOST` is an IP literal. Other sources are refused. */
    allowedSourceIp?: string;
}

/**
 * Checks everything the pull server needs and throws a readable error for the first
 * problem. The server must not start half-configured: without a token anyone on the LAN
 * could read the schedule, and a wildcard bind would expose it on the VPN interface.
 */
export function resolveFrameServerSettings(config: AppConfig): FrameServerSettings {
    const token = config.bloomin8PullToken;
    if (!token || token.length < MIN_PULL_TOKEN_LENGTH) {
        throw new Error(strings.frameTokenInvalid(MIN_PULL_TOKEN_LENGTH));
    }

    const bind = normalizeIp(config.frameServerBind);
    if (!net.isIP(bind) || bind === '0.0.0.0' || bind === '::') {
        throw new Error(strings.frameBindInvalid);
    }

    const port = config.frameServerPort;
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(strings.framePortInvalid);
    }

    if (!parseClockTime(config.framePullTime)) {
        throw new Error(strings.framePullTimeInvalid(config.framePullTime));
    }
    if (config.playlistPullTime && !parseClockTime(config.playlistPullTime)) {
        throw new Error(strings.playlistPullTimeInvalid(config.playlistPullTime));
    }
    if (config.playlistPullTime === config.framePullTime) {
        throw new Error(strings.playlistPullTimeSame);
    }

    const bindHost = net.isIP(bind) === 6 ? `[${bind}]` : bind;
    const publicUrl = normalizeBaseUrl(config.framePublicUrl ?? `http://${bindHost}:${port}`);

    let allowedSourceIp: string | undefined;
    if (config.bloomin8Host) {
        const frameHost = normalizeIp(new URL(normalizeBaseUrl(config.bloomin8Host)).hostname);
        if (net.isIP(frameHost)) {
            allowedSourceIp = frameHost;
        }
    }

    return {
        token,
        bind,
        port,
        publicUrl,
        pullTime: config.framePullTime,
        photoTime: config.playlistPullTime,
        timeZone: config.editionTz,
        deviceId: config.bloomin8DeviceId,
        allowedSourceIp,
    };
}

export interface PlaylistUiSettings {
    token: string;
    bind: string;
    port: number;
    /** `HH:MM` in the edition time zone, shown on the page. */
    photoTime: string;
}

/**
 * The phone page, or null when the photo slot is off. A half-configured page
 * must not start: without a passphrase anyone on the LAN could change the pool.
 */
export function resolvePlaylistUi(config: AppConfig, frame: FrameServerSettings): PlaylistUiSettings | null {
    if (!frame.photoTime) {
        return null;
    }
    if (config.playlistDither !== 'off') {
        throw new Error(strings.playlistDitherUnsupported(config.playlistDither));
    }
    const token = config.playlistUiToken;
    if (!token || token.length < MIN_PLAYLIST_TOKEN_LENGTH) {
        throw new Error(strings.playlistTokenInvalid(MIN_PLAYLIST_TOKEN_LENGTH));
    }
    if (token === frame.token) {
        throw new Error(strings.playlistTokenReused);
    }
    const port = config.playlistUiPort;
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(strings.playlistPortInvalid);
    }
    if (port === frame.port) {
        throw new Error(strings.playlistPortClash);
    }
    return { token, bind: frame.bind, port, photoTime: frame.photoTime };
}
