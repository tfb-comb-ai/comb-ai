// @ts-nocheck
import { type LightdashProjectParameter } from '../types/lightdashProjectConfig';
import { type ParameterValue } from '../types/parameters';
import { TimeFrames } from '../types/timeFrames';
import { formatDate } from '../utils/formatting';





export const TODAY_PARAMETER_DEFAULT = 'today';

export const isTodayParameterDefault = (
    definition: LightdashProjectParameter,
): boolean =>
    definition.type === 'date' &&
    definition.default === TODAY_PARAMETER_DEFAULT;







export const resolveParameterDefault = (
    definition: LightdashProjectParameter,
    now: Date = new Date(),
    timezone?: string,
): ParameterValue | undefined =>
    isTodayParameterDefault(definition)
        ? formatDate(now, TimeFrames.DAY, false, timezone)
        : definition.default;
