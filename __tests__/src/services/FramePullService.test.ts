import fs from 'fs';
import os from 'os';
import path from 'path';
import { EditionStore } from '@services/EditionStore';
import {
    CONFIRM_GRACE_MS,
    FramePullService,
    FrameStateStore,
    MAX_RETRIES_PER_DAY,
    PlaylistSource,
    PULL_GRACE_MS,
} from '@services/FramePullService';
import { PlaylistLibrary } from '@services/PlaylistLibrary';
import { FrameState } from '@models/FrameState';

// Europe/Amsterdam is UTC+1 in December: the 06:00 slot is 05:00Z.
const MORNING = new Date('2026-12-04T05:00:00Z');
const PUBLIC_URL = 'http://192.168.1.20:8080';

class MemoryState implements FrameStateStore {
    value: FrameState = {};
    readFrameState(): FrameState {
        return JSON.parse(JSON.stringify(this.value));
    }
    writeFrameState(state: FrameState): void {
        this.value = JSON.parse(JSON.stringify(state));
    }
}

describe('FramePullService', () => {
    let root: string;
    let editions: EditionStore;
    let state: MemoryState;
    let service: FramePullService;

    const publish = (date: string): string => {
        const source = path.join(root, 'frontpage.jpg');
        fs.writeFileSync(source, `jpeg ${date}`);
        return editions.publish(source, date).name;
    };
    const pull = (now: Date, pullId = 'p1') =>
        service.handlePull({ deviceId: 'B8-01', pullId, battery: 81 }, now);
    const minutesAfter = (date: Date, minutes: number): Date =>
        new Date(date.getTime() + minutes * 60 * 1000);

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'enews-pull-'));
        editions = new EditionStore(path.join(root, 'editions'));
        state = new MemoryState();
        service = new FramePullService(editions, state, {
            timeZone: 'Europe/Amsterdam',
            pullTime: '06:00',
            publicUrl: PUBLIC_URL,
        });
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        fs.rmSync(root, { recursive: true, force: true });
    });

    describe('nextPullTime', () => {
        it('returns today\'s slot when it is far enough away', () => {
            expect(service.nextPullTime(new Date('2026-12-04T03:00:00Z')).toISOString())
                .toBe('2026-12-04T05:00:00.000Z');
        });

        it('skips a slot less than 45 minutes away, so an early wake does not pull twice', () => {
            expect(service.nextPullTime(new Date('2026-12-04T04:30:00Z')).toISOString())
                .toBe('2026-12-05T05:00:00.000Z');
        });

        it('moves to tomorrow once the slot has passed', () => {
            expect(service.nextPullTime(MORNING).toISOString()).toBe('2026-12-05T05:00:00.000Z');
        });

        it('follows summer time and the change to it', () => {
            expect(service.nextPullTime(new Date('2026-07-01T12:00:00Z')).toISOString())
                .toBe('2026-07-02T04:00:00.000Z');
            // 28 March 2027 is the first day of summer time.
            expect(service.nextPullTime(new Date('2027-03-27T12:00:00Z')).toISOString())
                .toBe('2027-03-28T04:00:00.000Z');
        });

        it('rejects a pull time that is not HH:MM', () => {
            expect(() => new FramePullService(editions, state, {
                timeZone: 'Europe/Amsterdam',
                pullTime: '6 uur',
                publicUrl: PUBLIC_URL,
            })).toThrow('FRAME_PULL_TIME');
        });
    });

    describe('handlePull', () => {
        it('hands out today\'s edition with tomorrow\'s wake time', () => {
            const name = publish('2026-12-04');

            const reply = pull(MORNING);

            expect(reply.httpStatus).toBe(200);
            expect(reply.body).toEqual({
                status: 200,
                type: 'SHOW',
                message: expect.any(String),
                data: {
                    next_cron_time: '2026-12-05T05:00:00Z',
                    image_url: `${PUBLIC_URL}/frame/${name}`,
                },
            });
            expect(state.value.offered).toEqual({ name, pullId: 'p1', at: MORNING.toISOString(), slot: 'paper' });
            expect(state.value.lastPull).toMatchObject({ deviceId: 'B8-01', battery: 81, reply: 'show', edition: name });
        });

        it('answers 204 in the body, with HTTP 200 and a wake time, once the edition was downloaded', () => {
            const name = publish('2026-12-04');
            pull(MORNING);
            service.recordDownload(name, minutesAfter(MORNING, 1));

            const reply = pull(minutesAfter(MORNING, 5), 'p2');

            expect(reply.httpStatus).toBe(200);
            expect(reply.body.status).toBe(204);
            expect(reply.body.data).toEqual({ next_cron_time: '2026-12-05T05:00:00Z' });
        });

        it('offers the edition again after the frame reports a failed paint', () => {
            const name = publish('2026-12-04');
            pull(MORNING);
            service.recordDownload(name, minutesAfter(MORNING, 1));
            service.handleSignal({ pullId: 'p1', success: false }, minutesAfter(MORNING, 2));

            const reply = pull(minutesAfter(MORNING, 30), 'p2');

            expect(reply.body.type).toBe('SHOW');
            expect(reply.body.data?.image_url).toBe(`${PUBLIC_URL}/frame/${name}`);
        });

        it('keeps the edition marked as shown after a successful signal', () => {
            const name = publish('2026-12-04');
            pull(MORNING);

            const signal = service.handleSignal({ pullId: 'p1', success: true }, minutesAfter(MORNING, 2));

            expect(signal.httpStatus).toBe(200);
            expect(state.value.shownEdition).toBe(name);
            expect(pull(minutesAfter(MORNING, 5), 'p2').body.status).toBe(204);
        });

        it('retries every 30 minutes, at most three times, when today\'s edition is not ready', () => {
            const yesterday = publish('2026-12-03');
            state.value = { shownEdition: yesterday };

            const waits: string[] = [];
            let now = MORNING;
            for (let attempt = 0; attempt <= MAX_RETRIES_PER_DAY; attempt++) {
                const reply = pull(now, `p${attempt}`);
                expect(reply.httpStatus).toBe(200);
                expect(reply.body.status).toBe(204);
                waits.push(reply.body.data!.next_cron_time);
                now = new Date(reply.body.data!.next_cron_time);
            }

            expect(waits).toEqual([
                '2026-12-04T05:30:00Z',
                '2026-12-04T06:00:00Z',
                '2026-12-04T06:30:00Z',
                '2026-12-05T05:00:00Z',
            ]);
        });

        it('hands out the edition on a retry once it has been generated', () => {
            const yesterday = publish('2026-12-03');
            state.value = { shownEdition: yesterday };
            expect(pull(MORNING).body.status).toBe(204);

            const today = publish('2026-12-04');
            const reply = pull(minutesAfter(MORNING, 30), 'p2');

            expect(reply.body.type).toBe('SHOW');
            expect(reply.body.data).toEqual({
                next_cron_time: '2026-12-05T05:00:00Z',
                image_url: `${PUBLIC_URL}/frame/${today}`,
            });
        });

        it('does not spend retries on a pull long before the edition is due', () => {
            const yesterday = publish('2026-12-03');
            state.value = { shownEdition: yesterday };

            // 00:30 local time on 4 December: today's edition is not expected yet.
            const reply = pull(new Date('2026-12-03T23:30:00Z'));

            expect(reply.body.status).toBe(204);
            expect(reply.body.data).toEqual({ next_cron_time: '2026-12-04T05:00:00Z' });
            expect(state.value.retry).toBeUndefined();
        });

        it('still answers with a wake time when there is no edition at all', () => {
            const reply = pull(MORNING);

            expect(reply.httpStatus).toBe(200);
            expect(reply.body.status).toBe(204);
            expect(reply.body.data).toEqual({ next_cron_time: '2026-12-04T05:30:00Z' });
        });

        it('refuses a pull without device_id or pull_id', () => {
            publish('2026-12-04');

            expect(service.handlePull({ pullId: 'p1' }, MORNING).httpStatus).toBe(400);
            expect(service.handlePull({ deviceId: 'B8-01' }, MORNING).httpStatus).toBe(400);
            expect(state.value.lastPull).toBeUndefined();
        });

        it('refuses another device when a device id is pinned', () => {
            publish('2026-12-04');
            service = new FramePullService(editions, state, {
                timeZone: 'Europe/Amsterdam',
                pullTime: '06:00',
                publicUrl: PUBLIC_URL,
                deviceId: 'B8-01',
            });

            const stranger = service.handlePull({ deviceId: 'B8-99', pullId: 'p1' }, MORNING);

            expect(stranger.httpStatus).toBe(400);
            expect(stranger.body.data).toBeUndefined();
            expect(state.value.lastPull).toBeUndefined();
            expect(pull(MORNING).body.type).toBe('SHOW');
        });

        it('still answers when the state cannot be written', () => {
            publish('2026-12-04');
            jest.spyOn(state, 'writeFrameState').mockImplementation(() => {
                throw new Error('disk full');
            });

            const reply = pull(MORNING);

            expect(reply.body.type).toBe('SHOW');
            expect(reply.body.data?.next_cron_time).toBe('2026-12-05T05:00:00Z');
        });
    });

    describe('handleSignal', () => {
        it('rejects a signal for a pull it never answered', () => {
            publish('2026-12-04');
            pull(MORNING);

            expect(service.handleSignal({ pullId: 'other', success: true }, MORNING).httpStatus).toBe(404);
            expect(service.handleSignal({ success: true }, MORNING).httpStatus).toBe(400);
            expect(state.value.signal).toBeUndefined();
        });

        it('accepts a signal for a pull that had nothing new', () => {
            const name = publish('2026-12-04');
            state.value = { shownEdition: name };
            pull(MORNING, 'quiet');

            expect(service.handleSignal({ pullId: 'quiet', success: true }, MORNING).httpStatus).toBe(200);
        });
    });

    describe('servable', () => {
        it('serves the current edition and the one last offered, nothing else', () => {
            const first = publish('2026-12-03');
            pull(new Date('2026-12-03T05:00:00Z'));
            const second = publish('2026-12-04');

            expect(service.servable(second)?.name).toBe(second);
            expect(service.servable(first)?.name).toBe(first);
            expect(service.servable('frontpage-2026-12-01.jpg')).toBeNull();
            expect(service.servable('../data/volume.txt')).toBeNull();
        });

        it('stops serving an older edition that was never offered', () => {
            const first = publish('2026-12-03');
            publish('2026-12-04');

            expect(service.servable(first)).toBeNull();
        });
    });

    describe('problems', () => {
        it('says so when the frame has never pulled', () => {
            expect(service.problems(MORNING)).toEqual([
                { severity: 'warning', message: expect.stringContaining('arm') },
            ]);
        });

        it('reports a frame that missed its wake time', () => {
            const name = publish('2026-12-04');
            pull(MORNING);
            service.recordDownload(name, MORNING);
            service.handleSignal({ pullId: 'p1', success: true }, MORNING);
            const expected = new Date('2026-12-05T05:00:00Z');

            expect(service.problems(new Date(expected.getTime() + PULL_GRACE_MS - 1000))).toEqual([]);
            expect(service.problems(new Date(expected.getTime() + PULL_GRACE_MS + 1000))).toEqual([
                { severity: 'error', message: expect.stringContaining('2026-12-05T05:00:00Z') },
            ]);
        });

        it('reports an offered edition that was never downloaded', () => {
            const name = publish('2026-12-04');
            pull(MORNING);

            expect(service.problems(new Date(MORNING.getTime() + CONFIRM_GRACE_MS - 1000))).toEqual([]);
            expect(service.problems(new Date(MORNING.getTime() + CONFIRM_GRACE_MS + 1000))).toEqual([
                { severity: 'error', message: expect.stringContaining(name) },
            ]);
        });

        it('only warns when the image was downloaded but never confirmed', () => {
            const name = publish('2026-12-04');
            pull(MORNING);
            service.recordDownload(name, minutesAfter(MORNING, 1));

            expect(service.problems(minutesAfter(MORNING, 30))).toEqual([
                { severity: 'warning', message: expect.stringContaining(name) },
            ]);
        });

        it('reports a paint the frame said had failed', () => {
            const name = publish('2026-12-04');
            pull(MORNING);
            service.handleSignal({ pullId: 'p1', success: false }, minutesAfter(MORNING, 1));

            expect(service.problems(minutesAfter(MORNING, 2))).toEqual([
                { severity: 'error', message: expect.stringContaining(name) },
            ]);
        });
    });
});

