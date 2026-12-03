import { EditionRunner } from '@services/EditionRunner';

const TEN_MINUTES = 10 * 60 * 1000;

describe('EditionRunner', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('runs once when the job succeeds', async () => {
        const job = jest.fn().mockResolvedValue(undefined);
        const runner = new EditionRunner(job);

        await runner.trigger();
        await jest.advanceTimersByTimeAsync(TEN_MINUTES * 10);

        expect(job).toHaveBeenCalledTimes(1);
    });

    it('tries again every ten minutes until the job succeeds', async () => {
        const job = jest.fn()
            .mockRejectedValueOnce(new Error('feeds down'))
            .mockRejectedValueOnce(new Error('feeds down'))
            .mockResolvedValue(undefined);
        const runner = new EditionRunner(job);

        await runner.trigger();
        expect(job).toHaveBeenCalledTimes(1);

        await jest.advanceTimersByTimeAsync(TEN_MINUTES - 1);
        expect(job).toHaveBeenCalledTimes(1);

        await jest.advanceTimersByTimeAsync(1);
        expect(job).toHaveBeenCalledTimes(2);

        await jest.advanceTimersByTimeAsync(TEN_MINUTES);
        expect(job).toHaveBeenCalledTimes(3);

        await jest.advanceTimersByTimeAsync(TEN_MINUTES * 10);
        expect(job).toHaveBeenCalledTimes(3);
    });

    it('gives up after an hour of retries', async () => {
        const job = jest.fn().mockRejectedValue(new Error('feeds down'));
        const runner = new EditionRunner(job);

        await runner.trigger();
        await jest.advanceTimersByTimeAsync(TEN_MINUTES * 24);

        expect(job).toHaveBeenCalledTimes(7);
    });

    it('starts a fresh series when triggered again', async () => {
        const job = jest.fn().mockRejectedValue(new Error('feeds down'));
        const runner = new EditionRunner(job, { maxRetries: 1 });

        await runner.trigger();
        await jest.advanceTimersByTimeAsync(TEN_MINUTES * 5);
        expect(job).toHaveBeenCalledTimes(2);

        await runner.trigger();
        await jest.advanceTimersByTimeAsync(TEN_MINUTES * 5);
        expect(job).toHaveBeenCalledTimes(4);
    });

    it('does not start a second run while one is in progress', async () => {
        let finish: () => void = () => undefined;
        const job = jest.fn().mockImplementation(() => new Promise<void>((resolve) => {
            finish = resolve;
        }));
        const runner = new EditionRunner(job);

        const first = runner.trigger();
        await runner.trigger();
        finish();
        await first;

        expect(job).toHaveBeenCalledTimes(1);
    });

    it('cancels a pending retry when stopped', async () => {
        const job = jest.fn().mockRejectedValue(new Error('feeds down'));
        const runner = new EditionRunner(job);

        await runner.trigger();
        runner.stop();
        await jest.advanceTimersByTimeAsync(TEN_MINUTES * 5);

        expect(job).toHaveBeenCalledTimes(1);
    });
});
