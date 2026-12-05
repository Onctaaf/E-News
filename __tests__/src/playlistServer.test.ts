import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { AddressInfo } from 'net';
import sharp from 'sharp';
import { createPlaylistApp } from '@src/playlistServer';
import { PlaylistLibrary } from '@services/PlaylistLibrary';

const PASSPHRASE = 'zomer-vakantie';

describe('playlist page', () => {
    let root: string;
    let library: PlaylistLibrary;
    let server: http.Server;
    let base: string;

    beforeEach(async () => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'enews-playlist-page-'));
        library = new PlaylistLibrary({
            poolDir: path.join(root, 'pool'),
            publishDir: path.join(root, 'published'),
            stateFile: path.join(root, 'playlist-state.json'),
            dither: 'off',
        });
        const app = createPlaylistApp(library, { token: PASSPHRASE, photoTime: '11:00' });
        server = app.listen(0, '127.0.0.1');
        await new Promise(resolve => server.once('listening', resolve));
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    });

    afterEach(async () => {
        await new Promise(resolve => server.close(resolve));
        jest.restoreAllMocks();
        fs.rmSync(root, { recursive: true, force: true });
    });

    const readyNames = (): string[] => {
        const dir = path.join(root, 'pool', 'ready');
        return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
    };

    it('refuses a request without the cookie and writes nothing', async () => {
        const home = await fetch(`${base}/`);
        expect(home.status).toBe(200);
        expect(await home.text()).toContain('Wachtzin');

        const jpeg = await tinyJpeg();
        const upload = await fetch(`${base}/upload`, {
            method: 'POST',
            headers: { 'content-type': multipart(jpeg, 'vakantie.jpg').contentType },
            body: multipart(jpeg, 'vakantie.jpg').body,
        });

        expect(upload.status).toBe(401);
        const draft = await fetch(`${base}/draft`, {
            method: 'POST',
            headers: { 'content-type': multipart(jpeg, 'vakantie.jpg').contentType },
            body: multipart(jpeg, 'vakantie.jpg').body,
        });
        expect(draft.status).toBe(401);
        expect(readyNames()).toEqual([]);
        expect(fs.existsSync(path.join(root, 'pool', 'drafts'))).toBe(false);
        expect(fs.existsSync(path.join(root, 'playlist-state.json'))).toBe(false);
    });

    it('stores a real JPEG and refuses a file that is not a photo', async () => {
        const login = await fetch(`${base}/login`, {
            method: 'POST',
            redirect: 'manual',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: `passphrase=${encodeURIComponent(PASSPHRASE)}`,
        });
        const cookie = login.headers.getSetCookie?.()[0] ?? login.headers.get('set-cookie') ?? '';
        expect(login.status).toBe(303);
        expect(cookie).toContain('HttpOnly');
        expect(cookie).toContain('SameSite=Lax');
        expect(cookie.toLowerCase()).not.toContain('secure');
        expect(cookie).not.toContain(PASSPHRASE);

        const jpeg = await tinyJpeg();
        const session = cookie.split(';')[0];
        const upload = await fetch(`${base}/upload`, {
            method: 'POST',
            headers: {
                'content-type': multipart(jpeg, 'vakantie.jpg', Buffer.from('nope'), 'notes.txt').contentType,
                cookie: session,
            },
            body: multipart(jpeg, 'vakantie.jpg', Buffer.from('nope'), 'notes.txt').body,
        });
        const page = await upload.text();

        expect(upload.status).toBe(200);
        expect(page).toContain('vakantie.jpg staat in de lijst');
        expect(page).toContain('geen bruikbare foto');
        expect(page).toContain('Volgende foto om 11:00: vakantie.jpg');
        const stored = readyNames().filter(name => name.endsWith('.jpg'));
        expect(stored).toHaveLength(1);
        const meta = await sharp(fs.readFileSync(path.join(root, 'pool', 'ready', stored[0]))).metadata();
        expect(meta.width).toBe(2160);
        expect(meta.height).toBe(3060);
        expect(meta.format).toBe('jpeg');
        const originals = fs.readdirSync(path.join(root, 'pool', 'originals'));
        expect(originals).toHaveLength(1);
    });

    it('frames a draft, then slides that crop from the pool', async () => {
        const session = await login(base);
        const wide = await bandedJpeg(400, 100);
        const staged = await fetch(`${base}/draft`, {
            method: 'POST',
            headers: { cookie: session, 'content-type': multipart(wide, 'strand.jpg').contentType },
            body: multipart(wide, 'strand.jpg').body,
        });
        const draft = await staged.json() as { ok: boolean; id: string };
        expect(staged.status).toBe(200);
        expect(draft.ok).toBe(true);

        const preview = await fetch(`${base}/draft/${draft.id}/preview`, { headers: { cookie: session } });
        expect(preview.status).toBe(200);
        expect(preview.headers.get('content-type')).toContain('image/jpeg');

        const saved = await fetch(`${base}/draft/${draft.id}/save`, {
            method: 'POST',
            headers: { cookie: session, 'content-type': 'application/x-www-form-urlencoded' },
            body: 'zoom=1&focusX=0',
        });
        const savedBody = await saved.json() as { ok: boolean; message: string };
        expect(saved.status).toBe(200);
        expect(savedBody.message).toContain('strand.jpg staat in de lijst');

        const stored = readyNames().filter(name => name.endsWith('.jpg'));
        expect(stored).toHaveLength(1);
        const before = await pixel(fs.readFileSync(path.join(root, 'pool', 'ready', stored[0])), 0.5, 0.5);
        expect(before.r).toBeGreaterThan(150);

        const id = stored[0].replace(/\.jpg$/, '');
        const cropped = await fetch(`${base}/crop`, {
            method: 'POST',
            headers: { cookie: session, 'content-type': 'application/x-www-form-urlencoded' },
            body: `id=${id}&zoom=1&focusX=1`,
        });
        expect(cropped.status).toBe(200);
        const after = await pixel(fs.readFileSync(path.join(root, 'pool', 'ready', stored[0])), 0.5, 0.5);
        expect(after.b).toBeGreaterThan(150);

        const page = await fetch(`${base}/`, { headers: { cookie: session } });
        const html = await page.text();
        expect(html).toContain('Inzoomen');
        expect(html).toContain('data-focus-x="1"');
        expect(fs.existsSync(path.join(root, 'pool', 'drafts', draft.id))).toBe(false);
    });
});

