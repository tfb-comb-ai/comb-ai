// @ts-nocheck
import cronstrue from 'cronstrue';
import { getArrayValue } from './accessors';

export function getTzMinutesOffset(oldTz: string, newTz: string) {
    const date = new Date();
    const oldFormattedString = date.toLocaleString('en-US', {
        timeZone: oldTz,
    });
    const newFormattedString = date.toLocaleString('en-US', {
        timeZone: newTz,
    });
    const dateInOldZone = new Date(oldFormattedString);
    const dateInNewZone = new Date(newFormattedString);
    return Math.round(
        (dateInNewZone.getTime() - dateInOldZone.getTime()) / (1000 * 60),
    );
}

export function formatMinutesOffset(offsetMins: number) {
    const sign = offsetMins >= 0 ? '+' : '-';
    const absOffset = Math.abs(offsetMins);
    const hours = Math.floor(absOffset / 60);
    const minutes = absOffset % 60;
    const paddedHours = String(hours).padStart(2, '0');
    const paddedMinutes = String(minutes).padStart(2, '0');
    return `${sign}${paddedHours}:${paddedMinutes}`;
}

export function getTimezoneLabel(timezone: string | undefined) {
    if (timezone === undefined) return undefined;

    const minsOffset = getTzMinutesOffset('UTC', timezone);
    const offsetString = formatMinutesOffset(minsOffset);
    const keyWithNoUnderscores = timezone.replaceAll('_', ' ');

    const labelText =
        timezone === 'UTC'
            ? keyWithNoUnderscores
            : `(UTC ${offsetString}) ${keyWithNoUnderscores}`;
    return labelText;
}

export function getHumanReadableCronExpression(
    cronExpression: string | undefined,
    timezone: string,
) {
    if (!cronExpression) return '';

    const value = cronstrue.toString(cronExpression, {
        verbose: true,
        throwExceptionOnParseError: false,
    });

    const minsOffset = getTzMinutesOffset('UTC', timezone);
    const offsetString = formatMinutesOffset(minsOffset);

    const valueWithTimezone = value
        .replaceAll(' PM', ` PM (UTC ${offsetString})`)
        .replaceAll(' AM', ` AM (UTC ${offsetString})`);

    return (
        getArrayValue(valueWithTimezone, 0).toLowerCase() +
        valueWithTimezone.slice(1)
    );
}

export type CronCadence = 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly';

const isFixedCronField = (field: string): boolean => /^\d+$/.test(field.trim());

const isWildcardCronField = (field: string): boolean => field.trim() === '*';







export function getCronCadence(
    cronExpression: string,
): CronCadence | undefined {
    const fields = cronExpression.trim().split(/\s+/);
    if (fields.length !== 5) return undefined;

    const [minute, hour, dayOfMonth, month, dayOfWeek] = fields.map((field) =>
        field.trim(),
    );
    if (
        minute === undefined ||
        hour === undefined ||
        dayOfMonth === undefined ||
        month === undefined ||
        dayOfWeek === undefined
    ) {
        return undefined;
    }


    if (!isFixedCronField(minute)) return undefined;

    if (
        isWildcardCronField(hour) &&
        isWildcardCronField(dayOfMonth) &&
        isWildcardCronField(month) &&
        isWildcardCronField(dayOfWeek)
    ) {
        return 'hourly';
    }

    if (!isFixedCronField(hour)) return undefined;

    const hasDayOfWeek = isFixedCronField(dayOfWeek);
    const hasDayOfMonth = isFixedCronField(dayOfMonth);
    const hasMonth = isFixedCronField(month);

    if (
        isWildcardCronField(dayOfMonth) &&
        isWildcardCronField(month) &&
        isWildcardCronField(dayOfWeek)
    ) {
        return 'daily';
    }
    if (hasDayOfWeek && isWildcardCronField(dayOfMonth) && !hasMonth) {
        return isWildcardCronField(month) ? 'weekly' : undefined;
    }
    if (hasDayOfMonth && isWildcardCronField(dayOfWeek)) {
        if (isWildcardCronField(month)) return 'monthly';
        if (hasMonth) return 'yearly';
    }

    return undefined;
}

export function isValidFrequency(cronExpression: string): boolean {




    const cronParts = cronExpression.trim().split(' ');
    if (cronParts.length !== 5) {

        return false;
    }
    const [minutePart] = cronParts;
    if (minutePart === undefined) {
        return false;
    }
    if (
        minutePart.includes('/') ||
        minutePart.includes(',') ||
        minutePart.includes('-')
    ) {

        return false;
    }
    if (minutePart === '*') {

        return false;
    }

    return true;
}

export function isValidTimezone(timezone: string | undefined): boolean {
    if (timezone === undefined) return true;

    try {
        Intl.DateTimeFormat('en-US', { timeZone: timezone });
        return true;
    } catch (e) {
        return false;
    }
}
