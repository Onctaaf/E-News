import crypto from 'crypto';
import http from 'http';
import express, { NextFunction, Request, Response } from 'express';
import Busboy from 'busboy';
import sharp from 'sharp';
import { PLAYLIST_UPLOAD_LIMIT, PlaylistUiSettings } from '@src/config';
import { strings } from '@src/resources/strings';
import { clampCrop, PlaylistImageError } from '@services/PlaylistImage';
import { PlaylistLibrary } from '@services/PlaylistLibrary';
import { PLAYLIST_PAGE_MAX_FILES, renderLoginPage, renderPoolPage } from '@src/playlistPage';
import { tokenMatches } from '@utils/Token';

const COOKIE = 'enews_playlist';
/** Long enough that the phone is not asked again on later visits. Browsers cap this at 400 days. */
const COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;

export interface PlaylistAppOptions {
    token: string;
    /** `HH:MM`, shown next to the photo the next slot will use. */
    photoTime: string;
}

/**
 * The phone page for the photo pool. A separate listener from the pull server:
 * `/frame/:name` stays a bare JPEG, and this page does not use the pull token.
 * The cookie is not `Secure` because the page is HTTP on the home LAN and must
 * not be given a public name.
 */
export function createPlaylistApp(library: PlaylistLibrary, options: PlaylistAppOptions): express.Express {
    const app = express();
    app.disable('x-powered-by');

    const cookieOk = (req: Request): boolean =>
        tokenMatches(readCookie(req.get('cookie'), COOKIE), sessionValue(options.token));

    const requireCookie = (req: Request, res: Response, next: NextFunction): void => {
        if (!cookieOk(req)) {
            req.resume();
            res.status(401)
                .set('Cache-Control', 'no-store')
                .type('text/plain; charset=utf-8')
                .send(strings.playlistLoginRequired);
            return;
        }
        next();
    };

    app.get('/', (req, res) => {
        if (!cookieOk(req)) {
            sendHtml(res, 200, renderLoginPage(null));
            return;
        }
        sendHtml(res, 200, renderPool(library, options.photoTime, []));
    });

    app.post('/login', express.urlencoded({ extended: false, limit: '2kb' }), (req, res) => {
        const given = typeof req.body?.passphrase === 'string' ? req.body.passphrase : '';
        if (!tokenMatches(given, options.token)) {
            console.warn(strings.playlistLoginRejected);
            sendHtml(res, 401, renderLoginPage(strings.playlistLoginFailed));
            return;
        }
        res.setHeader('Set-Cookie', sessionCookie(options.token));
        res.redirect(303, '/');
    });

    app.post('/upload', requireCookie, async (req, res) => {
        let uploads: UploadBatch;
        try {
            uploads = await readUploads(req);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            sendHtml(res, 400, renderPool(library, options.photoTime, [strings.playlistUploadFailed(message)]));
            return;
        }
        const notes = await storeUploads(library, uploads);
        sendHtml(res, 200, renderPool(library, options.photoTime, notes));
    });

    app.post('/draft', requireCookie, async (req, res) => {
        let uploads: UploadBatch;
        try {
            uploads = await readUploads(req);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            sendJson(res, 400, { ok: false, message: strings.playlistUploadFailed(message) });
            return;
        }
        const upload = uploads[0];
        if (!upload) {
            sendJson(res, 400, { ok: false, message: strings.playlistNoneChosen });
            return;
        }
        const label = cleanDisplayName(upload.filename);
        if (upload.tooBig) {
            sendJson(res, 400, { ok: false, message: strings.playlistTooBig(label) });
            return;
        }
        if (upload.data.length === 0) {
            sendJson(res, 400, { ok: false, message: strings.playlistFileEmpty(label) });
            return;
        }
        try {
            const staged = await library.stage(upload.data, upload.filename);
            sendJson(res, 200, { ok: true, id: staged.id, label: staged.label, width: staged.width, height: staged.height });
        } catch (error) {
            sendJson(res, 400, { ok: false, message: imageNote(error, label) });
        }
    });

    app.get('/draft/:id/preview', requireCookie, async (req, res) => {
        await sendPreview(res, () => library.draftPreview(paramId(req)));
    });

    app.post('/draft/:id/save', requireCookie, express.urlencoded({ extended: false, limit: '1kb' }), async (req, res) => {
        try {
            const saved = await library.commitDraft(paramId(req), clampCrop(req.body?.zoom, req.body?.focusX));
            if (!saved) {
                sendJson(res, 404, { ok: false, message: strings.playlistCropFailed });
                return;
            }
            sendJson(res, 200, { ok: true, message: strings.playlistAdded(saved.label) });
        } catch (error) {
            sendJson(res, 400, { ok: false, message: imageNote(error, strings.playlistFallbackName) });
        }
    });

    app.post('/draft/:id/discard', requireCookie, (req, res) => {
        library.discardDraft(paramId(req));
        sendJson(res, 200, { ok: true });
    });

    app.post('/crop', requireCookie, express.urlencoded({ extended: false, limit: '1kb' }), async (req, res) => {
        const id = typeof req.body?.id === 'string' ? req.body.id : '';
        try {
            const saved = await library.recrop(id, clampCrop(req.body?.zoom, req.body?.focusX));
            if (!saved) {
                sendJson(res, 404, { ok: false, message: strings.playlistCropNoOriginal });
                return;
            }
            sendJson(res, 200, { ok: true, message: strings.playlistCropSaved });
        } catch (error) {
            sendJson(res, 400, { ok: false, message: imageNote(error, strings.playlistFallbackName) });
        }
    });

    app.get('/photo/:id/preview', requireCookie, async (req, res) => {
        await sendPreview(res, () => library.photoPreview(paramId(req)));
    });

    app.post('/remove', requireCookie, express.urlencoded({ extended: false, limit: '1kb' }), (req, res) => {
        const id = typeof req.body?.id === 'string' ? req.body.id : '';
        const notes = library.remove(id) ? [strings.playlistRemoved] : [];
        sendHtml(res, 200, renderPool(library, options.photoTime, notes));
    });

    app.get('/thumb/:id', requireCookie, async (req, res) => {
        const file = library.readyFile(paramId(req));
        if (!file) {
            res.status(404).set('Cache-Control', 'no-store').end();
            return;
        }
        try {
            const bytes = await sharp(file).rotate().resize({ width: 540 }).jpeg({ quality: 70 }).toBuffer();
            res.status(200)
                .set('Content-Type', 'image/jpeg')
                .set('Content-Length', String(bytes.length))
                .set('Cache-Control', 'private, no-store')
                .end(bytes);
        } catch {
            res.status(404).set('Cache-Control', 'no-store').end();
        }
    });

    app.use((_req, res) => {
        res.status(404).set('Cache-Control', 'no-store').type('text/plain; charset=utf-8').send(strings.frameReplyNotFound);
    });

    return app;
}