async function login(pageBase: string): Promise<string> {
    const response = await fetch(`${pageBase}/login`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `passphrase=${encodeURIComponent(PASSPHRASE)}`,
    });
    const cookie = response.headers.getSetCookie?.()[0] ?? response.headers.get('set-cookie') ?? '';
    return cookie.split(';')[0];
}

async function bandedJpeg(width: number, height: number): Promise<Buffer> {
    const data = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const index = (y * width + x) * 3;
            if (x < width / 2) {
                data[index] = 220;
            } else {
                data[index + 2] = 220;
            }
        }
    }
    return sharp(data, { raw: { width, height, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
}

async function pixel(jpeg: Buffer, xRatio: number, yRatio: number): Promise<{ r: number; b: number }> {
    const { data, info } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
    const x = Math.round((info.width - 1) * xRatio);
    const y = Math.round((info.height - 1) * yRatio);
    const index = (y * info.width + x) * info.channels;
    return { r: data[index], b: data[index + 2] };
}

async function tinyJpeg(): Promise<Buffer> {
    return sharp({
        create: { width: 12, height: 8, channels: 3, background: { r: 20, g: 80, b: 140 } },
    }).jpeg().toBuffer();
}

function multipart(
    first: Buffer,
    firstName: string,
    second?: Buffer,
    secondName?: string,
): { body: Buffer; contentType: string } {
    const boundary = '----enewsform';
    const chunks: Buffer[] = [];
    const push = (filename: string, type: string, data: Buffer): void => {
        chunks.push(Buffer.from(
            `--${boundary}\r\n`
            + `Content-Disposition: form-data; name="photos"; filename="${filename}"\r\n`
            + `Content-Type: ${type}\r\n\r\n`,
        ));
        chunks.push(data);
        chunks.push(Buffer.from('\r\n'));
    };
    push(firstName, 'image/jpeg', first);
    if (second && secondName) {
        push(secondName, 'text/plain', second);
    }
    chunks.push(Buffer.from(`--${boundary}--\r\n`));
    return {
        body: Buffer.concat(chunks),
        contentType: `multipart/form-data; boundary=${boundary}`,
    };
}
