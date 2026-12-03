import { localParts, parseClockTime, toIsoSeconds, zonedTimeToUtc } from '@utils/ZonedTime';

describe('ZonedTime', () => {
    it('reads the wall clock of an instant in a time zone', () => {
        expect(localParts('Europe/Amsterdam', new Date('2026-12-03T23:30:15Z'))).toEqual({
            year: 2026, month: 12, day: 4, hour: 0, minute: 30, second: 15,
        });
        expect(localParts('Europe/Amsterdam', new Date('2026-07-01T22:05:00Z'))).toEqual({
            year: 2026, month: 7, day: 2, hour: 0, minute: 5, second: 0,
        });
    });

    it('converts a local time to UTC in winter and in summer', () => {
        expect(zonedTimeToUtc('Europe/Amsterdam', 2026, 12, 4, 6, 0).toISOString()).toBe('2026-12-04T05:00:00.000Z');
        expect(zonedTimeToUtc('Europe/Amsterdam', 2026, 7, 1, 6, 0).toISOString()).toBe('2026-07-01T04:00:00.000Z');
        expect(zonedTimeToUtc('UTC', 2026, 12, 4, 6, 0).toISOString()).toBe('2026-12-04T06:00:00.000Z');
        expect(zonedTimeToUtc('America/New_York', 2026, 12, 4, 6, 0).toISOString()).toBe('2026-12-04T11:00:00.000Z');
    });

    it('handles the days on which the clock changes', () => {
        // 29 March 2026: 02:00 becomes 03:00. 25 October 2026: 03:00 becomes 02:00.
        expect(zonedTimeToUtc('Europe/Amsterdam', 2026, 3, 29, 6, 0).toISOString()).toBe('2026-03-29T04:00:00.000Z');
        expect(zonedTimeToUtc('Europe/Amsterdam', 2026, 10, 25, 6, 0).toISOString()).toBe('2026-10-25T05:00:00.000Z');
        expect(zonedTimeToUtc('Europe/Amsterdam', 2026, 3, 29, 1, 30).toISOString()).toBe('2026-03-29T00:30:00.000Z');
    });

    it('rolls a day past the end of the month into the next month', () => {
        expect(zonedTimeToUtc('Europe/Amsterdam', 2026, 12, 32, 6, 0).toISOString()).toBe('2027-01-01T05:00:00.000Z');
    });

    it('formats without milliseconds', () => {
        expect(toIsoSeconds(new Date('2026-12-05T05:00:00.123Z'))).toBe('2026-12-05T05:00:00Z');
    });

    it('parses HH:MM and rejects anything else', () => {
        expect(parseClockTime('06:00')).toEqual({ hour: 6, minute: 0 });
        expect(parseClockTime('6:05')).toEqual({ hour: 6, minute: 5 });
        expect(parseClockTime(' 23:59 ')).toEqual({ hour: 23, minute: 59 });
        expect(parseClockTime('24:00')).toBeNull();
        expect(parseClockTime('06:60')).toBeNull();
        expect(parseClockTime('6')).toBeNull();
        expect(parseClockTime('zes uur')).toBeNull();
    });
});
