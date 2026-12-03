import { HtmlService } from '@services/HtmlService';
import { FrontPage } from '@models/FrontPage';
import { NewsItem } from '@models/NewsItem';
import { AdditionalData } from '@models/AdditionalData';
import { WeatherData } from '@models/WeatherData';
import { strings } from '@src/resources/strings';

function buildPage(options?: {
    title?: string;
    subs?: NewsItem[];
    weather?: WeatherData | null;
}): FrontPage {
    const main = new NewsItem(
        options?.title ?? 'Hoofdtitel',
        '<p>Dit is de eerste alinea van het verhaal.</p><p>Dit is de tweede alinea met meer tekst.</p>',
        'Politiek',
        '<img class="qrCode" src="data:main"/>',
        '2026-12-03',
        'https://example.com/main.jpg',
    );
    const subs = options?.subs ?? [
        new NewsItem('Sub een', '', 'Formule 1', '<img class="qrCode" src="data:s1"/>', 'd', 'https://example.com/s1.jpg'),
        new NewsItem('Sub twee', '', 'Schaatsen', '<img class="qrCode" src="data:s2"/>', 'd', 'https://example.com/s2.jpg'),
    ];
    const weather = options && 'weather' in options
        ? options.weather ?? null
        : new WeatherData(8, '10%', 'Bewolkt');
    const additional = { volume: 12, weather } as AdditionalData;
    return new FrontPage(main, subs, additional);
}

describe('HtmlService', () => {
    const htmlService = new HtmlService();

    it('fills the front-page placeholders', () => {
        const html = htmlService.generateNewHtml(buildPage());

        expect(html).toContain('Hoofdtitel');
        expect(html).toContain('Sub een');
        expect(html).toContain('Sub twee');
        expect(html).toContain('https://example.com/main.jpg');
        expect(html).toContain('vol 12');
        expect(html).toContain('8°C - Bewolkt');
        expect(html).toContain('Dit is de eerste alinea');
        expect(html).not.toContain('{{mainStoryTitle}}');
        expect(html).not.toContain('{{halftoneImage}}');
    });

    it('uses a fallback when weather is missing', () => {
        const html = htmlService.generateNewHtml(buildPage({ weather: null }));

        expect(html).toContain(strings.weatherUnknown);
        expect(html).not.toContain('undefined');
    });

    it('renders an empty sub-story slot instead of throwing', () => {
        expect(() => htmlService.generateNewHtml(buildPage({ subs: [] }))).not.toThrow();

        const html = htmlService.generateNewHtml(buildPage({ subs: [] }));

        expect(html).not.toContain('{{subStory1Title}}');
        expect(html).not.toContain('{{subStory2Title}}');
        expect(html).not.toContain('{{qrSub1}}');
        expect(html).not.toContain('{{qrSub2}}');
    });

    it('renders the second sub-story slot empty when only one sub-story exists', () => {
        const subs = [
            new NewsItem('Alleen deze', '', 'Formule 1', '<img class="qrCode" src="data:s1"/>', 'd', 'https://example.com/s1.jpg'),
        ];

        const html = htmlService.generateNewHtml(buildPage({ subs }));

        expect(html).toContain('Alleen deze');
        expect(html).not.toContain('{{subStory2Title}}');
    });

    it('escapes story titles', () => {
        const html = htmlService.generateNewHtml(buildPage({
            title: '<img src=x onerror=alert(1)>',
        }));

        expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
        expect(html).not.toContain('<img src=x onerror=alert(1)>');
    });

    it('keeps only the text of the article paragraphs', () => {
        const page = buildPage();
        page.mainStory.content = [
            '<p class="lead">Eerste <a href="http://192.168.1.50/reboot">alinea</a> met <strong>nadruk</strong>.</p>',
            '<script>fetch("http://192.168.1.50/reboot", { method: "POST" })</script>',
            '<p>Tweede alinea <img src="http://192.168.1.50/whistle" onerror="alert(1)"> met caf&eacute; &amp; meer.</p>',
            '<iframe src="http://192.168.1.50/"></iframe>',
        ].join('\n');

        const html = htmlService.generateNewHtml(page);

        expect(html).toContain('<p>Eerste alinea met nadruk.</p>');
        expect(html).toContain('<p>Tweede alinea met caf&eacute; &amp; meer.</p>');
        expect(html).not.toContain('192.168.1.50');
        expect(html).not.toContain('onerror');
        expect(html).not.toContain('<iframe');
        expect(html).not.toContain('fetch(');
    });

    it('does not expand replacement patterns found in feed text', () => {
        const page = buildPage({ title: 'Prijs stijgt met $& en $\' procent' });
        page.mainStory.content = '<p>Kosten: $1 en $& en $` per stuk.</p>';

        const html = htmlService.generateNewHtml(page);

        expect(html).toContain('Prijs stijgt met $&amp; en $&#39; procent');
        expect(html).toContain('<p>Kosten: $1 en $&amp; en $` per stuk.</p>');
        expect(html).not.toContain('{{leftContent}}');
        expect(html.split('</html>')).toHaveLength(2);
    });

    it('embeds the local halftone texture instead of loading it from the network', () => {
        const html = htmlService.generateNewHtml(buildPage());

        expect(html).toContain('data:image/jpeg;base64,');
        expect(html).not.toContain('texturelabs.org');
        expect(html).not.toContain('{{halftoneImage}}');
    });
});
