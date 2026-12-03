require('module-alias/register');
import express from 'express';
import { createEditionPipeline } from './createEditionPipeline';
import { loadConfig } from '@src/config';
import { strings } from '@src/resources/strings';

const config = loadConfig();
const pipeline = createEditionPipeline(config);
const app = express();

app.use(express.urlencoded({ extended: true }));

app.get('/', async (_req, res) => {
    try {
        const result = await pipeline.run({ dryRun: true });
        res.send(result.html ?? '');
    } catch (error) {
        console.error(strings.pageError, error);
        res.status(500).send(strings.pageError);
    }
});

// Preview only, so loopback only: it must not be reachable from the LAN or the VPN.
app.listen(config.port, '127.0.0.1', () => {
    console.log(strings.serverRunning(`http://localhost:${config.port}`));
});
