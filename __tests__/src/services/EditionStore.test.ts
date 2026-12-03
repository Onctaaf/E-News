import fs from 'fs';
import os from 'os';
import path from 'path';
import { EditionStore } from '@services/EditionStore';

describe('EditionStore', () => {
    let root: string;
    let dir: string;
    let source: string;
    let store: EditionStore;

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'enews-store-'));
        dir = path.join(root, 'editions');
        source = path.join(root, 'frontpage.jpg');
        fs.writeFileSync(source, 'jpeg bytes');
        store = new EditionStore(dir);
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    it('has no current edition before anything is published', () => {
        expect(store.current()).toBeNull();
        expect(store.list()).toEqual([]);
    });

    it('copies the image under a dated name', () => {
        const edition = store.publish(source, '2026-12-04');

        expect(edition.name).toBe('frontpage-2026-12-04.jpg');
        expect(fs.readFileSync(edition.path, 'utf8')).toBe('jpeg bytes');
        expect(store.current()).toEqual(edition);
    });

    it('never reuses a name for a second edition on the same day', () => {
        store.publish(source, '2026-12-04');
        fs.writeFileSync(source, 'forced rerun');

        const second = store.publish(source, '2026-12-04');

        expect(second.name).toBe('frontpage-2026-12-04-2.jpg');
        expect(store.current()?.name).toBe('frontpage-2026-12-04-2.jpg');
        expect(fs.readFileSync(second.path, 'utf8')).toBe('forced rerun');
    });

    it('keeps the two newest editions and leaves no temporary files', () => {
        store.publish(source, '2026-12-02');
        store.publish(source, '2026-12-03');
        store.publish(source, '2026-12-04');

        expect(fs.readdirSync(dir).sort()).toEqual([
            'frontpage-2026-12-03.jpg',
            'frontpage-2026-12-04.jpg',
        ]);
    });

    it('ignores files that are not editions', () => {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
        fs.writeFileSync(path.join(dir, 'frontpage-latest.jpg'), 'x');

        expect(store.current()).toBeNull();
        expect(store.find('notes.txt')).toBeNull();
    });

    it('refuses a missing or empty image and leaves the store unchanged', () => {
        store.publish(source, '2026-12-03');
        fs.writeFileSync(source, '');

        expect(() => store.publish(source, '2026-12-04')).toThrow();
        expect(() => store.publish(path.join(root, 'missing.jpg'), '2026-12-04')).toThrow();
        expect(store.current()?.name).toBe('frontpage-2026-12-03.jpg');
    });

    it('refuses a date that could escape the directory', () => {
        expect(() => store.publish(source, '../2026-12-04')).toThrow();
    });
});
