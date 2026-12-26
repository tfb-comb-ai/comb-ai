// @ts-nocheck
import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';

dayjs.extend(utc);
dayjs.extend(timezone);

const WALL_CLOCK_FORMAT = 'YYYY-MM-DDTHH:mm:ss';





export const shiftToProjectTimezone = (
    value: Date,
    projectTimezone: string,
): Date => {
    const wallClock = dayjs(value)
        .tz(projectTimezone)
        .format(WALL_CLOCK_FORMAT);
    return dayjs(wallClock).toDate();
};

export const unshiftFromProjectTimezone = (
    date: Date,
    projectTimezone: string,
): Date => {
    const wallClock = dayjs(date).format(WALL_CLOCK_FORMAT);
    return dayjs.tz(wallClock, projectTimezone).toDate();
};
