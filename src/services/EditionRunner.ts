import { strings } from '@src/resources/strings';

export interface EditionRunnerOptions {
    retryDelayMs?: number;
    maxRetries?: number;
}

/**
 * Runs the edition job and, when it fails, tries again every ten minutes for an hour.
 * Feeds that are down at 07:00 are often back a little later, and the frame collects
 * the edition whenever it is ready.
 */
export class EditionRunner {
    private readonly retryDelayMs: number;
    private readonly maxRetries: number;
    private running = false;
    private retries = 0;
    private timer: NodeJS.Timeout | undefined;

    constructor(
        private readonly job: () => Promise<unknown>,
        options: EditionRunnerOptions = {},
    ) {
        this.retryDelayMs = options.retryDelayMs ?? 10 * 60 * 1000;
        this.maxRetries = options.maxRetries ?? 6;
    }

    /** Starts a fresh series of attempts. Does nothing while an attempt is running. */
    async trigger(): Promise<void> {
        if (this.running) {
            return;
        }
        this.cancelRetry();
        this.retries = 0;
        await this.attempt();
    }

    stop(): void {
        this.cancelRetry();
    }

    private async attempt(): Promise<void> {
        this.running = true;
        try {
            await this.job();
            this.retries = 0;
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (this.retries < this.maxRetries) {
                this.retries++;
                console.error(strings.editionFailedRetry(
                    message, Math.round(this.retryDelayMs / 60000), this.retries, this.maxRetries,
                ));
                this.timer = setTimeout(() => {
                    this.timer = undefined;
                    void this.attempt();
                }, this.retryDelayMs);
            } else {
                console.error(strings.editionFailedGaveUp(message));
            }
        } finally {
            this.running = false;
        }
    }

    private cancelRetry(): void {
        if (this.timer) {
            clearTimeout(this.timer);
            this.timer = undefined;
        }
    }
}
