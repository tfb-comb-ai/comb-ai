


import { parse } from "@babel/parser";
import type { Node } from "@babel/types";
import english from "../../i18n/locales/en/lightdash.json" with { type: "json" };
import { UPSTREAM_UI_SOURCE_KEYS } from "../adapter/upstream-ui-sources.ts";

const keys = new Map([
  ...Object.entries(english).map(([key, value]) => [value, key] as const),
  ...Object.entries(UPSTREAM_UI_SOURCE_KEYS),
]);
const UI_PROPS = new Set([
  "label",
  "title",
  "placeholder",
  "description",
  "aria-label",
  "tooltip",
  "message",
  "confirmLabel",
  "cancelLabel",
  "nothingFoundMessage",
  "emptyStateText",
  "subtitle",
]);
type Ast = Node & { [key: string]: unknown };
type Edit = { start: number; end: number; text: string };
const fn = (node: Ast) =>
  ["ArrowFunctionExpression", "FunctionExpression", "FunctionDeclaration"].includes(node.type);
const reactiveName = (name: string) => /^[A-Z]|^use[A-Z]/.test(name);

function owner(ancestors: Ast[]): Ast | undefined {
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const node = ancestors[i];
    if (!fn(node)) continue;
    const name = (node.id as Ast | undefined)?.name;
    if (typeof name === "string" && reactiveName(name)) return node;
    for (let j = i - 1; j >= 0; j--) {
      const parent = ancestors[j];
      if (fn(parent)) break;

      if (
        parent.type === "CallExpression" &&
        !["memo", "forwardRef"].includes(String((parent.callee as Ast | undefined)?.name))
      )
        break;
      if (parent.type !== "VariableDeclarator") continue;
      const variable = (parent.id as Ast)?.name;
      if (typeof variable === "string" && reactiveName(variable)) return node;
      break;
    }
  }
}

