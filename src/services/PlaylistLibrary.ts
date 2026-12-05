import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { strings } from '@src/resources/strings';
import {
    clampCrop,
    DEFAULT_CROP,
    inspectPlaylistSource,
    PlaylistCrop,
    PlaylistImageError,
    preparePlaylistJpeg,
    renderPlaylistPreview,
} from '@services/PlaylistImage';

const READY_NAME = /^([a-f0-9]{16})\.jpg$/;
const PUBLISHED_NAME = /^playlist-(\d{4}-\d{2}-\d{2})(?:-(\d+))?\.jpg$/;
const ID_NAME = /^[a-f0-9]{16}$/;
/** An abandoned crop session is removed on the next visit. */
const DRAFT_TTL_MS = 12 * 60 * 60 * 1000;

export function isPlaylistId(id: string): boolean {
    return ID_NAME.test(id);
}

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
    /** Cover is 1. Higher means a tighter crop. */
    zoom: number;
    /** 0 keeps the left edge, 0.5 the centre, 1 the right edge. */
    focusX: number;
    /** False when the photo was stored before originals were kept. It cannot be recropped. */
    hasOriginal: boolean;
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
 * and copies one file when the photo slot is offered. Preparing happens here,
 * when a photo is saved. The original stays in `originals/` so the crop can be
 * moved later. `drafts/` holds an upload until that crop is saved or discarded.
 *
 * History length is the pool size minus one, so a photo is not repeated until
 * the others have been used. A pool of one repeats every day, with a new dated
 * file name so the frame repaints. A history entry whose file is gone is skipped.
 */
export class PlaylistLibrary {
    constructor(private readonly options: PlaylistLibraryOptions) {}

    /** Decodes, crops and stores one phone photo. The original file name is the label. */
    async add(bytes: Buffer, originalName: string, crop: PlaylistCrop = DEFAULT_CROP): Promise<{ id: string; label: string }> {
        const normalized = clampCrop(crop.zoom, crop.focusX);
        const jpeg = await preparePlaylistJpeg(bytes, this.options.dither, normalized);
        const saved = this.addPrepared(jpeg, originalName, normalized);
        fs.mkdirSync(path.dirname(this.originalPath(saved.id)), { recursive: true });
        writeAtomic(this.originalPath(saved.id), bytes);
        return saved;
    }

    /** Stores a JPEG that is already the size and encoding the frame expects. */
    addPrepared(jpeg: Buffer, originalName: string, crop: PlaylistCrop = DEFAULT_CROP): { id: string; label: string } {
        if (jpeg.length === 0) {
            throw new PlaylistImageError('empty');
        }
        const normalized = clampCrop(crop.zoom, crop.focusX);
        const id = crypto.randomBytes(8).toString('hex');
        const label = cleanLabel(originalName);
        const readyDir = this.readyDir();
        fs.mkdirSync(readyDir, { recursive: true });
        writeAtomic(path.join(readyDir, `${id}.jpg`), jpeg);
        this.writeMeta(id, { label, zoom: normalized.zoom, focusX: normalized.focusX });
        this.choose();
        return { id, label };
    }

    /**
     * Keeps an upload aside so the phone can frame it before it joins the pool.
     * The file is not offered to the frame until `commitDraft`.
     */
    async stage(bytes: Buffer, originalName: string): Promise<{ id: string; label: string; width: number; height: number }> {
        this.sweepDrafts();
        const size = await inspectPlaylistSource(bytes);
        const id = crypto.randomBytes(8).toString('hex');
        const label = cleanLabel(originalName);
        fs.mkdirSync(this.draftDir(), { recursive: true });
        writeAtomic(this.draftPath(id), bytes);
        writeAtomic(this.draftMetaPath(id), JSON.stringify({ label, created: Date.now() }));
        return { id, label, width: size.width, height: size.height };
    }

    /** Prepares a staged photo with the chosen crop and moves it into the pool. */
    async commitDraft(id: string, crop: PlaylistCrop): Promise<{ id: string; label: string } | null> {
        const draft = this.readDraft(id);
        if (!draft) {
            return null;
        }
        const saved = await this.add(draft.bytes, draft.label, crop);
        this.discardDraft(id);
        return saved;
    }

    discardDraft(id: string): boolean {
        if (!isPlaylistId(id)) {
            return false;
        }
        const file = this.draftPath(id);
        const existed = fs.existsSync(file);
        fs.rmSync(file, { force: true });
        fs.rmSync(this.draftMetaPath(id), { force: true });
        return existed;
    }

    /** Writes a new prepared JPEG from the stored original. Null when there is no original. */
    async recrop(id: string, crop: PlaylistCrop): Promise<{ id: string; label: string } | null> {
        if (!isPlaylistId(id) || !fs.existsSync(this.readyPath(id))) {
            return null;
        }
        const original = this.originalPath(id);
        if (!fs.existsSync(original)) {
            return null;
        }
        const normalized = clampCrop(crop.zoom, crop.focusX);
        const jpeg = await preparePlaylistJpeg(fs.readFileSync(original), this.options.dither, normalized);
        const label = this.readMeta(id).label;
        writeAtomic(this.readyPath(id), jpeg);
        this.writeMeta(id, { label, zoom: normalized.zoom, focusX: normalized.focusX });
        return { id, label };
    }

