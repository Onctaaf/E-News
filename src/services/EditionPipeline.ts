import fs from 'fs';
import path from 'path';
import { AppConfig } from '@src/config';
import { strings } from '@src/resources/strings';
import { RssService } from '@services/RssService';
import { ItemPicker } from '@services/ItemPicker';
import { HtmlService } from '@services/HtmlService';
import { ImageService, DISPLAY_HEIGHT, DISPLAY_WIDTH } from '@services/ImageService';
import { DisplayPublisher } from '@services/DisplayPublisher';
import { EditionState, editionDate } from '@services/EditionState';
import { NewsItem } from '@models/NewsItem';

export interface EditionResult {
    status: 'created' | 'skipped';
    outputPath?: string;
    html?: string;
}

export interface EditionRunOptions {
    dryRun?: boolean;
    force?: boolean;
    trial?: boolean;
}

export interface EditionDependencies {
    rssService: RssService;
    itemPicker: ItemPicker;
    htmlService: HtmlService;
    imageService: ImageService;
    publisher: DisplayPublisher;
    state: EditionState;
    config: AppConfig;
    now?: () => Date;
}

export class EditionPipeline {
    constructor(private readonly deps: EditionDependencies) {}

    async run(options: EditionRunOptions = {}): Promise<EditionResult> {
        const dryRun = options.dryRun === true;
        const force = options.force === true;
        const trial = options.trial === true;
        const today = editionDate(this.deps.config.editionTz, this.currentTime());

        if (!dryRun && !force && !trial && this.deps.state.readLastEdition() === today) {
            console.log(strings.editionSkipped);
            return { status: 'skipped' };
        }

        const byCategory = new Map<string, NewsItem[]>();
        await Promise.all(this.deps.config.feeds.map(async (feed) => {
            byCategory.set(feed.category, await this.fetchCategory(feed.url, feed.category));
        }));

        const nextVolume = this.deps.state.readVolume() + 1;
        const frontPage = await this.deps.itemPicker.pickItems(
            byCategory.get('Politiek') ?? [],
            byCategory.get('Formule 1') ?? [],
            byCategory.get('Schaatsen') ?? [],
            byCategory.get('Algemeen') ?? [],
            { volume: nextVolume, persist: false, ignoreSeen: trial },
        );
        const html = this.deps.htmlService.generateNewHtml(frontPage);

        if (dryRun) {
            return { status: 'created', html };
        }

        fs.mkdirSync(path.dirname(this.deps.config.outputPath), { recursive: true });
        await this.deps.imageService.renderHtmlToImage(html, this.deps.config.outputPath);

        if (trial) {
            console.log(strings.trialReady(this.deps.config.outputPath));
            return { status: 'created', outputPath: this.deps.config.outputPath, html };
        }

        // Publish before storing anything. If publishing fails, the next run starts over
        // instead of believing today's edition is already out.
        await this.deps.publisher.publish({
            path: this.deps.config.outputPath,
            width: DISPLAY_WIDTH,
            height: DISPLAY_HEIGHT,
            contentType: 'image/jpeg',
            editionDate: today,
        });

        this.deps.state.writeVolume(nextVolume);
        this.deps.state.writeLastEdition(today);
        this.deps.itemPicker.remember(frontPage.mainStory, frontPage.subStories);

        console.log(strings.editionReady);
        return { status: 'created', outputPath: this.deps.config.outputPath, html };
    }

    private currentTime(): Date {
        return this.deps.now ? this.deps.now() : new Date();
    }

    private async fetchCategory(url: string, category: string): Promise<NewsItem[]> {
        try {
            return await this.deps.rssService.fetchLatestItems(url, category);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            console.warn(strings.feedFailed(category, message));
            return [];
        }
    }
}
