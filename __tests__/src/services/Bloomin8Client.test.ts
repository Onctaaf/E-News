import { Bloomin8Client, Bloomin8Error } from '@services/Bloomin8Client';

const HOST = 'http://192.168.1.50';

function respond(body: string, status = 200): Response {
    return new Response(body, { status });
}

describe('Bloomin8Client', () => {
    let fetchMock: jest.Mock;
    let client: Bloomin8Client;

    beforeEach(() => {
        fetchMock = jest.fn();
        client = new Bloomin8Client(HOST, { fetchImpl: fetchMock as unknown as typeof fetch });
    });

    it('reads device information', async () => {
        fetchMock.mockResolvedValue(respond(JSON.stringify({ name: 'Canvas', width: 2160, height: 3060 })));

        const info = await client.deviceInfo();

        expect(info).toEqual({ name: 'Canvas', width: 2160, height: 3060 });
        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe(`${HOST}/deviceInfo`);
        expect(init.method).toBe('GET');
        expect(init.redirect).toBe('error');
        expect(init.signal).toBeInstanceOf(AbortSignal);
    });

    it('reports a sleeping frame as unreachable', async () => {
        const failure = new TypeError('fetch failed');
        (failure as { cause?: unknown }).cause = { code: 'EHOSTUNREACH' };
        fetchMock.mockRejectedValue(failure);

        const error = await client.deviceInfo().catch(caught => caught);

        expect(error).toBeInstanceOf(Bloomin8Error);
        expect(error.kind).toBe('unreachable');
        expect(error.message).toContain('EHOSTUNREACH');
        expect(error.message).toContain(HOST);
    });

    it('reports a timeout as unreachable', async () => {
        const timeout = new Error('The operation was aborted due to timeout');
        timeout.name = 'TimeoutError';
        fetchMock.mockRejectedValue(timeout);

        const error = await client.pullSettings().catch(caught => caught);

        expect(error.kind).toBe('unreachable');
        expect(error.message).toContain('timeout');
    });

    it('reports an HTTP error and a body that is not JSON', async () => {
        fetchMock.mockResolvedValueOnce(respond('nope', 404));
        fetchMock.mockResolvedValueOnce(respond('<html>'));

        await expect(client.pullSettings()).rejects.toMatchObject({ kind: 'http' });
        await expect(client.deviceInfo()).rejects.toMatchObject({ kind: 'response' });
    });

    it('sends the pull settings as JSON', async () => {
        fetchMock.mockResolvedValue(respond('{}'));

        await client.configurePull({
            upstreamOn: true,
            upstreamUrl: 'http://192.168.1.20:8080',
            token: 'secret',
            cronTime: '2026-12-05T05:00:00Z',
        });

        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe(`${HOST}/upstream/pull_settings`);
        expect(init.method).toBe('PUT');
        expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
        expect(JSON.parse(init.body)).toEqual({
            upstream_on: true,
            upstream_url: 'http://192.168.1.20:8080',
            token: 'secret',
            cron_time: '2026-12-05T05:00:00Z',
        });
    });

    it('sends only the switch when turning pull off', async () => {
        fetchMock.mockResolvedValue(respond('{}'));

        await client.configurePull({ upstreamOn: false });

        expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ upstream_on: false });
    });

    describe('upload', () => {
        const options = { filename: 'frontpage 1.jpg', gallery: 'default', showNow: true };

        it('posts the image as multipart field "image"', async () => {
            fetchMock.mockResolvedValue(respond(JSON.stringify({ status: 100, path: '/gallerys/default/x.jpg' })));

            const result = await client.upload(Buffer.from('jpeg bytes'), options);

            expect(result.confirmed).toBe(true);
            const [url, init] = fetchMock.mock.calls[0];
            expect(url).toBe(`${HOST}/upload?filename=frontpage+1.jpg&gallery=default&show_now=1`);
            expect(init.method).toBe('POST');
            const part = (init.body as FormData).get('image') as File;
            expect(part.name).toBe('frontpage 1.jpg');
            expect(part.type).toBe('image/jpeg');
            expect(Buffer.from(await part.arrayBuffer()).toString()).toBe('jpeg bytes');
        });

        it('fails when the frame reports that it could not render the image', async () => {
            fetchMock.mockResolvedValue(respond(JSON.stringify({ status: 0, msg: 'decode failed' })));

            const error = await client.upload(Buffer.from('x'), options).catch(caught => caught);

            expect(error).toBeInstanceOf(Bloomin8Error);
            expect(error.kind).toBe('device');
            expect(error.message).toContain('decode failed');
        });

        it('marks an answer without a status as unconfirmed', async () => {
            fetchMock.mockResolvedValue(respond('OK'));

            await expect(client.upload(Buffer.from('x'), options)).resolves.toEqual({
                confirmed: false,
                body: 'OK',
            });
        });
    });
});
