import fs from 'fs';
import path from 'path';
import { FrameState } from '@models/FrameState';
import { strings } from '@src/resources/strings';

const FRAME_STATE_FILE = 'frame-state.json';

export function editionDate(timeZone: string, now: Date): string {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(now);
}

export class EditionState {
    constructor(
        private readonly dataDir: string,
        private readonly seedVolumePath: string,
        private readonly seedSeenTitlesPath?: string,
    ) {}

    readVolume(): number {
        const volumeFile = this.volumeFile();
        if (fs.existsSync(volumeFile)) {
            return this.parseVolume(fs.readFileSync(volumeFile, 'utf8'));
        }
        if (fs.existsSync(this.seedVolumePath)) {
            return this.parseVolume(fs.readFileSync(this.seedVolumePath, 'utf8'));
        }
        return 0;
    }

    writeVolume(volume: number): void {
        this.writeText('volume.txt', String(volume));
    }

    readLastEdition(): string | null {
        const file = path.join(this.dataDir, 'last-edition.txt');
        if (!fs.existsSync(file)) {
            return null;
        }
        const value = fs.readFileSync(file, 'utf8').trim();
        return value || null;
    }

    writeLastEdition(date: string): void {
        this.writeText('last-edition.txt', date);
    }

    seenTitlesFile(): string {
        const dest = path.join(this.dataDir, 'seenTitles.json');
        if (!fs.existsSync(dest) && this.seedSeenTitlesPath && fs.existsSync(this.seedSeenTitlesPath)) {
            this.ensureDir();
            fs.copyFileSync(this.seedSeenTitlesPath, dest);
        }
        return dest;
    }

    /** What the pull server knows about the frame. An unreadable file counts as empty. */
    readFrameState(): FrameState {
        const file = path.join(this.dataDir, FRAME_STATE_FILE);
        if (!fs.existsSync(file)) {
            return {};
        }
        try {
            const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
            if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
                throw new Error('not an object');
            }
            return parsed as FrameState;
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            console.warn(strings.stateFileUnreadable(file, message));
            return {};
        }
    }

    writeFrameState(state: FrameState): void {
        this.writeText(FRAME_STATE_FILE, JSON.stringify(state, null, 2));
    }

    private volumeFile(): string {
        return path.join(this.dataDir, 'volume.txt');
    }

    private parseVolume(raw: string): number {
        return parseInt(raw, 10) || 0;
    }

    private ensureDir(): void {
        fs.mkdirSync(this.dataDir, { recursive: true });
    }

    private writeText(fileName: string, contents: string): void {
        this.ensureDir();
        const file = path.join(this.dataDir, fileName);
        const temporary = `${file}.tmp`;
        fs.writeFileSync(temporary, contents, 'utf8');
        // rename replaces the old file in one step, so a crash never leaves the file missing
        fs.renameSync(temporary, file);
    }
}
