import fs from 'fs';
import os from 'os';
import path from 'path';
import { AppConfig, FrameServerSettings } from '@src/config';
import { Bloomin8Client, Bloomin8Error } from '@services/Bloomin8Client';
import { EditionState } from '@services/EditionState';
import { EditionStore } from '@services/EditionStore';
import { FrameCommands, parseFrameArgs } from '@services/FrameCommands';

const TOKEN = 't'.repeat(40);
const NOW = new Date('2026-12-03T22:00:00Z'); // 23:00 in Amsterdam

describe('parseFrameArgs', () => {
    it('recognises the commands', () => {
        expect(parseFrameArgs([])).toEqual({ name: 'help' });
        expect(parseFrameArgs(['status'])).toEqual({ name: 'status' });
        expect(parseFrameArgs(['disarm'])).toEqual({ name: 'disarm' });
        expect(parseFrameArgs(['push'])).toEqual({ name: 'push' });
        expect(parseFrameArgs(['arm'])).toEqual({ name: 'arm', options: {} });
        expect(parseFrameArgs(['arm', '--in', '5'])).toEqual({ name: 'arm', options: { inMinutes: 5 } });
        expect(parseFrameArgs(['arm', '--at', '2026-12-05T05:00:00Z']))
            .toEqual({ name: 'arm', options: { at: '2026-12-05T05:00:00Z' } });
    });

    it('rejects what it does not understand', () => {
        expect(parseFrameArgs(['reboot']).name).toBe('invalid');
        expect(parseFrameArgs(['arm', '--in']).name).toBe('invalid');
        expect(parseFrameArgs(['arm', '--in', '0']).name).toBe('invalid');
        expect(parseFrameArgs(['arm', '--at', 'morgen']).name).toBe('invalid');
        expect(parseFrameArgs(['arm', '--now']).name).toBe('invalid');
    });
});

