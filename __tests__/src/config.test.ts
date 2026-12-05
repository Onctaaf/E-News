import { loadConfig, normalizeBaseUrl, resolveFrameServerSettings, resolvePlaylistUi } from '@src/config';

const TOKEN = 'k'.repeat(64);

function configFor(env: Record<string, string>) {
    return loadConfig(env as NodeJS.ProcessEnv);
}

describe('loadConfig', () => {
    it('generates an hour before the frame pulls by default', () => {
        const config = configFor({});

        expect(config.editionCron).toBe('0 7 * * *');
        expect(config.framePullTime).toBe('07:30');
        expect(config.playlistPullTime).toBe('11:00');
        expect(config.playlistUiPort).toBe(8091);
        expect(config.playlistDither).toBe('off');
        expect(config.frameServerPort).toBe(8080);
        expect(config.bloomin8PullToken).toBeUndefined();
        expect(config.frameServerBind).toBeUndefined();
    });

    it('keeps published editions next to the output file', () => {
        const config = configFor({ OUTPUT_PATH: 'out/page.jpg' });

        expect(config.editionsDir.replace(/\\/g, '/')).toMatch(/\/out\/editions$/);
    });

    it('treats blank values as not set', () => {
        const config = configFor({ BLOOMIN8_HOST: '  ', BLOOMIN8_PULL_TOKEN: '', BLOOMIN8_DEVICE_ID: ' ' });

        expect(config.bloomin8Host).toBeUndefined();
        expect(config.bloomin8PullToken).toBeUndefined();
        expect(config.bloomin8DeviceId).toBeUndefined();
    });
});

describe('normalizeBaseUrl', () => {
    it('adds a scheme and drops paths and trailing slashes', () => {
        expect(normalizeBaseUrl('192.168.1.50')).toBe('http://192.168.1.50');
        expect(normalizeBaseUrl('http://192.168.1.50/')).toBe('http://192.168.1.50');
        expect(normalizeBaseUrl('http://192.168.1.20:8080/eink_pull')).toBe('http://192.168.1.20:8080');
    });

    it('rejects other schemes', () => {
        expect(() => normalizeBaseUrl('ftp://192.168.1.50')).toThrow();
    });
});

