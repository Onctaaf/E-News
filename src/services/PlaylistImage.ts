import sharp from 'sharp';
import { strings } from '@src/resources/strings';
import { DISPLAY_HEIGHT, DISPLAY_WIDTH } from '@services/ImageService';

/** Phone photos are large, but not this large. Stops a decompression bomb. */
const MAX_INPUT_PIXELS = 60_000_000;
const JPEG_QUALITY = 90;

export type PlaylistImageFailure = 'empty' | 'type' | 'decode';

export class PlaylistImageError extends Error {
    constructor(readonly reason: PlaylistImageFailure) {
        super(reason);
        this.name = 'PlaylistImageError';
    }
}

/**
 * Baseline JPEG for the panel, with no palette reduction.
 *
 * The 28.5" panel already dithers the newspaper JPEG while painting. Doing that
 * again here and then JPEG-compressing the dots smears them, so `off` only
 * encodes. A later dither replaces this function: RGB 2160×3060 in, baseline
 * JPEG bytes out. It runs when a photo is uploaded, never on the newspaper,
 * and the 11:00 path stays a file copy.
 */
export async function encodePlaylistJpeg(rgb: Buffer, dither: string): Promise<Buffer> {
    if (dither !== 'off') {
        throw new Error(strings.playlistDitherUnsupported(dither));
    }
    return sharp(rgb, {
        raw: { width: DISPLAY_WIDTH, height: DISPLAY_HEIGHT, channels: 3 },
    })
        .jpeg({ quality: JPEG_QUALITY, progressive: false })
        .toBuffer();
}

/**
 * Turns one phone photo into the JPEG the frame is given.
 * Cover: scale until the panel is full, cut the overflow, centred.
 */
export async function preparePlaylistJpeg(input: Buffer, dither: string): Promise<Buffer> {
    if (input.length === 0) {
        throw new PlaylistImageError('empty');
    }
    try {
        const image = sharp(input, {
            failOn: 'error',
            animated: false,
            limitInputPixels: MAX_INPUT_PIXELS,
        });
        const meta = await image.metadata();
        if (meta.format !== 'jpeg' && meta.format !== 'png' && meta.format !== 'heif') {
            throw new PlaylistImageError('type');
        }
        const { data, info } = await image
            .rotate()
            .resize(DISPLAY_WIDTH, DISPLAY_HEIGHT, { fit: 'cover', position: 'centre' })
            .removeAlpha()
            .raw()
            .toBuffer({ resolveWithObject: true });
        if (info.width !== DISPLAY_WIDTH || info.height !== DISPLAY_HEIGHT || info.channels !== 3) {
            throw new PlaylistImageError('decode');
        }
        return await encodePlaylistJpeg(data, dither);
    } catch (error) {
        if (error instanceof PlaylistImageError || (error instanceof Error && error.message.includes('PLAYLIST_DITHER'))) {
            throw error;
        }
        throw new PlaylistImageError('decode');
    }
}