describe('FrameCommands', () => {
    let root: string;
    let lines: string[];
    let editions: EditionStore;
    let state: EditionState;
    let client: {
        deviceInfo: jest.Mock;
        pullSettings: jest.Mock;
        configurePull: jest.Mock;
        upload: jest.Mock;
    };
    let config: AppConfig;
    const settings: FrameServerSettings = {
        token: TOKEN,
        bind: '192.168.1.20',
        port: 8080,
        publicUrl: 'http://192.168.1.20:8080',
        pullTime: '06:00',
        timeZone: 'Europe/Amsterdam',
    };

    const commands = (overrides: { client?: boolean; settings?: boolean; now?: Date; photoTime?: string } = {}): FrameCommands =>
        new FrameCommands({
            config,
            client: overrides.client === false ? undefined : client as unknown as Bloomin8Client,
            settings: overrides.settings === false ? undefined : { ...settings, photoTime: overrides.photoTime },
            settingsError: overrides.settings === false ? 'token ontbreekt' : undefined,
            editions,
            state,
            playlist: overrides.photoTime ? {
                offer: () => null,
                published: () => null,
                isEmpty: () => false,
                lastId: () => 'abcd1234abcd1234',
            } : undefined,
            print: line => lines.push(line),
            now: () => overrides.now ?? NOW,
        });
    const output = (): string => lines.join('\n');

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'enews-cli-'));
        lines = [];
        editions = new EditionStore(path.join(root, 'editions'));
        state = new EditionState(path.join(root, 'data'), path.join(root, 'missing-volume.txt'));
        client = {
            deviceInfo: jest.fn().mockResolvedValue({
                name: 'Canvas', version: '1.8.35', screen_model: 'EL285', battery: 77,
                width: 2160, height: 3060, free_size: 512 * 1024 * 1024, fs_ready: true,
            }),
            pullSettings: jest.fn().mockResolvedValue({
                upstream_on: true,
                upstream_url: 'http://192.168.1.20:8080',
                token: TOKEN,
                next_cron_time: Date.parse('2026-12-04T05:00:00Z') / 1000,
                time: NOW.getTime() / 1000 + 3,
            }),
            configurePull: jest.fn().mockResolvedValue(undefined),
            upload: jest.fn().mockResolvedValue({ confirmed: true, body: '{"status":100}' }),
        };
        config = {
            editionCron: '0 5 * * *',
            editionTz: 'Europe/Amsterdam',
            outputPath: path.join(root, 'frontpage.jpg'),
            editionsDir: path.join(root, 'editions'),
            dataDir: path.join(root, 'data'),
            seedVolumePath: path.join(root, 'missing-volume.txt'),
            seedSeenTitlesPath: path.join(root, 'missing-seen.json'),
            bloomin8Gallery: 'default',
            bloomin8ShowNow: true,
            frameServerPort: 8080,
            framePullTime: '06:00',
            playlistPullTime: undefined,
            playlistDir: path.join(root, 'playlist'),
            playlistPublishDir: path.join(root, 'published'),
            playlistUiPort: 8091,
            playlistDither: 'off',
            port: 3000,
            feeds: [],
        };
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        fs.rmSync(root, { recursive: true, force: true });
    });

    describe('arm', () => {
        it('sends url, token and the next pull time in UTC', async () => {
            const code = await commands().arm();

            expect(code).toBe(0);
            expect(client.configurePull).toHaveBeenCalledWith({
                upstreamOn: true,
                upstreamUrl: 'http://192.168.1.20:8080',
                token: TOKEN,
                cronTime: '2026-12-04T05:00:00Z',
            });
            expect(output()).toContain('2026-12-04T05:00:00Z');
            expect(output()).not.toContain(TOKEN);
        });

        it('arms a rehearsal a few minutes ahead', async () => {
            await commands().arm({ inMinutes: 5 });

            expect(client.configurePull).toHaveBeenCalledWith(
                expect.objectContaining({ cronTime: '2026-12-03T22:05:00Z' }),
            );
        });

        it('refuses a time in the past', async () => {
            const code = await commands().arm({ at: '2026-12-01T05:00:00Z' });

            expect(code).toBe(1);
            expect(client.configurePull).not.toHaveBeenCalled();
        });

        it('fails when the frame did not take the settings over', async () => {
            client.pullSettings.mockResolvedValue({ upstream_on: false });

            expect(await commands().arm()).toBe(1);
        });

        it('fails with the reason when the frame is asleep', async () => {
            client.configurePull.mockRejectedValue(new Bloomin8Error('unreachable', 'scherm slaapt'));

            expect(await commands().arm()).toBe(1);
            expect(output()).toContain('scherm slaapt');
        });

        it('arms the photo slot when that is the next one still 45 minutes away', async () => {
            config.playlistPullTime = '11:00';
            config.playlistUiToken = 'zomerzin';

            const code = await commands({
                photoTime: '11:00',
                now: new Date('2026-12-04T07:00:00Z'),
            }).arm();

            expect(code).toBe(0);
            expect(client.configurePull).toHaveBeenCalledWith(expect.objectContaining({
                cronTime: '2026-12-04T10:00:00Z',
            }));
            expect(output()).not.toContain('zomerzin');
            expect(output()).not.toContain(TOKEN);
        });

        it('fails without a frame address or complete server settings', async () => {
            expect(await commands({ client: false }).arm()).toBe(1);
            expect(await commands({ settings: false }).arm()).toBe(1);
            expect(output()).toContain('token ontbreekt');
            expect(client.configurePull).not.toHaveBeenCalled();
        });
    });

    describe('disarm', () => {
        it('switches schedule pull off', async () => {
            expect(await commands().disarm()).toBe(0);
            expect(client.configurePull).toHaveBeenCalledWith({ upstreamOn: false });
        });
    });

    describe('push', () => {
        it('uploads the current edition', async () => {
            const source = path.join(root, 'source.jpg');
            fs.writeFileSync(source, 'jpeg bytes');
            editions.publish(source, '2026-12-03');

            const code = await commands().push();

            expect(code).toBe(0);
            const [bytes, options] = client.upload.mock.calls[0];
            expect(Buffer.from(bytes).toString()).toBe('jpeg bytes');
            expect(options).toEqual({
                filename: 'frontpage-2026-12-03-220000.jpg',
                gallery: 'default',
                showNow: true,
            });
        });

        it('says so when there is nothing to upload', async () => {
            expect(await commands().push()).toBe(1);
            expect(client.upload).not.toHaveBeenCalled();
        });

        it('fails with the reason when the upload fails', async () => {
            fs.writeFileSync(config.outputPath, 'jpeg bytes');
            client.upload.mockRejectedValue(new Bloomin8Error('unreachable', 'scherm slaapt'));

            expect(await commands().push()).toBe(1);
            expect(output()).toContain('scherm slaapt');
        });
    });

    describe('status', () => {
        it('shows the last pull and the frame settings without printing the token', async () => {
            state.writeFrameState({
                lastPull: {
                    at: '2026-12-03T05:00:02.000Z',
                    deviceId: 'B8-01',
                    pullId: 'p1',
                    battery: 81,
                    reply: 'show',
                    edition: 'frontpage-2026-12-03.jpg',
                    nextCronTime: '2026-12-04T05:00:00Z',
                },
                shownEdition: 'frontpage-2026-12-03.jpg',
            });

            const code = await commands().status();

            expect(code).toBe(0);
            const text = output();
            expect(text).toContain('frontpage-2026-12-03.jpg');
            expect(text).toContain('81%');
            expect(text).toContain('B8-01');
            expect(text).toContain('2160x3060');
            expect(text).toContain('77%');
            expect(text).toContain('2026-12-04T05:00:00Z');
            expect(text).not.toContain(TOKEN);
            expect(text).not.toContain('WIJKT AF');
            expect(text).toContain('fotolijst: uit');
            expect(text).toContain('foto-slot: uit');
            expect(text).toContain('laatste foto: geen');
        });

        it('flags a frame that points somewhere else or has another token', async () => {
            client.pullSettings.mockResolvedValue({
                upstream_on: true,
                upstream_url: 'http://192.168.1.99:8080',
                token: 'another-token',
                next_cron_time: 0,
            });

            await commands().status();

            expect(output()).toContain('NIET deze dienst');
            expect(output()).toContain('WIJKT AF van BLOOMIN8_PULL_TOKEN');
            expect(output()).not.toContain('another-token');
        });

        it('flags a panel size that differs from the edition', async () => {
            client.deviceInfo.mockResolvedValue({ width: 1200, height: 1600 });

            await commands().status();

            expect(output()).toContain('1200x1600 (WIJKT AF');
        });

        it('reports a sleeping frame without failing', async () => {
            client.deviceInfo.mockRejectedValue(new Bloomin8Error('unreachable', 'scherm slaapt'));

            const code = await commands().status();

            expect(code).toBe(0);
            expect(output()).toContain('scherm slaapt');
            expect(client.pullSettings).not.toHaveBeenCalled();
        });

        it('prints the photo slot and the last photo without the passphrase', async () => {
            config.playlistPullTime = '11:00';
            config.playlistUiToken = 'zomerzin';

            await commands({ photoTime: '11:00' }).status();

            const text = output();
            expect(text).toContain('fotolijst: aan');
            expect(text).toContain('foto-slot: 2026-12-04T10:00:00Z');
            expect(text).toContain('laatste foto: abcd1234abcd1234');
            expect(text).not.toContain('zomerzin');
            expect(text).not.toContain(TOKEN);
        });

        it('still shows the frame when the server settings are incomplete', async () => {
            const code = await commands({ settings: false }).status();

            expect(code).toBe(0);
            expect(output()).toContain('token ontbreekt');
            expect(output()).toContain('2160x3060');
        });
    });
});
