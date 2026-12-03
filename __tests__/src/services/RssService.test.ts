// __tests__/src/services/RssService.test.ts
import { RssService } from '@services/RssService';
import { NewsItem } from '@models/NewsItem';
import Parser from 'rss-parser';

jest.mock('rss-parser');

describe('RssService', () => {
    let rssService: RssService;
    let parserMock: any;

    const exampleUrl = 'https://example.com/rss';

    beforeEach(() => {
        parserMock = {
            parseURL: jest.fn()
        };
        rssService = new RssService(parserMock, { retryDelayMs: 0 });
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        jest.clearAllMocks();
    });

    it('fetches latest items successfully', async () => {
        const feed = {
            items: [
                {
                    title: 'Title 1',
                    content: 'Content 1',
                    category: 'Category 1',
                    link: 'link1.com',
                    pubDate: 'Date 1',
                    enclosure: { url: 'URL 1' }
                }
            ]
        };
        parserMock.parseURL.mockResolvedValue(feed);

        const result = await rssService.fetchLatestItems(exampleUrl, 'Category 1');

        expect(result).toEqual([
            expect.objectContaining({
                title: 'Title 1',
                content: 'Content 1',
                category: 'Category 1',
                pubDate: 'Date 1',
                image: 'URL 1'
            })
        ]);
        expect(parserMock.parseURL).toHaveBeenCalledWith(exampleUrl);
    });

    it('handles error when fetching RSS feed', async () => {
        parserMock.parseURL.mockRejectedValue(new Error('Failed to fetch RSS feed'));

        await expect(rssService.fetchLatestItems(exampleUrl, 'Category 1')).rejects.toThrow('Failed to fetch RSS feed');
        // The first attempt and two retries.
        expect(parserMock.parseURL).toHaveBeenCalledTimes(3);
    });

    it('recovers when a retry succeeds', async () => {
        parserMock.parseURL
            .mockRejectedValueOnce(new Error('Request timed out after 15000ms'))
            .mockResolvedValue({
                items: [{ title: 'Later', content: 'Content', link: 'https://example.com/later' }],
            });

        const result = await rssService.fetchLatestItems(exampleUrl, 'Politiek');

        expect(result.map(item => item.title)).toEqual(['Later']);
        expect(parserMock.parseURL).toHaveBeenCalledTimes(2);
    });

    it('skips items without a title or content', async () => {
        parserMock.parseURL.mockResolvedValue({
            items: [
                { title: '', content: 'Content', link: 'https://example.com/a' },
                { title: 'No content', link: 'https://example.com/b' },
                { title: 'Blank content', content: '   ', link: 'https://example.com/c' },
                { title: 'Complete', content: 'Content', link: 'https://example.com/d' },
            ],
        });

        const result = await rssService.fetchLatestItems(exampleUrl, 'Politiek');

        expect(result.map(item => item.title)).toEqual(['Complete']);
    });

    it('skips items whose link is not a web address', async () => {
        parserMock.parseURL.mockResolvedValue({
            items: [
                { title: 'Script', content: 'Content', link: 'javascript:"><img src=x>' },
                { title: 'Web', content: 'Content', link: 'https://example.com/web' },
            ],
        });

        const result = await rssService.fetchLatestItems(exampleUrl, 'Politiek');

        expect(result.map(item => item.title)).toEqual(['Web']);
    });

    it('skips an item that cannot be turned into a story', async () => {
        parserMock.parseURL.mockResolvedValue({
            items: [
                {
                    title: 'Broken',
                    content: 'no link',
                    link: '',
                    pubDate: 'Date 1',
                    enclosure: { url: '' },
                },
                {
                    title: 'Good',
                    content: 'Content',
                    link: 'https://example.com/good',
                    pubDate: 'Date 2',
                    enclosure: { url: 'https://example.com/image.jpg' },
                },
            ],
        });

        const result = await rssService.fetchLatestItems(exampleUrl, 'Politiek');

        expect(result.map(item => item.title)).toEqual(['Good']);
        expect(result[0].image).toBe('https://example.com/image.jpg');
    });

    it('throws error for invalid feed format', async () => {
        parserMock.parseURL.mockResolvedValue({});

        await expect(rssService.fetchLatestItems(exampleUrl, 'Category 2')).rejects.toThrow('Invalid feed format');
    });
});