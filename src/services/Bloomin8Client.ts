import { strings } from '@src/resources/strings';

/** Fields of `GET /deviceInfo` this project reads. The frame returns more. */
export interface Bloomin8DeviceInfo {
    name?: string;
    version?: string;
    screen_model?: string;
    battery?: number;
    fs_ready?: boolean;
    total_size?: number;
    free_size?: number;
    sleep_duration?: number;
    max_idle?: number;
    width?: number;
    height?: number;
    sta_ip?: string;
    image?: string;
    next_time?: number;
    gallery?: string;
}

/** `GET /upstream/pull_settings`. `token` is a secret: never print it. */
export interface Bloomin8PullSettings {
    upstream_on?: boolean;
    upstream_url?: string;
    token?: string;
    /** Next wake, Unix seconds. 0 means not set. */
    next_cron_time?: number;
    pre_image?: string;
    /** The frame's own clock, Unix seconds. */
    time?: number;
}

export interface Bloomin8PullConfig {
    upstreamOn: boolean;
    upstreamUrl?: string;
    token?: string;
    /** UTC ISO 8601, for example `2026-12-05T06:30:00Z`. */
    cronTime?: string;
}

export interface Bloomin8UploadOptions {
    filename: string;
    gallery: string;
    showNow: boolean;
}

export interface Bloomin8UploadResult {
    /** False when the frame answered 200 without a status field. */
    confirmed: boolean;
    body: string;
}

export interface Bloomin8ClientOptions {
    timeoutMs?: number;
    uploadTimeoutMs?: number;
    fetchImpl?: typeof fetch;
}

export type Bloomin8ErrorKind = 'unreachable' | 'http' | 'response' | 'device';

export class Bloomin8Error extends Error {
    constructor(readonly kind: Bloomin8ErrorKind, message: string) {
        super(message);
        this.name = 'Bloomin8Error';
    }
}

/** Upload status the firmware reports for a stored and rendered image. */
const UPLOAD_OK = 100;

/**
 * Client for the frame's local HTTP API. The API has no authentication and no TLS, and
 * the frame only answers while it is awake, so every call has a timeout and reports an
 * unreachable frame as its own error kind.
 */
export class Bloomin8Client {
    private readonly timeoutMs: number;
    private readonly uploadTimeoutMs: number;
    private readonly fetchImpl: typeof fetch;

    constructor(private readonly baseUrl: string, options: Bloomin8ClientOptions = {}) {
        this.timeoutMs = options.timeoutMs ?? 8000;
        this.uploadTimeoutMs = options.uploadTimeoutMs ?? 120000;
        this.fetchImpl = options.fetchImpl ?? fetch;
    }

    async deviceInfo(): Promise<Bloomin8DeviceInfo> {
        return this.json<Bloomin8DeviceInfo>('/deviceInfo');
    }

    async pullSettings(): Promise<Bloomin8PullSettings> {
        return this.json<Bloomin8PullSettings>('/upstream/pull_settings');
    }

    async configurePull(config: Bloomin8PullConfig): Promise<void> {
        const body: Record<string, unknown> = { upstream_on: config.upstreamOn };
        if (config.upstreamUrl !== undefined) {
            body.upstream_url = config.upstreamUrl;
        }
        if (config.token !== undefined) {
            body.token = config.token;
        }
        if (config.cronTime !== undefined) {
            body.cron_time = config.cronTime;
        }
        await this.request('/upstream/pull_settings', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        }, this.timeoutMs);
    }

    async upload(bytes: Uint8Array, options: Bloomin8UploadOptions): Promise<Bloomin8UploadResult> {
        const query = new URLSearchParams({
            filename: options.filename,
            gallery: options.gallery,
            show_now: options.showNow ? '1' : '0',
        });
        const form = new FormData();
        form.append('image', new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' }), options.filename);

        const path = `/upload?${query.toString()}`;
        const body = await this.request(path, { method: 'POST', body: form }, this.uploadTimeoutMs);

        let status: unknown;
        let detail = body;
        try {
            const parsed = JSON.parse(body);
            status = parsed?.status;
            detail = String(parsed?.msg ?? parsed?.message ?? body);
        } catch {
            status = undefined;
        }
        if (typeof status !== 'number') {
            return { confirmed: false, body };
        }
        if (status !== UPLOAD_OK) {
            throw new Bloomin8Error('device', strings.frameUploadRejected(status, detail));
        }
        return { confirmed: true, body };
    }

    private async json<T>(path: string): Promise<T> {
        const body = await this.request(path, { method: 'GET' }, this.timeoutMs);
        try {
            const parsed = JSON.parse(body);
            if (parsed === null || typeof parsed !== 'object') {
                throw new Error('not an object');
            }
            return parsed as T;
        } catch {
            throw new Bloomin8Error('response', strings.frameBadResponse(path));
        }
    }

    private async request(path: string, init: RequestInit, timeoutMs: number): Promise<string> {
        let response: Response;
        let body: string;
        try {
            response = await this.fetchImpl(`${this.baseUrl}${path}`, {
                ...init,
                // The frame never redirects. Refusing keeps the token from following one.
                redirect: 'error',
                signal: AbortSignal.timeout(timeoutMs),
            });
            body = await response.text();
        } catch (error) {
            throw new Bloomin8Error('unreachable', strings.frameUnreachable(this.baseUrl, describe(error)));
        }
        if (!response.ok) {
            throw new Bloomin8Error('http', strings.frameHttpError(path.split('?')[0], response.status));
        }
        return body;
    }
}

function describe(error: unknown): string {
    if (!(error instanceof Error)) {
        return String(error);
    }
    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
        return 'timeout';
    }
    const cause = (error as { cause?: unknown }).cause;
    if (cause && typeof cause === 'object') {
        const code = (cause as { code?: unknown }).code;
        if (typeof code === 'string') {
            return code;
        }
        if (cause instanceof Error && cause.message) {
            return cause.message;
        }
    }
    return error.message;
}
