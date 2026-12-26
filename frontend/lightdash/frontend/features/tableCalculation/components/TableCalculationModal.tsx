// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    CommercialFeatureFlags,
    CustomFormatType,
    getErrorMessage,
    getItemId,
    isFormulaTableCalculation,
    isSqlTableCalculation,
    isTemplateTableCalculation,
    NumberSeparator,
    TableCalculationTotalMode,
    TableCalculationType,
    type CustomFormat,
    type GeneratedFormulaTableCalculation,
    type TableCalculation,
    type TableCalculationTemplate,
} from '@lightdash/common';
import { SUPPORTED_DIALECTS, type Dialect } from '@lightdash/formula';
import {
    ActionIcon,
    Anchor,
    Box,
    Button,
    CopyButton,
    Divider,
    Group,
    HoverCard,
    Loader,
    Popover,
    Select,
    Stack,
    Text,
    TextInput,
    Tooltip,
    type ComboboxItem,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import {
    IconAlertTriangle,
    IconBook, // SHUZI-PATCH
    IconCalculator,
    IconCheck,
    IconCopy,
    IconLock,
    IconMaximize,
    IconMinimize,
    IconSparkles,
    IconWand,
} from '@tabler/icons-react';
import {
    lazy,
    Suspense,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type FC,
} from 'react';
import { useToggle } from 'react-use';
import { type ValueOf } from 'type-fest';
import MantineIcon from '../../../components/common/MantineIcon';
import MantineModal from '../../../components/common/MantineModal';
import {
    selectCustomDimensions,
    selectMetricQuery,
    selectTableCalculations,
    selectTableName,
    useExplorerSelector,
} from '../../../features/explorer/store';
import useHealth from '../../../hooks/health/useHealth';
import useToaster from '../../../hooks/toaster/useToaster';
import { useConvertSqlToFormula } from '../../../hooks/useConvertSqlToFormula';
import { useExplore } from '../../../hooks/useExplore';
import { useProject } from '../../../hooks/useProject';
import { useProjectUuid } from '../../../hooks/useProjectUuid';
import { useCannotAuthorCustomSqlTableCalculations } from '../../../hooks/user/useCannotAuthorCustomSqlTableCalculations';
import { useServerFeatureFlag } from '../../../hooks/useServerOrClientFeatureFlag';
import { getUniqueTableCalculationName } from '../utils';
import { FormatRow } from './FormatRow/FormatRow';
import { FormulaForm, type FormulaFormHandle } from './FormulaForm/FormulaForm';
import classes from './TableCalculationModal.module.css';
import { TemplateViewer } from './TemplateViewer/TemplateViewer';

const SqlForm = lazy(() =>
    import('./SqlForm').then((module) => ({ default: module.SqlForm })),
);

export type TableCalculationSaveMeta = {
    mode: 'sql' | 'template' | 'formula';
    generatedByAi: boolean;
};

type Props = {
    opened: boolean;
    onClose: () => void;
    tableCalculation?: TableCalculation;
    onSave: (
        tableCalculation: TableCalculation,
        meta: TableCalculationSaveMeta,
    ) => void;
};

type TableCalculationFormInputs = {
    name: string;
    sql: string;
    formula: string;
    format: CustomFormat;
    type?: TableCalculationType;
    totalMode?: TableCalculationTotalMode;
};

const totalModeMeta: Record<
    TableCalculationTotalMode,
    { label: string; description: string }
> = {
    [TableCalculationTotalMode.FORMULA]: {
        get label() { return shuziBiTranslate("lightdash:ui_apply_calculation_to_the_totals_c0a3e859"); },
        get description() { return shuziBiTranslate("lightdash:ui_runs_the_formula_over_the_totals_of_the_columns_it_references_best_for_ratios_and_percentages_91ef3e38"); },
    },
    [TableCalculationTotalMode.SUM_OF_ROWS]: {
        get label() { return shuziBiTranslate("lightdash:ui_sum_of_the_row_values_35b16965"); },
        get description() { return shuziBiTranslate("lightdash:ui_adds_up_the_calculation_s_value_from_every_row_best_for_row_level_transformations_d26a29c7"); },
    },
    [TableCalculationTotalMode.NONE]: {
        get label() { return shuziBiTranslate("lightdash:ui_no_totals_10f27a0a"); },
        get description() { return shuziBiTranslate("lightdash:ui_shows_no_totals_for_this_calculation_12e5767c"); },
    },
};

const totalModeOptions = Object.entries(totalModeMeta).map(
    ([value, { label }]) => ({ value, label }),
);



const renderTotalModeOption = ({
    option,
    checked,
}: {
    option: ComboboxItem;
    checked?: boolean;
}) => {
    const meta = totalModeMeta[option.value as TableCalculationTotalMode];
    return (
        <Group flex={1} justify="space-between" wrap="nowrap" gap="xs">
            <Stack gap={0}>
                <Text size="sm">{meta.label}</Text>
                <Text size="xs" c="dimmed">
                    {meta.description}
                </Text>
            </Stack>
            {checked && <MantineIcon icon={IconCheck} size="sm" />}
        </Group>
    );
};

enum EditMode {
    SQL = 'sql',
    TEMPLATE = 'template',
    FORMULA = 'formula',
}





const createTourAction = {
    'data-tour-scope': 'manage:CustomSqlTableCalculations',
    'data-tour-step': '2',
    'data-tour-route': '/projects/:projectUuid/saved/:savedQueryUuid/edit',
    'data-tour-label': 'Create the calculation',
    'data-tour-title': 'Add a SQL table calculation',
    'data-tour-interactive': 'true',
    'data-tour-via':
        '[data-tour-nav="browse"] >> [data-tour-nav="all-charts"] >> [data-tour-anchor="chart-row"][data-tour-value="Orders over time"] >> [data-tour-anchor="edit-chart"] >> [data-tour-anchor="results-heading"] >> [data-tour-anchor="add-table-calculation"] >> [data-tour-anchor="table-calc-sql-mode"] >> [data-tour-anchor="table-calc-sql"] >> [data-tour-anchor="table-calc-name"]',
    'data-tour-docs': 'explore/table-calculations.mdx#intro:p3:2',
};
const TableCalculationModal: FC<Props> = ({
    opened,
    tableCalculation,
    onSave,
    onClose,
}) => {
const shuziBiLocale = shuziBiUseLocale();

const [isExpanded, toggleExpanded] = useToggle(false);

    const projectUuid = useProjectUuid();
    const { data: project } = useProject(projectUuid);
    const { data: health } = useHealth();




    const isFormulaSupported =
        !!project?.warehouseConnection &&
        (SUPPORTED_DIALECTS as readonly string[]).includes(
            project.warehouseConnection.type as Dialect,
        );

    const isAmbientAiEnabled = health?.ai?.isAmbientAiEnabled === true;
    const { data: customRolesFlag } = useServerFeatureFlag(
        CommercialFeatureFlags.CustomRoles,
    );
    const isCustomRolesEnabled =
        health?.isCustomRolesEnabled || customRolesFlag?.enabled;
    const requestContext = useMemo(() => {
        const tcLabel =
            tableCalculation?.displayName || 'this SQL table calculation';
        const chartUrl =
            typeof window !== 'undefined'
                ? window.location.href.replace(/\/edit\/?$/, '')
                : '';
        return { tcLabel, chartUrl };
    }, [tableCalculation?.displayName, shuziBiLocale]);
    const accessRequestMessage = useMemo(
        () =>
            isCustomRolesEnabled
                ? `Hi! Could you grant me 'Manage custom SQL table calculations' via a custom role? I need it to edit '${requestContext.tcLabel}' on this chart: ${requestContext.chartUrl}`
                : `Hi! Could you grant me SQL access for table calculations? I need to edit '${requestContext.tcLabel}' on this chart: ${requestContext.chartUrl}`,
        [requestContext, isCustomRolesEnabled, shuziBiLocale],
    );
    const changeRequestMessage = useMemo(
        () =>
            `Hi! Could you update the SQL of '${requestContext.tcLabel}' on this chart? ${requestContext.chartUrl}`,
        [requestContext, shuziBiLocale],
    );

    const isNewCalculation = !tableCalculation;
    const hasTemplate = tableCalculation
        ? isTemplateTableCalculation(tableCalculation)
        : false;
    const hasFormula = tableCalculation
        ? isFormulaTableCalculation(tableCalculation)
        : false;



    const defaultMode = tableCalculation
        ? hasFormula
            ? EditMode.FORMULA
            : hasTemplate
              ? EditMode.TEMPLATE
              : EditMode.SQL
        : isFormulaSupported
          ? EditMode.FORMULA
          : EditMode.SQL;
    const [editMode, setEditMode] = useState<EditMode>(defaultMode);

    useEffect(() => {
        if (isNewCalculation && isFormulaSupported) {
            setEditMode(EditMode.FORMULA);
        }
    }, [isNewCalculation, isFormulaSupported]);

    const { addToastError } = useToaster();

    const tableName = useExplorerSelector(selectTableName);
    const metricQuery = useExplorerSelector(selectMetricQuery);
    const { data: explore } = useExplore(tableName);
    const tableCalculations = useExplorerSelector(selectTableCalculations);
    const customDimensions = useExplorerSelector(selectCustomDimensions);

    const initialValues = useMemo(
        () => ({
            name: tableCalculation?.displayName || '',
            sql:
                tableCalculation && isSqlTableCalculation(tableCalculation)
                    ? tableCalculation.sql
                    : '',
            formula:
                tableCalculation && isFormulaTableCalculation(tableCalculation)
                    ? tableCalculation.formula
                    : '',
            type: tableCalculation?.type || TableCalculationType.NUMBER,
            totalMode:
                tableCalculation?.totalMode ||
                TableCalculationTotalMode.FORMULA,
            format: {
                type:
                    tableCalculation?.format?.type || CustomFormatType.DEFAULT,
                round: tableCalculation?.format?.round,
                separator:
                    tableCalculation?.format?.separator ||
                    NumberSeparator.DEFAULT,
                currency: tableCalculation?.format?.currency,
                compact: tableCalculation?.format?.compact,
                prefix: tableCalculation?.format?.prefix,
                suffix: tableCalculation?.format?.suffix,
                custom: tableCalculation?.format?.custom,
            },
        }),
        [tableCalculation, shuziBiLocale],
    );

    const existingItemIds = useMemo(() => {
        const ids = new Set<string>();
        tableCalculations.forEach((tc) => {
            ids.add(getItemId(tc).toLowerCase().trim());
        });
        (customDimensions ?? []).forEach((cd) => {
            ids.add(getItemId(cd).toLowerCase().trim());
        });
        return ids;
    }, [tableCalculations, customDimensions, shuziBiLocale]);

    const validateName = useCallback(
        (label: string) => {
            if (!label || !label.trim()) return 'Name is required';

            if (tableCalculation && tableCalculation.displayName === label) {
                return null;
            }

            const normalizedLabel = label.toLowerCase().trim();
            const isInvalid = existingItemIds.has(normalizedLabel);

            return isInvalid
                ? 'Table calculation/Dimension with this label already exists'
                : null;
        },
        [tableCalculation, existingItemIds, shuziBiLocale],
    );

    const template = useMemo(
        () =>
            tableCalculation && isTemplateTableCalculation(tableCalculation)
                ? tableCalculation.template
                : undefined,
        [tableCalculation, shuziBiLocale],
    );

    const [editedTemplate, setEditedTemplate] = useState<
        TableCalculationTemplate | undefined
    >(template);

    const form = useForm<TableCalculationFormInputs>({
        initialValues,
        validateInputOnBlur: true,
        validate: {
            name: validateName,
        },
    });

    const [formulaParseError, setFormulaParseError] = useState<string | null>(
        null,
    );
    const [isValidatingFormula, setIsValidatingFormula] = useState(false);
    const formulaFormRef = useRef<FormulaFormHandle>(null);
    const nameInputRef = useRef<HTMLInputElement>(null);

    const [sqlGeneratedByAi, setSqlGeneratedByAi] = useState(false);
    const [formulaGeneratedByAi, setFormulaGeneratedByAi] = useState(false);

    useEffect(() => {
        if (opened) {
            setSqlGeneratedByAi(false);
            setFormulaGeneratedByAi(false);
        }
    }, [opened]);

    const handleSqlAiApplied = useCallback(() => {
        setSqlGeneratedByAi(true);
    }, [shuziBiLocale]);

    const handleFormulaAiApply = useCallback(
        (result: GeneratedFormulaTableCalculation) => {
            const f = result.formula.startsWith('=')
                ? result.formula
                : `=${result.formula}`;
            form.setFieldValue('formula', f);
            if (!form.values.name.trim() && result.displayName) {
                form.setFieldValue('name', result.displayName);
            }
            if (
                form.values.type === TableCalculationType.NUMBER &&
                result.type &&
                result.type !== TableCalculationType.NUMBER
            ) {
                form.setFieldValue('type', result.type);
            }
            if (
                form.values.format.type === CustomFormatType.DEFAULT &&
                result.format &&
                result.format.type !== CustomFormatType.DEFAULT
            ) {
                form.setFieldValue('format', result.format);
            }
            setFormulaGeneratedByAi(true);
        },
        [form, shuziBiLocale],
    );

    const {
        convert: convertSqlToFormula,
        reset: resetConversion,
        result: conversionResult,
        isLoading: isConvertingSql,
        error: conversionError,
    } = useConvertSqlToFormula({
        projectUuid,
        explore,
        metricQuery,
    });

    const isExistingSqlCalc =
        !!tableCalculation && isSqlTableCalculation(tableCalculation);

    const cannotAuthorSqlTcs =
        useCannotAuthorCustomSqlTableCalculations(projectUuid) === true;
    const showConvertToFormulaButton =
        isExistingSqlCalc &&
        isFormulaSupported &&
        isAmbientAiEnabled &&
        editMode === EditMode.SQL;

    const showConversionPreview =
        editMode === EditMode.SQL &&
        (isConvertingSql || !!conversionResult || !!conversionError);

    useEffect(() => {
        if (!opened) {
            resetConversion();
        }
    }, [opened, resetConversion]);

    const handleConvertClick = useCallback(() => {
        convertSqlToFormula(form.values.sql);
    }, [convertSqlToFormula, form.values.sql, shuziBiLocale]);

    const handleConvertApply = useCallback(() => {
        if (!conversionResult) return;



        setEditMode(EditMode.FORMULA);
        const f = conversionResult.formula.startsWith('=')
            ? conversionResult.formula
            : `=${conversionResult.formula}`;
        form.setFieldValue('formula', f);
        setFormulaGeneratedByAi(true);
        resetConversion();
    }, [conversionResult, form, resetConversion, shuziBiLocale]);

    const handleConvertDiscard = useCallback(() => {
        resetConversion();
    }, [resetConversion, shuziBiLocale]);

    const handleConvertRetry = useCallback(() => {
        convertSqlToFormula(form.values.sql);
    }, [convertSqlToFormula, form.values.sql, shuziBiLocale]);

    const isFormulaInvalid =
        editMode === EditMode.FORMULA &&
        (!form.values.formula ||
            form.values.formula.trim().length === 0 ||
            formulaParseError !== null);

    const handleConfirm = useCallback(async () => {
        const validation = form.validate();
        if (validation.hasErrors) {



            nameInputRef.current?.scrollIntoView({
                behavior: 'smooth',
                block: 'center',
            });
            nameInputRef.current?.focus({ preventScroll: true });
            return;
        }

        if (editMode === EditMode.FORMULA) {


            setIsValidatingFormula(true);
            const parseError = await formulaFormRef.current?.validateNow();
            setIsValidatingFormula(false);
            if (parseError) {
                setFormulaParseError(parseError);
                return;
            }
        }

        const { name, sql, formula, format, type, totalMode } = form.values;
        try {
            const isNewCalculation = !tableCalculation;
            const nameChanged =
                tableCalculation && tableCalculation.displayName !== name;

            let finalName: string;
            if (isNewCalculation || nameChanged) {
                finalName = getUniqueTableCalculationName(
                    name,
                    tableCalculations,
                    tableCalculation,
                );
            } else {
                finalName = tableCalculation.name;
            }

            if (
                editMode === EditMode.TEMPLATE &&
                tableCalculation &&
                isTemplateTableCalculation(tableCalculation)
            ) {
                onSave(
                    {
                        name: finalName,
                        displayName: name,
                        format,
                        type,
                        totalMode,
                        template: editedTemplate ?? tableCalculation.template,
                    },
                    { mode: 'template', generatedByAi: false },
                );
            } else if (editMode === EditMode.FORMULA) {
                const normalizedFormula = formula.startsWith('=')
                    ? formula
                    : `=${formula}`;
                onSave(
                    {
                        name: finalName,
                        displayName: name,
                        format,
                        type,
                        totalMode,
                        formula: normalizedFormula,
                    },
                    {
                        mode: 'formula',
                        generatedByAi: formulaGeneratedByAi,
                    },
                );
            } else {
                onSave(
                    {
                        name: finalName,
                        displayName: name,
                        format,
                        type,
                        totalMode,
                        sql,
                    },
                    {
                        mode: 'sql',
                        generatedByAi: sqlGeneratedByAi,
                    },
                );
            }
        } catch (e) {
            addToastError({
                title: shuziBiTranslate("lightdash:ui_error_saving_2debc5b3"),
                subtitle: getErrorMessage(e),
                key: 'table-calculation-modal',
            });
        }
    }, [
        form,
        editMode,
        tableCalculation,
        tableCalculations,
        editedTemplate,
        sqlGeneratedByAi,
        formulaGeneratedByAi,
        onSave,
        addToastError,
    , shuziBiLocale]);

    const getFormatInputProps = useCallback(
        (path: keyof CustomFormat) => {
            return form.getInputProps(`format.${path}`);
        },
        [form, shuziBiLocale],
    );

    const setFormatFieldValue = useCallback(
        (path: keyof CustomFormat, value: ValueOf<CustomFormat>) => {
            return form.setFieldValue(`format.${path}`, value);
        },
        [form, shuziBiLocale],
    );

    const handleTemplateChange = useCallback(
        (updated: TableCalculationTemplate) => {
            setEditedTemplate(updated);
        },
        [shuziBiLocale],
    );

    const selectedTableCalculationType =
        form.values.type ?? TableCalculationType.NUMBER;

    const handleDataTypeChange = useCallback(
        (next: TableCalculationType) => {
            const prev = form.values.type ?? TableCalculationType.NUMBER;


            const familyOf = (t: TableCalculationType) =>
                t === TableCalculationType.DATE ||
                t === TableCalculationType.TIMESTAMP
                    ? 'date'
                    : t === TableCalculationType.NUMBER
                      ? 'numeric'
                      : 'plain';
            if (familyOf(prev) !== familyOf(next)) {
                form.setFieldValue('format', {
                    type: CustomFormatType.DEFAULT,
                    separator: NumberSeparator.DEFAULT,
                });
            }


            if (
                next !== TableCalculationType.NUMBER &&
                form.values.totalMode === TableCalculationTotalMode.SUM_OF_ROWS
            ) {
                form.setFieldValue(
                    'totalMode',
                    TableCalculationTotalMode.FORMULA,
                );
            }
            form.setFieldValue('type', next);
        },
        [form, shuziBiLocale],
    );

    const sqlReadOnly = cannotAuthorSqlTcs && editMode === EditMode.SQL;
    const canSwitchEditMode =
        isNewCalculation && isFormulaSupported && !cannotAuthorSqlTcs;
    const editorLabel = editMode === EditMode.FORMULA ? shuziBiTranslate("lightdash:ui_formula_a88c611d") : shuziBiTranslate("lightdash:ui_sql_4d712855");
    const switchEditModeLabel =
        editMode === EditMode.FORMULA
            ? shuziBiTranslate("lightdash:formula_use_sql_instead")
            : shuziBiTranslate("lightdash:formula_use_formula_instead");
    const handleSwitchEditMode = useCallback(() => {
        setEditMode(
            editMode === EditMode.FORMULA ? EditMode.SQL : EditMode.FORMULA,
        );
    }, [editMode, shuziBiLocale]);

    const saveButtonLabel = tableCalculation
        ? shuziBiTranslate("lightdash:ui_save_changes_08f3334a")
        : editMode === EditMode.FORMULA
          ? shuziBiTranslate("lightdash:formula_create")
          : shuziBiTranslate("lightdash:formula_create_sql_calculation");

    return (
        <MantineModal
            opened={opened}
            onClose={onClose}
            title={shuziBiTranslate("lightdash:template_d2c275771601", {v0: String((tableCalculation ? shuziBiTranslate("lightdash:ui_edit_21077124") : shuziBiTranslate("lightdash:ui_create_887ae5cd")))})}
            icon={IconCalculator}
            size={isExpanded ? 'auto' : 'xl'}
            headerActions={
                <>
                    {/* SHUZI-PATCH */}
                    <Tooltip label={shuziBiTranslate("lightdash:docs_table_calculations")}>
                        <ActionIcon
                            component="a"
                            href="/docs?p=explore/table-calculations"
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={shuziBiTranslate("lightdash:docs_table_calculations")}
                        >
                            <MantineIcon icon={IconBook} />
                        </ActionIcon>
                    </Tooltip>
                    <Tooltip label={isExpanded ? shuziBiTranslate("lightdash:ui_collapse_729b34d2") : shuziBiTranslate("lightdash:ui_expand_b47e7391")}>
                        <ActionIcon onClick={toggleExpanded}>
                            <MantineIcon
                                icon={isExpanded ? IconMinimize : IconMaximize}
                            />
                        </ActionIcon>
                    </Tooltip>
                </>
            }
            actions={
                <Button
                    onClick={() => void handleConfirm()}
                    data-testid="table-calculation-save-button"
                    {...(isNewCalculation ? createTourAction : {})}
                    loading={isValidatingFormula}
                    disabled={
                        (editMode === EditMode.SQL &&
                            form.values.sql.length === 0) ||
                        isFormulaInvalid ||
                        sqlReadOnly
                    }
                >
                    {saveButtonLabel}
                </Button>
            }
            cancelLabel={shuziBiTranslate("lightdash:native_filters_actions_cancel")}
            bodyScrollAreaMaxHeight={
                isExpanded ? 'calc(95vh - 140px)' : 'calc(78vh - 140px)'
            }
            modalRootProps={{
                closeOnClickOutside: false,
                styles: isExpanded
                    ? {
                          content: {
                              minWidth: '90vw',
                          },
                      }
                    : undefined,
            }}
        >
            <Stack gap="xs">
                <Stack gap={2}>
                    <Group className={classes.inputModeHeader}>
                        <Group gap={6} wrap="nowrap">
                            <Text fz="sm" fw={600}>
                                {editorLabel}
                            </Text>
                            {editMode === EditMode.FORMULA &&
                                formulaParseError && (
                                    <HoverCard
                                        withArrow
                                        width={320}
                                        position="bottom-start"
                                        openDelay={100}
                                        closeDelay={150}
                                    >
                                        <HoverCard.Target>
                                            <Box display="flex">
                                                <MantineIcon
                                                    icon={IconAlertTriangle}
                                                    color="red.6"
                                                    size="sm"
                                                />
                                            </Box>
                                        </HoverCard.Target>
                                        <HoverCard.Dropdown>
                                            <Stack gap="xs">
                                                <Text
                                                    size="xs"
                                                    c="red.7"
                                                    style={{
                                                        wordBreak: 'break-word',
                                                        whiteSpace: 'pre-wrap',
                                                    }}
                                                >
                                                    {formulaParseError}
                                                </Text>
                                                {isAmbientAiEnabled && (
                                                    <Group justify="flex-end">
                                                        <Button
                                                            size="compact-xs"
                                                            variant="default"
                                                            leftSection={
                                                                <MantineIcon
                                                                    icon={
                                                                        IconSparkles
                                                                    }
                                                                    size="sm"
                                                                />
                                                            }
                                                            onClick={() =>
                                                                formulaFormRef.current?.fixWithAi(
                                                                    formulaParseError,
                                                                )
                                                            }
                                                        > <ShuziBiText i18nKey="lightdash:ui_fix_with_ai_e05ea625" /> </Button>
                                                    </Group>
                                                )}
                                            </Stack>
                                        </HoverCard.Dropdown>
                                    </HoverCard>
                                )}
                        </Group>
                        {canSwitchEditMode && (
                            <Anchor
                                size="xs"
                                c="dimmed"
                                onClick={handleSwitchEditMode}
                                className={classes.switchEditModeLink}


                                data-tour-anchor="table-calc-sql-mode"
                                data-tour-hint="Switch to SQL"
                                data-tour-scope="manage:CustomSqlTableCalculations"
                                data-tour-look="1"
                                data-tour-after='[data-tour-anchor="add-table-calculation"]'
                                data-tour-label="Formula is the default, SQL is one click away"
                                data-tour-docs="explore/table-calculations/formulas.mdx#intro:2-3"
                            >
                                {switchEditModeLabel}
                            </Anchor>
                        )}
                        {showConvertToFormulaButton && (
                            <Tooltip
                                label={shuziBiTranslate("lightdash:ui_use_ai_to_suggest_a_formula_equivalent_of_your_sql_you_can_review_and_edit_it_before_saving_04fdf516")}
                                w={260}
                                disabled={showConversionPreview}
                            >
                                <Button
                                    variant="light"
                                    color="indigo"
                                    size="compact-xs"
                                    leftSection={
                                        <MantineIcon
                                            icon={IconWand}
                                            size="sm"
                                        />
                                    }
                                    onClick={handleConvertClick}
                                    loading={isConvertingSql}
                                    disabled={
                                        !form.values.sql ||
                                        form.values.sql.trim().length === 0
                                    }
                                    style={{
                                        visibility: showConversionPreview
                                            ? 'hidden'
                                            : 'visible',
                                    }}
                                > <ShuziBiText i18nKey="lightdash:ui_convert_to_formula_b347e00f" /> </Button>
                            </Tooltip>
                        )}
                    </Group>

                    <Box
                        key={editMode}
                        className={
                            isExpanded
                                ? classes.editorContainerExpanded
                                : classes.editorContainer
                        }
                    >
                        {editMode === EditMode.TEMPLATE &&
                        tableCalculation &&
                        isTemplateTableCalculation(tableCalculation) ? (
                            <TemplateViewer
                                template={editedTemplate ?? template}
                                excludedFieldId={tableCalculation.name}
                                readOnly={false}
                                onTemplateChange={handleTemplateChange}
                            />
                        ) : editMode === EditMode.FORMULA ? (
                            <FormulaForm
                                ref={formulaFormRef}
                                explore={explore}
                                metricQuery={metricQuery}
                                formula={form.values.formula}
                                initialFormula={
                                    form.values.formula || undefined
                                }
                                onChange={(text) =>
                                    form.setFieldValue('formula', text)
                                }
                                onAiApply={handleFormulaAiApply}
                                onValidationChange={setFormulaParseError}
                                isFullScreen={isExpanded}
                            />
                        ) : (
                            <Box
                                className={classes.sqlEditorBorder}
                                pos="relative"


                                data-tour-anchor="table-calc-sql"
                                data-tour-hint="Write the SQL"
                                data-tour-input="true"
                                data-tour-suggest="SUM(${orders.unique_order_count}) OVER (ORDER BY ${orders.order_date_month})"
                                data-tour-scope="manage:CustomSqlTableCalculations"
                                data-tour-look="2"
                                data-tour-after='[data-tour-anchor="table-calc-sql-mode"]'
                                data-tour-label="The calculation is raw SQL over the results"
                                data-tour-docs="explore/table-calculations.mdx#write-the-sql-for-your-table-calculation-in-the-pop-up-box:p2:1"
                            >
                                {sqlReadOnly && !showConversionPreview && (
                                    <Box
                                        pos="absolute"
                                        top={8}
                                        right={8}
                                        style={{ zIndex: 5 }}
                                    >
                                        <Popover
                                            position="bottom-end"
                                            withArrow
                                            width={300}
                                        >
                                            <Popover.Target>
                                                <Button
                                                    variant="default"
                                                    size="compact-xs"
                                                    leftSection={
                                                        <MantineIcon
                                                            icon={IconLock}
                                                            size="sm"
                                                        />
                                                    }
                                                > <ShuziBiText i18nKey="lightdash:ui_view_only_e7100ab1" /> </Button>
                                            </Popover.Target>
                                            <Popover.Dropdown>
                                                <Stack gap="xs">
                                                    <Text size="xs" fw={600}> <ShuziBiText i18nKey="lightdash:ui_you_don_t_have_permission_to_edit_sql_here_a5463c86" /> </Text>
                                                    <Text size="xs" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_use_formulas_instead_no_sql_required_validated_as_you_type_and_they_work_in_any_warehouse_e39f4c93" /> </Text>
                                                    {showConvertToFormulaButton && (
                                                        <Button
                                                            size="compact-xs"
                                                            variant="light"
                                                            color="indigo"
                                                            leftSection={
                                                                <MantineIcon
                                                                    icon={
                                                                        IconWand
                                                                    }
                                                                    size="sm"
                                                                />
                                                            }
                                                            onClick={
                                                                handleConvertClick
                                                            }
                                                            loading={
                                                                isConvertingSql
                                                            }
                                                            disabled={
                                                                !form.values
                                                                    .sql ||
                                                                form.values.sql.trim()
                                                                    .length ===
                                                                    0
                                                            }
                                                            fullWidth
                                                        > <ShuziBiText i18nKey="lightdash:ui_convert_to_formula_b347e00f" /> </Button>
                                                    )}
                                                    <Divider
                                                        my={2}
                                                        label={shuziBiTranslate("lightdash:ui_or_1db77587")}
                                                        labelPosition="center"
                                                    />
                                                    <Text size="xs" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_ask_an_admin_or_developer_d55d8ada" /> {isCustomRolesEnabled ? (
                                                            <>
                                                                {' '} <ShuziBiText i18nKey="lightdash:ui_to_grant_384de868" />{' '}
                                                                <Text
                                                                    component="span"
                                                                    fw={600}
                                                                    inherit
                                                                > <ShuziBiText i18nKey="lightdash:ui_manage_custom_sql_table_calculations_a0df3229" /> </Text>{' '} <ShuziBiText i18nKey="lightdash:ui_via_a_custom_role_ee54b1ed" /> </>
                                                        ) : (
                                                            ' for SQL access.'
                                                        )}
                                                    </Text>
                                                    <CopyButton
                                                        value={
                                                            accessRequestMessage
                                                        }
                                                        timeout={2000}
                                                    >
                                                        {({ copied, copy }) => (
                                                            <Button
                                                                size="compact-xs"
                                                                variant="default"
                                                                color={
                                                                    copied
                                                                        ? 'teal'
                                                                        : undefined
                                                                }
                                                                leftSection={
                                                                    <MantineIcon
                                                                        icon={
                                                                            copied
                                                                                ? IconCheck
                                                                                : IconCopy
                                                                        }
                                                                        size="sm"
                                                                    />
                                                                }
                                                                onClick={copy}
                                                            >
                                                                {copied
                                                                    ? 'Copied!'
                                                                    : 'Copy access request'}
                                                            </Button>
                                                        )}
                                                    </CopyButton>
                                                    <CopyButton
                                                        value={
                                                            changeRequestMessage
                                                        }
                                                        timeout={2000}
                                                    >
                                                        {({ copied, copy }) => (
                                                            <Button
                                                                size="compact-xs"
                                                                variant="default"
                                                                color={
                                                                    copied
                                                                        ? 'teal'
                                                                        : undefined
                                                                }
                                                                leftSection={
                                                                    <MantineIcon
                                                                        icon={
                                                                            copied
                                                                                ? IconCheck
                                                                                : IconCopy
                                                                        }
                                                                        size="sm"
                                                                    />
                                                                }
                                                                onClick={copy}
                                                            >
                                                                {copied
                                                                    ? 'Copied!'
                                                                    : 'Copy SQL change request'}
                                                            </Button>
                                                        )}
                                                    </CopyButton>
                                                </Stack>
                                            </Popover.Dropdown>
                                        </Popover>
                                    </Box>
                                )}
                                <Suspense
                                    fallback={
                                        <Box
                                            className={classes.loadingFallback}
                                        >
                                            <Loader size="sm" />
                                            <Text c="dimmed" size="sm"> <ShuziBiText i18nKey="lightdash:ui_loading_sql_editor_edbc948a" /> </Text>
                                        </Box>
                                    }
                                >
                                    <SqlForm
                                        form={form}
                                        isFullScreen={isExpanded}
                                        focusOnRender={true}
                                        onCmdEnter={handleConfirm}
                                        onAiApplied={handleSqlAiApplied}
                                        readOnly={sqlReadOnly}
                                        conversionState={
                                            showConversionPreview
                                                ? {
                                                      isLoading:
                                                          isConvertingSql,
                                                      error: conversionError,
                                                      result: conversionResult,
                                                      onApply:
                                                          handleConvertApply,
                                                      onDiscard:
                                                          handleConvertDiscard,
                                                      onRetry:
                                                          handleConvertRetry,
                                                  }
                                                : undefined
                                        }
                                    />
                                </Suspense>
                            </Box>
                        )}
                    </Box>
                </Stack>

                <FormatRow
                    format={form.values.format}
                    formatInputProps={getFormatInputProps}
                    setFormatFieldValue={setFormatFieldValue}
                    dataType={selectedTableCalculationType}
                    onDataTypeChange={handleDataTypeChange}
                />

                {selectedTableCalculationType ===
                    TableCalculationType.NUMBER && (
                    <Select
                        label={shuziBiTranslate("lightdash:ui_totals_90b3992f")}
                        data={totalModeOptions}
                        allowDeselect={false}
                        renderOption={renderTotalModeOption}
                        value={
                            form.values.totalMode ??
                            TableCalculationTotalMode.FORMULA
                        }
                        onChange={(value) =>
                            value &&
                            form.setFieldValue(
                                'totalMode',
                                value as TableCalculationTotalMode,
                            )
                        }
                    />
                )}

                <TextInput
                    ref={nameInputRef}
                    label={shuziBiTranslate("lightdash:ui_name_fe11d138")}
                    required
                    placeholder={shuziBiTranslate("lightdash:ui_e_g_cumulative_order_count_3e3121e0")}
                    data-testid="table-calculation-name-input"

                    data-tour-anchor="table-calc-name"
                    data-tour-hint="Name the calculation"
                    data-tour-input="true"
                    data-tour-suggest="Running order count"
                    {...form.getInputProps('name')}
                />
            </Stack>
        </MantineModal>
    );
};

export default TableCalculationModal;
