import net from 'net';

/** `::ffff:192.168.1.5` and `[::1]` become `192.168.1.5` and `::1`. */
export function normalizeIp(address: string | undefined | null): string {
    if (!address) {
        return '';
    }
    let value = address.trim().toLowerCase();
    if (value.startsWith('[') && value.endsWith(']')) {
        value = value.slice(1, -1);
    }
    const zone = value.indexOf('%');
    if (zone !== -1) {
        value = value.slice(0, zone);
    }
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(value);
    if (mapped) {
        return mapped[1];
    }
    // The URL parser writes IPv4-mapped addresses in hex: ::ffff:c0a8:101
    const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(value);
    if (mappedHex) {
        const high = parseInt(mappedHex[1], 16);
        const low = parseInt(mappedHex[2], 16);
        return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
    }
    return value;
}

function isPrivateIpv4(address: string): boolean {
    const [a, b, c] = address.split('.').map(Number);
    return a === 0                                      // "this" network
        || a === 10                                     // private
        || a === 127                                    // loopback
        || (a === 100 && b >= 64 && b <= 127)           // carrier-grade NAT, also NordVPN Meshnet
        || (a === 169 && b === 254)                     // link-local
        || (a === 172 && b >= 16 && b <= 31)            // private
        || (a === 192 && b === 168)                     // private
        || (a === 192 && b === 0 && (c === 0 || c === 2)) // protocol assignments, documentation
        || (a === 198 && (b === 18 || b === 19))        // benchmarking
        || a >= 224;                                    // multicast and reserved
}

function isPrivateIpv6(address: string): boolean {
    if (address === '::' || address === '::1') {
        return true;
    }
    const first = parseInt(address.split(':')[0] || '0', 16);
    return (first & 0xfe00) === 0xfc00      // unique local fc00::/7
        || (first & 0xffc0) === 0xfe80      // link-local fe80::/10
        || (first & 0xff00) === 0xff00;     // multicast ff00::/8
}

/** True for loopback, private, link-local, multicast and other non-public addresses. */
export function isPrivateAddress(address: string): boolean {
    const ip = normalizeIp(address);
    const family = net.isIP(ip);
    if (family === 4) {
        return isPrivateIpv4(ip);
    }
    if (family === 6) {
        return isPrivateIpv6(ip);
    }
    return false;
}

export type HostLookup = (hostname: string) => Promise<string[]>;

/**
 * Decides whether the render browser may load `rawUrl`. Feed content chooses these URLs,
 * so anything that is not a public http(s) address is refused: the frame and other LAN
 * devices have unauthenticated HTTP APIs.
 */
export async function isPublicHttpUrl(rawUrl: string, lookup: HostLookup): Promise<boolean> {
    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        return false;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return false;
    }
    const host = normalizeIp(url.hostname);
    if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
        return false;
    }
    if (net.isIP(host)) {
        return !isPrivateAddress(host);
    }
    try {
        const addresses = await lookup(host);
        return addresses.length > 0 && addresses.every(address => !isPrivateAddress(address));
    } catch {
        return false;
    }
}
