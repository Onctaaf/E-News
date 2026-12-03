import { schedule } from 'node-cron';
import { Scheduler } from '@utils/Scheduler';

jest.mock('node-cron', () => ({
    schedule: jest.fn(() => ({ start: jest.fn() })),
}));

describe('Scheduler', () => {
    it('schedules the edition task at 07:00 Europe/Amsterdam, half an hour before the frame pulls', () => {
        const task = jest.fn();

        Scheduler.scheduleDailyTask(task);

        expect(schedule).toHaveBeenCalledWith('0 7 * * *', task, {
            scheduled: true,
            timezone: 'Europe/Amsterdam',
        });
    });

    it('reads the time of a plain daily expression', () => {
        expect(Scheduler.dailyTime('0 5 * * *')).toEqual({ hour: 5, minute: 0 });
        expect(Scheduler.dailyTime(' 30  17 * * * ')).toEqual({ hour: 17, minute: 30 });
        expect(Scheduler.dailyTime('*/10 5 * * *')).toBeNull();
        expect(Scheduler.dailyTime('0 5 * * 1-5')).toBeNull();
        expect(Scheduler.dailyTime('0 25 * * *')).toBeNull();
    });

    describe('missedToday', () => {
        // Amsterdam is UTC+1 in December.
        it('is false before today\'s run, so a restart at night does not make the edition early', () => {
            expect(Scheduler.missedToday('0 5 * * *', 'Europe/Amsterdam', new Date('2026-12-04T01:00:00Z'))).toBe(false);
            expect(Scheduler.missedToday('0 5 * * *', 'Europe/Amsterdam', new Date('2026-12-04T03:59:00Z'))).toBe(false);
        });

        it('is true once today\'s run time has passed', () => {
            expect(Scheduler.missedToday('0 5 * * *', 'Europe/Amsterdam', new Date('2026-12-04T04:00:00Z'))).toBe(true);
            expect(Scheduler.missedToday('0 5 * * *', 'Europe/Amsterdam', new Date('2026-12-04T15:00:00Z'))).toBe(true);
        });

        it('is true for an expression it cannot read', () => {
            expect(Scheduler.missedToday('*/30 * * * *', 'Europe/Amsterdam', new Date('2026-12-04T01:00:00Z'))).toBe(true);
        });
    });
});
