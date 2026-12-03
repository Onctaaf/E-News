/** An ampersand that does not start a character reference such as `&eacute;` or `&#8364;`. */
const BARE_AMPERSAND = /&(?!(?:[a-zA-Z][a-zA-Z0-9]{1,31}|#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6});)/g;

/**
 * Makes text safe to place inside an element. Character references already in the text
 * are kept, so `caf&eacute;` still reads "café"; they cannot form markup.
 */
export function escapeText(text: string): string {
    return text
        .replace(BARE_AMPERSAND, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * Reduces article HTML from a feed to the text of its paragraphs. Links, images,
 * scripts, styles and attributes are all dropped. Whatever the feed contains, the result
 * holds no markup: every remaining angle bracket is escaped at the end.
 */
export function toPlainParagraphs(content: string): string[] {
    const cleaned = content
        .replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/<(script|style|iframe|noscript|template|svg)\b[\s\S]*?<\/\1\s*>/gi, ' ');
    const blocks = cleaned.match(/<p\b[^>]*>[\s\S]*?<\/p\s*>/gi) ?? [cleaned];

    const paragraphs: string[] = [];
    for (const block of blocks) {
        const text = block
            .replace(/<br\s*\/?>|<\/(?:div|h[1-6]|li|ul|ol|tr|td|section|article|blockquote)\s*>/gi, ' ')
            .replace(/<[^>]*>/g, '')
            .replace(/\s+/g, ' ')
            .trim();
        if (text) {
            paragraphs.push(escapeText(text));
        }
    }
    return paragraphs;
}
