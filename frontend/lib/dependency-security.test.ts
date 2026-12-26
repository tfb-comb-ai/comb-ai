import Handlebars from "handlebars";
import { describe, expect, it } from "vitest";

describe("dependency security regressions", () => {
  it("rejects malformed template ASTs before generated code can execute", () => {
    const ast = Handlebars.parse("{{#if ok}}safe{{/if}}");
    const block = ast.body[0] as unknown as { program: { blockParams: unknown } };
    const marker = "__shuziHandlebarsInjection";
    block.program.blockParams = {
      length: `(()=>{globalThis["${marker}"]=true;return 0})()`,
    };
    try {
      expect(() => Handlebars.compile(ast)({ ok: true })).toThrow();
      expect(Reflect.get(globalThis, marker)).toBeUndefined();
    } finally {
      Reflect.deleteProperty(globalThis, marker);
    }
  });

  it("preserves normal string template rendering and HTML escaping", () => {
    expect(Handlebars.compile("Hello {{name}}")({ name: "<world>" })).toBe("Hello &lt;world&gt;");
  });
});
