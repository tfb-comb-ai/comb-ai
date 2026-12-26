// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate } from "@/lightdash/adapter/i18n";
import type { FunctionDefinition } from '@lightdash/formula';

export type FunctionCategory = FunctionDefinition['category'];

export const CATEGORY_LABELS: Record<FunctionCategory, string> = {
    get aggregate() { return shuziBiTranslate("lightdash:formula_category_aggregate"); },
    get logical() { return shuziBiTranslate("lightdash:formula_category_logic"); },
    get math() { return shuziBiTranslate("lightdash:formula_category_math"); },
    get string() { return shuziBiTranslate("lightdash:ui_text_9bb908f9"); },
    get date() { return shuziBiTranslate("lightdash:ui_date_0aac9844"); },
    get window() { return shuziBiTranslate("lightdash:formula_category_window"); },
    get null() { return shuziBiTranslate("lightdash:formula_category_null_handling"); },
    get type() { return shuziBiTranslate("lightdash:ui_type_2cecf817"); },
};

export const CATEGORY_ORDER: FunctionCategory[] = [
    'aggregate',
    'logical',
    'math',
    'string',
    'date',
    'window',
    'null',
    'type',
];