export function startPlaylistServer(library: PlaylistLibrary, settings: PlaylistUiSettings): Promise<http.Server> {
    const app = createPlaylistApp(library, { token: settings.token, photoTime: settings.photoTime });
    return new Promise((resolve, reject) => {
        const server = app.listen(settings.port, settings.bind);
        server.once('error', (error: NodeJS.ErrnoException) => {
            reject(new Error(strings.playlistUiListenFailed(settings.bind, settings.port, error.code ?? error.message)));
        });
        server.once('listening', () => {
            console.log(strings.playlistUiRunning(settings.bind, settings.port));
            resolve(server);
        });
    });
}

interface IncomingUpload {
    filename: string;
    data: Buffer;
    tooBig: boolean;
}

interface UploadBatch extends Array<IncomingUpload> {
    truncated: boolean;
    zoom?: string;
    focusX?: string;
}

async function storeUploads(library: PlaylistLibrary, uploads: UploadBatch): Promise<string[]> {
    const notes: string[] = [];
    if (uploads.length === 0) {
        notes.push(strings.playlistNoneChosen);
    }
    const crop = uploads.length === 1 ? clampCrop(uploads.zoom, uploads.focusX) : undefined;
    for (const upload of uploads) {
        const label = cleanDisplayName(upload.filename);
        if (upload.tooBig) {
            notes.push(strings.playlistTooBig(label));
            continue;
        }
        if (upload.data.length === 0) {
            notes.push(strings.playlistFileEmpty(label));
            continue;
        }
        try {
            const saved = await library.add(upload.data, upload.filename, crop);
            notes.push(strings.playlistAdded(saved.label));
        } catch (error) {
            notes.push(imageNote(error, label));
        }
    }
    if (uploads.truncated) {
        notes.push(strings.playlistTooMany);
    }
    return notes;
}

