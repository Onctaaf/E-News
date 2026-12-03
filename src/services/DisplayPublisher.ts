import fs from 'fs';
import { strings } from '@src/resources/strings';
import { Bloomin8Client } from '@services/Bloomin8Client';
import { EditionStore } from '@services/EditionStore';

export interface EditionImage {
    path: string;
    width: number;
    height: number;
    contentType: 'image/jpeg';
    /** `YYYY-MM-DD` in the edition time zone. */
    editionDate: string;
}

export interface DisplayPublisher {
    publish(image: EditionImage): Promise<void>;
}

/**
 * Pull mode, the default. Puts the rendered JPEG where the frame server hands it out.
 * The frame collects it on its own schedule, so nothing here talks to the frame.
 */
export class EditionStorePublisher implements DisplayPublisher {
    constructor(private readonly store: EditionStore) {}

    async publish(image: EditionImage): Promise<void> {
        const edition = this.store.publish(image.path, image.editionDate);
        console.log(strings.editionPublished(edition.name));
    }
}

export interface Bloomin8UploadSettings {
    gallery: string;
    showNow: boolean;
    now?: () => Date;
}

/**
 * Push mode, used by `npm run frame -- push`. Uploads straight to the frame, which only
 * works while the frame is awake.
 */
export class Bloomin8UploadPublisher implements DisplayPublisher {
    constructor(
        private readonly client: Bloomin8Client,
        private readonly settings: Bloomin8UploadSettings,
    ) {}

    async publish(image: EditionImage): Promise<void> {
        const bytes = fs.readFileSync(image.path);
        if (bytes.length === 0) {
            throw new Error(strings.editionSourceEmpty(image.path));
        }
        // A name the frame has not seen before: it can show a cached image for a reused one.
        const now = this.settings.now ? this.settings.now() : new Date();
        const stamp = now.toISOString().slice(11, 19).replace(/:/g, '');
        const filename = `frontpage-${image.editionDate}-${stamp}.jpg`;

        const result = await this.client.upload(bytes, {
            filename,
            gallery: this.settings.gallery,
            showNow: this.settings.showNow,
        });
        console.log(result.confirmed
            ? strings.frameUploadDone(filename, this.settings.gallery)
            : strings.frameUploadUnconfirmed(filename, result.body));
    }
}
