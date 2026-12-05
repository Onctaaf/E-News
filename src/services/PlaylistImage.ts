import sharp from 'sharp';
import { strings } from '@src/resources/strings';
import { DISPLAY_HEIGHT, DISPLAY_WIDTH } from '@services/ImageService';

/** Phone photos are large, but not this large. Stops a decompression bomb. */
const MAX_INPUT_PIXELS = 60_000_000;
const JPEG_QUALITY = 90;
/** Longest edge of the picture shown in the crop editor. The frame never gets this file. */
const PREVIEW_EDGE = 1800;

/** 1 fills the panel. Higher values crop tighter, up to this. */
export const PLAYLIST_MAX_ZOOM = 3;

export interface PlaylistCrop {
    /** 1 is the default cover. Higher zooms in. */
    zoom: number;
    /** 0 keeps the left edge, 0.5 the centre, 1 the right edge. */
    focusX: number;
}

export const DEFAULT_CROP: PlaylistCrop = { zoom: 1, focusX: 0.5 };

export type PlaylistImageFailure = 'empty' | 'type' | 'decode';

export class PlaylistImageError extends Error {
    constructor(readonly reason: PlaylistImageFailure) {
        super(reason);
        this.name = 'PlaylistImageError';
    }
}

const SHARP_OPTIONS = {
    failOn: 'error' as const,
    animated: false,
    limitInputPixels: MAX_INPUT_PIXELS,
};

export function clampCrop(zoom: unknown, focusX: unknown): PlaylistCrop {
    return {
        zoom: clampNumber(zoom, 1, PLAYLIST_MAX_ZOOM, 1),
        focusX: clampNumber(focusX, 0, 1, 0.5),
    };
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
 *
 * The panel is a tall portrait. Cover scales the photo until it fills that
 * rectangle, then cuts the overflow. Zoom 1 is that cover; a higher zoom cuts
 * a smaller piece. `focusX` slides the window left and right. The vertical
 * position stays centred.
 */
export async function preparePlaylistJpeg(
    input: Buffer,
    dither: string,
    crop: PlaylistCrop = DEFAULT_CROP,
): Promise<Buffer> {
    const normalized = clampCrop(crop.zoom, crop.focusX);
    const size = await inspectPlaylistSource(input);
    const region = sourceWindow(size.width, size.height, normalized);
    try {
        const { data, info } = await sharp(input, SHARP_OPTIONS)
            .rotate()
            .extract(region)
            .resize(DISPLAY_WIDTH, DISPLAY_HEIGHT, { fit: 'fill' })
            .removeAlpha()
            .toColorspace('srgb')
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

/** Oriented pixel size. Rejects an empty file, a non-photo, or a file that will not decode. */
export async function inspectPlaylistSource(input: Buffer): Promise<{ width: number; height: number }> {
    if (input.length === 0) {
        throw new PlaylistImageError('empty');
    }
    try {
        const meta = await sharp(input, SHARP_OPTIONS).rotate().metadata();
        if (meta.format !== 'jpeg' && meta.format !== 'png' && meta.format !== 'heif') {
            throw new PlaylistImageError('type');
        }
        if (!meta.width || !meta.height) {
            throw new PlaylistImageError('decode');
        }
        return { width: meta.width, height: meta.height };
    } catch (error) {
        if (error instanceof PlaylistImageError) {
            throw error;
        }
        throw new PlaylistImageError('decode');
    }
}

/** A smaller oriented JPEG for the crop editor. Not the file the frame downloads. */
export async function renderPlaylistPreview(input: Buffer): Promise<Buffer> {
    await inspectPlaylistSource(input);
    try {
        return await sharp(input, SHARP_OPTIONS)
            .rotate()
            .resize({ width: PREVIEW_EDGE, height: PREVIEW_EDGE, fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: 82, progressive: false })
            .toBuffer();
    } catch (error) {
        if (error instanceof PlaylistImageError) {
            throw error;
        }
        throw new PlaylistImageError('decode');
    }
}

/**
 * The rectangle cut out of the oriented photo, in its own pixels.
 * Width and height follow the panel's aspect, so the resize does not stretch.
 * Vertically the window sits in the centre; only `focusX` moves it.
 */
function sourceWindow(
    width: number,
    height: number,
    crop: PlaylistCrop,
): { left: number; top: number; width: number; height: number } {
    const cover = Math.max(DISPLAY_WIDTH / width, DISPLAY_HEIGHT / height);
    const scale = cover * crop.zoom;
    const wantedW = Math.min(width, DISPLAY_WIDTH / scale);
    const wantedH = Math.min(height, DISPLAY_HEIGHT / scale);

    let windowW = Math.max(1, Math.min(width, Math.round(wantedW)));
    let windowH = Math.max(1, Math.min(height, Math.round(windowW * DISPLAY_HEIGHT / DISPLAY_WIDTH)));
    if (windowH > height || windowH > wantedH + 1) {
        windowH = Math.max(1, Math.min(height, Math.round(wantedH)));
        windowW = Math.max(1, Math.min(width, Math.round(windowH * DISPLAY_WIDTH / DISPLAY_HEIGHT)));
    }
    if (windowW > width) {
        windowW = width;
    }
    if (windowH > height) {
        windowH = height;
    }

    const maxLeft = width - windowW;
    const maxTop = height - windowH;
    const left = Math.min(maxLeft, Math.max(0, Math.round(maxLeft * crop.focusX)));
    const top = Math.min(maxTop, Math.max(0, Math.round(maxTop / 2)));
    return { left, top, width: windowW, height: windowH };
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
    const parsed = typeof value === 'number'
        ? value
        : typeof value === 'string' && value.trim() !== ''
            ? Number(value)
            : Number.NaN;
    if (!Number.isFinite(parsed)) {
        return fallback;
    }
    return Math.min(max, Math.max(min, parsed));
}
