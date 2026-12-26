// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    Center,
    Divider,
    SegmentedControl,
    Select,
    Text,
    Tooltip,
    useMatches,
    type SegmentedControlProps,
} from '@mantine/core';
import { IconInfoCircle } from '@tabler/icons-react';
import React from 'react';
import MantineIcon from '../MantineIcon';
import styles from './AdminContentViewFilter.module.css';

export type ContentViewValue = 'shared' | 'shared-with-me' | 'all';

type AdminContentViewFilterProps = {
    withDivider?: boolean;
    segmentedControlProps?: Omit<
        SegmentedControlProps,
        'data' | 'value' | 'onChange'
    >;
    value: ContentViewValue;
    onChange: (value: ContentViewValue) => void;

    withSharedWithMe?: boolean;

    withAdminView?: boolean;
};

const AdminContentViewFilter: React.FC<AdminContentViewFilterProps> = ({
    withDivider = true,
    segmentedControlProps,
    value,
    onChange,
    withSharedWithMe = false,
    withAdminView = true,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const compact = useMatches(
        { base: true, sm: false },
        { getInitialValueInEffect: false },
    );
    if (compact) {
        return (
            <Select
                aria-label={shuziBiTranslate("lightdash:ui_content_view_502ceaad")}
                miw={112}
                maw={160}
                flex="1 1 112px"
                value={value}
                allowDeselect={false}
                onChange={(next) => {
                    if (
                        next === 'shared' ||
                        next === 'shared-with-me' ||
                        next === 'all'
                    )
                        onChange(next);
                }}
                data={[
                    { value: 'shared', label: shuziBiTranslate("lightdash:ui_spaces_da87614e") },
                    ...(withSharedWithMe
                        ? [{ value: 'shared-with-me', label: shuziBiTranslate("lightdash:ui_shared_with_me_259dc724") }]
                        : []),
                    ...(withAdminView
                        ? [{ value: 'all', label: shuziBiTranslate("lightdash:ui_admin_content_view_499df6ff") }]
                        : []),
                ]}
            />
        );
    }
    return (
        <>
            {withDivider && (
                <Divider
                    orientation="vertical"
                    w={1}
                    h={20}
                    className={styles.divider}
                />
            )}

            <SegmentedControl
                size="xs"
                {...segmentedControlProps}
                data={[
                    {
                        value: 'shared',
                        label: (
                            <Center px={'xxs'}>
                                <Text fz="sm" c="ldDark.9"> <ShuziBiText i18nKey="lightdash:ui_spaces_da87614e" /> </Text>
                            </Center>
                        ),
                    },
                    ...(withSharedWithMe
                        ? [
                              {
                                  value: 'shared-with-me',
                                  label: (
                                      <Center px={'xxs'}>
                                          <Text fz="sm" c="ldDark.9"> <ShuziBiText i18nKey="lightdash:ui_shared_with_me_259dc724" /> </Text>
                                      </Center>
                                  ),
                              },
                          ]
                        : []),
                    ...(withAdminView
                        ? [
                              {
                                  value: 'all',
                                  label: (
                                      <Center px={'xxs'}>
                                          <Tooltip
                                              position="top"
                                              label={
                                                  'View all public and private spaces in your organization'
                                              }
                                          >
                                              <MantineIcon
                                                  icon={IconInfoCircle}
                                                  color="dimmed"
                                              />
                                          </Tooltip>
                                          <Text fz="sm" c="ldDark.9" ml={'xxs'}> <ShuziBiText i18nKey="lightdash:ui_admin_content_view_499df6ff" /> </Text>
                                      </Center>
                                  ),
                              },
                          ]
                        : []),
                ]}
                value={value}
                onChange={(newValue) => {
                    onChange(newValue as ContentViewValue);
                }}
            />
        </>
    );
};

export default AdminContentViewFilter;
