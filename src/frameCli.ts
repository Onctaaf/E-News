require('module-alias/register');
import { loadConfig, normalizeBaseUrl, resolveFrameServerSettings, FrameServerSettings } from '@src/config';
import { createEditionState, createEditionStore, createPlaylistLibrary } from './createEditionPipeline';
import { Bloomin8Client } from '@services/Bloomin8Client';
import { FrameCommands, parseFrameArgs } from '@services/FrameCommands';
import { strings } from '@src/resources/strings';

/**
 * `npm run frame -- <status|arm|disarm|push>`: operator commands for the frame.
 * Exit 0 on success, 1 on failure. Everything is read from `.env`, so the pull token
 * never appears on a command line or in shell history.
 */
async function main(): Promise<number> {
    const command = parseFrameArgs(process.argv.slice(2));
    if (command.name === 'help') {
        console.log(strings.cliUsage);
        return 0;
    }
    if (command.name === 'invalid') {
        console.error(command.message);
        console.error(strings.cliUsage);
        return 1;
    }

    const config = loadConfig();
    let settings: FrameServerSettings | undefined;
    let settingsError: string | undefined;
    try {
        settings = resolveFrameServerSettings(config);
    } catch (error) {
        settingsError = error instanceof Error ? error.message : String(error);
    }
    const client = config.bloomin8Host
        ? new Bloomin8Client(normalizeBaseUrl(config.bloomin8Host))
        : undefined;

    const commands = new FrameCommands({
        config,
        client,
        settings,
        settingsError,
        editions: createEditionStore(config),
        state: createEditionState(config),
        playlist: settings?.photoTime ? createPlaylistLibrary(config) : undefined,
        print: line => console.log(line),
    });

    switch (command.name) {
        case 'status':
            return commands.status();
        case 'arm':
            return commands.arm(command.options);
        case 'disarm':
            return commands.disarm();
        case 'push':
            return commands.push();
    }
}

// Set the exit code and let the process end by itself. Calling process.exit() while
// fetch is still closing its connection aborts Node on Windows.
main().then(
    (code) => {
        process.exitCode = code;
    },
    (error: unknown) => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    },
);
