import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { clampCrop, preparePlaylistJpeg } from '@services/PlaylistImage';
import { PlaylistLibrary, playlistCandidates } from '@services/PlaylistLibrary';

describe('playlistCandidates', () => {
    it('holds a photo back until the others have been used, and repeats a pool of one', () => {
        expect(playlistCandidates(['a'], [{ id: 'a' }])).toEqual(['a']);
        expect(playlistCandidates(['a', 'b', 'c'], [{ id: 'a' }, { id: 'b' }])).toEqual(['c']);
        // b was removed, so it does not count. The window is one, and c is the latest that remains.
        expect(playlistCandidates(['a', 'c'], [{ id: 'a' }, { id: 'b' }, { id: 'c' }])).toEqual(['a']);
    });
});

describe('preparePlaylistJpeg', () => {
    it('covers the panel with a baseline JPEG and refuses what is not a photo', async () => {
        const wide = await sharp({
            create: { width: 40, height: 10, channels: 3, background: { r: 180, g: 30, b: 30 } },
        }).jpeg().toBuffer();

        const prepared = await preparePlaylistJpeg(wide, 'off');
        const meta = await sharp(prepared).metadata();

        expect(meta.width).toBe(2160);
        expect(meta.height).toBe(3060);
        expect(meta.format).toBe('jpeg');
        expect(isBaselineJpeg(prepared)).toBe(true);

        const bands = await bandedJpeg(400, 100, 'horizontal');
        const left = await pixel(await preparePlaylistJpeg(bands, 'off', { zoom: 1, focusX: 0 }), 0.5, 0.5);
        const right = await pixel(await preparePlaylistJpeg(bands, 'off', { zoom: 1, focusX: 1 }), 0.5, 0.5);
        expect(left.r).toBeGreaterThan(150);
        expect(left.b).toBeLessThan(40);
        expect(right.b).toBeGreaterThan(150);
        expect(right.r).toBeLessThan(40);

        const centred = await preparePlaylistJpeg(bands, 'off', { zoom: 1, focusX: 0.5 });
        const tighter = await preparePlaylistJpeg(bands, 'off', { zoom: 3, focusX: 0.5 });
        expect(Buffer.compare(centred, tighter)).not.toBe(0);

        const tall = await bandedJpeg(100, 400, 'vertical');
        const zoomed = await preparePlaylistJpeg(tall, 'off', { zoom: 2, focusX: 0.5 });
        const top = await pixel(zoomed, 0.5, 0.15);
        const bottom = await pixel(zoomed, 0.5, 0.85);
        expect(top.r).toBeGreaterThan(150);
        expect(bottom.b).toBeGreaterThan(150);

        expect(clampCrop('nope', 'nope')).toEqual({ zoom: 1, focusX: 0.5 });
        expect(clampCrop(9, 5)).toEqual({ zoom: 3, focusX: 1 });
        expect(clampCrop(0, -1)).toEqual({ zoom: 1, focusX: 0 });

        const webp = await sharp({
            create: { width: 8, height: 8, channels: 3, background: { r: 0, g: 0, b: 0 } },
        }).webp().toBuffer();
        await expect(preparePlaylistJpeg(webp, 'off')).rejects.toThrow('type');
        await expect(preparePlaylistJpeg(Buffer.from('not a photo'), 'off')).rejects.toThrow('decode');
        await expect(preparePlaylistJpeg(Buffer.alloc(0), 'off')).rejects.toThrow('empty');
    });
});

