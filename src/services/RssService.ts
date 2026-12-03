import Parser from 'rss-parser';
import { NewsItem } from '@models/NewsItem';
import { QrCodeGeneratorService } from '@services/QrCodeGeneratorService';
import { strings } from '@src/resources/strings';

export interface RssOptions {
    /** Per request. Only applies to the parser this service creates itself. */
    timeoutMs?: number;
    /** Extra attempts after the first one fails. */
    retries?: number;
    retryDelayMs?: number;
}

export class RssService {
    private qrCodeGenerator: QrCodeGeneratorService;
    private parser: Parser;
    private readonly retries: number;
    private readonly retryDelayMs: number;

    constructor(parser?: Parser, options: RssOptions = {}) {
        this.parser = parser || new Parser({ timeout: options.timeoutMs ?? 15000 });
        this.retries = options.retries ?? 2;
        this.retryDelayMs = options.retryDelayMs ?? 2000;
        this.qrCodeGenerator = new QrCodeGeneratorService();
    }

    async fetchLatestItems(url: string, category: string): Promise<NewsItem[]> {
        const feed: any = await this.fetchFeed(url, category);
        if (!feed || !feed.items) {
            throw new Error(strings.feedInvalid);
        }

        const items: NewsItem[] = [];
        for (const item of feed.items) {
            try {
                // A story without a headline or text would leave a hole in the page.
                if (!hasText(item?.title) || !hasText(item?.content)) {
                    throw new Error(strings.itemIncomplete);
                }
                const validLink = this.validateAndNormalizeUrl(item.link);
                const qrCode: string = await this.qrCodeGenerator.generateQrCode(validLink);
                items.push(new NewsItem(
                    item.title,
                    item.content,
                    category,
                    qrCode,
                    item.pubDate,
                    item.enclosure?.url || ''
                ));
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                console.warn(strings.itemSkipped(String(item?.link ?? ''), message));
            }
        }
        return items;
    }

    /** A feed that times out or errors is tried again before the category is given up. */
    private async fetchFeed(url: string, category: string): Promise<unknown> {
        for (let attempt = 1; ; attempt++) {
            try {
                return await this.parser.parseURL(url);
            } catch (error) {
                if (attempt > this.retries) {
                    throw error;
                }
                const message = error instanceof Error ? error.message : String(error);
                console.warn(strings.feedRetry(category, attempt, message));
                await new Promise(resolve => setTimeout(resolve, this.retryDelayMs));
            }
        }
    }

    private validateAndNormalizeUrl(link: string): string {
        let url: URL;
        try {
            url = new URL(link);
        } catch {
            try {
                url = new URL(`http://${link}`);
            } catch {
                throw new Error(strings.itemLinkInvalid(link));
            }
        }
        // Only web links make sense as a QR code; anything else is not from a news site.
        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
            throw new Error(strings.itemLinkInvalid(link));
        }
        return url.toString();
    }
}

function hasText(value: unknown): boolean {
    return typeof value === 'string' && value.trim().length > 0;
}
