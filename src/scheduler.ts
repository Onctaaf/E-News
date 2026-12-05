require('module-alias/register');
import http from 'http';
import { createEditionPipeline, createFramePullService, createPlaylistLibrary } from './createEditionPipeline';
import { startFrameServer } from './frameServer';
import { startPlaylistServer } from './playlistServer';
import { Scheduler } from '@utils/Scheduler';
import { EditionRunner } from '@services/EditionRunner';
import { loadConfig, resolveFrameServerSettings, resolvePlaylistUi } from '@src/config';
import { strings } from '@src/resources/strings';

const WATCH_INTERVAL_MS = 15 * 60 * 1000;

async function main(): Promise<void> {
    const config = loadConfig();
    // Throws when the token or the bind address is missing: no half-open server.
    const settings = resolveFrameServerSettings(config);
    if (!settings.allowedSourceIp) {
        console.warn(strings.frameSourceCheckOff);
    }

    const pipeline = createEditionPipeline(config);
    const playlistUi = resolvePlaylistUi(config, settings);
    const playlist = playlistUi ? createPlaylistLibrary(config) : undefined;
    const frame = createFramePullService(config, settings, playlist);
    const server = await startFrameServer(frame, settings);
    let playlistServer: http.Server | undefined;
    if (playlistUi && playlist) {
        try {
            playlistServer = await startPlaylistServer(playlist, playlistUi);
        } catch (error) {
            await new Promise(resolve => server.close(resolve));
            throw error;
        }
    }

    const runner = new EditionRunner(() => pipeline.run());
    Scheduler.scheduleDailyTask(() => {
        void runner.trigger();
    }, config.editionCron, config.editionTz);
    console.log(strings.schedulerStarted(config.editionCron, config.editionTz));

    // The machine may have been off at the scheduled time. The same-day lock makes this
    // a no-op when today's edition already exists.
    if (Scheduler.missedToday(config.editionCron, config.editionTz, new Date())) {
        void runner.trigger();
    }

    // Report each frame problem once, not every fifteen minutes.
    const reported = new Set<string>();
    const watch = (): void => {
        const problems = frame.problems();
        for (const problem of problems) {
            if (!reported.has(problem.message)) {
                reported.add(problem.message);
                (problem.severity === 'error' ? console.error : console.warn)(problem.message);
            }
        }
        for (const message of Array.from(reported)) {
            if (!problems.some(problem => problem.message === message)) {
                reported.delete(message);
            }
        }
    };
    watch();
    const watchTimer = setInterval(watch, WATCH_INTERVAL_MS);

    const shutdown = (): void => {
        clearInterval(watchTimer);
        runner.stop();
        const exit = (): void => {
            process.exit(0);
        };
        if (playlistServer) {
            playlistServer.close(() => server.close(exit));
        } else {
            server.close(exit);
        }
        setTimeout(() => process.exit(0), 5000).unref();
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
}

main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
});
