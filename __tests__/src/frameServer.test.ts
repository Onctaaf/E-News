import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { AddressInfo } from 'net';
import { createFrameApp } from '@src/frameServer';
import { EditionStore } from '@services/EditionStore';
import { EditionState } from '@services/EditionState';
import { FramePullService } from '@services/FramePullService';
import { PlaylistLibrary } from '@services/PlaylistLibrary';

const TOKEN = 'a'.repeat(64);
const NOW = new Date('2026-12-04T05:00:00Z');

describe('frame server', () => {
    let root: string;
    let editions: EditionStore;
    let state: EditionState;
    let service: FramePullService;
    let server: http.Server;
    let base: string;

    const start = async (allowedSourceIp?: string, deviceId?: string): Promise<void> => {
        service = new FramePullService(editions, state, {
            timeZone: 'Europe/Amsterdam',
            pullTime: '06:00',
            publicUrl: 'http://192.168.1.20:8080',
            deviceId,
        });
        const app = createFrameApp(service, { token: TOKEN, allowedSourceIp, now: () => NOW });
        server = app.listen(0, '127.0.0.1');
        await new Promise(resolve => server.once('listening', resolve));
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    };
    const get = (pathAndQuery: string, token: string | null = TOKEN): Promise<Response> =>
        fetch(`${base}${pathAndQuery}`, { headers: token ? { 'X-Access-Token': token } : {} });
    const publish = (date: string): string => {
        const source = path.join(root, 'frontpage.jpg');
        fs.writeFileSync(source, `jpeg ${date}`);
        return editions.publish(source, date).name;
    };

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'enews-server-'));
        editions = new EditionStore(path.join(root, 'editions'));
        state = new EditionState(path.join(root, 'data'), path.join(root, 'missing-volume.txt'));
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(async () => {
        await new Promise(resolve => server.close(resolve));
        jest.restoreAllMocks();
        fs.rmSync(root, { recursive: true, force: true });
    });

    it('runs a whole pull: reply, download, confirmation', async () => {
        await start('127.0.0.1');
        const name = publish('2026-12-04');

        const pull = await get('/eink_pull?device_id=B8-01&pull_id=p1&cron_time=2026-12-04T05:00:00Z&battery=81');
        expect(pull.status).toBe(200);
        expect(pull.headers.get('x-server-timestamp')).toBe(String(NOW.getTime() / 1000));
        expect(pull.headers.get('x-powered-by')).toBeNull();
        expect(await pull.json()).toEqual({
            status: 200,
            type: 'SHOW',
            message: expect.any(String),
            data: {
                next_cron_time: '2026-12-05T05:00:00Z',
                image_url: `http://192.168.1.20:8080/frame/${name}`,
            },
        });

        // The frame fetches the image without a token.
        const image = await get(`/frame/${name}`, null);
        expect(image.status).toBe(200);
        expect(image.headers.get('content-type')).toBe('image/jpeg');
        expect(image.headers.get('content-length')).toBe(String('jpeg 2026-12-04'.length));
        expect(image.headers.get('transfer-encoding')).toBeNull();
        expect(await image.text()).toBe('jpeg 2026-12-04');

        const signal = await get('/eink_signal?pull_id=p1&success=1');
        expect(signal.status).toBe(200);

        const saved = state.readFrameState();
        expect(saved.lastPull).toMatchObject({ deviceId: 'B8-01', battery: 81, edition: name });
        expect(saved.downloaded?.name).toBe(name);
        expect(saved.signal).toMatchObject({ pullId: 'p1', success: true });
        expect(saved.shownEdition).toBe(name);

        const again = await get('/eink_pull?device_id=B8-01&pull_id=p2&battery=80');
        expect((await again.json()).status).toBe(204);
    });

    it('refuses a pull or signal without the right token and records nothing', async () => {
        await start();
        publish('2026-12-04');

        const missing = await get('/eink_pull?device_id=B8-01&pull_id=p1', null);
        const wrong = await get('/eink_pull?device_id=B8-01&pull_id=p1', 'b'.repeat(64));
        const signal = await get('/eink_signal?pull_id=p1&success=1', 'wrong');

        expect(missing.status).toBe(401);
        expect(wrong.status).toBe(401);
        expect(signal.status).toBe(401);
        expect((await wrong.json()).data).toBeUndefined();
        expect(state.readFrameState()).toEqual({});
    });

    it('refuses every route from an address that is not the frame', async () => {
        await start('192.168.1.50');
        const name = publish('2026-12-04');

        const pull = await get('/eink_pull?device_id=B8-01&pull_id=p1');
        const signal = await get('/eink_signal?pull_id=p1&success=1');
        const image = await get(`/frame/${name}`);

        expect(pull.status).toBe(403);
        expect(signal.status).toBe(403);
        expect(image.status).toBe(403);
        expect(state.readFrameState()).toEqual({});
    });

    it('refuses a device other than the pinned one', async () => {
        await start('127.0.0.1', 'B8-01');
        publish('2026-12-04');

        const stranger = await get('/eink_pull?device_id=B8-99&pull_id=p1');

        expect(stranger.status).toBe(400);
        expect((await stranger.json()).message).toBe('Unknown device_id');
        expect(state.readFrameState()).toEqual({});
    });

    it('serves only edition files', async () => {
        await start();
        publish('2026-12-04');
        fs.mkdirSync(path.join(root, 'data'), { recursive: true });
        fs.writeFileSync(path.join(root, 'data', 'secret.txt'), 'secret');

        expect((await get('/frame/frontpage-2026-12-01.jpg')).status).toBe(404);
        expect((await get('/frame/..%2Fdata%2Fsecret.txt')).status).toBe(404);
        expect((await get('/frame/%2E%2E%2F%2E%2E%2Fpackage.json')).status).toBe(404);
        expect((await get('/')).status).toBe(404);
        expect((await get('/deviceInfo')).status).toBe(404);
    });

    it('does not count a HEAD request as a download', async () => {
        await start();
        const name = publish('2026-12-04');

        const head = await fetch(`${base}/frame/${name}`, { method: 'HEAD' });

        expect(head.status).toBe(200);
        expect(state.readFrameState().downloaded).toBeUndefined();
    });

    it('still sends a wake time when handling the pull throws', async () => {
        await start();
        jest.spyOn(service, 'handlePull').mockImplementation(() => {
            throw new Error('boom');
        });

        const pull = await get('/eink_pull?device_id=B8-01&pull_id=p1');

        expect(pull.status).toBe(200);
        expect(await pull.json()).toEqual({
            status: 204,
            message: expect.any(String),
            data: { next_cron_time: '2026-12-05T05:00:00Z' },
        });
    });

    it('returns the offered playlist file and 404 for a neighbour name', async () => {
        const library = new PlaylistLibrary({
            poolDir: path.join(root, 'pool'),
            publishDir: path.join(root, 'published'),
            stateFile: path.join(root, 'playlist-state.json'),
            dither: 'off',
        });
        library.addPrepared(Buffer.from('photo-bytes'), 'vakantie.jpg');
        service = new FramePullService(editions, state, {
            timeZone: 'Europe/Amsterdam',
            pullTime: '07:30',
            photoTime: '11:00',
            publicUrl: 'http://192.168.1.20:8080',
            playlist: library,
        });
        const app = createFrameApp(service, {
            token: TOKEN,
            allowedSourceIp: '127.0.0.1',
            now: () => new Date('2026-12-04T10:00:00Z'),
        });
        server = app.listen(0, '127.0.0.1');
        await new Promise(resolve => server.once('listening', resolve));
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

        const pull = await get('/eink_pull?device_id=B8-01&pull_id=p1&cron_time=2026-12-04T10:00:00Z');
        const body = await pull.json() as { data: { image_url: string } };
        const name = body.data.image_url.split('/').pop();

        const image = await get(`/frame/${name}`, null);
        expect(image.status).toBe(200);
        expect(image.headers.get('content-type')).toBe('image/jpeg');
        expect(image.headers.get('cache-control')).toBe('no-store');
        expect(image.headers.get('content-length')).toBe(String('photo-bytes'.length));
        expect(image.headers.get('transfer-encoding')).toBeNull();
        expect(await image.text()).toBe('photo-bytes');
        expect((await get('/frame/playlist-2026-12-04-2.jpg', null)).status).toBe(404);
        expect(state.readFrameState().shownEdition).toBe('playlist-2026-12-04.jpg');
    });
});
