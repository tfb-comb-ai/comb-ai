// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, biTranslateSource as shuziBiTranslateSource, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    friendlyName,
    isDateFilterRule,
    isWithValueFilter,
    type CompiledMetric,
    type Dimension,
    type Metric,
} from '@lightdash/common';
import {
    Badge,
    Box,
    Button,
    Code,
    Divider,
    Group,
    Popover,
    Stack,
    Text,
    Title,
    Tooltip,
    useMantineTheme,
} from '@mantine/core';
import { IconArrowRight, IconCode } from '@tabler/icons-react';
import ReactMarkdownPreview from '@uiw/react-markdown-preview';
import { Fragment, useState, type FC, type PropsWithChildren } from 'react';
import rehypeExternalLinks from 'rehype-external-links';
import { sanitizeMarkdown } from '@/lightdash/adapter/shims/markdown'; // SHUZI-PATCH
import {
    explorerActions,
    useExplorerDispatch,
} from '../../../../features/explorer/store';
import { rehypeRemoveHeaderLinks } from '../../../../utils/markdownUtils';
import FieldIcon from '../../../common/Filters/FieldIcon';
import { filterOperatorLabel } from '../../../common/Filters/FilterInputs/constants';
import MantineIcon from '../../../common/MantineIcon';
import classes from './ItemDetailPreview.module.css';
import { ITEM_DETAIL_PREVIEW_TRANSITION_PROPS } from './itemDetailPreviewTransition';

export const MetricTypeBadge: FC<{ type: string }> = ({ type }) => { const shuziBiLocale = shuziBiUseLocale(); return (
    <Badge className={classes.metricTypeBadge} color="indigo" p={2}>
        {shuziBiTranslateSource(friendlyName(type))}
    </Badge>
); };






export const ItemDetailMarkdown: FC<{ source: string }> = ({ source }) => {
    const theme = useMantineTheme();
    return (
        <ReactMarkdownPreview
            className={classes.markdown}
            skipHtml
            components={{
                h1: ({ children }) => <Title order={2}>{children}</Title>,
                h2: ({ children }) => <Title order={3}>{children}</Title>,
                h3: ({ children }) => <Title order={4}>{children}</Title>,
                table: ({ children }) => (
                    <table className={classes.markdownTable}>{children}</table>
                ),
                th: ({ children }) => (
                    <th className={classes.markdownCell}>{children}</th>
                ),
                td: ({ children }) => (
                    <td className={classes.markdownCell}>{children}</td>
                ),
            }}
            rehypePlugins={[
                ...sanitizeMarkdown(), // SHUZI-PATCH
                [rehypeExternalLinks, { target: '_blank' }],
            ]}
            rehypeRewrite={rehypeRemoveHeaderLinks}
            source={source}
            disallowedElements={['img']}
            style={{
                fontSize: theme.fontSizes.sm,
                color: theme.colors.ldGray[7],
                backgroundColor: 'transparent',
            }}
        />
    );
};

const SourceFieldRow: FC<{ label: string; field: Dimension | Metric }> = ({
    label,
    field,
}) => (
    <>
        <Divider color="ldGray.2" />
        <Stack gap={4}>
            <Text fz="xs" fw={500} c="ldDark.7">
                {label}
            </Text>
            <Group gap="xs" wrap="nowrap">
                <FieldIcon item={field} size="sm" />
                <Text fz="xs" c="ldGray.7">
                    {field.tableLabel}
                </Text>
                <Text fz="xs" fw={500} c="ldDark.7">
                    {field.label || field.name}
                </Text>
            </Group>
        </Stack>
    </>
);





