/* SHUZI-PATCH






 */
import {
  FilterOperator,
  FrameBoundaryType,
  TableCalculationTemplateType,
  WindowFunctionType,
  convertFieldRefToFieldId,
  type ApiFormulaValidationResults,
  lightdashVariablePattern,
  type FilterGroupItem,
  type FilterRule,
  type FrameBoundary,
  type MetricQuery,
  type TableCalculation,
  type TableCalculationTemplate,
} from "@lightdash/common";
import {
  containsAggregateOrWindow,
  extractColumnRefs,
  parse,
  type ASTNode,
} from "@/lightdash/formula";
import { createGenerator } from "@/lightdash/formula/codegen";
import type { PostProcess } from "@/lib/contracts.gen";
import { translate } from "@/i18n/runtime";
import { lightdashError } from "../api/errors";
import { type CubeExplore } from "./explore";
import { calculationPath, customFields, withCustomFields } from "./overlay";
import { cubeKey } from "./results";

const notSupported = (message: string) => lightdashError("NotSupportedError", 400, message);
const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const DECIMAL = /^-?\d+(\.\d+)?$/;



const ROW = "__shuzi_row";

type Compiled = { name: string; sql: string; whole_column: boolean; deps: string[] };


function context(query: MetricQuery, base: CubeExplore): Context {
  const target = withCustomFields(base, customFields(query, base));
  const calcNames = new Set((query.tableCalculations ?? []).map((c) => c.name));
  const allowed = new Set([...query.dimensions, ...query.metrics, ...calcNames]);
  const ref = (fieldId: string) => {
    const found = allowed.has(fieldId) ? target.fields.get(fieldId) : undefined;
    if (!found)
      throw lightdashError("FieldNotFoundError", 400, `表计算引用了查询里没有的字段：${fieldId}`);
    return found;
  };
  const key = (fieldId: string) => cubeKey(ref(fieldId));

  const orderKey = (fieldId: string) => ref(fieldId).order ?? key(fieldId);
  const fieldSorts = query.sorts.filter((s) => !calcNames.has(s.fieldId));
  return { key, orderKey, fieldSorts, calcNames };
}



export function validateFormula(
  formula: string,
  query: MetricQuery,
  base: CubeExplore,
): ApiFormulaValidationResults {
  try {
    const { sql } = compileCalculation(
      { name: "__validate", displayName: "", formula } as TableCalculation,
      context(query, base),
    );
    return { valid: true, compiledSql: sql };
  } catch (e) {
    const message = (e as { error?: { message?: string } }).error?.message ?? (e as Error).message;
    return { valid: false, error: message };
  }
}

export function toPost(query: MetricQuery, base: CubeExplore): PostProcess | null {
  const calcs = query.tableCalculations ?? [];
  const postNames = new Set(
    calcs.filter((c) => calculationPath(c, query, base) === "post").map((c) => c.name),
  );
  const ctx = context(query, base);
  const { key, orderKey } = ctx;

  const compiled: Compiled[] = [];
  calcs.forEach((c, i) => {
    if (!postNames.has(c.name)) return;
    const out = compileCalculation(c, ctx);
    compiled.push({
      name: `x_c${i}`,
      sql: out.sql,
      whole_column: out.whole,
      deps: out.refs.filter((r) => postNames.has(r)),
    });
  });
  const byCalc = new Map(calcs.map((c, i) => [c.name, `x_c${i}`]));
  const ordered = topological(compiled, byCalc);

  const where = group(query.filters.tableCalculations, key);
  const order = query.sorts.some((s) => postNames.has(s.fieldId))
    ? query.sorts.map(
        (s) => [orderKey(s.fieldId), s.descending ? "desc" : "asc"] as [string, "asc" | "desc"],
      )
    : [];
  if (!ordered.length && !where && !order.length) return null;
  return {
    calculations: ordered.map(({ name, sql, whole_column }) => ({ name, sql, whole_column })),
    ...(where ? { where } : {}),
    order,
  };
}

type Context = {
  key: (fieldId: string) => string;
  orderKey: (fieldId: string) => string;
  fieldSorts: MetricQuery["sorts"];
  calcNames: Set<string>;
};



function syntaxDetail(e: unknown): string {
  const err = e as { name?: string; found?: unknown; expected?: unknown; message?: string };


  if (err.name === "SyntaxError" && Array.isArray(err.expected))
    return err.found === null
      ? translate("lightdash:formula_error_incomplete")
      : translate("lightdash:formula_error_unexpected", { v0: String(err.found) });
  return String(err.message);
}


