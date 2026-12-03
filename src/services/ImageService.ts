import dns from 'dns';
import puppeteer, { HTTPRequest } from 'puppeteer';
import { strings } from '@src/resources/strings';
import { HostLookup, isPublicHttpUrl } from '@utils/NetworkGuard';

export const DISPLAY_WIDTH = 2160;
export const DISPLAY_HEIGHT = 3060;

const resolveHost: HostLookup = async (hostname) => {
    const records = await dns.promises.lookup(hostname, { all: true });
    return records.map(record => record.address);
};

/**
 * Renders the page in headless Chromium. The page contains text and image URLs taken
 * from RSS feeds, and Chromium runs on the home network next to devices with
 * unauthenticated HTTP APIs (the frame can be rebooted, wiped and reflashed that way).
 * So the page gets no JavaScript and may only load from public internet addresses.
 */
export class ImageService {
    constructor(private readonly lookup: HostLookup = resolveHost) {}

    async renderHtmlToImage(html: string, outputPath: string): Promise<void> {
        const args = process.env.PUPPETEER_NO_SANDBOX === '1'
            ? ['--no-sandbox', '--disable-setuid-sandbox']
            : [];
        const browser = await puppeteer.launch({ args });
        try {
            const page = await browser.newPage();
            await page.setJavaScriptEnabled(false);
            await page.setRequestInterception(true);
            page.on('request', (request: HTTPRequest) => {
                void this.screenRequest(request);
            });
            await page.setViewport({ width: DISPLAY_WIDTH, height: DISPLAY_HEIGHT });
            await page.setContent(html);
            await page.waitForSelector('#articleImage', { timeout: 15000 });
            try {
                await page.waitForNetworkIdle({ idleTime: 500, timeout: 20000 });
            } catch (error) {
                console.warn(strings.imagesPending, error);
            }
            await page.screenshot({
                path: outputPath,
                type: 'jpeg',
                quality: 90,
                fullPage: false,
            });
        } finally {
            await browser.close();
        }
    }

    private async screenRequest(request: HTTPRequest): Promise<void> {
        try {
            if (request.isInterceptResolutionHandled()) {
                return;
            }
            const url = request.url();
            // Embedded images (QR codes, the halftone texture) and the blank start page.
            const allowed = url.startsWith('data:')
                || url === 'about:blank'
                || await isPublicHttpUrl(url, this.lookup);
            if (request.isInterceptResolutionHandled()) {
                return;
            }
            if (allowed) {
                await request.continue();
            } else {
                console.warn(strings.requestBlocked(url.slice(0, 200)));
                await request.abort('blockedbyclient');
            }
        } catch {
            // The page or browser closed while the request was pending.
        }
    }
}
