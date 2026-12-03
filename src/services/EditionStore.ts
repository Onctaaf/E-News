import fs from 'fs';
import path from 'path';
import { strings } from '@src/resources/strings';

const EDITION_NAME = /^frontpage-(\d{4}-\d{2}-\d{2})(?:-(\d+))?\.jpg$/;
const EDITION_DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface StoredEdition {
    name: string;
    path: string;
    /** Edition date, `YYYY-MM-DD` in the edition time zone. */
    date: string;
    /** 1 for the first edition of a day, higher for forced re-runs. */
    sequence: number;
}

/**
 * The directory the frame downloads from. Every published edition gets a file name that
 * was never used before (`frontpage-2026-12-04.jpg`, then `frontpage-2026-12-04-2.jpg`
 * for a forced re-run), because the frame can keep showing a cached image when a name
 * is reused.
 */
export class EditionStore {
    constructor(
        private readonly dir: string,
        private readonly keep = 2,
    ) {}

    /** All stored editions, oldest first. */
    list(): StoredEdition[] {
        if (!fs.existsSync(this.dir)) {
            return [];
        }
        const editions: StoredEdition[] = [];
        for (const name of fs.readdirSync(this.dir)) {
            const match = EDITION_NAME.exec(name);
            if (match) {
                editions.push({
                    name,
                    path: path.join(this.dir, name),
                    date: match[1],
                    sequence: match[2] ? Number(match[2]) : 1,
                });
            }
        }
        return editions.sort((a, b) =>
            a.date === b.date ? a.sequence - b.sequence : a.date.localeCompare(b.date));
    }

    current(): StoredEdition | null {
        const editions = this.list();
        return editions.length > 0 ? editions[editions.length - 1] : null;
    }

    find(name: string): StoredEdition | null {
        return this.list().find(edition => edition.name === name) ?? null;
    }

    /** Copies a rendered JPEG into the store under a fresh name and removes older editions. */
    publish(sourcePath: string, date: string): StoredEdition {
        if (!EDITION_DATE.test(date)) {
            throw new Error(strings.editionDateInvalid(date));
        }
        if (!fs.existsSync(sourcePath) || fs.statSync(sourcePath).size === 0) {
            throw new Error(strings.editionSourceEmpty(sourcePath));
        }
        fs.mkdirSync(this.dir, { recursive: true });

        const sameDay = this.list().filter(edition => edition.date === date);
        const sequence = sameDay.length > 0 ? sameDay[sameDay.length - 1].sequence + 1 : 1;
        const name = sequence === 1 ? `frontpage-${date}.jpg` : `frontpage-${date}-${sequence}.jpg`;
        const target = path.join(this.dir, name);
        const temporary = path.join(this.dir, `.${name}.tmp`);

        // Copy under a temporary name first, so the frame never downloads a half-written file.
        fs.copyFileSync(sourcePath, temporary);
        fs.renameSync(temporary, target);
        this.prune();

        return { name, path: target, date, sequence };
    }

    private prune(): void {
        const editions = this.list();
        for (const edition of editions.slice(0, Math.max(0, editions.length - this.keep))) {
            fs.rmSync(edition.path, { force: true });
        }
        for (const name of fs.readdirSync(this.dir)) {
            if (name.startsWith('.frontpage-') && name.endsWith('.tmp')) {
                fs.rmSync(path.join(this.dir, name), { force: true });
            }
        }
    }
}
