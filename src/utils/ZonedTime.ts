export interface LocalDateTime {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
    second: number;
}

/** Wall-clock fields of an instant in an IANA time zone. */
export function localParts(timeZone: string, instant: Date): LocalDateTime {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    }).formatToParts(instant);
    const read = (type: string): number =>
        Number(parts.find(part => part.type === type)?.value ?? 0);

    return {
        year: read('year'),
        month: read('month'),
        day: read('day'),
        hour: read('hour'),
        minute: read('minute'),
        second: read('second'),
    };
}

/**
 * The instant at which a wall clock in `timeZone` shows the given date and time.
 * `day` may run past the end of the month; it is normalised like `Date.UTC`.
 * A time inside a daylight-saving gap resolves to a nearby valid instant.
 */
export function zonedTimeToUtc(
    timeZone: string,
    year: number,
    month: number,
    day: number,
    hour: number,
    minute: number,
): Date {
    const wall = Date.UTC(year, month - 1, day, hour, minute);
    let guess = wall;
    for (let pass = 0; pass < 2; pass++) {
        const shown = localParts(timeZone, new Date(guess));
        const shownAsUtc = Date.UTC(
            shown.year, shown.month - 1, shown.day, shown.hour, shown.minute, shown.second,
        );
        guess += wall - shownAsUtc;
    }
    return new Date(guess);
}

/** UTC ISO 8601 without milliseconds, the form the BLOOMIN8 firmware uses. */
export function toIsoSeconds(instant: Date): string {
    return instant.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export interface ClockTime {
    hour: number;
    minute: number;
}

/** Parses `HH:MM` (24-hour). Returns null when the value is not a valid time. */
export function parseClockTime(value: string): ClockTime | null {
    const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
    if (!match) {
        return null;
    }
    return { hour: Number(match[1]), minute: Number(match[2]) };
}
