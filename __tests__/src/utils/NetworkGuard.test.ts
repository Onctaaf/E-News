import { isPrivateAddress, isPublicHttpUrl, normalizeIp } from '@utils/NetworkGuard';

describe('normalizeIp', () => {
    it('unwraps the forms an address arrives in', () => {
        expect(normalizeIp('::ffff:192.168.1.50')).toBe('192.168.1.50');
        expect(normalizeIp('::ffff:c0a8:132')).toBe('192.168.1.50');
        expect(normalizeIp('[::1]')).toBe('::1');
        expect(normalizeIp('fe80::1%eth0')).toBe('fe80::1');
        expect(normalizeIp(' 192.168.1.50 ')).toBe('192.168.1.50');
        expect(normalizeIp(undefined)).toBe('');
    });
});

describe('isPrivateAddress', () => {
    it.each([
        '10.0.0.1', '127.0.0.1', '169.254.1.1', '172.16.0.1', '172.31.255.255', '192.168.1.50',
        '100.64.0.1', '100.127.255.255', '0.0.0.0', '224.0.0.251', '255.255.255.255',
        '::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1', '::ffff:192.168.1.50',
    ])('treats %s as private', (address) => {
        expect(isPrivateAddress(address)).toBe(true);
    });

    it.each([
        '8.8.8.8', '93.184.216.34', '172.15.0.1', '172.32.0.1', '100.63.0.1', '100.128.0.1',
        '192.0.78.1', '2606:4700::1111', '::ffff:8.8.8.8',
    ])('treats %s as public', (address) => {
        expect(isPrivateAddress(address)).toBe(false);
    });
});

describe('isPublicHttpUrl', () => {
    const publicLookup = jest.fn().mockResolvedValue(['93.184.216.34']);

    beforeEach(() => {
        publicLookup.mockClear();
    });

    it('accepts a public web address', async () => {
        await expect(isPublicHttpUrl('https://cdn.nos.nl/a.jpg', publicLookup)).resolves.toBe(true);
        await expect(isPublicHttpUrl('http://93.184.216.34/a.jpg', publicLookup)).resolves.toBe(true);
    });

    it.each([
        'http://192.168.1.50/upload',
        'http://127.0.0.1/',
        'http://2130706433/',
        'http://0x7f.1/',
        'http://[::1]/',
        'http://[::ffff:192.168.1.50]/',
        'http://localhost:3000/',
        'http://printer.local/',
        'ftp://example.com/a.jpg',
        'file:///etc/passwd',
        'javascript:alert(1)',
        'not a url',
        '',
    ])('refuses %s without a lookup', async (url) => {
        await expect(isPublicHttpUrl(url, publicLookup)).resolves.toBe(false);
        expect(publicLookup).not.toHaveBeenCalled();
    });

    it('refuses a name when any of its addresses is private', async () => {
        const mixed = jest.fn().mockResolvedValue(['93.184.216.34', '10.0.0.5']);

        await expect(isPublicHttpUrl('https://rebind.example.com/a.jpg', mixed)).resolves.toBe(false);
    });

    it('refuses a name that does not resolve', async () => {
        const failing = jest.fn().mockRejectedValue(new Error('ENOTFOUND'));
        const empty = jest.fn().mockResolvedValue([]);

        await expect(isPublicHttpUrl('https://missing.example.com/', failing)).resolves.toBe(false);
        await expect(isPublicHttpUrl('https://missing.example.com/', empty)).resolves.toBe(false);
    });
});