describe('FramePullService playlist slot', () => {
    let root: string;
    let editions: EditionStore;
    let state: MemoryState;
    let library: PlaylistLibrary;
    let service: FramePullService;

    const PAPER = new Date('2026-12-04T06:30:00Z'); // 07:30 in Amsterdam
    const PHOTO = new Date('2026-12-04T10:00:00Z'); // 11:00 in Amsterdam
    const publish = (date: string): string => {
        const source = path.join(root, 'frontpage.jpg');
        fs.writeFileSync(source, `jpeg ${date}`);
        return editions.publish(source, date).name;
    };
    const pull = (now: Date, extra: { pullId?: string; cronTime?: string } = {}) =>
        service.handlePull({
            deviceId: 'B8-01',
            pullId: extra.pullId ?? 'p1',
            cronTime: extra.cronTime,
            battery: 81,
        }, now);

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'enews-playlist-pull-'));
        editions = new EditionStore(path.join(root, 'editions'));
        state = new MemoryState();
        library = new PlaylistLibrary({
            poolDir: path.join(root, 'pool'),
            publishDir: path.join(root, 'published'),
            stateFile: path.join(root, 'playlist-state.json'),
            dither: 'off',
        });
        service = new FramePullService(editions, state, {
            timeZone: 'Europe/Amsterdam',
            pullTime: '07:30',
            photoTime: '11:00',
            publicUrl: PUBLIC_URL,
            playlist: library,
        });
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        fs.rmSync(root, { recursive: true, force: true });
    });

    it('offers the edition at 07:30 and wakes again at 11:00, including in summer time', () => {
        const name = publish('2026-12-04');

        const reply = pull(PAPER);

        expect(reply.body.type).toBe('SHOW');
        expect(reply.body.data).toEqual({
            next_cron_time: '2026-12-04T10:00:00Z',
            image_url: `${PUBLIC_URL}/frame/${name}`,
        });
        expect(state.value.lastPull?.slot).toBe('paper');
        expect(state.value.offered?.slot).toBe('paper');

        const summer = new FramePullService(editions, new MemoryState(), {
            timeZone: 'Europe/Amsterdam',
            pullTime: '07:30',
            photoTime: '11:00',
            publicUrl: PUBLIC_URL,
            playlist: library,
        });
        const summerReply = summer.handlePull(
            { deviceId: 'B8-01', pullId: 's1', battery: 80 },
            new Date('2026-07-01T05:30:00Z'),
        );
        expect(summerReply.body.data?.next_cron_time).toBe('2026-07-01T09:00:00Z');
    });

    it('leaves an already-shown paper in place and still wakes at 11:00', () => {
        const name = publish('2026-12-04');
        state.value = { shownEdition: name };

        const reply = pull(PAPER);

        expect(reply.body.status).toBe(204);
        expect(reply.body.data).toEqual({ next_cron_time: '2026-12-04T10:00:00Z' });
        expect(state.value.shownEdition).toBe(name);
    });

    it('offers a dated playlist JPEG at 11:00 and wakes at the next morning paper slot', () => {
        publish('2026-12-04');
        library.addPrepared(Buffer.from('photo-a'), 'vakantie.jpg');

        const reply = pull(PHOTO, { cronTime: '2026-12-04T10:00:00Z' });

        expect(reply.body.type).toBe('SHOW');
        expect(reply.body.data?.next_cron_time).toBe('2026-12-05T06:30:00Z');
        expect(reply.body.data?.image_url).toBe(`${PUBLIC_URL}/frame/playlist-2026-12-04.jpg`);
        expect(state.value.offered).toMatchObject({ name: 'playlist-2026-12-04.jpg', slot: 'photo' });
        expect(library.lastId()).toBeTruthy();
    });

    it('gives the same playlist source a new filename on the next day', () => {
        library.addPrepared(Buffer.from('photo-a'), 'vakantie.jpg');

        const first = pull(PHOTO, { cronTime: '2026-12-04T10:00:00Z' });
        const second = pull(new Date('2026-12-05T10:00:00Z'), {
            pullId: 'p2',
            cronTime: '2026-12-05T10:00:00Z',
        });

        expect(first.body.data?.image_url).toBe(`${PUBLIC_URL}/frame/playlist-2026-12-04.jpg`);
        expect(second.body.data?.image_url).toBe(`${PUBLIC_URL}/frame/playlist-2026-12-05.jpg`);
        expect(second.body.data?.next_cron_time).toBe('2026-12-06T06:30:00Z');
    });

    it('keeps the newspaper up when the pool is empty and wakes for the next paper', () => {
        const name = publish('2026-12-04');
        state.value = { shownEdition: name };

        const reply = pull(PHOTO, { cronTime: '2026-12-04T10:00:00Z' });

        expect(reply.body.status).toBe(204);
        expect(reply.body.data).toEqual({ next_cron_time: '2026-12-05T06:30:00Z' });
        expect(state.value.shownEdition).toBe(name);
        expect(state.value.offered).toBeUndefined();
        expect(service.problems(PHOTO)).toEqual([
            { severity: 'warning', message: expect.stringContaining('fotolijst is leeg') },
        ]);
    });

    it('treats a wake 20 minutes early as the slot it was armed for', () => {
        const name = publish('2026-12-04');
        library.addPrepared(Buffer.from('photo-a'), 'vakantie.jpg');

        const earlyPaper = pull(new Date('2026-12-04T06:10:00Z'));
        expect(earlyPaper.body.data?.image_url).toBe(`${PUBLIC_URL}/frame/${name}`);
        expect(earlyPaper.body.data?.next_cron_time).toBe('2026-12-04T10:00:00Z');

        state.value = {};
        const earlyPhoto = pull(new Date('2026-12-04T09:40:00Z'), { pullId: 'p2' });
        expect(earlyPhoto.body.data?.image_url).toBe(`${PUBLIC_URL}/frame/playlist-2026-12-04.jpg`);
        expect(state.value.lastPull?.slot).toBe('photo');
    });

    it('keeps a paper appointment when the clock is already inside the photo window', () => {
        const name = publish('2026-12-04');
        library.addPrepared(Buffer.from('photo-a'), 'vakantie.jpg');
        state.value = {
            lastPull: {
                at: '2026-12-03T06:30:00.000Z',
                deviceId: 'B8-01',
                pullId: 'yesterday',
                battery: 80,
                reply: 'show',
                edition: 'frontpage-2026-12-03.jpg',
                nextCronTime: '2026-12-04T06:30:00Z',
                slot: 'paper',
            },
        };

        const reply = pull(new Date('2026-12-04T09:40:00Z'));

        expect(reply.body.data?.image_url).toBe(`${PUBLIC_URL}/frame/${name}`);
        expect(state.value.lastPull?.slot).toBe('paper');
    });

    it('retries a missing edition every 30 minutes and never moves that retry onto the photo slot', () => {
        const yesterday = publish('2026-12-03');
        state.value = { shownEdition: yesterday };

        const waits: string[] = [];
        let now = PAPER;
        for (let attempt = 0; attempt <= MAX_RETRIES_PER_DAY; attempt++) {
            const reply = pull(now, { pullId: `p${attempt}` });
            expect(reply.body.status).toBe(204);
            waits.push(reply.body.data!.next_cron_time);
            now = new Date(reply.body.data!.next_cron_time);
        }

        expect(waits).toEqual([
            '2026-12-04T07:00:00Z',
            '2026-12-04T07:30:00Z',
            '2026-12-04T08:00:00Z',
            '2026-12-04T10:00:00Z',
        ]);
        expect(waits[0] < '2026-12-04T10:00:00Z').toBe(true);
    });

    it('uses the photo slot when another retry would land on or after it', () => {
        const yesterday = publish('2026-12-03');
        state.value = {
            shownEdition: yesterday,
            lastPull: {
                at: PAPER.toISOString(),
                deviceId: 'B8-01',
                pullId: 'p0',
                battery: 80,
                reply: 'none',
                edition: null,
                nextCronTime: PAPER.toISOString().replace('.000Z', 'Z'),
                slot: 'paper',
            },
        };

        const reply = pull(new Date('2026-12-04T09:40:00Z'), { pullId: 'late' });

        expect(reply.body.status).toBe(204);
        expect(reply.body.data).toEqual({ next_cron_time: '2026-12-04T10:00:00Z' });
        expect(state.value.retry).toBeUndefined();
    });

    it('does not read the playlist when the photo slot is off', () => {
        const playlist: PlaylistSource = {
            offer: () => { throw new Error('playlist was read'); },
            published: () => { throw new Error('playlist was read'); },
            isEmpty: () => { throw new Error('playlist was read'); },
            lastId: () => { throw new Error('playlist was read'); },
        };
        service = new FramePullService(editions, state, {
            timeZone: 'Europe/Amsterdam',
            pullTime: '07:30',
            publicUrl: PUBLIC_URL,
            playlist,
        });
        const name = publish('2026-12-04');

        const reply = pull(PAPER);

        expect(reply.body.data).toEqual({
            next_cron_time: '2026-12-05T06:30:00Z',
            image_url: `${PUBLIC_URL}/frame/${name}`,
        });
        expect(service.problems(PAPER)).not.toEqual(
            expect.arrayContaining([expect.objectContaining({ message: expect.stringContaining('fotolijst') })]),
        );
    });

    it('serves the offered playlist file by exact name and refuses a neighbour', () => {
        library.addPrepared(Buffer.from('photo-a'), 'vakantie.jpg');
        pull(PHOTO, { cronTime: '2026-12-04T10:00:00Z' });

        expect(service.servable('playlist-2026-12-04.jpg')?.path).toContain('playlist-2026-12-04.jpg');
        expect(fs.readFileSync(service.servable('playlist-2026-12-04.jpg')!.path).toString()).toBe('photo-a');
        expect(service.servable('playlist-2026-12-04-2.jpg')).toBeNull();
        expect(service.servable('../pool/ready/secret.jpg')).toBeNull();
    });

    it('arms the next slot that is still 45 minutes away', () => {
        expect(service.nextPullTime(new Date('2026-12-04T00:00:00Z')).toISOString())
            .toBe('2026-12-04T06:30:00.000Z');
        expect(service.nextPullTime(new Date('2026-12-04T07:00:00Z')).toISOString())
            .toBe('2026-12-04T10:00:00.000Z');
        expect(service.nextPullTime(new Date('2026-12-04T09:30:00Z')).toISOString())
            .toBe('2026-12-05T06:30:00.000Z');
    });

    it('reports a missed photo wake from the time it sent', () => {
        const name = publish('2026-12-04');
        library.addPrepared(Buffer.from('photo-a'), 'vakantie.jpg');
        pull(PAPER);
        service.recordDownload(name, PAPER);
        service.handleSignal({ pullId: 'p1', success: true }, PAPER);

        const expected = new Date('2026-12-04T10:00:00Z');
        expect(service.problems(new Date(expected.getTime() + PULL_GRACE_MS - 1000))).toEqual([]);
        expect(service.problems(new Date(expected.getTime() + PULL_GRACE_MS + 1000))).toEqual([
            { severity: 'error', message: expect.stringContaining('2026-12-04T10:00:00Z') },
        ]);
    });

    it('shows the paper for a one-off wake and chains to the next real slot', () => {
        const name = publish('2026-12-04');
        const at = new Date('2026-12-04T07:00:00Z'); // 08:00 local, between the two slots

        const reply = pull(at, { cronTime: '2026-12-04T07:00:00Z' });

        expect(reply.body.data).toEqual({
            next_cron_time: '2026-12-04T10:00:00Z',
            image_url: `${PUBLIC_URL}/frame/${name}`,
        });
        expect(state.value.lastPull?.slot).toBe('paper');
    });
});
