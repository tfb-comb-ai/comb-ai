import Ajv from "ajv";
import { describe, expect, it } from "vitest";
import schema from "./contracts.schema.json";
import {
  accessSnippets,
  mValue,
  pgEndpoint,
  pgIdent,
  pgQuery,
  type AccessTarget,
} from "./model-access";

const target: AccessTarget = {
  origin: "https://bi.example.com",
  pgHost: "bi.example.com",
  pgPort: 15432,
  modelId: "demo_sales_operations",
  view: "sales_overview",
  measure: "net_revenue",
  dimension: "channel",
};


const curlBody = (curl: string) =>
  JSON.parse(curl.slice(curl.indexOf("-d '") + 4, curl.lastIndexOf("'")).replaceAll("'\\''", "'"));


const nativeRequest = () => {
  const all = schema.$defs as Record<string, unknown>;
  const defs: Record<string, unknown> = {};
  const todo = ["NativeQueryRequest"];
  for (let name = todo.pop(); name !== undefined; name = todo.pop()) {
    if (name in defs) continue;
    defs[name] = all[name];
    for (const ref of JSON.stringify(all[name]).matchAll(/"#\/\$defs\/([^"]+)"/g))
      todo.push(ref[1]);
  }
  const ajv = new Ajv({ strict: false });
  ajv.addSchema({ $defs: defs, $id: "contracts" });
  return ajv.getSchema("contracts#/$defs/NativeQueryRequest")!;
};

describe("JSON API 示例", () => {
  it("请求体通过后端契约 NativeQueryRequest 校验：成员写全名、按度量倒序", () => {
    const body = curlBody(accessSnippets(target).json.curl);
    const validate = nativeRequest();
    expect(validate(body), JSON.stringify(validate.errors)).toBe(true);

    expect(validate({ ...body, extra: 1 })).toBe(false);
    expect(validate({ ...body, query: { ...body.query, limit: 0 } })).toBe(false);
    expect(body).toEqual({
      model_id: "demo_sales_operations",
      view: "sales_overview",
      query: {
        measures: ["sales_overview.net_revenue"],
        dimensions: ["sales_overview.channel"],
        order: [["sales_overview.net_revenue", "desc"]],
        limit: 100,
      },
    });
  });

  it("只有维度也是合法查询；令牌只从环境变量读", () => {
    const only = { ...target, measure: undefined };
    const body = curlBody(accessSnippets(only).json.curl);
    expect(nativeRequest()(body)).toBe(true);
    for (const group of Object.values(accessSnippets(target)))
      for (const text of Object.values(group)) expect(text).not.toMatch(/pat_[A-Za-z0-9]/);
  });

  it("MCP 的 tools/call 参数就是 JSON API 的请求体", () => {
    const call = curlBody(accessSnippets(target).mcp.curl);
    expect(call.method).toBe("tools/call");
    expect(call.params.name).toBe("cube_query");
    expect(call.params.arguments).toEqual(curlBody(accessSnippets(target).json.curl));
  });
});

describe("PG 端口示例", () => {
  it("配了加密入口：用它的地址并要求 SSL；没配：当前域名的明文端口", () => {
    const tls = accessSnippets({ ...target, ...pgEndpoint("pg.example.com:25432", "x") }).pg;
    expect(tls.psql).toContain("host=pg.example.com port=25432");
    expect(tls.psql).toContain("sslmode=require");
    expect(tls.python).toContain('sslmode="require"');
    for (const empty of ["", undefined])
      expect(pgEndpoint(empty, "h")).toEqual({ pgHost: "h", pgPort: 15432, pgTls: false });
  });

  it("度量用 MEASURE()，按维度分组；用户名是模型 ID", () => {
    expect(pgQuery(target)).toBe(
      "SELECT channel, MEASURE(net_revenue)\nFROM sales_overview\nGROUP BY 1\nORDER BY 2 DESC\nLIMIT 100;",
    );
    expect(accessSnippets(target).pg.psql).toContain("user=demo_sales_operations");
    expect(accessSnippets(target).pg.psql).toContain("sslmode=disable");
  });

  it("不全是小写的名字加双引号（PG 会把裸标识符折成小写）", () => {
    expect(pgIdent("net_revenue")).toBe("net_revenue");
    expect(pgIdent("netRevenue")).toBe('"netRevenue"');
    expect(pgIdent('a"b')).toBe('"a""b"');
    expect(pgQuery({ ...target, measure: "netRevenue", dimension: undefined })).toBe(
      'SELECT MEASURE("netRevenue")\nFROM sales_overview\nLIMIT 100;',
    );
  });
});

describe("Excel Power Query 示例", () => {
  it("M 字面量：记录用 [a = …]、列表用 {…}、字符串里的双引号成对转义", () => {
    expect(mValue(["a", 1])).toBe('{"a", 1}');
    expect(mValue('say "hi"')).toBe('"say ""hi"""');
    expect(mValue({ model_id: "m", query: { limit: 100 } })).toBe(
      '[\n    model_id = "m",\n    query = [\n        limit = 100\n    ]\n]',
    );
    const pq = accessSnippets(target).excel.powerQuery;
    expect(pq).toContain('measures = {"sales_overview.net_revenue"}');
    expect(pq).toContain('order = {{"sales_overview.net_revenue", "desc"}}');
    expect(pq).toContain("https://bi.example.com/api/v1/query");
  });
});
