import fs from 'fs';
import os from 'os';
import path from 'path';
import { Bloomin8UploadPublisher, EditionImage, EditionStorePublisher } from '@services/DisplayPublisher';
import { EditionStore } from '@services/EditionStore';
import { Bloomin8Client } from '@services/Bloomin8Client';

describe('DisplayPublisher', () => {
    let root: string;
    let image: EditionImage;

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'enews-publish-'));
        const file = path.join(root, 'frontpage.jpg');
        fs.writeFileSync(file, 'jpeg bytes');
        image = {
            path: file,
            width: 2160,
            height: 3060,
            contentType: 'image/jpeg',
            editionDate: '2026-12-04',
        };
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        fs.rmSync(root, { recursive: true, force: true });
    });

    describe('EditionStorePublisher', () => {
        it('puts the edition where the frame server finds it', async () => {
            const store = new EditionStore(path.join(root, 'editions'));

            await new EditionStorePublisher(store).publish(image);

            expect(store.current()?.name).toBe('frontpage-2026-12-04.jpg');
        });

        it('fails when the rendered image is missing', async () => {
            const store = new EditionStore(path.join(root, 'editions'));
            fs.rmSync(image.path);

            await expect(new EditionStorePublisher(store).publish(image)).rejects.toThrow();
            expect(store.current()).toBeNull();
        });
    });

    describe('Bloomin8UploadPublisher', () => {
        it('uploads under a name that includes the time, so the frame does not show a cached image', async () => {
            const upload = jest.fn().mockResolvedValue({ confirmed: true, body: '{"status":100}' });
            const client = { upload } as unknown as Bloomin8Client;
            const publisher = new Bloomin8UploadPublisher(client, {
                gallery: 'default',
                showNow: true,
                now: () => new Date('2026-12-04T07:08:09Z'),
            });

            await publisher.publish(image);

            expect(upload).toHaveBeenCalledTimes(1);
            const [bytes, options] = upload.mock.calls[0];
            expect(Buffer.from(bytes).toString()).toBe('jpeg bytes');
            expect(options).toEqual({
                filename: 'frontpage-2026-12-04-070809.jpg',
                gallery: 'default',
                showNow: true,
            });
        });

        it('passes on a failed upload', async () => {
            const client = {
                upload: jest.fn().mockRejectedValue(new Error('asleep')),
            } as unknown as Bloomin8Client;
            const publisher = new Bloomin8UploadPublisher(client, { gallery: 'default', showNow: true });

            await expect(publisher.publish(image)).rejects.toThrow('asleep');
        });
    });
});
