require('module-alias/register');
import { createEditionPipeline } from './createEditionPipeline';

async function main(): Promise<number> {
    const force = process.argv.includes('--force');
    const trial = process.argv.includes('--trial');
    try {
        await createEditionPipeline().run({ force, trial });
        return 0;
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(message);
        return 1;
    }
}

main().then((code) => {
    process.exit(code);
});