describe('PlaylistLibrary', () => {
    let root: string;
    let library: PlaylistLibrary;

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'enews-playlist-'));
        library = new PlaylistLibrary({
            poolDir: path.join(root, 'pool'),
            publishDir: path.join(root, 'published'),
            stateFile: path.join(root, 'playlist-state.json'),
            dither: 'off',
        });
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        fs.rmSync(root, { recursive: true, force: true });
    });

    it('keeps the chosen photo stable, then gives it a new dated name each day', () => {
        const first = library.addPrepared(Buffer.from('aaa'), 'a.jpg');
        const second = library.addPrepared(Buffer.from('bbb'), 'b.jpg');

        const preview = library.ensureNext();
        expect(library.ensureNext()?.id).toBe(preview?.id);

        const dayOne = library.offer('2026-12-04');
        const dayTwo = library.offer('2026-12-05');
        const dayThree = library.offer('2026-12-06');

        expect(dayOne?.id).toBe(preview?.id);
        expect(dayOne?.name).toBe('playlist-2026-12-04.jpg');
        expect(fs.readFileSync(dayOne!.path).toString()).toBe(dayOne?.id === first.id ? 'aaa' : 'bbb');
        expect(new Set([dayOne?.id, dayTwo?.id])).toEqual(new Set([first.id, second.id]));
        expect(dayTwo?.name).toBe('playlist-2026-12-05.jpg');
        expect(dayThree?.id).toBe(dayOne?.id);
        expect(dayThree?.name).toBe('playlist-2026-12-06.jpg');
    });

    it('repeats the only photo under a new filename, and numbers a second offer the same day', () => {
        const only = library.addPrepared(Buffer.from('only'), 'only.jpg');

        const first = library.offer('2026-12-04');
        const again = library.offer('2026-12-04');
        const nextDay = library.offer('2026-12-05');

        expect(first).toMatchObject({ id: only.id, name: 'playlist-2026-12-04.jpg' });
        expect(again).toMatchObject({ id: only.id, name: 'playlist-2026-12-04-2.jpg' });
        expect(nextDay).toMatchObject({ id: only.id, name: 'playlist-2026-12-05.jpg' });
        expect(library.published('playlist-2026-12-04-9.jpg')).toBeNull();
        expect(library.published('../pool/ready/secret.jpg')).toBeNull();
    });

    it('skips a history entry whose file is gone', () => {
        const kept = library.addPrepared(Buffer.from('kept'), 'kept.jpg');
        const gone = library.addPrepared(Buffer.from('gone'), 'gone.jpg');
        const offered = library.offer('2026-12-04');
        const removed = offered?.id === kept.id ? kept.id : gone.id;
        library.remove(removed);

        const next = library.offer('2026-12-05');

        expect(next?.id).not.toBe(removed);
        expect(next?.id === kept.id || next?.id === gone.id).toBe(true);
        expect(library.list().map(photo => photo.id)).not.toContain(removed);
    });

    it('sets a corrupt history aside and starts again', () => {
        fs.mkdirSync(path.dirname(path.join(root, 'playlist-state.json')), { recursive: true });
        fs.writeFileSync(path.join(root, 'playlist-state.json'), '{');
        library.addPrepared(Buffer.from('aaa'), 'a.jpg');

        expect(library.offer('2026-12-04')?.name).toBe('playlist-2026-12-04.jpg');
        const leftovers = fs.readdirSync(root).filter(name => name.includes('corrupt'));
        expect(leftovers).toHaveLength(1);
    });

    it('remembers the original filename and the last day a photo was shown', () => {
        const saved = library.addPrepared(Buffer.from('aaa'), 'vakantie.jpg');
        library.offer('2026-12-04');

        expect(library.list()).toEqual([
            {
                id: saved.id,
                label: 'vakantie.jpg',
                lastShown: '2026-12-04',
                zoom: 1,
                focusX: 0.5,
                hasOriginal: false,
            },
        ]);
        expect(library.lastId()).toBe(saved.id);
    });
});

