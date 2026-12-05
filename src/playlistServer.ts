import crypto from 'crypto';
import http from 'http';
import express, { NextFunction, Request, Response } from 'express';
import Busboy from 'busboy';
import sharp from 'sharp';
import { PLAYLIST_UPLOAD_LIMIT, PlaylistUiSettings } from '@src/config';
import { strings } from '@src/resources/strings';
import { PlaylistImageError } from '@services/PlaylistImage';
import { PlaylistLibrary } from '@services/PlaylistLibrary';
import { tokenMatches } from '@utils/Token';

const COOKIE = 'enews_playlist';
/** Long enough that the phone is not asked again on later visits. Browsers cap this at 400 days. */
const COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;
const MAX_FILES = 40;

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
            sendHtml(res, 200, renderLogin(null));
            return;
        }
        sendHtml(res, 200, renderPool(library, options.photoTime, []));
    });

    app.post('/login', express.urlencoded({ extended: false, limit: '2kb' }), (req, res) => {
        const given = typeof req.body?.passphrase === 'string' ? req.body.passphrase : '';
        if (!tokenMatches(given, options.token)) {
            console.warn(strings.playlistLoginRejected);
            sendHtml(res, 401, renderLogin(strings.playlistLoginFailed));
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
        const notes: string[] = [];
        if (uploads.length === 0) {
            notes.push(strings.playlistNoneChosen);
        }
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
                const saved = await library.add(upload.data, upload.filename);
                notes.push(strings.playlistAdded(saved.label));
            } catch (error) {
                if (error instanceof PlaylistImageError) {
                    notes.push(error.reason === 'empty'
                        ? strings.playlistFileEmpty(label)
                        : strings.playlistRejected(label));
                } else {
                    const message = error instanceof Error ? error.message : String(error);
                    notes.push(strings.playlistUploadFailed(message));
                }
            }
        }
        if (uploads.truncated) {
            notes.push(strings.playlistTooMany);
        }
        sendHtml(res, 200, renderPool(library, options.photoTime, notes));
    });

    app.post('/remove', requireCookie, express.urlencoded({ extended: false, limit: '1kb' }), (req, res) => {
        const id = typeof req.body?.id === 'string' ? req.body.id : '';
        const notes = library.remove(id) ? [strings.playlistRemoved] : [];
        sendHtml(res, 200, renderPool(library, options.photoTime, notes));
    });

    app.get('/thumb/:id', requireCookie, async (req, res) => {
        const file = library.readyFile(req.params.id);
        if (!file) {
            res.status(404).set('Cache-Control', 'no-store').end();
            return;
        }
        try {
            const bytes = await sharp(file).rotate().resize({ width: 270 }).jpeg({ quality: 70 }).toBuffer();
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
}

function readUploads(req: Request): Promise<UploadBatch> {
    return new Promise((resolve, reject) => {
        const uploads = [] as UploadBatch;
        uploads.truncated = false;
        const parser = Busboy({
            headers: req.headers,
            limits: { files: MAX_FILES, fileSize: PLAYLIST_UPLOAD_LIMIT, fields: 5 },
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
                    filename: info.filename || 'foto',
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

function renderLogin(error: string | null): string {
    const message = error ? `<p class="note">${escapeHtml(error)}</p>` : '';
    return layout(strings.playlistPageTitle, `
        <p>${escapeHtml(strings.playlistPageIntro)}</p>
        ${message}
        <form method="post" action="/login">
            <label for="passphrase">${escapeHtml(strings.playlistLoginLabel)}</label>
            <input id="passphrase" name="passphrase" type="password" autocomplete="current-password" required>
            <button type="submit">${escapeHtml(strings.playlistLoginButton)}</button>
        </form>
    `);
}

function renderPool(library: PlaylistLibrary, photoTime: string, notes: string[]): string {
    const photos = library.list();
    const next = library.ensureNext();
    const noteBlock = notes.map(note => `<p class="note">${escapeHtml(note)}</p>`).join('');
    const summary = photos.length === 0
        ? `<p>${escapeHtml(strings.playlistEmptyPool)}</p>`
        : `<p class="next">${escapeHtml(strings.playlistNextPhoto(next?.label ?? '', photoTime))}</p>`;
    const tiles = photos.map(photo => {
        const when = photo.lastShown
            ? strings.playlistLastShown(photo.lastShown)
            : strings.playlistNeverShown;
        return `
            <li>
                <img src="/thumb/${escapeHtml(photo.id)}" alt="${escapeHtml(photo.label)}">
                <p>${escapeHtml(photo.label)}</p>
                <p class="when">${escapeHtml(when)}</p>
                <form method="post" action="/remove">
                    <input type="hidden" name="id" value="${escapeHtml(photo.id)}">
                    <button type="submit">${escapeHtml(strings.playlistRemove)}</button>
                </form>
            </li>`;
    }).join('');
    return layout(strings.playlistPageTitle, `
        <p>${escapeHtml(strings.playlistPageIntro)}</p>
        ${noteBlock}
        ${summary}
        <form method="post" action="/upload" enctype="multipart/form-data">
            <label for="photos">${escapeHtml(strings.playlistAddHint)}</label>
            <input id="photos" name="photos" type="file" accept="image/jpeg,image/png,image/heic,image/heif,.heic,.heif,.jpg,.jpeg,.png" multiple required>
            <button type="submit">${escapeHtml(strings.playlistAddButton)}</button>
        </form>
        <ul class="grid">${tiles}</ul>
    `);
}

function layout(title: string, body: string): string {
    return `<!DOCTYPE html>
<html lang="nl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
body { margin: 0; padding: 16px; font: 18px/1.4 system-ui, sans-serif; background: #f4f1ea; color: #1c1915; }
main { max-width: 520px; margin: 0 auto; }
h1 { font-size: 1.4rem; margin: 0 0 8px; }
label { display: block; margin: 16px 0 8px; }
input[type="password"], input[type="file"] { display: block; width: 100%; margin-bottom: 12px; font: inherit; }
button { min-height: 48px; padding: 8px 16px; font: inherit; background: #1c1915; color: #f4f1ea; border: 0; }
.note { background: #fff; padding: 8px 12px; }
.next { font-weight: 600; }
.grid { list-style: none; padding: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.grid li { background: #fff; padding: 8px; }
.grid img { width: 100%; height: auto; display: block; background: #ddd; }
.grid p { margin: 8px 0 0; word-break: break-word; }
.when { color: #5c564c; font-size: 0.85rem; }
.grid button { width: 100%; margin-top: 8px; background: #6b2b2b; }
</style>
</head>
<body>
<main>
<h1>${escapeHtml(title)}</h1>
${body}
</main>
</body>
</html>`;
}

function sendHtml(res: Response, status: number, html: string): void {
    res.status(status)
        .set('Content-Type', 'text/html; charset=utf-8')
        .set('Cache-Control', 'no-store')
        .send(html);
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

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function cleanDisplayName(filename: string): string {
    const base = filename.replace(/\\/g, '/').split('/').pop()?.trim();
    return base || 'foto';
}
