import fs from 'fs';
import os from 'os';
import path from 'path';
import { EditionState, editionDate } from '@services/EditionState';

describe('EditionState', () => {
    let root: string;

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'enews-state-'));
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    it('seeds the volume from the legacy file without copying it until the next edition is stored', () => {
        const seed = path.join(root, 'volume.txt');
        fs.writeFileSync(seed, '386', 'utf8');
        const dataDir = path.join(root, 'data');
        const state = new EditionState(dataDir, seed);

        expect(state.readVolume()).toBe(386);
        expect(fs.existsSync(path.join(dataDir, 'volume.txt'))).toBe(false);

        state.writeVolume(387);

        expect(fs.readFileSync(path.join(dataDir, 'volume.txt'), 'utf8')).toBe('387');
        expect(fs.readFileSync(seed, 'utf8')).toBe('386');
    });

    it('copies legacy seen titles once and leaves later edits in place', () => {
        const seed = path.join(root, 'seenTitles.json');
        fs.writeFileSync(seed, JSON.stringify(['Oude kop']), 'utf8');
        const dataDir = path.join(root, 'data');
        const state = new EditionState(dataDir, path.join(root, 'missing-volume.txt'), seed);

        const dest = state.seenTitlesFile();

        expect(JSON.parse(fs.readFileSync(dest, 'utf8'))).toEqual(['Oude kop']);

        fs.writeFileSync(dest, JSON.stringify(['Nieuw']), 'utf8');

        expect(JSON.parse(fs.readFileSync(state.seenTitlesFile(), 'utf8'))).toEqual(['Nieuw']);
    });

    it('replaces a stored value without leaving a temporary file', () => {
        const dataDir = path.join(root, 'data');
        const state = new EditionState(dataDir, path.join(root, 'missing-volume.txt'));

        state.writeVolume(1);
        state.writeVolume(2);
        state.writeLastEdition('2026-12-04');

        expect(state.readVolume()).toBe(2);
        expect(fs.readdirSync(dataDir).sort()).toEqual(['last-edition.txt', 'volume.txt']);
    });

    it('stores and reads the frame state', () => {
        const state = new EditionState(path.join(root, 'data'), path.join(root, 'missing-volume.txt'));

        expect(state.readFrameState()).toEqual({});

        state.writeFrameState({ shownEdition: 'frontpage-2026-12-04.jpg', retry: { date: '2026-12-04', count: 1 } });

        expect(state.readFrameState()).toEqual({
            shownEdition: 'frontpage-2026-12-04.jpg',
            retry: { date: '2026-12-04', count: 1 },
        });
    });

    it('treats an unreadable frame state as empty', () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        const dataDir = path.join(root, 'data');
        fs.mkdirSync(dataDir, { recursive: true });
        fs.writeFileSync(path.join(dataDir, 'frame-state.json'), '{"lastPull": {', 'utf8');
        const state = new EditionState(dataDir, path.join(root, 'missing-volume.txt'));

        expect(state.readFrameState()).toEqual({});
        expect(warn).toHaveBeenCalledTimes(1);
        warn.mockRestore();
    });

    it('formats the edition date in the configured timezone', () => {
        expect(editionDate('Europe/Amsterdam', new Date('2026-12-03T23:30:00Z'))).toBe('2026-12-04');
    });
});
