// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Group, Switch, TextInput } from '@mantine/core';
import { useCallback, type FC } from 'react';
import { useToggle } from 'react-use';
import useTracking from '../../../../providers/Tracking/useTracking';
import { EventName } from '../../../../types/Events';
import { Config } from '../../common/Config';

type Props = {
    label: string;
    min: string | undefined;
    max: string | undefined;
    setMin: (value: string | undefined) => void;
    setMax: (value: string | undefined) => void;
};

export const AxisMinMax: FC<Props> = ({ label, min, max, setMin, setMax }) => {
const shuziBiLocale = shuziBiUseLocale();

    const [isAuto, toggleAuto] = useToggle(!(min || max));
    const { track } = useTracking();

    const clearRange = useCallback(() => {
        if (!isAuto) {
            setMin(undefined);
            setMax(undefined);
        }
        return;
    }, [isAuto, setMin, setMax]);

    return (
        <Group wrap="nowrap" gap="xs">
            <Switch
                size="xs"
                label={isAuto && label}
                checked={isAuto}
                onChange={() => {
                    toggleAuto((prev: boolean) => !prev);

                    clearRange();
                    track({
                        name: EventName.CUSTOM_AXIS_RANGE_TOGGLE_CLICKED,
                        properties: {
                            custom_axis_range: isAuto,
                        },
                    });
                }}
            />
            {!isAuto && (
                <Group wrap="nowrap" gap="xs">
                    <Config.Label><ShuziBiText i18nKey="lightdash:ui_min_99365b30" /></Config.Label>
                    <TextInput
                        size="xs"
                        placeholder={shuziBiTranslate("lightdash:ui_min_99365b30")}
                        defaultValue={min || undefined}
                        onBlur={(e) => setMin(e.currentTarget.value)}
                    />
                    <Config.Label><ShuziBiText i18nKey="lightdash:ui_max_a53b6469" /></Config.Label>
                    <TextInput
                        size="xs"
                        placeholder={shuziBiTranslate("lightdash:ui_max_a53b6469")}
                        defaultValue={max || undefined}
                        onBlur={(e) => setMax(e.currentTarget.value)}
                    />
                </Group>
            )}
        </Group>
    );
};
