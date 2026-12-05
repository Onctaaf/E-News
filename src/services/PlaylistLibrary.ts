import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { strings } from '@src/resources/strings';
import { PlaylistImageError, preparePlaylistJpeg } from '@services/PlaylistImage';

const READY_NAME = /^([a-f0-9]{16})\.jpg$/;
const PUBLISHED_NAME = /^playlist-(\d{4}-\d{2}-\d{2})(?:-(\d+))?\.jpg$/;

export interface PlaylistHistoryEntry {
    id: string;
    /** Edition date, `YYYY-MM-DD` in the edition time zone. */
    date: string;
    /** File name under the publish directory, a new one on every offer. */
    file: string;
}

interface PlaylistStateFile {
    history: PlaylistHistoryEntry[];
    /** Chosen for the next photo slot so the phone page and the pull agree. */
    nextId: string | null;
}

export interface PlaylistPhoto {
    id: string;
    label: string;
    /** Last day this photo was offered, or null when it never has been. */
    lastShown: string | null;
}

export interface PlaylistOffer {
    id: string;
    name: string;
    path: string;
}

export interface PlaylistLibraryOptions {
    /** Pool root. Prepared files are written to `ready/` inside it. */
    poolDir: string;
    /** `output/playlist`, the files `/frame/:name` is allowed to serve. */
    publishDir: string;
    /** `data/playlist-state.json`. */
    stateFile: string;
    dither: string;
}

/**
 * Photos the frame shows in the afternoon. The pull service only reads `ready/`
 * and copies one file when the photo slot is offered; preparing happens here,
 * at upload time.
 *
 * History length is the pool size minus one, so a photo is not repeated until
 * the others have been used. A pool of one repeats every day, with a new dated
 * file name so the frame repaints. A history entry whose file is gone is skipped.
 */
export class PlaylistLibrary {
    constructor(private readonly options: PlaylistLibraryOptions) {}

    /** Decodes, crops and stores one phone photo. The original file name is the label. */
    async add(bytes: Buffer, originalName: string): Promise<{ id: string; label: string }> {
        const jpeg = await preparePlaylistJpeg(bytes, this.options.dither);
        return this.addPrepared(jpeg, originalName);
    }

    /** Stores a JPEG that is already the size and encoding the frame expects. */
    addPrepared(jpeg: Buffer, originalName: string): { id: string; label: string } {
        if (jpeg.length === 0) {
            throw new PlaylistImageError('empty');
        }
        const id = crypto.randomBytes(8).toString('hex');
        const label = cleanLabel(originalName);
        const readyDir = this.readyDir();
        fs.mkdirSync(readyDir, { recursive: true });
        writeAtomic(path.join(readyDir, `${id}.jpg`), jpeg);
        writeAtomic(path.join(readyDir, `${id}.json`), JSON.stringify({ label }));
        this.choose();
        return { id, label };
    }

    remove(id: string): boolean {
        if (!READY_NAME.test(`${id}.jpg`)) {
            return false;
        }
        const jpg = path.join(this.readyDir(), `${id}.jpg`);
        const existed = fs.existsSync(jpg);
        fs.rmSync(jpg, { force: true });
        fs.rmSync(path.join(this.readyDir(), `${id}.json`), { force: true });
        const state = this.readState();
        if (state.nextId === id) {
            state.nextId = null;
            this.writeState(state);
        }
        return existed;
    }

    list(): PlaylistPhoto[] {
        const history = this.readState().history;
        return this.readyFiles().map(file => ({
            id: file.id,
            label: this.labelOf(file.id),
            lastShown: lastShown(history, file.id),
        }));
    }

    isEmpty(): boolean {
        return this.readyFiles().length === 0;
    }

    /** The photo the next slot will use, chosen once and then kept. */
    ensureNext(): { id: string; label: string } | null {
        const chosen = this.choose();
        if (!chosen) {
            return null;
        }
        return { id: chosen.id, label: this.labelOf(chosen.id) };
    }

    /**
     * Copies the chosen prepared file to a new dated name and records the pick.
     * Null when the pool is empty. The caller still answers the pull.
     */
    offer(date: string): PlaylistOffer | null {
        const chosen = this.choose();
        if (!chosen) {
            return null;
        }
        const name = this.nextPublishName(date);
        const target = path.join(this.options.publishDir, name);
        fs.mkdirSync(this.options.publishDir, { recursive: true });
        const temporary = path.join(this.options.publishDir, `.${name}.tmp`);
        fs.copyFileSync(chosen.path, temporary);
        fs.renameSync(temporary, target);

        const state = this.readState();
        state.history.push({ id: chosen.id, date, file: name });
        state.nextId = null;
        this.writeState(state);
        return { id: chosen.id, name, path: target };
    }

