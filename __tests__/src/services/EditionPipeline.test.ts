import fs from 'fs';
import os from 'os';
import path from 'path';
import { EditionPipeline } from '@services/EditionPipeline';
import { EditionState } from '@services/EditionState';
import { NewsItem } from '@models/NewsItem';
import { FrontPage } from '@models/FrontPage';
import { AdditionalData } from '@models/AdditionalData';
import { strings } from '@src/resources/strings';
import { AppConfig } from '@src/config';

describe('EditionPipeline', () => {
    let dataDir: string;
    let outputPath: string;
    let publisher: { publish: jest.Mock };
    let imageService: { renderHtmlToImage: jest.Mock };
    let rss: { fetchLatestItems: jest.Mock };
    let picker: { pickItems: jest.Mock; remember: jest.Mock };
    let htmlService: { generateNewHtml: jest.Mock };
    let state: EditionState;
    let pipeline: EditionPipeline;
    let frontPage: FrontPage;
    const now = () => new Date('2026-12-03T08:00:00Z');

    const feeds = [
        { url: 'https://feeds.example/politiek', category: 'Politiek' },
        { url: 'https://feeds.example/formule1', category: 'Formule 1' },
        { url: 'https://feeds.example/schaatsen', category: 'Schaatsen' },
        { url: 'https://feeds.example/algemeen', category: 'Algemeen' },
    ];

    beforeEach(() => {
        dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'enews-'));
        outputPath = path.join(dataDir, 'frontpage.jpg');
        fs.writeFileSync(path.join(dataDir, 'volume.txt'), '10', 'utf8');

        const story = new NewsItem('Hoofd', '<p>tekst</p>', 'Politiek', 'qr', 'date', 'image');
        const additional = { volume: 11, weather: null } as AdditionalData;
        frontPage = new FrontPage(story, [], additional);

        publisher = { publish: jest.fn().mockResolvedValue(undefined) };
        imageService = { renderHtmlToImage: jest.fn().mockResolvedValue(undefined) };
        rss = { fetchLatestItems: jest.fn().mockResolvedValue([story]) };
        picker = {
            pickItems: jest.fn().mockResolvedValue(frontPage),
            remember: jest.fn(),
        };
        htmlService = { generateNewHtml: jest.fn().mockReturnValue('<html></html>') };
        state = new EditionState(dataDir, path.join(dataDir, 'missing-seed.txt'));

        const config: AppConfig = {
            editionCron: '0 6 * * *',
            editionTz: 'Europe/Amsterdam',
            outputPath,
            editionsDir: path.join(dataDir, 'editions'),
            dataDir,
            seedVolumePath: path.join(dataDir, 'missing-seed.txt'),
            seedSeenTitlesPath: path.join(dataDir, 'missing-seen.json'),
            bloomin8Gallery: 'default',
            bloomin8ShowNow: true,
            frameServerPort: 8080,
            framePullTime: '06:00',
            playlistDir: dataDir,
            playlistPublishDir: dataDir,
            playlistUiPort: 8091,
            playlistDither: 'off',
            port: 3000,
            feeds,
        };

        pipeline = new EditionPipeline({
            rssService: rss as never,
            itemPicker: picker as never,
            htmlService: htmlService as never,
            imageService: imageService as never,
            publisher,
            state,
            config,
            now,
        });
    });

    afterEach(() => {
        fs.rmSync(dataDir, { recursive: true, force: true });
    });

    it('writes the image, publishes once, and increments volume after the image exists', async () => {
        const result = await pipeline.run();

        expect(result.status).toBe('created');
        expect(result.outputPath).toBe(outputPath);
        expect(imageService.renderHtmlToImage).toHaveBeenCalledWith('<html></html>', outputPath);
        expect(publisher.publish).toHaveBeenCalledTimes(1);
        expect(publisher.publish).toHaveBeenCalledWith({
            path: outputPath,
            width: 2160,
            height: 3060,
            contentType: 'image/jpeg',
            editionDate: '2026-12-03',
        });
        expect(state.readVolume()).toBe(11);
        expect(fs.readFileSync(path.join(dataDir, 'last-edition.txt'), 'utf8').trim()).toBe('2026-12-03');
        expect(picker.pickItems).toHaveBeenCalledWith(
            expect.any(Array),
            expect.any(Array),
            expect.any(Array),
            expect.any(Array),
            expect.objectContaining({ volume: 11, persist: false }),
        );
        expect(picker.remember).toHaveBeenCalledWith(frontPage.mainStory, frontPage.subStories);
    });

    it('does not publish or increment volume when no main story can be chosen', async () => {
        rss.fetchLatestItems.mockRejectedValue(new Error('network'));
        picker.pickItems.mockRejectedValue(new Error(strings.noMainStory));

        await expect(pipeline.run()).rejects.toThrow(strings.noMainStory);

        expect(picker.pickItems).toHaveBeenCalledWith([], [], [], [], expect.objectContaining({ persist: false }));
        expect(publisher.publish).not.toHaveBeenCalled();
        expect(imageService.renderHtmlToImage).not.toHaveBeenCalled();
        expect(picker.remember).not.toHaveBeenCalled();
        expect(state.readVolume()).toBe(10);
    });

    it('keeps the other feeds when one feed is down', async () => {
        const story = new NewsItem('ok', '<p>x</p>', 'Politiek', 'q', 'd', 'i');
        rss.fetchLatestItems.mockImplementation(async (url: string) => {
            if (String(url).includes('formule')) {
                throw new Error('down');
            }
            return [story];
        });

        await pipeline.run();

        expect(picker.pickItems).toHaveBeenCalledWith(
            [story],
            [],
            [story],
            [story],
            expect.objectContaining({ persist: false }),
        );
    });

    it('does not increment volume or publish when rendering fails', async () => {
        imageService.renderHtmlToImage.mockRejectedValue(new Error('render failed'));

        await expect(pipeline.run()).rejects.toThrow('render failed');

        expect(publisher.publish).not.toHaveBeenCalled();
        expect(picker.remember).not.toHaveBeenCalled();
        expect(state.readVolume()).toBe(10);
        expect(fs.existsSync(path.join(dataDir, 'last-edition.txt'))).toBe(false);
    });

    it('stores nothing when publishing fails, so the next run starts over', async () => {
        publisher.publish.mockRejectedValueOnce(new Error('disk full'));

        await expect(pipeline.run()).rejects.toThrow('disk full');

        expect(picker.remember).not.toHaveBeenCalled();
        expect(state.readVolume()).toBe(10);
        expect(fs.existsSync(path.join(dataDir, 'last-edition.txt'))).toBe(false);

        const retry = await pipeline.run();

        expect(retry.status).toBe('created');
        expect(publisher.publish).toHaveBeenCalledTimes(2);
        expect(state.readVolume()).toBe(11);
        expect(picker.remember).toHaveBeenCalledTimes(1);
    });

    it('publishes before it stores the volume and the day lock', async () => {
        publisher.publish.mockImplementation(async () => {
            expect(state.readVolume()).toBe(10);
            expect(state.readLastEdition()).toBeNull();
            expect(picker.remember).not.toHaveBeenCalled();
        });

        await pipeline.run();

        expect(publisher.publish).toHaveBeenCalledTimes(1);
        expect(state.readVolume()).toBe(11);
    });

    it('skips a second run on the same edition date unless forced', async () => {
        await pipeline.run();
        publisher.publish.mockClear();
        imageService.renderHtmlToImage.mockClear();

        const second = await pipeline.run();

        expect(second.status).toBe('skipped');
        expect(publisher.publish).not.toHaveBeenCalled();
        expect(imageService.renderHtmlToImage).not.toHaveBeenCalled();
        expect(state.readVolume()).toBe(11);

        const forced = await pipeline.run({ force: true });

        expect(forced.status).toBe('created');
        expect(publisher.publish).toHaveBeenCalledTimes(1);
        expect(state.readVolume()).toBe(12);
    });

    it('renders a trial without seen titles, volume, or the same-day lock', async () => {
        await pipeline.run();
        publisher.publish.mockClear();
        imageService.renderHtmlToImage.mockClear();
        picker.pickItems.mockClear();
        picker.remember.mockClear();

        const trial = await pipeline.run({ trial: true });

        expect(trial.status).toBe('created');
        expect(trial.outputPath).toBe(outputPath);
        expect(imageService.renderHtmlToImage).toHaveBeenCalledTimes(1);
        expect(publisher.publish).not.toHaveBeenCalled();
        expect(picker.remember).not.toHaveBeenCalled();
        expect(picker.pickItems).toHaveBeenCalledWith(
            expect.any(Array),
            expect.any(Array),
            expect.any(Array),
            expect.any(Array),
            expect.objectContaining({ ignoreSeen: true, persist: false, volume: 12 }),
        );
        expect(state.readVolume()).toBe(11);

        const again = await pipeline.run({ trial: true });

        expect(again.status).toBe('created');
        expect(imageService.renderHtmlToImage).toHaveBeenCalledTimes(2);
        expect(state.readVolume()).toBe(11);
    });

    it('returns html on a dry run without publishing or storing state', async () => {
        const result = await pipeline.run({ dryRun: true });

        expect(result.status).toBe('created');
        expect(result.html).toBe('<html></html>');
        expect(publisher.publish).not.toHaveBeenCalled();
        expect(imageService.renderHtmlToImage).not.toHaveBeenCalled();
        expect(picker.remember).not.toHaveBeenCalled();
        expect(state.readVolume()).toBe(10);
        expect(fs.existsSync(path.join(dataDir, 'last-edition.txt'))).toBe(false);
    });
});
