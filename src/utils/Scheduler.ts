import { schedule, ScheduledTask } from 'node-cron';
import { ClockTime, localParts } from '@utils/ZonedTime';

export class Scheduler {
    static scheduleDailyTask(
        task: () => void,
        expression = '0 7 * * *',
        timezone = 'Europe/Amsterdam',
    ): ScheduledTask {
        return schedule(expression, task, {
            scheduled: true,
            timezone,
        });
    }

    /** The time of day of a plain daily expression such as `0 7 * * *`, otherwise null. */
    static dailyTime(expression: string): ClockTime | null {
        const match = /^(\d{1,2})\s+(\d{1,2})\s+\*\s+\*\s+\*$/.exec(expression.trim());
        if (!match) {
            return null;
        }
        const minute = Number(match[1]);
        const hour = Number(match[2]);
        return minute <= 59 && hour <= 23 ? { hour, minute } : null;
    }

    /**
     * Whether today's run of a daily expression is already behind us. Used at start-up to
     * catch up after the machine was off at the scheduled time, without producing the
     * edition hours early when the service restarts during the night. An expression that
     * is not a plain daily time counts as missed, so the catch-up still happens.
     */
    static missedToday(expression: string, timezone: string, now: Date): boolean {
        const time = Scheduler.dailyTime(expression);
        if (!time) {
            return true;
        }
        const local = localParts(timezone, now);
        return local.hour * 60 + local.minute >= time.hour * 60 + time.minute;
    }
}
