import crypto from 'crypto';

/** Compares in constant time, so response timing does not reveal how much of a guess was right. */
export function tokenMatches(given: string | undefined, expected: string): boolean {
    if (!given) {
        return false;
    }
    const a = crypto.createHash('sha256').update(given).digest();
    const b = crypto.createHash('sha256').update(expected).digest();
    return crypto.timingSafeEqual(a, b);
}
