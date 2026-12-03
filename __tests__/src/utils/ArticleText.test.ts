import { escapeText, toPlainParagraphs } from '@utils/ArticleText';

describe('toPlainParagraphs', () => {
    it('returns the text of each paragraph', () => {
        expect(toPlainParagraphs('<p>Een.</p><p>Twee.</p>')).toEqual(['Een.', 'Twee.']);
    });

    it('drops tags and attributes but keeps their text', () => {
        expect(toPlainParagraphs('<p class="x" onclick="evil()">Lees <a href="https://nos.nl">meer</a><br>hier</p>'))
            .toEqual(['Lees meer hier']);
    });

    it('removes scripts, styles and frames with their content', () => {
        const content = '<p>Voor</p><script>alert(1)</script><style>p{}</style><iframe src="x"></iframe><p>Na</p>';

        expect(toPlainParagraphs(content)).toEqual(['Voor', 'Na']);
    });

    it('removes a script nested in a paragraph', () => {
        expect(toPlainParagraphs('<p>Tekst<script>alert(1)</script> verder</p>')).toEqual(['Tekst verder']);
    });

    it('joins a paragraph spread over several lines', () => {
        expect(toPlainParagraphs('<p>Regel een\n   regel twee</p>')).toEqual(['Regel een regel twee']);
    });

    it('skips paragraphs without text', () => {
        expect(toPlainParagraphs('<p><img src="a.jpg"></p><p> </p><p>Tekst</p>')).toEqual(['Tekst']);
    });

    it('treats content without paragraphs as one paragraph', () => {
        expect(toPlainParagraphs('Losse tekst <b>zonder</b> alinea')).toEqual(['Losse tekst zonder alinea']);
        expect(toPlainParagraphs('')).toEqual([]);
    });

    it('leaves no markup behind, however the tags are broken', () => {
        const hostile = [
            '<p>a<scr<script>ipt>alert(1)</p>',
            '<p>b<img src=x onerror=alert(1)//</p>',
            '<p>c</p><p>d<svg onload=alert(1)></p>',
            '<p>e &lt;script&gt;alert(1)&lt;/script&gt;</p>',
        ].join('');

        for (const paragraph of toPlainParagraphs(hostile)) {
            expect(paragraph).not.toMatch(/[<>]/);
        }
    });
});

describe('escapeText', () => {
    it('escapes markup characters', () => {
        expect(escapeText('<b>"a" & \'b\'</b>')).toBe('&lt;b&gt;&quot;a&quot; &amp; &#39;b&#39;&lt;/b&gt;');
    });

    it('keeps character references and escapes loose ampersands', () => {
        expect(escapeText('caf&eacute; &amp; &#8364;5 &#x20AC;6 R&D &; &x y;')).toBe(
            'caf&eacute; &amp; &#8364;5 &#x20AC;6 R&amp;D &amp;; &amp;x y;',
        );
    });
});
