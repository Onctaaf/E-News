import { escapeText } from '@utils/ArticleText';

export class QrCodeGeneratorService {

    generateQrCode(url: string): Promise<string> {
        return new Promise((resolve, reject) => {
            try {
                new URL(url);
            } catch {
                reject(new Error('Invalid URL'));
                return;
            }

            try {
                const qrCode = require('qrcode');
                qrCode.toDataURL(url, { width: 200 }, (err: Error | null, dataUrl: string) => {
                    if (err) {
                        reject(err);
                    } else {
                        // The link comes from a feed, so it is escaped before it goes into the page.
                        const imgTag = `<img class="qrCode" src="${dataUrl}" alt="qrcode for ${escapeText(url)}"/>`;
                        resolve(imgTag);
                    }
                });
            } catch (error) {
                reject(error);
            }
        });
    }
}
