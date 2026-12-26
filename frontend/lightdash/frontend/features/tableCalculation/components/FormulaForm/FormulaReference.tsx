// @ts-nocheck

// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { listFunctions } from '@lightdash/formula';
import type { FunctionDefinition } from '@lightdash/formula';
import {
    ActionIcon,
    Anchor,
    Box,
    Button,
    Divider,
    Group,
    HoverCard,
    ScrollArea,
    Text,
    TextInput,
    Tooltip,
    UnstyledButton,
} from '@mantine/core';
import {
    IconArrowUpRight,
    IconChevronDown,
    IconChevronRight,
    IconMathFunction,
    IconSearch,
    IconX,
} from '@tabler/icons-react';
import { useMemo, useState, type FC } from 'react';
import FieldIcon from '../../../../components/common/Filters/FieldIcon';
import MantineIcon from '../../../../components/common/MantineIcon';
import { type FieldSuggestionItem } from '../../../../components/common/SuggestionList';
import TruncatedText from '../../../../components/common/TruncatedText';
import classes from './FormulaReference.module.css';
import {
    CATEGORY_LABELS,
    CATEGORY_ORDER,
    type FunctionCategory,
} from './functionCategories';


const formatSignature = (fn: FunctionDefinition): string => {
    if (fn.maxArgs === 0) return '()';
    if (fn.maxArgs === Infinity) return '(arg1, arg2, …)';
    const required = Array.from(
        { length: fn.minArgs },
        (_, i) => `arg${i + 1}`,
    ).join(', ');
    const optional =
        fn.maxArgs > fn.minArgs
            ? `, [${Array.from(
                  { length: fn.maxArgs - fn.minArgs },
                  (_, i) => `optional${i + 1}`,
              ).join(', ')}]`
            : '';
    return `(${required}${optional})`;
};

type PanelProps = {
    opened: boolean;
    onToggle: (next: boolean) => void;
    onInsert: (text: string) => void;
};