    /** The offered playlist file, and nothing else in that directory. */
    published(name: string): { name: string; path: string } | null {
        if (!PUBLISHED_NAME.test(name)) {
            return null;
        }
        const full = path.join(this.options.publishDir, name);
        if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
            return null;
        }
        return { name, path: full };
    }

    readyFile(id: string): string | null {
        if (!READY_NAME.test(`${id}.jpg`)) {
            return null;
        }
        const full = path.join(this.readyDir(), `${id}.jpg`);
        return fs.existsSync(full) ? full : null;
    }

    /** Most recent pick, including one whose file was removed afterwards. */
    lastId(): string | null {
        const history = this.readState().history;
        return history.length > 0 ? history[history.length - 1].id : null;
    }

    private choose(): { id: string; path: string } | null {
        const ready = this.readyFiles();
        const state = this.readState();
        if (ready.length === 0) {
            if (state.nextId) {
                state.nextId = null;
                this.writeState(state);
            }
            return null;
        }
        const candidates = playlistCandidates(ready.map(file => file.id), state.history);
        const id = state.nextId && candidates.includes(state.nextId)
            ? state.nextId
            : candidates[crypto.randomInt(candidates.length)];
        if (state.nextId !== id) {
            state.nextId = id;
            this.writeState(state);
        }
        return ready.find(file => file.id === id) ?? null;
    }

    private nextPublishName(date: string): string {
        const names = fs.existsSync(this.options.publishDir) ? fs.readdirSync(this.options.publishDir) : [];
        let highest = 0;
        let any = false;
        for (const name of names) {
            const match = PUBLISHED_NAME.exec(name);
            if (!match || match[1] !== date) {
                continue;
            }
            any = true;
            const sequence = match[2] ? Number(match[2]) : 1;
            if (sequence > highest) {
                highest = sequence;
            }
        }
        const sequence = any ? highest + 1 : 1;
        return sequence === 1 ? `playlist-${date}.jpg` : `playlist-${date}-${sequence}.jpg`;
    }

    private readyDir(): string {
        return path.join(this.options.poolDir, 'ready');
    }

    private readyFiles(): { id: string; path: string }[] {
        const dir = this.readyDir();
        if (!fs.existsSync(dir)) {
            return [];
        }
        const files: { id: string; path: string }[] = [];
        for (const name of fs.readdirSync(dir)) {
            const match = READY_NAME.exec(name);
            if (match) {
                files.push({ id: match[1], path: path.join(dir, name) });
            }
        }
        return files.sort((a, b) => a.id.localeCompare(b.id));
    }

    private labelOf(id: string): string {
        const file = path.join(this.readyDir(), `${id}.json`);
        if (!fs.existsSync(file)) {
            return id;
        }
        try {
            const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { label?: unknown };
            return typeof parsed.label === 'string' && parsed.label.length > 0 ? parsed.label : id;
        } catch {
            return id;
        }
    }

    private readState(): PlaylistStateFile {
        const file = this.options.stateFile;
        if (!fs.existsSync(file)) {
            return { history: [], nextId: null };
        }
        try {
            const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
            const state = parseState(parsed);
            if (!state) {
                throw new Error('not a playlist history');
            }
            return state;
        } catch {
            const backup = `${file}.corrupt-${Date.now()}`;
            fs.renameSync(file, backup);
            console.warn(strings.playlistStateCorrupt(file, backup));
            return { history: [], nextId: null };
        }
    }

    private writeState(state: PlaylistStateFile): void {
        writeAtomic(this.options.stateFile, JSON.stringify(state, null, 2));
    }
}

/**
 * Ready ids that may be shown next. Recent history blocks repeats until every
 * other photo has been used. `slice` of a zero window would keep the whole
 * list, so a pool of one is handled on its own and repeats every day.
 * Ids in the history whose files are gone are not counted.
 */
export function playlistCandidates(readyIds: readonly string[], history: readonly { id: string }[]): string[] {
    if (readyIds.length === 0) {
        return [];
    }
    const live = new Set(readyIds);
    const kept = history.filter(entry => live.has(entry.id));
    const window = readyIds.length - 1;
    const recent = window === 0 ? [] : kept.slice(-window);
    const blocked = new Set(recent.map(entry => entry.id));
    const candidates = readyIds.filter(id => !blocked.has(id));
    return candidates.length > 0 ? candidates : [...readyIds];
}

function lastShown(history: readonly PlaylistHistoryEntry[], id: string): string | null {
    for (let index = history.length - 1; index >= 0; index--) {
        if (history[index].id === id) {
            return history[index].date;
        }
    }
    return null;
}

function cleanLabel(original: string): string {
    const base = path.basename(original.replace(/\\/g, '/')).replace(/[\u0000-\u001f]/g, '').trim();
    return base.slice(0, 120) || 'foto';
}

function parseState(parsed: unknown): PlaylistStateFile | null {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return null;
    }
    const record = parsed as { history?: unknown; nextId?: unknown };
    if (!Array.isArray(record.history)) {
        return null;
    }
    if (record.nextId !== undefined && record.nextId !== null && typeof record.nextId !== 'string') {
        return null;
    }
    const history: PlaylistHistoryEntry[] = [];
    for (const entry of record.history) {
        if (!entry || typeof entry !== 'object') {
            return null;
        }
        const item = entry as { id?: unknown; date?: unknown; file?: unknown };
        if (typeof item.id !== 'string' || typeof item.date !== 'string' || typeof item.file !== 'string') {
            return null;
        }
        history.push({ id: item.id, date: item.date, file: item.file });
    }
    return { history, nextId: typeof record.nextId === 'string' ? record.nextId : null };
}

function writeAtomic(file: string, contents: Buffer | string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.tmp`;
    fs.writeFileSync(temporary, contents);
    fs.renameSync(temporary, file);
}
