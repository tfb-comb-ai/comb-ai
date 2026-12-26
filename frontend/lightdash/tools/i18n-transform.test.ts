import { describe, expect, it } from "vitest";
import { transformUiTranslations } from "./i18n-transform";
import { parse } from "@babel/parser";

describe("受控上游 UI 本地化", () => {
  it("产品改名后仍按上游原句匹配稳定翻译键，保留协议属性和用户数据", () => {
    const out = transformUiTranslations(
      "frontend/src/components/About.tsx",
      `const About = () => { const input = 'About Lightdash'; return <Button id="About Lightdash" title="About Lightdash">Built by Lightdash {input}{true && 'Lightdash - '}</Button>; };`,
    );
    expect(out).toContain('shuziBiTranslate("lightdash:ui_about_lightdash_b660c314")');
    expect(out).toContain('i18nKey="lightdash:ui_built_by_lightdash_0e838359"');
    expect(out).toContain('shuziBiTranslate("lightdash:brand_product_prefix")');
    expect(out).toContain('id="About Lightdash"');
    expect(out).toContain("const input = 'About Lightdash'");
    expect(() =>
      parse(out, { sourceType: "module", plugins: ["typescript", "jsx"] }),
    ).not.toThrow();
  });
  it("格式文本控件初始空值保持受控；数据和数值精度属性保持原样", () => {
    const out = transformUiTranslations(
      "frontend/src/components/Explorer/FormatForm/index.tsx",
      `const FormatForm = () => <><TextInput {...formatInputProps('prefix')} /><NumberInput {...formatInputProps('round')} /></>;`,
    );
    expect(out).toContain("value: format.prefix ?? ''");
    expect(out).toContain("<NumberInput {...formatInputProps('round')} />");
  });
  it("指标表单初始化 setter 不随翻译校验器变化，用户编辑回调继续使用原 setter", () => {
    const out = transformUiTranslations(
      "frontend/src/components/Explorer/CustomMetricModal/index.tsx",
      `const Modal = () => { const {setFieldValue} = form; useEffect(() => setFieldValue('label', initialLabel), [initialLabel, setFieldValue]); const edit = () => setFieldValue('label', input); return <b>Save</b>; };`,
    );
    expect(out).toContain("shuziBiUseStableCallback(setFieldValue)");
    expect(out).toContain(
      "useEffect(() => shuziBiSetInitialField('label', initialLabel), [initialLabel, shuziBiSetInitialField])",
    );
    expect(out).toContain("const edit = () => setFieldValue('label', input)");
  });
  it("数值卡片的模块级缩写选项随语言读取，不改变倍率值", () => {
    const out = transformUiTranslations(
      "frontend/src/components/BigNumber/common/index.ts",
      "const options = compacts.map(c => ({value: c, label: CompactConfigMap[c].label}));",
    );
    expect(out).toContain(
      "get label() { return shuziBiTranslateSource(CompactConfigMap[c].label); }",
    );
    expect(out).toContain("value: c");
    expect(out).not.toContain("shuziBiUseLocale");
  });
  it("筛选摘要传入公开翻译 resolver，查询条件和用户值保持原样", () => {
    const out = transformUiTranslations(
      "frontend/src/components/FiltersCard.tsx",
      `const FiltersCard = () => { const labels = useMemo(() => getConditionalRuleLabelFromItem(rule, field,), [rule, field]); return <b>{labels.operator}{rule.values[0]}</b>; };`,
    );
    expect(out).toContain("getConditionalRuleLabelFromItem(rule, field, shuziBiResolveUiString)");
    expect(out).toContain("[rule, field, shuziBiLocale]");
    expect(out).toContain("{rule.values[0]}");
    expect(() =>
      parse(out, { sourceType: "module", plugins: ["typescript", "jsx"] }),
    ).not.toThrow();
  });
  it("弹窗 actions 属性内的按钮条件文案仍是 UI 文本", () => {
    const out = transformUiTranslations(
      "frontend/src/components/Modal.tsx",
      `const Modal = () => <Dialog actions={<Button>{editing ? "Save changes" : "Create"}</Button>} />;`,
    );
    expect(out).toContain('shuziBiTranslate("lightdash:ui_create_887ae5cd")');
    expect(out).not.toContain('"Save changes"');
  });
  it("格式枚举仅翻译 label；指标类型仅翻译只读显示，不改默认指标名", () => {
    const out = transformUiTranslations(
      "frontend/src/components/Explorer/FormatForm/index.tsx",
      `const FormatForm = () => { const options = useMemo(() => compacts.map(c => ({value: c, label: CompactConfigMap[c].label})), []); return <Select data={options} label="Compact" />; };`,
    );
    expect(out).toContain("shuziBiTranslateSource(CompactConfigMap[c].label)");
    expect(out).toContain("value: c");
    expect(out).toContain("description=");
    expect(out).toContain("[shuziBiLocale]");
    const metric = transformUiTranslations(
      "frontend/src/components/Explorer/CustomMetricModal/index.tsx",
      `const Modal = () => { const name = friendlyName(customMetricType); return <TextInput value={friendlyName(customMetricType)} readOnly />; };`,
    );
    expect(metric).toContain("const name = friendlyName(customMetricType)");
    expect(metric).toContain("value={shuziBiTranslateSource(friendlyName(customMetricType))}");
  });
  it("格式摘要纯函数支持语言切换和参数，不能向纯函数插入 React hook", () => {
    const out = transformUiTranslations(
      "frontend/src/components/Explorer/FormatForm/getFormatSummary.ts",
      "export const getFormatTypeLabel = () => 'Number'; export const describeCustomFormat = (format) => `prefix ${format.prefix}`;",
    );
    expect(out).toContain("shuziBiTranslate(");
    expect(out).toContain("v0: String(format.prefix)");
    expect(out).not.toContain("shuziBiUseLocale");
  });
  it("登记的模板翻译保留参数表达式；同文案 ID、用户数据与 CSS 不参与", () => {
    const source =
      "const Chart = () => { const userValue = `Configure ${name}`; const title = useMemo(() => ({ title: `Configure ${name}` }), [name]); return <Button id={`Configure ${name}`} className={`Configure ${name}`} title={`Configure ${name}`}>{`Configure ${name}`}</Button>; };";
    const out = transformUiTranslations("frontend/src/components/X.tsx", source);
    expect(out).toContain("const userValue = `Configure ${name}`");
    expect(out).toContain("id={`Configure ${name}`}");
    expect(out).toContain("className={`Configure ${name}`}");
    expect(out.match(/v0: String\(name\)/g)).toHaveLength(3);
    expect(out).toContain("[name, shuziBiLocale]");
    expect(transformUiTranslations("frontend/src/components/X.tsx", out)).toBe(out);
  });
  it("只翻译登记枚举的显示用途，保留生成计算列的原名称", () => {
    const source = `const QuickCalculations = () => { const displayName = TemplateTypeLabels[type]; return <button onClick={() => create(displayName)}>{displayName}{filterOperatorLabel[operator]}</button>; };`;
    const out = transformUiTranslations("frontend/src/components/QuickCalculations.tsx", source);
    expect(out).toContain("create(displayName)");
    expect(out).toContain("shuziBiTranslateSource(displayName)");
    expect(out).toContain("shuziBiTranslateSource(filterOperatorLabel[operator])");
    expect(out).toContain("shuziBiUseLocale()");
  });
  it("翻译 UI 文本和属性；协议 ID、用户内容、样式和导入保持原样", () => {
    const source = `import X from './Save'; enum Action { Save = 'Save' }
const Chart = () => { const id = 'Save'; return <Button id="Save" data-testid={'Save'} className={x ? 'Save' : 'Cancel'} label="Save" placeholder="Search...">Save {user.name}</Button>; };`;
    const out = transformUiTranslations("frontend/src/components/Chart.tsx", source);
    expect(out).toContain("enum Action { Save = 'Save' }");
    expect(out).toContain("const id = 'Save'");
    expect(out).toContain('id="Save"');
    expect(out).toContain("data-testid={'Save'}");
    expect(out).toContain("className={x ? 'Save' : 'Cancel'}");
    expect(out).toContain("{user.name}");
    expect(out).toContain("shuziBiTranslate(");
    expect(out).toContain("shuziBiUseLocale()");
    expect(out).toContain("<ShuziBiText");
  });
  it("同步重复执行不会重复添加 import、hook 或翻译，回调缓存依赖语言", () => {
    const source = `const Chart = memo(() => { const options = useMemo(() => [{label: 'Save', value: 'save'}], []); return <Button title="Cancel">Save</Button>; });`;
    const out = transformUiTranslations("frontend/src/components/Chart.tsx", source);
    expect(transformUiTranslations("frontend/src/components/Chart.tsx", out)).toBe(out);
    expect(out).toContain("[shuziBiLocale]");
    expect(out).toContain("value: 'save'");
  });
  it("模块静态 UI 标签懒读当前语言；测试、shim 与非 UI 目录不变", () => {
    expect(
      transformUiTranslations("frontend/src/components/X.tsx", "const x = {label: 'Save'};"),
    ).toContain("get label()");
    expect(transformUiTranslations("common/src/types/x.ts", "enum E { Save = 'Save' }")).toBe(
      "enum E { Save = 'Save' }",
    );
    expect(transformUiTranslations("frontend/src/A.test.tsx", "const A = () => <b>Save</b>;")).toBe(
      "const A = () => <b>Save</b>;",
    );
  });
  it("表达式箭头组件原有括号内不能插入函数体", () => {
    const out = transformUiTranslations(
      "frontend/src/components/X.tsx",
      `const X = () => (\n<Button label="Save">Save</Button>\n);`,
    );
    expect(() =>
      parse(out, { sourceType: "module", plugins: ["typescript", "jsx"] }),
    ).not.toThrow();
  });
  it("不把大写的 useMemo 返回值回调误认为组件", () => {
    const out = transformUiTranslations(
      "frontend/src/components/X.tsx",
      `const X = () => { const Options = useMemo(() => [{label: 'Save'}], []); return <Select data={Options} />; };`,
    );
    expect(out.match(/shuziBiUseLocale\(\)/g)).toHaveLength(1);
    expect(out).not.toContain("useMemo(() => { const shuziBiLocale");
  });

  it("表计算弹窗：变量里三元表达式给出的模式 / 按钮文案翻译；同组件里别的变量不参与", () => {
    const out = transformUiTranslations(
      "frontend/src/features/tableCalculation/components/TableCalculationModal.tsx",
      `const TableCalculationModal = ({ editMode }) => {
  const editorLabel = editMode === 'formula' ? 'Formula' : 'SQL';
  const switchEditModeLabel = editMode === 'formula' ? 'Use SQL instead' : 'Use formula instead';
  const saveButtonLabel = editMode === 'formula' ? 'Create formula' : 'Create SQL calculation';
  const mode = editMode === 'formula' ? 'Formula' : 'SQL';
  return <b>{editorLabel}{switchEditModeLabel}{saveButtonLabel}{mode}</b>;
};`,
    );
    expect(out).toContain(
      'const editorLabel = editMode === \'formula\' ? shuziBiTranslate("lightdash:ui_formula_a88c611d") : shuziBiTranslate("lightdash:ui_sql_4d712855")',
    );
    expect(out).toContain('shuziBiTranslate("lightdash:formula_use_sql_instead")');
    expect(out).toContain('shuziBiTranslate("lightdash:formula_use_formula_instead")');
    expect(out).toContain('shuziBiTranslate("lightdash:formula_create")');
    expect(out).toContain('shuziBiTranslate("lightdash:formula_create_sql_calculation")');
    expect(out).toContain("const mode = editMode === 'formula' ? 'Formula' : 'SQL'");
    expect(out.match(/shuziBiUseLocale\(\)/g)).toHaveLength(1);
  });
  it("看板版本对比：列定义的 header、数据行的 tileType 翻译；合计行标记 'Total' 参与比较，不译", () => {
    const source = `const TilesTable = ({ data }) => {
  const totals = useMemo(() => data.find((row) => row.tileType === 'Total'), [data]);
  const columns = useMemo(() => [{ accessorKey: 'tileType', header: 'Tile Type' }], [totals]);
  return <b>{columns.length}</b>;
};
const DashboardVersionComparison = () => {
  const rows = useMemo(() => [{ tileType: 'Charts' }, { tileType: 'Total' }], []);
  return <TilesTable data={rows} />;
};`;
    const out = transformUiTranslations(
      "frontend/src/pages/DashboardVersionComparison.tsx",
      source,
    );
    expect(out).toContain('header: shuziBiTranslate("lightdash:ui_tile_type_ff175d80")');
    expect(out).toContain('{ tileType: shuziBiTranslate("lightdash:ui_charts_c7fc55c1") }');
    expect(out).toContain("{ tileType: 'Total' }");
    expect(out).toContain("row.tileType === 'Total'");
    expect(out).toContain("[totals, shuziBiLocale]");
    expect(out).toContain("[shuziBiLocale]");

    const other = transformUiTranslations("frontend/src/pages/Other.tsx", source);
    expect(other).toContain("header: 'Tile Type'");
    expect(other).toContain("{ tileType: 'Charts' }");
  });
  it("公式编辑器的占位提示按语言读取；字段数提示带参数", () => {
    const editor = transformUiTranslations(
      "frontend/src/features/tableCalculation/components/FormulaForm/FormulaEditor.tsx",
      `const PLACEHOLDER_FORMULA = 'Type @ to use your selected fields or # for functions. Example: =IF(@Revenue > 1000, "high", "low")';
const PLACEHOLDER_DUAL = 'Describe the calculation, or type @ to use your selected fields — e.g. =SUM(@Revenue)';
export const FormulaEditor = ({ aiEnabled }) => {
  const placeholder = aiEnabled ? PLACEHOLDER_DUAL : PLACEHOLDER_FORMULA;
  return <b>{placeholder}</b>;
};`,
    );
    expect(editor).toContain("shuziBiTranslateSource(PLACEHOLDER_DUAL)");
    expect(editor).toContain("shuziBiTranslateSource(PLACEHOLDER_FORMULA)");
    expect(editor).toContain("const PLACEHOLDER_FORMULA = 'Type @");
    const hint = transformUiTranslations(
      "frontend/src/features/tableCalculation/components/FormulaForm/FormulaReference.tsx",
      "const Hint = ({ fields }) => <Text>{fields.length === 1 ? '1 field available' : `${fields.length} fields available`}</Text>;",
    );
    expect(hint).toContain('shuziBiTranslate("lightdash:formula_one_field_available")');
    expect(hint).toContain(
      'shuziBiTranslate("lightdash:formula_fields_available", {v0: String(fields.length)})',
    );
  });
  it("公式补全的分组名、函数分类名是模块级对象，值随语言懒读", () => {
    const groups = transformUiTranslations(
      "frontend/src/components/common/SuggestionList/generateFieldSuggestion.tsx",
      "const FIELD_SUGGESTION_GROUP_LABELS = { dimensions: 'Dimensions', metrics: 'Metrics', tableCalcs: 'Table calculations' };",
    );
    expect(groups).toContain(
      'get dimensions() { return shuziBiTranslate("lightdash:ui_dimensions_ad208875"); }',
    );
    expect(groups).toContain(
      'get tableCalcs() { return shuziBiTranslate("lightdash:ui_table_calculations_3edc991d"); }',
    );
    const categories = transformUiTranslations(
      "frontend/src/features/tableCalculation/components/FormulaForm/functionCategories.ts",
      "export const CATEGORY_LABELS = { aggregate: 'Aggregate', null: 'Null handling', string: 'Text' };",
    );
    expect(categories).toContain(
      'get aggregate() { return shuziBiTranslate("lightdash:formula_category_aggregate"); }',
    );
    expect(categories).toContain(
      'get null() { return shuziBiTranslate("lightdash:formula_category_null_handling"); }',
    );
    expect(categories).toContain(
      'get string() { return shuziBiTranslate("lightdash:ui_text_9bb908f9"); }',
    );
  });
});