export const FormulaReferencePanel: FC<PanelProps> = ({
    opened,
    onToggle,
    onInsert,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const [query, setQuery] = useState('');
    const [expandedCategories, setExpandedCategories] = useState<
        Set<FunctionCategory>
    >(new Set());

    const isSearching = query.trim().length > 0;
    const isCategoryExpanded = (cat: FunctionCategory) =>
        isSearching || expandedCategories.has(cat);
    const toggleCategory = (cat: FunctionCategory) => {
        setExpandedCategories((prev) => {
            const next = new Set(prev);
            if (next.has(cat)) next.delete(cat);
            else next.add(cat);
            return next;
        });
    };

    const grouped = useMemo(() => {
        const all = listFunctions();
        const trimmed = query.trim().toLowerCase();
        const filtered = trimmed
            ? all.filter(
                  (fn) =>
                      fn.name.toLowerCase().includes(trimmed) ||
                      fn.description.toLowerCase().includes(trimmed),
              )
            : all;

        const byCategory = new Map<FunctionCategory, FunctionDefinition[]>();
        for (const fn of filtered) {
            const list = byCategory.get(fn.category) ?? [];
            list.push(fn);
            byCategory.set(fn.category, list);
        }
        for (const list of byCategory.values()) {
            list.sort((a, b) => a.name.localeCompare(b.name));
        }
        return CATEGORY_ORDER.flatMap((cat) => {
            const fns = byCategory.get(cat);
            return fns && fns.length > 0
                ? [{ category: cat, functions: fns }]
                : [];
        });
    }, [query]);

    const handleInsert = (fn: FunctionDefinition) => {
        const insertText = fn.maxArgs === 0 ? `${fn.name}()` : `${fn.name}(`;
        onInsert(insertText);
    };

    return (
        <Box className={classes.panel}>
            <Group gap="xs" wrap="nowrap" className={classes.searchWrapper}>
                <TextInput
                    size="xs"
                    value={query}
                    onChange={(e) => setQuery(e.currentTarget.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                            e.preventDefault();
                            onToggle(false);
                        }
                    }}
                    placeholder={shuziBiTranslate("lightdash:ui_search_functions_e8ca98cc")}
                    leftSection={<MantineIcon icon={IconSearch} size="xs" />}
                    autoFocus={opened}
                    flex={1}
                />
                <Tooltip label={shuziBiTranslate("lightdash:ui_close_esc_977f2e45")} position="top" openDelay={300}>
                    <ActionIcon
                        size="sm"
                        onClick={() => onToggle(false)}
                        aria-label={shuziBiTranslate("lightdash:ui_close_function_reference_2340978a")}
                    >
                        <MantineIcon icon={IconX} size="sm" />
                    </ActionIcon>
                </Tooltip>
            </Group>
            <ScrollArea
                className={classes.scrollArea}
                type="auto"
                offsetScrollbars
                scrollbars="y"
            >
                {grouped.length === 0 ? (
                    <Text size="xs" className={classes.empty}> <ShuziBiText i18nKey="lightdash:ui_no_functions_match_4d4f7c7d" />{query}&rdquo;
                    </Text>
                ) : (
                    grouped.map(({ category, functions }) => {
                        const expanded = isCategoryExpanded(category);
                        return (
                            <div
                                key={category}
                                className={classes.categoryGroup}
                            >
                                <button
                                    type="button"
                                    className={classes.categoryHeader}
                                    onClick={() => toggleCategory(category)}
                                    aria-expanded={expanded}
                                >
                                    <MantineIcon
                                        icon={
                                            expanded
                                                ? IconChevronDown
                                                : IconChevronRight
                                        }
                                        size="xs"
                                        className={classes.categoryChevron}
                                    />
                                    <Text
                                        size="xs"
                                        fw={600}
                                        className={classes.categoryLabel}
                                        span
                                    >
                                        {CATEGORY_LABELS[category]}
                                    </Text>
                                    <Text
                                        size="xs"
                                        c="dimmed"
                                        className={classes.categoryCount}
                                        span
                                    >
                                        {functions.length}
                                    </Text>
                                </button>
                                {expanded &&
                                    functions.map((fn) => (
                                        <button
                                            key={fn.name}
                                            type="button"
                                            className={classes.functionRow}
                                            onClick={() => handleInsert(fn)}
                                        >
                                            <Text
                                                size="xs"
                                                className={
                                                    classes.functionSignature
                                                }
                                                span
                                            >
                                                {fn.name}
                                                {formatSignature(fn)}
                                            </Text>
                                            <TruncatedText
                                                size="xs"
                                                className={
                                                    classes.functionDescription
                                                }
                                                maxWidth="400px"
                                            >
                                                {fn.description}
                                            </TruncatedText>
                                        </button>
                                    ))}
                            </div>
                        );
                    })
                )}
            </ScrollArea>
        </Box>
    );
};

type AvailableFieldsHintProps = {
    fields: FieldSuggestionItem[];
    onInsertField: (field: FieldSuggestionItem) => void;
};









