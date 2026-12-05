import path from 'path';
import { loadConfig, AppConfig, FrameServerSettings } from '@src/config';
import { EditionPipeline } from '@services/EditionPipeline';
import { EditionState } from '@services/EditionState';
import { EditionStore } from '@services/EditionStore';
import { FramePullService } from '@services/FramePullService';
import { PlaylistLibrary } from '@services/PlaylistLibrary';
import { StorageService } from '@services/StorageService';
import { RssService } from '@services/RssService';
import { ItemPicker } from '@services/ItemPicker';
import { HtmlService } from '@services/HtmlService';
import { ImageService } from '@services/ImageService';
import { EditionStorePublisher } from '@services/DisplayPublisher';

export function createEditionState(config: AppConfig): EditionState {
    return new EditionState(config.dataDir, config.seedVolumePath, config.seedSeenTitlesPath);
}

export function createEditionStore(config: AppConfig): EditionStore {
    return new EditionStore(config.editionsDir);
}

export function createEditionPipeline(config: AppConfig = loadConfig()): EditionPipeline {
    const state = createEditionState(config);
    const storage = new StorageService(state.seenTitlesFile());

    return new EditionPipeline({
        rssService: new RssService(),
        itemPicker: new ItemPicker(storage),
        htmlService: new HtmlService(),
        imageService: new ImageService(),
        publisher: new EditionStorePublisher(createEditionStore(config)),
        state,
        config,
    });
}

export function createPlaylistLibrary(config: AppConfig): PlaylistLibrary {
    return new PlaylistLibrary({
        poolDir: config.playlistDir,
        publishDir: config.playlistPublishDir,
        stateFile: path.join(config.dataDir, 'playlist-state.json'),
        dither: config.playlistDither,
    });
}

/**
 * The pull side reads the same directories the pipeline writes, so a one-shot
 * `npm run generate` and the long-running service see each other's work.
 * Pass `playlist` when the phone page must share the instance the pull uses.
 */
export function createFramePullService(
    config: AppConfig,
    settings: FrameServerSettings,
    playlist?: PlaylistLibrary,
): FramePullService {
    const source = settings.photoTime
        ? (playlist ?? createPlaylistLibrary(config))
        : undefined;
    return new FramePullService(createEditionStore(config), createEditionState(config), {
        timeZone: settings.timeZone,
        pullTime: settings.pullTime,
        photoTime: settings.photoTime,
        publicUrl: settings.publicUrl,
        deviceId: settings.deviceId,
        playlist: source,
    });
}