export function transformUiTranslations(path: string, source: string): string {
  if (
    !/^frontend\/(?:src\/)?/.test(path) ||
    !/\.[jt]sx?$/.test(path) ||
    /\.test\./.test(path) ||
    source.includes("SHUZI-SHIM")
  )
    return source;

  if (source.includes("// SHUZI-I18N:")) return source;
  const ast = parse(source, {
    sourceType: "module",
    plugins: /x$/.test(path) ? ["typescript", "jsx"] : ["typescript"],
  });
  const edits: Edit[] = [];
  const reactive = new Set<Ast>();
  const deps = new Set<Ast>();
  let textComponent = false;
  let translator = false;
  let sourceTranslator = false;
  let nativeResolver = false;
  let stableFormSetter = false;
  let staticLabels = false;
  function add(node: Ast, text: string) {
    edits.push({ start: node.start!, end: node.end!, text });
  }
  function uiExpression(node: Ast, ancestors: Ast[]) {
    const parent = ancestors.at(-1);
    if (parent?.type === "ObjectProperty" && parent.value === node)
      return UI_PROPS.has(String((parent.key as Ast)?.name ?? (parent.key as Ast)?.value));
    if (parent?.type === "JSXAttribute") return UI_PROPS.has(String((parent.name as Ast)?.name));
    if (parent?.type === "JSXExpressionContainer") {
      const attribute = ancestors.at(-2);
      return (
        (path.endsWith("/FilterStringAutoComplete.tsx") &&
          (attribute?.name as Ast)?.name === "value") ||
        attribute?.type !== "JSXAttribute" ||
        UI_PROPS.has(String((attribute.name as Ast)?.name))
      );
    }
    if (["ConditionalExpression", "LogicalExpression"].includes(parent?.type ?? "")) {
      const container = ancestors.findLast((a) => a.type === "JSXExpressionContainer");

      const containerIndex = ancestors.findLastIndex((a) => a.type === "JSXExpressionContainer");
      const attribute =
        ancestors[containerIndex - 1]?.type === "JSXAttribute"
          ? ancestors[containerIndex - 1]
          : undefined;
      return (
        (Boolean(container) &&
          (!attribute || UI_PROPS.has(String((attribute.name as Ast)?.name)))) ||
        ancestors.some(
          (a) =>
            a.type === "ObjectProperty" &&
            UI_PROPS.has(String((a.key as Ast)?.name ?? (a.key as Ast)?.value)),
        )
      );
    }
    return false;
  }
  function expressionText(node: Ast): string {
    if (node.type === "StringLiteral") {
      const key = keys.get(String(node.value));
      if (key) return `shuziBiTranslate(${JSON.stringify(`lightdash:${key}`)})`;
    }
    if (node.type === "ConditionalExpression")
      return `(${source.slice((node.test as Ast).start!, (node.test as Ast).end!)} ? ${expressionText(node.consequent as Ast)} : ${expressionText(node.alternate as Ast)})`;
    return source.slice(node.start!, node.end!);
  }
  function subscribe(component: Ast, ancestors: Ast[]) {
    reactive.add(component);
    for (const ancestor of ancestors) {
      if (
        ancestor.type === "CallExpression" &&
        ["useMemo", "useCallback"].includes(String((ancestor.callee as Ast)?.name))
      ) {
        const args = ancestor.arguments as Ast[];
        if (args[1]?.type === "ArrayExpression") deps.add(args[1]);
      }
    }
  }
  function visit(node: Ast, ancestors: Ast[]) {
    const parent = ancestors.at(-1);
    if (
      path.endsWith("/FormatForm/index.tsx") &&
      node.type === "CallExpression" &&
      (node.callee as Ast)?.name === "formatInputProps" &&
      ["prefix", "suffix", "custom"].includes(String(((node.arguments as Ast[])[0] as Ast)?.value))
    ) {
      const field = ((node.arguments as Ast[])[0] as Ast).value;
      add(node, `({ ...${source.slice(node.start!, node.end!)}, value: format.${field} ?? '' })`);
      return;
    }
    if (path.endsWith("/CustomMetricModal/index.tsx")) {
      if (
        node.type === "VariableDeclarator" &&
        (node.id as Ast)?.type === "ObjectPattern" &&
        ((node.id as Ast).properties as Ast[]).some((p) => (p.key as Ast)?.name === "setFieldValue")
      ) {
        edits.push({
          start: parent!.end!,
          end: parent!.end!,
          text: "\nconst shuziBiSetInitialField = shuziBiUseStableCallback(setFieldValue);\n",
        });
        stableFormSetter = true;
      }
      if (
        node.type === "Identifier" &&
        node.name === "setFieldValue" &&
        ancestors.some(
          (a) => a.type === "CallExpression" && (a.callee as Ast)?.name === "useEffect",
        )
      ) {
        add(node, "shuziBiSetInitialField");
        return;
      }
    }
    if (
      /\/BigNumberConfig\/BigNumber(Layout|Comparison)\.tsx$/.test(path) &&
      node.type === "Identifier" &&
      node.name === "StyleOptions" &&
      parent?.type === "JSXExpressionContainer"
    ) {
      add(node, "StyleOptions.map(option => ({ ...option }))");
      const component = owner(ancestors);
      if (component) subscribe(component, ancestors);
      return;
    }
    const formatSummary = path.endsWith("/FormatForm/getFormatSummary.ts");
    const compactLabel =
      node.type === "MemberExpression" &&
      (node.property as Ast)?.name === "label" &&
      ((node.object as Ast)?.object as Ast)?.name === "CompactConfigMap" &&
      uiExpression(node, ancestors);
    const metricTypeLabel =
      node.type === "CallExpression" &&
      (node.callee as Ast)?.name === "friendlyName" &&
      ["customMetricType", "metric", "type"].includes(
        String(((node.arguments as Ast[])[0] as Ast)?.name),
      ) &&
      (uiExpression(node, ancestors) ||
        (parent?.type === "JSXExpressionContainer" &&
          (ancestors.at(-2)?.name as Ast)?.name === "value" &&
          (ancestors.at(-3)?.attributes as Ast[] | undefined)?.some(
            (a) => (a.name as Ast)?.name === "readOnly",
          )));
    const summaryLabel =
      formatSummary &&
      ((node.type === "MemberExpression" && (node.property as Ast)?.name === "label") ||
        (node.type === "CallExpression" &&
          (node.callee as Ast)?.type === "MemberExpression" &&
          ((node.callee as Ast).property as Ast)?.name === "getLabel"));
    const registeredDisplay =
      compactLabel ||
      metricTypeLabel ||
      summaryLabel ||
      (path.endsWith("/FormatForm/index.tsx") &&
        node.type === "Identifier" &&
        node.name === "datePreview" &&
        parent?.type === "JSXExpressionContainer") ||
      (node.type === "MemberExpression" && (node.object as Ast)?.name === "filterOperatorLabel") ||
      (path.endsWith("/QuickCalculations.tsx") &&
        node.type === "Identifier" &&
        node.name === "displayName" &&
        parent?.type === "JSXExpressionContainer") ||

      (path.endsWith("/FormulaEditor.tsx") &&
        node.type === "Identifier" &&
        /^PLACEHOLDER_(FORMULA|DUAL)$/.test(String(node.name)) &&
        parent?.type === "ConditionalExpression");
    const component = owner(ancestors);
    if (compactLabel && !component && parent?.type === "ObjectProperty") {
      add(
        parent,
        `get label() { return shuziBiTranslateSource(${source.slice(node.start!, node.end!)}); }`,
      );
      sourceTranslator = true;
      staticLabels = true;
      return;
    }
    if (
      component &&
      node.type === "CallExpression" &&
      ["getConditionalRuleLabel", "getConditionalRuleLabelFromItem"].includes(
        String((node.callee as Ast)?.name),
      )
    ) {
      const args = node.arguments as Ast[];
      const expected = (node.callee as Ast)?.name === "getConditionalRuleLabel" ? 3 : 2;
      if (args.length === expected) {
        const tail = source.slice(args.at(-1)!.end!, node.end! - 1);
        edits.push({
          start: args.at(-1)!.end!,
          end: node.end! - 1,
          text: `, shuziBiResolveUiString${tail.replace(",", "")}`,
        });
        subscribe(component, ancestors);
        nativeResolver = true;
      }
    }
    if (
      component &&
      path.endsWith("/FilterStringAutoComplete.tsx") &&
      node.type === "Identifier" &&
      node.name === "NULL_VALUE_LABEL" &&
      uiExpression(node, ancestors)
    ) {
      add(node, "shuziBiResolveUiString('filters.nullValue')");
      subscribe(component, ancestors);
      nativeResolver = true;
      return;
    }
    if (
      component &&
      node.type === "CallExpression" &&
      ["getFormatTypeLabel", "describeCustomFormat"].includes(String((node.callee as Ast)?.name))
    )
      subscribe(component, ancestors);
    if (
      node.type === "TemplateLiteral" &&
      (formatSummary || (component && uiExpression(node, ancestors)))
    ) {
      const expressions = node.expressions as Ast[];
      const value = (node.quasis as Ast[])
        .map(
          (q, i) =>
            String((q.value as { cooked: string }).cooked) +
            (i < expressions.length ? `{{v${i}}}` : ""),
        )
        .join("");
      const key = keys.get(value);
      if (key) {
        const params = expressions
          .map((expr, i) => `v${i}: String(${expressionText(expr)})`)
          .join(", ");
        add(
          node,
          `shuziBiTranslate(${JSON.stringify(`lightdash:${key}`)}${params ? `, {${params}}` : ""})`,
        );
        translator = true;
        if (component) subscribe(component, ancestors);
        return;
      }
    }
    if (registeredDisplay && (component || formatSummary)) {
      add(node, `shuziBiTranslateSource(${source.slice(node.start!, node.end!)})`);
      if (component) reactive.add(component);
      sourceTranslator = true;
      for (const ancestor of ancestors) {
        if (
          ancestor.type === "CallExpression" &&
          ["useMemo", "useCallback"].includes(String((ancestor.callee as Ast)?.name))
        ) {
          const args = ancestor.arguments as Ast[];
          if (args[1]?.type === "ArrayExpression") deps.add(args[1]);
        }
      }
    } else if (node.type === "JSXText") {
      const value = String(node.value).replace(/\s+/g, " ").trim();
      const key = keys.get(value);
      if (key) {
        const raw = String(node.value);
        add(
          node,
          `${/^\s/.test(raw) ? " " : ""}<ShuziBiText i18nKey=${JSON.stringify(`lightdash:${key}`)} />${/\s$/.test(raw) ? " " : ""}`,
        );
        textComponent = true;
      }
    } else if (node.type === "StringLiteral") {
      const key = keys.get(String(node.value));
      const component = owner(ancestors);
      let ui = uiExpression(node, ancestors);
      if (path.endsWith("/FilterRuleForm.tsx") && node.value === "Hidden fields cannot be changed.")
        ui = true;
      if (
        parent?.type === "CallExpression" &&
        ["setErrorMessage", "setError"].includes(String((parent.callee as Ast)?.name)) &&
        parent.arguments &&
        (parent.arguments as Ast[])[0] === node
      )
        ui = true;
      if (parent?.type === "AssignmentPattern" && parent.right === node)
        ui = UI_PROPS.has(String((parent.left as Ast)?.name));

      if (
        /\/(TileAddModal|TileUpdateModal)\.tsx$/.test(path) &&
        parent?.type === "ReturnStatement" &&
        ancestors.some(
          (a) => a.type === "VariableDeclarator" && (a.id as Ast)?.name === "tileTitle",
        )
      )
        ui = true;

      if (
        /\/(TableCalculationModal|MergeTableCalculationModal)\.tsx$/.test(path) &&
        ancestors.some(
          (a) =>
            a.type === "VariableDeclarator" &&
            ["editorLabel", "switchEditModeLabel", "saveButtonLabel"].includes(
              String((a.id as Ast)?.name),
            ),
        )
      )
        ui = true;


      if (
        path.endsWith("/DashboardVersionComparison.tsx") &&
        parent?.type === "ObjectProperty" &&
        parent.value === node &&
        (String((parent.key as Ast)?.name) === "header" ||
          (String((parent.key as Ast)?.name) === "tileType" && node.value !== "Total"))
      )
        ui = true;

      if (
        /\/(generateFieldSuggestion\.tsx|functionCategories\.ts)$/.test(path) &&
        ancestors.some(
          (a) =>
            a.type === "VariableDeclarator" &&
            ["FIELD_SUGGESTION_GROUP_LABELS", "CATEGORY_LABELS"].includes(
              String((a.id as Ast)?.name),
            ),
        )
      )
        ui = true;
      if (key && (formatSummary || (component && ui))) {
        const call = `shuziBiTranslate(${JSON.stringify(`lightdash:${key}`)})`;
        if (
          path.endsWith("/FormatForm/index.tsx") &&
          node.value === "Compact" &&
          parent?.type === "JSXAttribute"
        ) {
          add(
            parent,
            'label={shuziBiTranslate("lightdash:format_abbreviation")} description={shuziBiTranslate(formatType === CustomFormatType.BYTES_SI ? "lightdash:format_abbreviation_si" : formatType === CustomFormatType.BYTES_IEC ? "lightdash:format_abbreviation_iec" : "lightdash:format_abbreviation_help")}',
          );
        } else add(node, parent?.type === "JSXAttribute" ? `{${call}}` : call);
        if (component) reactive.add(component);
        translator = true;
        for (const ancestor of ancestors) {
          const callee = ancestor.callee as Ast | undefined;
          if (
            ancestor.type === "CallExpression" &&
            ["useMemo", "useCallback"].includes(String(callee?.name))
          ) {
            const args = ancestor.arguments as Ast[];
            if (args[1]?.type === "ArrayExpression") deps.add(args[1]);
          }
        }
      } else if (key && ui && parent?.type === "ObjectProperty" && parent.value === node) {

        const property = source.slice(
          parent.key && (parent.key as Ast).start!,
          (parent.key as Ast).end!,
        );
        add(
          parent,
          `get ${property}() { return shuziBiTranslate(${JSON.stringify(`lightdash:${key}`)}); }`,
        );
        translator = true;
        staticLabels = true;
      }
    }
    for (const [key, value] of Object.entries(node)) {
      if (["loc", "extra", "comments", "tokens"].includes(key)) continue;
      if (Array.isArray(value))
        for (const child of value) {
          if (child?.type) visit(child as Ast, [...ancestors, node]);
        }
      else if (value && typeof value === "object" && "type" in value)
        visit(value as Ast, [...ancestors, node]);
    }
  }
  visit(ast as unknown as Ast, []);
  if (staticLabels) {
    function subscribeConsumers(node: Ast, ancestors: Ast[]) {
      if (fn(node) && node.body) {
        const component = owner([...ancestors, node]);
        if (component === node) reactive.add(node);
      }
      if (
        node.type === "CallExpression" &&
        ["useMemo", "useCallback"].includes(String((node.callee as Ast | undefined)?.name))
      ) {
        const component = owner(ancestors);
        const args = node.arguments as Ast[];
        if (component && args[1]?.type === "ArrayExpression") {
          reactive.add(component);
          deps.add(args[1]);
        }
      }
      for (const [key, value] of Object.entries(node)) {
        if (["loc", "extra", "comments", "tokens"].includes(key)) continue;
        if (Array.isArray(value))
          for (const child of value) {
            if (child?.type) subscribeConsumers(child as Ast, [...ancestors, node]);
          }
        else if (value && typeof value === "object" && "type" in value)
          subscribeConsumers(value as Ast, [...ancestors, node]);
      }
    }
    subscribeConsumers(ast as unknown as Ast, []);
  }
  for (const component of reactive) {
    const body = component.body as Ast;
    if (body.type === "BlockStatement")
      edits.push({
        start: body.start! + 1,
        end: body.start! + 1,
        text: "\nconst shuziBiLocale = shuziBiUseLocale();\n",
      });
    else {
      const parenStart = (
        body.extra as { parenthesized?: boolean; parenStart?: number } | undefined
      )?.parenStart;
      if (parenStart !== undefined) {
        edits.push({
          start: parenStart,
          end: parenStart,
          text: "{ const shuziBiLocale = shuziBiUseLocale(); return ",
        });
        edits.push({ start: component.end!, end: component.end!, text: "; }" });
      } else {
        edits.push({
          start: body.start!,
          end: body.start!,
          text: "{ const shuziBiLocale = shuziBiUseLocale(); return (",
        });
        edits.push({ start: body.end!, end: body.end!, text: "); }" });
      }
    }
  }
  for (const dependency of deps)
    edits.push({
      start: dependency.end! - 1,
      end: dependency.end! - 1,
      text: `${(dependency.elements as unknown[]).length ? ", " : ""}shuziBiLocale`,
    });
  if (!edits.length) return source;
  let out = source;
  for (const edit of edits.sort((a, b) => b.start - a.start || b.end - a.end))
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  const names = [
    textComponent ? "BiText as ShuziBiText" : "",
    translator ? "biTranslate as shuziBiTranslate" : "",
    sourceTranslator ? "biTranslateSource as shuziBiTranslateSource" : "",
    nativeResolver ? "resolveBiUiString as shuziBiResolveUiString" : "",
    stableFormSetter ? "useBiStableCallback as shuziBiUseStableCallback" : "",
    reactive.size ? "useBiLocale as shuziBiUseLocale" : "",
  ]
    .filter(Boolean)
    .join(", ");
  const preamble = `// SHUZI-I18N: tools/i18n-transform.ts 的受控机械变换；不手改。\nimport { ${names} } from "@/lightdash/adapter/i18n";\n`;
  return out.startsWith("// @ts-nocheck\n")
    ? "// @ts-nocheck\n" + preamble + out.slice(15)
    : preamble + out;
}