const AvailableFieldsHint: FC<AvailableFieldsHintProps> = ({
    fields,
    onInsertField,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    return (
        <HoverCard
            width={280}
            position="top-start"
            openDelay={100}
            closeDelay={200}
        >
            <HoverCard.Target>
                <UnstyledButton
                    className={classes.availableFieldsTarget}
                    aria-label={shuziBiTranslate("lightdash:ui_show_available_fields_79db29bb")}
                >
                    <Text fz="xs" fw={500} ff="inherit">
                        {fields.length === 1
                            ? shuziBiTranslate("lightdash:formula_one_field_available")
                            : shuziBiTranslate("lightdash:formula_fields_available", {v0: String(fields.length)})}
                    </Text>
                </UnstyledButton>
            </HoverCard.Target>
            <HoverCard.Dropdown p={0}>
                <Box className={classes.availableFieldsHeader}>
                    <Text size="xs" fw={600}> <ShuziBiText i18nKey="lightdash:ui_available_fields_9b69876d" /> </Text>
                    <Text size="xs" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_click_to_insert_or_type_22fb5f86" />{' '}
                        <kbd className={classes.kbd}>@</kbd> <ShuziBiText i18nKey="lightdash:ui_in_the_formula_9eedff93" /> </Text>
                </Box>
                <ScrollArea.Autosize
                    mah={280}
                    type="auto"
                    offsetScrollbars
                    scrollbars="y"
                    className={classes.availableFieldsList}
                >
                    {fields.length === 0 ? (
                        <Text size="xs" c="dimmed" p="xs"> <ShuziBiText i18nKey="lightdash:ui_no_fields_selected_yet_add_dimensions_or_metrics_to_your_query_first_ad952b59" /> </Text>
                    ) : (
                        fields.map((field) => (
                            <UnstyledButton
                                key={field.id}
                                className={classes.fieldRow}
                                onClick={() => onInsertField(field)}
                            >
                                <FieldIcon item={field.item} size="sm" />
                                <Text size="xs" truncate>
                                    {field.label}
                                </Text>
                            </UnstyledButton>
                        ))
                    )}
                </ScrollArea.Autosize>
            </HoverCard.Dropdown>
        </HoverCard>
    );
};

type BarProps = {
    opened: boolean;
    onToggle: (next: boolean) => void;
    fields: FieldSuggestionItem[];
    onInsertField: (field: FieldSuggestionItem) => void;
};

export const FormulaReferenceBar: FC<BarProps> = ({
    opened,
    onToggle,
    fields,
    onInsertField,
}) => {
    const toggle = () => onToggle(!opened);

    const kbdHints = (
        <Group gap="md" wrap="nowrap" className={classes.kbdHints}>
            <Group gap={6} wrap="nowrap">
                <kbd className={classes.kbd}>@</kbd>
                <Text size="xs" inherit> <ShuziBiText i18nKey="lightdash:ui_field_5bf54558" /> </Text>
            </Group>
            <Group gap={6} wrap="nowrap">
                <kbd className={classes.kbd}>#</kbd>
                <Text size="xs" inherit> <ShuziBiText i18nKey="lightdash:ui_function_caae163d" /> </Text>
            </Group>
        </Group>
    );

    const fieldsHint = (
        <AvailableFieldsHint fields={fields} onInsertField={onInsertField} />
    );

    return (
        <Group
            className={classes.bar}
            gap="xs"
            wrap="nowrap"
            justify="space-between"
        >
            {opened ? (
                <Group gap="sm" wrap="nowrap">
                    {kbdHints}
                    {fieldsHint}
                </Group>
            ) : (
                <Group gap="sm" wrap="nowrap">
                    <Button
                        variant="subtle"
                        color="gray"
                        size="compact-xs"
                        onClick={toggle}
                        leftSection={
                            <MantineIcon icon={IconMathFunction} size="sm" />
                        }
                        className={classes.helperButton}
                        aria-expanded={opened}
                    > <ShuziBiText i18nKey="lightdash:ui_need_help_e87d05a3" /> </Button>
                    {fieldsHint}
                </Group>
            )}

            {opened ? (
                <Group gap="sm" wrap="nowrap">
                    <Divider orientation="vertical" />
                    <Anchor
                        href="/docs?p=explore/formula-functions"
                        target="_blank"
                        rel="noreferrer"
                        size="xs"
                        underline="hover"
                        className={classes.docsLink}
                    >
                        <Group gap={2} wrap="nowrap"> <ShuziBiText i18nKey="lightdash:ui_docs_f1658489" /> <MantineIcon icon={IconArrowUpRight} size="xs" />
                        </Group>
                    </Anchor>
                </Group>
            ) : (
                kbdHints
            )}
        </Group>
    );
};
