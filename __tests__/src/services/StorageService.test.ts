// __tests__/src/services/StorageService.test.ts
import fs from 'fs';
import os from 'os';
import path from 'path';
import { StorageService } from '@services/StorageService';

describe('StorageService', () => {
    let dir: string;
    let filePath: string;
    let storageService: StorageService;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'enews-storage-'));
        filePath = path.join(dir, 'seenTitles.json');
        storageService = new StorageService(filePath);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('reads seen titles successfully', () => {
        fs.writeFileSync(filePath, JSON.stringify(['Title 1', 'Title 2']), 'utf-8');

        expect(storageService.readSeenTitles()).toEqual(['Title 1', 'Title 2']);
    });

    it('returns empty array if file does not exist', () => {
        expect(storageService.readSeenTitles()).toEqual([]);
    });

    it('returns empty array if file is empty', () => {
        fs.writeFileSync(filePath, '', 'utf-8');

        expect(storageService.readSeenTitles()).toEqual([]);
        expect(fs.existsSync(filePath)).toBe(true);
    });

    it('writes seen titles and leaves no temporary file', () => {
        storageService.writeSeenTitles(['Title 1', 'Title 2']);

        expect(JSON.parse(fs.readFileSync(filePath, 'utf-8'))).toEqual(['Title 1', 'Title 2']);
        expect(fs.readdirSync(dir)).toEqual(['seenTitles.json']);
    });

    it('replaces an existing file', () => {
        storageService.writeSeenTitles(['Oud']);
        storageService.writeSeenTitles(['Oud', 'Nieuw']);

        expect(storageService.readSeenTitles()).toEqual(['Oud', 'Nieuw']);
    });

    it('sets a file cut short by a power loss aside and starts empty', () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        fs.writeFileSync(filePath, '["Title 1", "Tit', 'utf-8');

        expect(storageService.readSeenTitles()).toEqual([]);

        const files = fs.readdirSync(dir);
        expect(files).toHaveLength(1);
        expect(files[0]).toMatch(/^seenTitles\.json\.corrupt-\d+$/);
        expect(fs.readFileSync(path.join(dir, files[0]), 'utf-8')).toBe('["Title 1", "Tit');
        expect(warn).toHaveBeenCalledTimes(1);

        storageService.writeSeenTitles(['Nieuw']);
        expect(storageService.readSeenTitles()).toEqual(['Nieuw']);
    });

    it('treats JSON that is not a list as corrupt and drops entries that are not text', () => {
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        fs.writeFileSync(filePath, '{"titles":[]}', 'utf-8');
        expect(storageService.readSeenTitles()).toEqual([]);

        fs.writeFileSync(filePath, '["Goed", 3, null, "Ook goed"]', 'utf-8');
        expect(storageService.readSeenTitles()).toEqual(['Goed', 'Ook goed']);
    });
});
