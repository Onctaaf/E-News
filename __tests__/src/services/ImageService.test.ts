import { ImageService } from '@services/ImageService';
import puppeteer from 'puppeteer';

jest.mock('puppeteer');

function fakeRequest(url: string) {
    return {
        url: () => url,
        isInterceptResolutionHandled: jest.fn().mockReturnValue(false),
        continue: jest.fn().mockResolvedValue(undefined),
        abort: jest.fn().mockResolvedValue(undefined),
    };
}

describe('ImageService', () => {
    let imageService: ImageService;
    let browserMock: any;
    let pageMock: any;
    let lookup: jest.Mock;

    beforeEach(() => {
        lookup = jest.fn().mockResolvedValue(['93.184.216.34']);
        imageService = new ImageService(lookup);
        browserMock = {
            newPage: jest.fn(),
            close: jest.fn()
        };
        pageMock = {
            setJavaScriptEnabled: jest.fn().mockResolvedValue(undefined),
            setRequestInterception: jest.fn().mockResolvedValue(undefined),
            on: jest.fn(),
            setViewport: jest.fn(),
            setContent: jest.fn(),
            waitForSelector: jest.fn(),
            waitForNetworkIdle: jest.fn().mockResolvedValue(undefined),
            screenshot: jest.fn().mockResolvedValue(Buffer.from(''))
        };
        (puppeteer.launch as jest.Mock).mockResolvedValue(browserMock);
        browserMock.newPage.mockResolvedValue(pageMock);
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        jest.clearAllMocks();
    });

    it('renders HTML to image successfully', async () => {
        const html = '<html lang="nl"><body>Hello World</body></html>';
        const outputPath = 'output.png';

        await imageService.renderHtmlToImage(html, outputPath);

        expect(puppeteer.launch).toHaveBeenCalled();
        expect(browserMock.newPage).toHaveBeenCalled();
        expect(pageMock.setViewport).toHaveBeenCalledWith({ width: 2160, height: 3060 });
        expect(pageMock.setContent).toHaveBeenCalledWith(html);
        expect(pageMock.screenshot).toHaveBeenCalledWith({
            path: outputPath,
            type: 'jpeg',
            quality: 90,
            fullPage: false,
        });
        expect(browserMock.close).toHaveBeenCalled();
    });

    it('turns JavaScript off and screens requests before any feed content is loaded', async () => {
        await imageService.renderHtmlToImage('<html lang="nl"></html>', 'output.jpg');

        expect(pageMock.setJavaScriptEnabled).toHaveBeenCalledWith(false);
        expect(pageMock.setRequestInterception).toHaveBeenCalledWith(true);
        expect(pageMock.on).toHaveBeenCalledWith('request', expect.any(Function));
        const contentOrder = pageMock.setContent.mock.invocationCallOrder[0];
        expect(pageMock.setJavaScriptEnabled.mock.invocationCallOrder[0]).toBeLessThan(contentOrder);
        expect(pageMock.setRequestInterception.mock.invocationCallOrder[0]).toBeLessThan(contentOrder);
        expect(pageMock.on.mock.invocationCallOrder[0]).toBeLessThan(contentOrder);
    });

    describe('request screening', () => {
        const screen = async (url: string) => {
            await imageService.renderHtmlToImage('<html lang="nl"></html>', 'output.jpg');
            const handler = pageMock.on.mock.calls[0][1];
            const request = fakeRequest(url);
            handler(request);
            await new Promise(resolve => setImmediate(resolve));
            return request;
        };

        it('lets public images and embedded data through', async () => {
            const image = await screen('https://cdn.nos.nl/image/2026/12/03/photo.jpg');
            const embedded = await screen('data:image/png;base64,AAAA');

            expect(image.continue).toHaveBeenCalled();
            expect(image.abort).not.toHaveBeenCalled();
            expect(embedded.continue).toHaveBeenCalled();
        });

        it.each([
            'http://192.168.1.50/whistle',
            'http://127.0.0.1:3000/',
            'http://localhost/',
            'http://[::1]/',
            'http://169.254.169.254/latest/meta-data',
            'http://100.100.1.2/',
            'file:///etc/passwd',
        ])('blocks %s', async (url) => {
            const request = await screen(url);

            expect(request.abort).toHaveBeenCalled();
            expect(request.continue).not.toHaveBeenCalled();
        });

        it('blocks a public-looking name that resolves to the home network', async () => {
            lookup.mockResolvedValue(['192.168.1.50']);

            const request = await screen('http://frame.example.com/reboot');

            expect(lookup).toHaveBeenCalledWith('frame.example.com');
            expect(request.abort).toHaveBeenCalled();
            expect(request.continue).not.toHaveBeenCalled();
        });

        it('blocks a name that cannot be resolved', async () => {
            lookup.mockRejectedValue(new Error('ENOTFOUND'));

            const request = await screen('https://missing.example.com/a.jpg');

            expect(request.abort).toHaveBeenCalled();
        });

        it('leaves a request alone that was already handled', async () => {
            await imageService.renderHtmlToImage('<html lang="nl"></html>', 'output.jpg');
            const handler = pageMock.on.mock.calls[0][1];
            const request = fakeRequest('https://cdn.nos.nl/a.jpg');
            request.isInterceptResolutionHandled.mockReturnValue(true);

            handler(request);
            await new Promise(resolve => setImmediate(resolve));

            expect(request.continue).not.toHaveBeenCalled();
            expect(request.abort).not.toHaveBeenCalled();
        });
    });

    it('launches without the sandbox when PUPPETEER_NO_SANDBOX is set', async () => {
        process.env.PUPPETEER_NO_SANDBOX = '1';
        try {
            await imageService.renderHtmlToImage('<html lang="nl"></html>', 'output.jpg');
            expect(puppeteer.launch).toHaveBeenCalledWith({
                args: ['--no-sandbox', '--disable-setuid-sandbox'],
            });
        } finally {
            delete process.env.PUPPETEER_NO_SANDBOX;
        }
    });

    it('handles error when launching browser', async () => {
        (puppeteer.launch as jest.Mock).mockRejectedValue(new Error('Failed to launch browser'));

        await expect(imageService.renderHtmlToImage('<html lang="nl"></html>', 'output.png')).rejects.toThrow('Failed to launch browser');
    });

    it('handles error when setting page content', async () => {
        pageMock.setContent.mockRejectedValue(new Error('Failed to set content'));

        await expect(imageService.renderHtmlToImage('<html lang="nl"></html>', 'output.png')).rejects.toThrow('Failed to set content');
        expect(browserMock.close).toHaveBeenCalled();
    });

    it('handles error when taking screenshot', async () => {
        pageMock.screenshot.mockRejectedValue(new Error('Failed to take screenshot'));

        await expect(imageService.renderHtmlToImage('<html lang="nl"></html>', 'output.png')).rejects.toThrow('Failed to take screenshot');
        expect(browserMock.close).toHaveBeenCalled();
    });
});