const formulaError = (name: string | undefined, detail: string) =>
  name?.trim()
    ? translate("lightdash:formula_error_in", { v0: name, v1: detail })
    : translate("lightdash:formula_error", { v0: detail });

function compileCalculation(
  c: TableCalculation,
  ctx: Context,
): { sql: string; whole: boolean; refs: string[] } {
  if ("sql" in c && c.sql) {
    const refs: string[] = [];
    const sql = c.sql.replace(new RegExp(lightdashVariablePattern.source, "g"), (_, p1: string) => {
      const id = ctx.calcNames.has(p1) || !p1.includes(".") ? p1 : convertFieldRefToFieldId(p1);
      refs.push(id);
      return quote(ctx.key(id));
    });

    return { sql, whole: true, refs };
  }
  if ("formula" in c && c.formula) {
    let ast;
    try {
      ast = parse(c.formula);
    } catch (e) {
      throw lightdashError("CompileError", 400, formulaError(c.displayName, syntaxDetail(e)));
    }
    const refs = extractColumnRefs(ast);
    const columns = Object.fromEntries(refs.map((r) => [r, ctx.key(r)]));
    const sql = createGenerator({
      dialect: "duckdb",
      columns,
      renderAggregate: (inner: string) => `${inner} OVER ()`,


      defaultOrderBy: [
        ...ctx.fieldSorts.map((s) => ({
          column: ctx.orderKey(s.fieldId),
          direction: s.descending ? ("DESC" as const) : ("ASC" as const),
        })),
        { column: ROW, direction: "ASC" as const },
      ],
    }).generate(withoutAvg(ast));

    if (/\bAVG\(/i.test(sql)) throw notSupported("这种平均的写法暂不支持（会经浮点计算）");
    return { sql, whole: containsAggregateOrWindow(ast), refs };
  }
  if ("template" in c && c.template) return fromTemplate(c.template, ctx);
  throw notSupported("表计算没有公式、SQL 或模板");
}

const WINDOW: Record<string, { fn: string; field: boolean }> = {
  [WindowFunctionType.ROW_NUMBER]: { fn: "ROW_NUMBER", field: false },
  [WindowFunctionType.PERCENT_RANK]: { fn: "PERCENT_RANK", field: false },
  [WindowFunctionType.CUME_DIST]: { fn: "CUME_DIST", field: false },
  [WindowFunctionType.RANK]: { fn: "RANK", field: false },
  [WindowFunctionType.SUM]: { fn: "SUM", field: true },
  [WindowFunctionType.AVG]: { fn: "AVG", field: true },
  [WindowFunctionType.COUNT]: { fn: "COUNT", field: true },
  [WindowFunctionType.MIN]: { fn: "MIN", field: true },
  [WindowFunctionType.MAX]: { fn: "MAX", field: true },
};

function fromTemplate(
  t: TableCalculationTemplate,
  ctx: Context,
): { sql: string; whole: boolean; refs: string[] } {
  const refs = [
    ...(t.fieldId ? [t.fieldId] : []),
    ...("orderBy" in t ? (t.orderBy ?? []).map((o) => o.fieldId) : []),
    ...("partitionBy" in t ? (t.partitionBy ?? []) : []),
  ];

  const orderBy = (items: { fieldId: string; order: "asc" | "desc" | null }[]) =>
    items.length
      ? `ORDER BY ${[
          ...items.map(
            (o) => `${quote(ctx.orderKey(o.fieldId))}${o.order ? ` ${o.order.toUpperCase()}` : ""}`,
          ),
          quote(ROW),
        ].join(", ")}`
      : "";




  const displayOrder = (items: { fieldId: string; order: "asc" | "desc" | null }[]) =>
    items.length
      ? orderBy(
          items.map((o) => ({
            ...o,
            order:
              o.order === "asc" ? ("desc" as const) : o.order === "desc" ? ("asc" as const) : null,
          })),
        )
      : `ORDER BY ${quote(ROW)}`;
  const partitionBy = (ids: string[] | null | undefined) =>
    ids?.length ? `PARTITION BY ${ids.map((id) => quote(ctx.key(id))).join(", ")}` : "";
  const over = (...parts: string[]) => `OVER (${parts.filter(Boolean).join(" ")})`;
  const field = () => {
    if (!t.fieldId) throw notSupported("表计算模板缺少字段");
    return quote(ctx.key(t.fieldId));
  };
  const whole = { whole: true, refs };
  switch (t.type) {
    case TableCalculationTemplateType.PERCENT_CHANGE_FROM_PREVIOUS: {
      const x = field();
      const lag = `LAG(${x}) ${over(partitionBy(t.partitionBy), displayOrder(t.orderBy ?? []))}`;
      return { sql: `shuzi_div(${x}, ${lag}) - 1`, ...whole };
    }
    case TableCalculationTemplateType.PERCENT_OF_PREVIOUS_VALUE: {
      const x = field();
      const lag = `LAG(${x}) ${over(partitionBy(t.partitionBy), displayOrder(t.orderBy ?? []))}`;
      return { sql: `shuzi_div(${x}, ${lag})`, ...whole };
    }
    case TableCalculationTemplateType.PERCENT_OF_COLUMN_TOTAL: {
      const x = field();
      return { sql: `shuzi_div(${x}, SUM(${x}) ${over(partitionBy(t.partitionBy))})`, ...whole };
    }
    case TableCalculationTemplateType.RANK_IN_COLUMN:
      return { sql: `RANK() OVER (ORDER BY ${field()} ASC)`, ...whole };
    case TableCalculationTemplateType.RUNNING_TOTAL: {


      const items =
        t.orderBy !== undefined
          ? (t.orderBy ?? [])
          : ctx.fieldSorts.map((s) => ({
              fieldId: s.fieldId,
              order: s.descending ? ("desc" as const) : ("asc" as const),
            }));
      const frame = "ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW";
      return { sql: `SUM(${field()}) ${over(orderBy(items), frame)}`, ...whole };
    }
    case TableCalculationTemplateType.WINDOW_FUNCTION: {
      const spec = WINDOW[t.windowFunction];
      if (!spec) throw notSupported(`不支持的窗口函数：${t.windowFunction}`);
      const frame = t.frame
        ? `${t.frame.frameType === "range" ? "RANGE" : "ROWS"} ${
            t.frame.start
              ? `BETWEEN ${boundary(t.frame.start)} AND ${boundary(t.frame.end)}`
              : boundary(t.frame.end)
          }`
        : "";
      const window = over(partitionBy(t.partitionBy), orderBy(t.orderBy ?? []), frame);

      if (spec.fn === "AVG")
        return {
          sql: `shuzi_div(SUM(${field()}) ${window}, COUNT(${field()}) ${window})`,
          ...whole,
        };
      const call = spec.field ? `${spec.fn}(${field()})` : `${spec.fn}()`;
      return { sql: `${call} ${window}`, ...whole };
    }
    default:
      throw notSupported("不支持的表计算模板");
  }
}

function boundary(b: FrameBoundary): string {
  switch (b.type) {
    case FrameBoundaryType.UNBOUNDED_PRECEDING:
      return "UNBOUNDED PRECEDING";
    case FrameBoundaryType.UNBOUNDED_FOLLOWING:
      return "UNBOUNDED FOLLOWING";
    case FrameBoundaryType.CURRENT_ROW:
      return "CURRENT ROW";
    case FrameBoundaryType.PRECEDING:
    case FrameBoundaryType.FOLLOWING:

      if (!Number.isInteger(b.offset) || (b.offset as number) < 0)
        throw notSupported("窗口帧的偏移必须是非负整数");
      return `${b.offset} ${b.type === FrameBoundaryType.PRECEDING ? "PRECEDING" : "FOLLOWING"}`;
    default:
      throw notSupported("不支持的窗口帧边界");
  }
}

const isAvg = (n: ASTNode) =>
  (n.type === "SingleArgFn" && (n.name === "AVERAGE" || n.name === "AVG")) ||
  (n.type === "ConditionalAggregate" && n.name === "AVERAGEIF");


function sumAndCount(n: ASTNode): [ASTNode, ASTNode] {
  if (n.type === "ConditionalAggregate") {
    const value = withoutAvg(n.value);
    const condition = withoutAvg(n.condition);
    return [
      { ...n, name: "SUMIF", value, condition },
      {
        type: "ZeroOrOneArgFn",
        name: "COUNT",
        arg: { type: "If", condition, then: value, else: null },
      } as ASTNode,
    ];
  }
  const arg = withoutAvg((n as { arg: ASTNode }).arg);
  return [
    { type: "SingleArgFn", name: "SUM", arg } as ASTNode,
    { type: "ZeroOrOneArgFn", name: "COUNT", arg } as ASTNode,
  ];
}

/* SHUZI-PATCH

 */
function withoutAvg(node: ASTNode): ASTNode {
  if (node.type === "MovingWindowFn" && node.name === "MOVING_AVG")
    throw notSupported("移动平均暂不支持：DuckDB 的平均会经浮点计算");
  if (node.type === "WindowedAggregate" && isAvg(node.aggregate)) {
    const [sum, count] = sumAndCount(node.aggregate);
    return {
      type: "BinaryOp",
      op: "/",
      left: { ...node, aggregate: sum },
      right: { ...node, aggregate: count },
    } as ASTNode;
  }
  if (isAvg(node)) {
    const [sum, count] = sumAndCount(node);
    return { type: "BinaryOp", op: "/", left: sum, right: count } as ASTNode;
  }
  const out: Record<string, unknown> = {};
  for (const [k, value] of Object.entries(node)) {
    const isNode = (x: unknown): x is ASTNode =>
      !!x && typeof x === "object" && "type" in (x as object);
    out[k] = Array.isArray(value)
      ? value.map((x) => (isNode(x) ? withoutAvg(x) : x))
      : isNode(value)
        ? withoutAvg(value)
        : value;
  }
  return out as unknown as ASTNode;
}


function topological(compiled: Compiled[], byCalc: Map<string, string>): Compiled[] {
  const done = new Set<string>();
  const out: Compiled[] = [];
  let pending = compiled;
  while (pending.length) {
    const ready = pending.filter((c) => c.deps.every((d) => done.has(byCalc.get(d) ?? d)));
    if (!ready.length)
      throw notSupported(`表计算循环引用：${pending.map((c) => c.name).join("、")}`);
    for (const c of ready) {
      out.push(c);
      done.add(c.name);
    }
    pending = pending.filter((c) => !ready.includes(c));
  }
  return out;
}

const textLiteral = (v: string) => `'${v.replaceAll("'", "''")}'`;
const literal = (v: string) => (DECIMAL.test(v) ? v : textLiteral(v));

function group(node: FilterGroupItem | undefined, key: (fieldId: string) => string): string | null {
  if (!node) return null;
  if ("target" in node) return leaf(node as FilterRule, key);
  const op = "and" in node ? "and" : "or";
  const children = (node as unknown as Record<string, FilterGroupItem[]>)[op] ?? [];
  const items = children.map((child) => group(child, key)).filter((x): x is string => !!x);
  return items.length ? `(${items.join(op === "and" ? " AND " : " OR ")})` : null;
}

function leaf(rule: FilterRule, key: (fieldId: string) => string): string | null {
  if (rule.disabled) return null;
  const col = quote(key(rule.target.fieldId));
  if (rule.operator === FilterOperator.NULL) return `${col} IS NULL`;
  if (rule.operator === FilterOperator.NOT_NULL) return `${col} IS NOT NULL`;
  const values = (rule.values ?? [])
    .filter((v: unknown) => v !== null && v !== undefined && v !== "")
    .map((v: unknown) => (v instanceof Date ? v.toISOString() : String(v)));
  if (!values.length) return null;
  const text = `CAST(${col} AS VARCHAR)`;
  switch (rule.operator) {
    case FilterOperator.EQUALS:
      return `${col} IN (${values.map(literal).join(", ")})`;
    case FilterOperator.NOT_EQUALS:
      return `${col} NOT IN (${values.map(literal).join(", ")})`;
    case FilterOperator.GREATER_THAN:
      return `${col} > ${literal(values[0])}`;
    case FilterOperator.GREATER_THAN_OR_EQUAL:
      return `${col} >= ${literal(values[0])}`;
    case FilterOperator.LESS_THAN:
      return `${col} < ${literal(values[0])}`;
    case FilterOperator.LESS_THAN_OR_EQUAL:
      return `${col} <= ${literal(values[0])}`;
    case FilterOperator.IN_BETWEEN:
      if (values.length !== 2) throw notSupported("“介于”需要起止两个值");
      return `${col} BETWEEN ${literal(values[0])} AND ${literal(values[1])}`;
    case FilterOperator.INCLUDE:
      return `strpos(lower(${text}), lower(${textLiteral(values[0])})) > 0`;
    case FilterOperator.NOT_INCLUDE:
      return `strpos(lower(${text}), lower(${textLiteral(values[0])})) = 0`;
    case FilterOperator.STARTS_WITH:
      return `starts_with(${text}, ${textLiteral(values[0])})`;
    case FilterOperator.ENDS_WITH:
      return `suffix(${text}, ${textLiteral(values[0])})`;
    default:
      throw notSupported(`表计算筛选暂不支持该方式：${rule.operator}`);
  }
}