describe('playlist crop', () => {
    let root: string;
    let library: PlaylistLibrary;

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'enews-playlist-crop-'));
        library = new PlaylistLibrary({
            poolDir: path.join(root, 'pool'),
            publishDir: path.join(root, 'published'),
            stateFile: path.join(root, 'playlist-state.json'),
            dither: 'off',
        });
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    it('keeps the original, slides the crop, and deletes both on remove', async () => {
        const wide = await bandedJpeg(400, 100, 'horizontal');
        const saved = await library.add(wide, 'vakantie.jpg', { zoom: 1, focusX: 0 });
        const original = path.join(root, 'pool', 'originals', saved.id);
        expect(fs.readFileSync(original).equals(wide)).toBe(true);

        const before = await pixel(fs.readFileSync(path.join(root, 'pool', 'ready', `${saved.id}.jpg`)), 0.5, 0.5);
        expect(before.r).toBeGreaterThan(150);

        await library.recrop(saved.id, { zoom: 1, focusX: 1 });
        const after = await pixel(fs.readFileSync(path.join(root, 'pool', 'ready', `${saved.id}.jpg`)), 0.5, 0.5);
        expect(after.b).toBeGreaterThan(150);
        expect(library.list()[0]).toMatchObject({ zoom: 1, focusX: 1, hasOriginal: true });

        expect(await library.recrop('0123456789abcdef', { zoom: 1, focusX: 0 })).toBeNull();
        library.remove(saved.id);
        expect(fs.existsSync(original)).toBe(false);
        expect(library.list()).toEqual([]);
    });

    it('does not recrop a photo that has no original', async () => {
        const saved = library.addPrepared(Buffer.from('already-framed'), 'klaar.jpg');
        const ready = path.join(root, 'pool', 'ready', `${saved.id}.jpg`);
        expect(await library.recrop(saved.id, { zoom: 2, focusX: 0 })).toBeNull();
        expect(fs.readFileSync(ready).toString()).toBe('already-framed');
    });

    it('commits a draft into the pool and drops an abandoned one', async () => {
        const wide = await bandedJpeg(400, 100, 'horizontal');
        const staged = await library.stage(wide, 'strand.jpg');
        expect(fs.existsSync(path.join(root, 'pool', 'ready'))).toBe(false);

        const preview = await library.draftPreview(staged.id);
        expect(preview && preview.length).toBeGreaterThan(0);

        const saved = await library.commitDraft(staged.id, { zoom: 1, focusX: 1 });
        expect(saved?.label).toBe('strand.jpg');
        expect(fs.existsSync(path.join(root, 'pool', 'drafts', staged.id))).toBe(false);
        const colour = await pixel(fs.readFileSync(path.join(root, 'pool', 'ready', `${saved!.id}.jpg`)), 0.5, 0.5);
        expect(colour.b).toBeGreaterThan(150);

        const staleId = 'abcdef0123456789';
        const drafts = path.join(root, 'pool', 'drafts');
        fs.mkdirSync(drafts, { recursive: true });
        fs.writeFileSync(path.join(drafts, staleId), wide);
        fs.writeFileSync(path.join(drafts, `${staleId}.json`), JSON.stringify({ label: 'oud.jpg', created: Date.now() - 13 * 60 * 60 * 1000 }));
        library.list();
        expect(fs.existsSync(path.join(drafts, staleId))).toBe(false);
    });
});

async function bandedJpeg(width: number, height: number, split: 'horizontal' | 'vertical'): Promise<Buffer> {
    const data = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const index = (y * width + x) * 3;
            const first = split === 'horizontal' ? x < width / 2 : y < height / 2;
            if (first) {
                data[index] = 220;
            } else {
                data[index + 2] = 220;
            }
        }
    }
    return sharp(data, { raw: { width, height, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
}

async function pixel(jpeg: Buffer, xRatio: number, yRatio: number): Promise<{ r: number; g: number; b: number }> {
    const { data, info } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
    const x = Math.min(info.width - 1, Math.max(0, Math.round((info.width - 1) * xRatio)));
    const y = Math.min(info.height - 1, Math.max(0, Math.round((info.height - 1) * yRatio)));
    const index = (y * info.width + x) * info.channels;
    return { r: data[index], g: data[index + 1], b: data[index + 2] };
}

function isBaselineJpeg(bytes: Buffer): boolean {
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) {
        return false;
    }
    let index = 2;
    while (index < bytes.length - 3) {
        if (bytes[index] !== 0xff) {
            return false;
        }
        const marker = bytes[index + 1];
        if (marker === 0xc0) {
            return true;
        }
        if (marker === 0xc2) {
            return false;
        }
        if (marker === 0xd8 || marker === 0xd9) {
            return false;
        }
        index += 2;
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
            continue;
        }
        const length = bytes.readUInt16BE(index);
        if (length < 2) {
            return false;
        }
        index += length;
    }
    return false;
}
