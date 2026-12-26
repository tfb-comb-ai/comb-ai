// @ts-nocheck
import moment from 'moment-timezone';
import { formatTimestamp } from '../utils/formatting';
import { SupportedDbtAdapter } from './dbt';
import { ParameterError } from './errors';
import {
    type CreateWarehouseCredentials,
    type WarehouseTypes,
} from './projects';
import { TimeFrames } from './timeFrames';



export type DataTimezonePreviewNaive = {
    interpretedAs: string;
    raw: string;
    readAs: string;
    rendered: string;
};



export type DataTimezonePreviewAware = {
    raw: string;
    rendered: string;
};


export type ApiDataTimezonePreviewResults = {
    projectTimezone: string;
    dataTimezoneApplies: boolean;
    naive: DataTimezonePreviewNaive;
    aware: DataTimezonePreviewAware;
};

export type ApiDataTimezonePreview = {
    status: 'ok';
    results: ApiDataTimezonePreviewResults;
};






export type DataTimezonePreviewRequest =
    | {
          mode: 'create';
          credentials: CreateWarehouseCredentials;
      }
    | {
          mode: 'edit';
          projectUuid: string;
          warehouseType: WarehouseTypes;
          dataTimezone: string | null;
      };





const sessionUtcStringSql: Record<
    SupportedDbtAdapter,
    (wallClock: string) => string
> = {
    [SupportedDbtAdapter.POSTGRES]: (w) =>
        `to_char((TIMESTAMP '${w}')::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`,
    [SupportedDbtAdapter.REDSHIFT]: (w) =>
        `to_char((TIMESTAMP '${w}')::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`,
    [SupportedDbtAdapter.DUCKDB]: (w) =>
        `strftime((TIMESTAMP '${w}')::TIMESTAMPTZ AT TIME ZONE 'UTC', '%Y-%m-%d %H:%M:%S')`,
    [SupportedDbtAdapter.SNOWFLAKE]: (w) =>
        `TO_CHAR(CONVERT_TIMEZONE('UTC', '${w}'::TIMESTAMP_NTZ), 'YYYY-MM-DD HH24:MI:SS')`,
    [SupportedDbtAdapter.DATABRICKS]: (w) =>
        `date_format(to_utc_timestamp('${w}', current_timezone()), 'yyyy-MM-dd HH:mm:ss')`,
    [SupportedDbtAdapter.SPARK]: (w) =>
        `date_format(to_utc_timestamp('${w}', current_timezone()), 'yyyy-MM-dd HH:mm:ss')`,
    [SupportedDbtAdapter.TRINO]: (w) =>
        `format_datetime(CAST(TIMESTAMP '${w}' AS timestamp with time zone) AT TIME ZONE 'UTC', 'yyyy-MM-dd HH:mm:ss')`,
    [SupportedDbtAdapter.ATHENA]: (w) =>
        `format_datetime(CAST(TIMESTAMP '${w}' AS timestamp with time zone) AT TIME ZONE 'UTC', 'yyyy-MM-dd HH:mm:ss')`,
    [SupportedDbtAdapter.CLICKHOUSE]: (w) =>
        `toString(toTimeZone(toDateTime('${w}'), 'UTC'))`,


    [SupportedDbtAdapter.BIGQUERY]: (w) =>
        `FORMAT_TIMESTAMP('%Y-%m-%d %H:%M:%S', TIMESTAMP('${w}'), 'UTC')`,
};

const NAIVE_WALL_CLOCK_FORMAT = 'YYYY-MM-DD HH:mm:ss';
const NAIVE_WALL_CLOCK_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const RENDER_FORMAT = 'YYYY-MM-DD, HH:mm:ss';



export const currentUtcWallClock = (): string =>
    moment.utc().format(NAIVE_WALL_CLOCK_FORMAT);



export const buildDataTimezonePreviewSql = (
    adapterType: SupportedDbtAdapter,
    nowWallClock: string,
): string => {
    if (!NAIVE_WALL_CLOCK_RE.test(nowWallClock)) {
        throw new ParameterError('Invalid timestamp');
    }
    return `SELECT ${sessionUtcStringSql[adapterType](
        nowWallClock,
    )} AS naive_instant`;
};


const renderInZone = (instant: moment.MomentInput, timezone: string): string =>
    formatTimestamp(instant, TimeFrames.SECOND, false, timezone);



const renderAtOffset = (
    instant: moment.MomentInput,
    offsetMinutes: number,
): string =>
    moment.utc(instant).utcOffset(offsetMinutes).format(`${RENDER_FORMAT} (Z)`);


const offsetLabel = (offsetMinutes: number): string =>
    offsetMinutes === 0
        ? 'UTC'
        : `UTC${moment.utc().utcOffset(offsetMinutes).format('Z')}`;



const readColumn = (row: Record<string, unknown>, name: string): unknown => {
    if (name in row) return row[name];
    const key = Object.keys(row).find(
        (k) => k.toLowerCase() === name.toLowerCase(),
    );
    return key === undefined ? undefined : row[key];
};

export const buildDataTimezonePreviewResponse = ({
    row,
    nowWallClock,
    projectTimezone,
    dataTimezone,
}: {
    row: Record<string, unknown>;
    nowWallClock: string;
    projectTimezone: string;
    dataTimezone: string | undefined;
}): ApiDataTimezonePreviewResults => {

    const naiveInstant = moment.utc(
        readColumn(row, 'naive_instant') as moment.MomentInput,
        NAIVE_WALL_CLOCK_FORMAT,
    );



    const sentAsUtc = moment.utc(nowWallClock, NAIVE_WALL_CLOCK_FORMAT);
    const sessionOffsetMinutes = sentAsUtc.diff(naiveInstant, 'minutes');


    const honored =
        dataTimezone !== undefined &&
        moment
            .tz(nowWallClock, NAIVE_WALL_CLOCK_FORMAT, dataTimezone)
            .utcOffset() === sessionOffsetMinutes;


    const awareInstant = moment.utc(nowWallClock, NAIVE_WALL_CLOCK_FORMAT);

    return {
        projectTimezone,
        dataTimezoneApplies: dataTimezone !== undefined,
        naive: {
            interpretedAs:
                honored && dataTimezone
                    ? dataTimezone
                    : offsetLabel(sessionOffsetMinutes),
            raw: sentAsUtc.format(RENDER_FORMAT),
            readAs: renderAtOffset(naiveInstant, sessionOffsetMinutes),
            rendered: renderInZone(naiveInstant, projectTimezone),
        },
        aware: {
            raw: renderInZone(awareInstant, 'UTC'),
            rendered: renderInZone(awareInstant, projectTimezone),
        },
    };
};
