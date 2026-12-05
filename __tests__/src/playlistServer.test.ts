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
        expect(readyNames()).toEqual([]);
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
    });
});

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