describe('resolveFrameServerSettings', () => {
    const complete = {
        BLOOMIN8_PULL_TOKEN: TOKEN,
        BLOOMIN8_HOST: 'http://192.168.1.50',
        FRAME_SERVER_BIND: '192.168.1.20',
    };

    it('derives the public URL and the allowed source address', () => {
        const settings = resolveFrameServerSettings(configFor(complete));

        expect(settings).toEqual({
            token: TOKEN,
            bind: '192.168.1.20',
            port: 8080,
            publicUrl: 'http://192.168.1.20:8080',
            pullTime: '07:30',
            photoTime: '11:00',
            timeZone: 'Europe/Amsterdam',
            deviceId: undefined,
            allowedSourceIp: '192.168.1.50',
        });
    });

    it('uses an explicit public URL, port and device id', () => {
        const settings = resolveFrameServerSettings(configFor({
            ...complete,
            FRAME_SERVER_PORT: '9000',
            FRAME_PUBLIC_URL: 'http://enews.lan:9000/',
            BLOOMIN8_DEVICE_ID: 'B8-01',
            FRAME_PULL_TIME: '07:30',
        }));

        expect(settings.port).toBe(9000);
        expect(settings.publicUrl).toBe('http://enews.lan:9000');
        expect(settings.deviceId).toBe('B8-01');
        expect(settings.pullTime).toBe('07:30');
    });

    it('refuses to run without a token of at least 32 characters', () => {
        expect(() => resolveFrameServerSettings(configFor({ ...complete, BLOOMIN8_PULL_TOKEN: '' })))
            .toThrow('BLOOMIN8_PULL_TOKEN');
        expect(() => resolveFrameServerSettings(configFor({ ...complete, BLOOMIN8_PULL_TOKEN: 'short' })))
            .toThrow('BLOOMIN8_PULL_TOKEN');
    });

    it.each(['', '0.0.0.0', '::', 'localhost', '*'])('refuses bind address "%s"', (bind) => {
        expect(() => resolveFrameServerSettings(configFor({ ...complete, FRAME_SERVER_BIND: bind })))
            .toThrow('FRAME_SERVER_BIND');
    });

    it('refuses a bad port or pull time', () => {
        expect(() => resolveFrameServerSettings(configFor({ ...complete, FRAME_SERVER_PORT: 'abc' })))
            .toThrow('FRAME_SERVER_PORT');
        expect(() => resolveFrameServerSettings(configFor({ ...complete, FRAME_SERVER_PORT: '70000' })))
            .toThrow('FRAME_SERVER_PORT');
        expect(() => resolveFrameServerSettings(configFor({ ...complete, FRAME_PULL_TIME: '6 uur' })))
            .toThrow('FRAME_PULL_TIME');
    });

    it('has no source check when the frame address is a name or missing', () => {
        const named = resolveFrameServerSettings(configFor({ ...complete, BLOOMIN8_HOST: 'http://frame.lan' }));
        const { BLOOMIN8_HOST: _unused, ...withoutHost } = complete;
        const missing = resolveFrameServerSettings(configFor(withoutHost));

        expect(named.allowedSourceIp).toBeUndefined();
        expect(missing.allowedSourceIp).toBeUndefined();
    });

    it('turns the photo slot off when PLAYLIST_PULL_TIME is blank', () => {
        const settings = resolveFrameServerSettings(configFor({ ...complete, PLAYLIST_PULL_TIME: '  ' }));

        expect(settings.photoTime).toBeUndefined();
        expect(resolvePlaylistUi(configFor({ ...complete, PLAYLIST_PULL_TIME: '  ' }), settings)).toBeNull();
    });

    it('refuses a photo slot that is not a time or that repeats the paper slot', () => {
        expect(() => resolveFrameServerSettings(configFor({ ...complete, PLAYLIST_PULL_TIME: 'elf' })))
            .toThrow('PLAYLIST_PULL_TIME');
        expect(() => resolveFrameServerSettings(configFor({ ...complete, PLAYLIST_PULL_TIME: '07:30' })))
            .toThrow('PLAYLIST_PULL_TIME');
    });
});

describe('resolvePlaylistUi', () => {
    const complete = {
        BLOOMIN8_PULL_TOKEN: TOKEN,
        BLOOMIN8_HOST: 'http://192.168.1.50',
        FRAME_SERVER_BIND: '192.168.1.20',
        PLAYLIST_UI_TOKEN: 'zomerzin',
    };

    it('returns the page settings when the passphrase is its own secret', () => {
        const config = configFor(complete);
        const frame = resolveFrameServerSettings(config);

        expect(resolvePlaylistUi(config, frame)).toEqual({
            token: 'zomerzin',
            bind: '192.168.1.20',
            port: 8091,
            photoTime: '11:00',
        });
    });

    it('refuses a missing passphrase, the pull token, a clashing port, or a dither', () => {
        const without = configFor({ ...complete, PLAYLIST_UI_TOKEN: '' });
        expect(() => resolvePlaylistUi(without, resolveFrameServerSettings(without))).toThrow('PLAYLIST_UI_TOKEN');

        const reused = configFor({ ...complete, PLAYLIST_UI_TOKEN: TOKEN });
        expect(() => resolvePlaylistUi(reused, resolveFrameServerSettings(reused))).toThrow('BLOOMIN8_PULL_TOKEN');

        const clash = configFor({ ...complete, PLAYLIST_UI_PORT: '8080' });
        expect(() => resolvePlaylistUi(clash, resolveFrameServerSettings(clash))).toThrow('PLAYLIST_UI_PORT');

        const dither = configFor({ ...complete, PLAYLIST_DITHER: 'spectra' });
        expect(() => resolvePlaylistUi(dither, resolveFrameServerSettings(dither))).toThrow('PLAYLIST_DITHER');
    });
});