    async draftPreview(id: string): Promise<Buffer | null> {
        const draft = this.readDraft(id);
        if (!draft) {
            return null;
        }
        return renderPlaylistPreview(draft.bytes);
    }

    async photoPreview(id: string): Promise<Buffer | null> {
        if (!isPlaylistId(id) || !fs.existsSync(this.originalPath(id))) {
            return null;
        }
        return renderPlaylistPreview(fs.readFileSync(this.originalPath(id)));
    }

    remove(id: string): boolean {
        if (!isPlaylistId(id)) {
            return false;
        }
        const jpg = this.readyPath(id);
        const existed = fs.existsSync(jpg);
        fs.rmSync(jpg, { force: true });
        fs.rmSync(path.join(this.readyDir(), `${id}.json`), { force: true });
        fs.rmSync(this.originalPath(id), { force: true });
        const state = this.readState();
        if (state.nextId === id) {
            state.nextId = null;
            this.writeState(state);
        }
        return existed;
    }

    list(): PlaylistPhoto[] {
        this.sweepDrafts();
        const history = this.readState().history;
        return this.readyFiles().map(file => {
            const meta = this.readMeta(file.id);
            return {
                id: file.id,
                label: meta.label,
                lastShown: lastShown(history, file.id),
                zoom: meta.zoom,
                focusX: meta.focusX,
                hasOriginal: fs.existsSync(this.originalPath(file.id)),
            };
        });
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
        return { id: chosen.id, label: this.readMeta(chosen.id).label };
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
        if (!isPlaylistId(id)) {
            return null;
        }
        const full = this.readyPath(id);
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

    private readyPath(id: string): string {
        return path.join(this.readyDir(), `${id}.jpg`);
    }

    private originalPath(id: string): string {
        return path.join(this.options.poolDir, 'originals', id);
    }

    private draftDir(): string {
        return path.join(this.options.poolDir, 'drafts');
    }

    private draftPath(id: string): string {
        return path.join(this.draftDir(), id);
    }

    private draftMetaPath(id: string): string {
        return path.join(this.draftDir(), `${id}.json`);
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

    private readMeta(id: string): { label: string; zoom: number; focusX: number } {
        const fallback = { label: id, zoom: DEFAULT_CROP.zoom, focusX: DEFAULT_CROP.focusX };
        const file = path.join(this.readyDir(), `${id}.json`);
        if (!fs.existsSync(file)) {
            return fallback;
        }
        try {
            const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { label?: unknown; zoom?: unknown; focusX?: unknown };
            const crop = clampCrop(parsed.zoom, parsed.focusX);
            const label = typeof parsed.label === 'string' && parsed.label.length > 0 ? parsed.label : id;
            return { label, zoom: crop.zoom, focusX: crop.focusX };
        } catch {
            return fallback;
        }
    }

    private writeMeta(id: string, meta: { label: string; zoom: number; focusX: number }): void {
        writeAtomic(path.join(this.readyDir(), `${id}.json`), JSON.stringify(meta));
    }

    private readDraft(id: string): { label: string; bytes: Buffer } | null {
        if (!isPlaylistId(id) || !fs.existsSync(this.draftPath(id))) {
            return null;
        }
        const metaFile = this.draftMetaPath(id);
        let label = strings.playlistFallbackName;
        if (fs.existsSync(metaFile)) {
            try {
                const parsed = JSON.parse(fs.readFileSync(metaFile, 'utf8')) as { label?: unknown };
                if (typeof parsed.label === 'string' && parsed.label.length > 0) {
                    label = parsed.label;
                }
            } catch {
                label = strings.playlistFallbackName;
            }
        }
        return { label, bytes: fs.readFileSync(this.draftPath(id)) };
    }

    /** Drops crop sessions that were never saved. Called when the page is opened or a new one starts. */
    private sweepDrafts(): void {
        const dir = this.draftDir();
        if (!fs.existsSync(dir)) {
            return;
        }
        const cutoff = Date.now() - DRAFT_TTL_MS;
        for (const name of fs.readdirSync(dir)) {
            if (!name.endsWith('.json')) {
                continue;
            }
            const id = name.slice(0, -'.json'.length);
            if (!isPlaylistId(id)) {
                continue;
            }
            const full = path.join(dir, name);
            let created = fs.statSync(full).mtimeMs;
            try {
                const parsed = JSON.parse(fs.readFileSync(full, 'utf8')) as { created?: unknown };
                if (typeof parsed.created === 'number') {
                    created = parsed.created;
                }
            } catch {
                created = fs.statSync(full).mtimeMs;
            }
            if (created < cutoff) {
                this.discardDraft(id);
            }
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
    return base.slice(0, 120) || strings.playlistFallbackName;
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
