import { describe, expect, it, vi } from "vitest";
import { installUpstreamWarningFilter, isKnownUpstreamWarning } from "./upstreamWarnings";

const unknownProp =
  "React does not recognize the `%s` prop on a DOM element. If you intentionally want it to appear in the DOM as a custom attribute, spell it as lowercase `%s` instead.";

describe("上游已知的开发期警告", () => {
  it("只认这几条的消息和属性名", () => {
    expect(
      isKnownUpstreamWarning([
        "forwardRef render functions accept exactly two parameters: props and ref. %s Did you forget to use the ref parameter?",
        "",
      ]),
    ).toBe(true);
    expect(isKnownUpstreamWarning([unknownProp, "isInDashboard", "isindashboard"])).toBe(true);
    expect(isKnownUpstreamWarning([unknownProp, "$shouldExpand", "$shouldexpand"])).toBe(true);
    expect(isKnownUpstreamWarning(["Invalid attribute name: `%s`", "$shouldExpand"])).toBe(true);
    expect(
      isKnownUpstreamWarning([
        "Unsupported style property %s. Did you mean %s?",
        '&[data-disabled="true"]',
        '&[dataDisabled="true"]',
      ]),
    ).toBe(true);
    expect(isKnownUpstreamWarning(["State lightdash-muted-series not exists."])).toBe(true);
    expect(
      isKnownUpstreamWarning([unknownProp, "transparentActiveItem", "transparentactiveitem"]),
    ).toBe(true);
  });

  it("别的属性名、别的报错一律不放过（不能变成吞掉所有 React 警告）", () => {
    expect(isKnownUpstreamWarning([unknownProp, "myNewProp", "mynewprop"])).toBe(false);
    expect(isKnownUpstreamWarning(["Invalid attribute name: `%s`", "$other"])).toBe(false);
    expect(
      isKnownUpstreamWarning(["Unsupported style property %s. Did you mean %s?", "&:hover"]),
    ).toBe(false);
    expect(isKnownUpstreamWarning(["State emphasis not exists."])).toBe(false);
    expect(isKnownUpstreamWarning(["Warning: Each child in a list should have a unique key"])).toBe(
      false,
    );
    expect(isKnownUpstreamWarning([new Error("boom")])).toBe(false);
    expect(isKnownUpstreamWarning([])).toBe(false);
  });

  it("过滤只丢已知的，其余原样转给下一层；重复安装不叠加", () => {
    const seen: unknown[][] = [];
    const fake = { error: (...args: unknown[]) => void seen.push(args) } as unknown as Console;
    installUpstreamWarningFilter(fake);
    installUpstreamWarningFilter(fake);
    fake.error(unknownProp, "isInDashboard", "isindashboard");
    fake.error("真正的错误", 1);
    expect(seen).toEqual([["真正的错误", 1]]);
  });

  it("生产环境不装", () => {
    vi.stubEnv("NODE_ENV", "production");
    const seen: unknown[][] = [];
    const fake = { error: (...args: unknown[]) => void seen.push(args) } as unknown as Console;
    installUpstreamWarningFilter(fake);
    fake.error(unknownProp, "isInDashboard", "isindashboard");
    expect(seen).toHaveLength(1);
    vi.unstubAllEnvs();
  });
});
