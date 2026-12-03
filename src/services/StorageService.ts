// src/services/StorageService.ts
import * as fs from 'fs';
import * as path from 'path';
import { strings } from '@src/resources/strings';

export class StorageService {
    private filePath: string;

    constructor(fileName: string) {
        this.filePath = path.resolve(__dirname, fileName);
    }

    /**
     * A file cut short by a power loss must not stop every later edition. An unreadable
     * file is set aside for inspection and the list starts empty, at the cost of a
     * headline possibly appearing twice.
     */
    readSeenTitles(): string[] {
        if (!fs.existsSync(this.filePath)) {
            return [];
        }
        const data = fs.readFileSync(this.filePath, 'utf-8');
        if (!data) {
            return [];
        }
        try {
            const parsed = JSON.parse(data);
            if (!Array.isArray(parsed)) {
                throw new Error('not a list');
            }
            return parsed.filter((title): title is string => typeof title === 'string');
        } catch {
            const backup = `${this.filePath}.corrupt-${Date.now()}`;
            fs.renameSync(this.filePath, backup);
            console.warn(strings.seenTitlesCorrupt(this.filePath, backup));
            return [];
        }
    }

    writeSeenTitles(titles: string[]): void {
        // Write next to the file and rename over it: the file is always complete.
        const temporary = `${this.filePath}.tmp`;
        fs.writeFileSync(temporary, JSON.stringify(titles, null, 2), 'utf-8');
        fs.renameSync(temporary, this.filePath);
    }
}