export const ItemDetailPreview: FC<{
    description?: string;
    onViewDescription: () => void;
    metricInfo?: {
        type: string;
        sql: string;
        compiledSql: string;
        name: string;
        filters?: CompiledMetric['filters'];
        baseDimension?: Dimension;
        baseMetric?: Metric;
    };
}> = ({ description, onViewDescription, metricInfo }) => {
const shuziBiLocale = shuziBiUseLocale();









    const isTruncated =
        (description && description.length > 180) ||
        (description && description.split('\n').length > 2);

    const [showCompiled, setShowCompiled] = useState(false);

    return (
        <Stack gap="sm">
            {metricInfo && (
                <>
                    <Group gap="xs" justify="space-between">
                        <Text fz="sm" fw={500} c="ldDark.7">
                            {metricInfo.name}
                        </Text>
                        <MetricTypeBadge type={metricInfo.type} />
                    </Group>
                    {metricInfo.baseDimension && (
                        <SourceFieldRow
                            label={shuziBiTranslate("lightdash:ui_source_field_20b8fa8b")}
                            field={metricInfo.baseDimension}
                        />
                    )}
                    {metricInfo.baseMetric && (
                        <SourceFieldRow
                            label={shuziBiTranslate("lightdash:native_metrics_connectionSource")}
                            field={metricInfo.baseMetric}
                        />
                    )}
                </>
            )}
            {description && (
                <Box
                    mah={120}
                    style={{
                        overflow: 'hidden',

                        maskImage: isTruncated
                            ? 'linear-gradient(180deg, white 0%, white 80%, transparent 100%)'
                            : undefined,
                    }}
                >
                    <Stack gap="xs">
                        {metricInfo && (
                            <>
                                <Divider color="ldGray.2" />
                                <Text fz="xs" fw={500} c="ldDark.7"> <ShuziBiText i18nKey="lightdash:ui_description_eb78cff1" /> </Text>
                            </>
                        )}

                        <ItemDetailMarkdown source={description} />
                    </Stack>
                </Box>
            )}
            {isTruncated && (
                <Box ta="right">
                    <Button
                        variant="subtle"
                        size="compact-sm"
                        rightSection={
                            <MantineIcon icon={IconArrowRight} size="sm" />
                        }
                        onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                            e.preventDefault();
                            onViewDescription();
                        }}
                    > <ShuziBiText i18nKey="lightdash:ui_read_full_description_13dd5bf6" /> </Button>
                </Box>
            )}
            {metricInfo && (
                <>
                    <Divider color="ldGray.2" />
                    <Stack gap="xs">
                        <Group gap="xs" align="center" justify="space-between">
                            <Text fz="xs" fw={500} c="ldDark.7"> <ShuziBiText i18nKey="lightdash:ui_sql_4d712855" /> </Text>
                            <Tooltip
                                position="right"
                                label={
                                    showCompiled
                                        ? 'Show original SQL'
                                        : 'Show compiled SQL'
                                }
                            >
                                <Button
                                    variant="subtle"
                                    color="gray"
                                    onClick={(
                                        e: React.MouseEvent<HTMLButtonElement>,
                                    ) => {
                                        e.stopPropagation();
                                        setShowCompiled(!showCompiled);
                                    }}
                                    size="compact-xs"
                                    leftSection={
                                        <MantineIcon icon={IconCode} />
                                    }
                                >
                                    {showCompiled
                                        ? 'Original SQL'
                                        : 'Compiled SQL'}
                                </Button>
                            </Tooltip>
                        </Group>
                        <Code maw={400}>
                            {showCompiled
                                ? metricInfo.compiledSql
                                : metricInfo.sql}
                        </Code>
                        {metricInfo.filters &&
                            metricInfo.filters.length > 0 && (
                                <>
                                    <Divider color="ldGray.2" />
                                    <Text fz="xs" fw={500} c="ldDark.7"> <ShuziBiText i18nKey="lightdash:ui_filters_b7ca5e11" /> </Text>
                                    {metricInfo.filters.map((filter) => {
                                        const operationLabel =
                                            shuziBiTranslateSource(filterOperatorLabel[
                                                filter.operator
                                            ]);

                                        return (
                                            <Group key={filter.id} gap={4}>
                                                <Code fz="xs" fw={500}>
                                                    {filter.target.fieldRef}
                                                </Code>
                                                <Text fz="xs" fw={500}>
                                                    {operationLabel}
                                                </Text>
                                                {}
                                                <Code fz="xs">
                                                    {isWithValueFilter(
                                                        filter.operator,
                                                    )
                                                        ? filter.values
                                                              ?.map(
                                                                  (value) =>
                                                                      value,
                                                              )
                                                              .join(', ')
                                                        : ''}
                                                    {isDateFilterRule(
                                                        filter,
                                                    ) && (
                                                        <Fragment>
                                                            {' '}
                                                            {filter.settings
                                                                ?.completed
                                                                ? 'completed'
                                                                : ''}
                                                            {
                                                                filter.settings
                                                                    ?.unitOfTime
                                                            }
                                                        </Fragment>
                                                    )}
                                                </Code>
                                            </Group>
                                        );
                                    })}
                                </>
                            )}
                    </Stack>
                </>
            )}
        </Stack>
    );
};




export const TableItemDetailPreview = ({
    showPreview,
    closePreview,
    label,
    description,

    offset = 20,
    tableMetadata,
    children,
}: PropsWithChildren<{
    showPreview: boolean;
    closePreview: () => void;
    description?: string;
    label: string;
    offset?: number;
    tableMetadata?: {
        name: string;
        dbtPackageName?: string;
        ymlPath?: string;
        sqlPath?: string;
    };
}>) => {
    const dispatch = useExplorerDispatch();

    const onOpenDescriptionView = () => {
        closePreview();
        dispatch(
            explorerActions.openItemDetail({
                itemType: 'table',
                label,
                description,
                tableMetadata,
            }),
        );
    };

    return (
        <Popover
            opened={showPreview}
            keepMounted={false}
            disabled={!description}
            position="right"
            withArrow
            offset={offset}
            transitionProps={ITEM_DETAIL_PREVIEW_TRANSITION_PROPS}
        >
            <Popover.Target>{children}</Popover.Target>
            <Popover.Dropdown




                maw={500}
                p="md"
                className={classes.previewDropdown}




                onClick={(event) => event.stopPropagation()}
            >
                <ItemDetailPreview
                    onViewDescription={onOpenDescriptionView}
                    description={description}
                />
            </Popover.Dropdown>
        </Popover>
    );
};