function imageNote(error: unknown, label: string): string {
    if (error instanceof PlaylistImageError) {
        return error.reason === 'empty' ? strings.playlistFileEmpty(label) : strings.playlistRejected(label);
    }
    const message = error instanceof Error ? error.message : String(error);
    return strings.playlistUploadFailed(message);
}

function readUploads(req: Request): Promise<UploadBatch> {
    return new Promise((resolve, reject) => {
        const uploads = [] as UploadBatch;
        uploads.truncated = false;
        const parser = Busboy({
            headers: req.headers,
            limits: { files: PLAYLIST_PAGE_MAX_FILES, fileSize: PLAYLIST_UPLOAD_LIMIT, fields: 8 },
        });
        parser.on('field', (name, value) => {
            if ((name === 'zoom' || name === 'focusX') && typeof value === 'string') {
                uploads[name] = value;
            }
        });
        parser.on('file', (name, stream, info) => {
            if (name !== 'photos') {
                stream.resume();
                return;
            }
            const chunks: Buffer[] = [];
            let tooBig = false;
            stream.on('limit', () => {
                tooBig = true;
                chunks.length = 0;
            });
            stream.on('data', (chunk: Buffer) => {
                if (!tooBig) {
                    chunks.push(chunk);
                }
            });
            stream.on('close', () => {
                uploads.push({
                    filename: info.filename || strings.playlistFallbackName,
                    data: tooBig ? Buffer.alloc(0) : Buffer.concat(chunks),
                    tooBig,
                });
            });
        });
        parser.on('filesLimit', () => {
            uploads.truncated = true;
        });
        parser.on('error', reject);
        parser.on('close', () => resolve(uploads));
        req.pipe(parser);
    });
}

function renderPool(library: PlaylistLibrary, photoTime: string, notes: string[]): string {
    const photos = library.list();
    const next = library.ensureNext();
    return renderPoolPage(photos, next?.id ?? null, photoTime, notes);
}

async function sendPreview(res: Response, load: () => Promise<Buffer | null>): Promise<void> {
    try {
        const bytes = await load();
        if (!bytes || bytes.length === 0) {
            res.status(404).set('Cache-Control', 'no-store').end();
            return;
        }
        res.status(200)
            .set('Content-Type', 'image/jpeg')
            .set('Content-Length', String(bytes.length))
            .set('Cache-Control', 'private, no-store')
            .end(bytes);
    } catch {
        res.status(404).set('Cache-Control', 'no-store').end();
    }
}

function sendHtml(res: Response, status: number, html: string): void {
    res.status(status)
        .set('Content-Type', 'text/html; charset=utf-8')
        .set('Cache-Control', 'no-store')
        .send(html);
}

function sendJson(res: Response, status: number, body: unknown): void {
    res.status(status)
        .set('Content-Type', 'application/json; charset=utf-8')
        .set('Cache-Control', 'no-store')
        .send(JSON.stringify(body));
}

function paramId(req: Request): string {
    const id = req.params.id;
    return typeof id === 'string' ? id : '';
}

function sessionValue(token: string): string {
    return crypto.createHmac('sha256', token).update('enews-playlist').digest('hex');
}

function sessionCookie(token: string): string {
    return `${COOKIE}=${sessionValue(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${COOKIE_MAX_AGE_SECONDS}`;
}

function readCookie(header: string | undefined, name: string): string | undefined {
    if (!header) {
        return undefined;
    }
    for (const part of header.split(';')) {
        const separator = part.indexOf('=');
        if (separator === -1) {
            continue;
        }
        if (part.slice(0, separator).trim() === name) {
            return decodeURIComponent(part.slice(separator + 1).trim());
        }
    }
    return undefined;
}

function cleanDisplayName(filename: string): string {
    const base = filename.replace(/\\/g, '/').split('/').pop()?.trim();
    return base || strings.playlistFallbackName;
}
