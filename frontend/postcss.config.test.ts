import { describe, expect, it } from "vitest";
// @ts-expect-error
import config from "./postcss.config.mjs";










const transform = (
  config.plugins["postcss-prefix-selector"] as {
    transform: (prefix: string, selector: string) => string;
  }
).transform;
const PREFIX = ".lightdash-root";


const specificity = (selector: string) =>
  (selector.replace(/:where\([^)]*\)/g, "").match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+/g) ?? [])
    .length;

describe("Mantine 样式的作用域改写保持原有优先级", () => {
  const checked = ".m_926b4011:checked + .m_9307d992";
  const light = "[data-mantine-color-scheme='light'] .m_9307d992";
  const dark = "[data-mantine-color-scheme='dark'] .m_9307d992";

  it("Switch：选中态的优先级仍高于配色方案规则（否则开关永远同一个灰色）", () => {
    for (const scheme of [light, dark]) {
      expect(specificity(transform(PREFIX, checked))).toBeGreaterThan(
        specificity(transform(PREFIX, scheme)),
      );
    }
  });

  it("裸的配色方案选择器：改写前后优先级相同，且仍然匹配容器自己的属性", () => {
    const out = transform(PREFIX, light);
    expect(out).toBe(":where(.lightdash-root)[data-mantine-color-scheme='light'] .m_9307d992");
    expect(specificity(out)).toBe(specificity(light));
  });

  it("带 :root / :host 的：一个伪类换成一个类，优先级不变", () => {
    const original = ":root[data-mantine-color-scheme='dark'] .m_1";
    const out = transform(PREFIX, original);
    expect(out).toBe(".lightdash-root[data-mantine-color-scheme='dark'] .m_1");
    expect(specificity(out)).toBe(specificity(original));
  });

  it("其余选择器仍然加 :where 作用域（不加优先级），根选择器换成容器本身", () => {
    expect(transform(PREFIX, ".m_5f6e695e")).toBe(":where(.lightdash-root) .m_5f6e695e");
    expect(transform(PREFIX, ":root")).toBe(".lightdash-root");
    expect(transform(PREFIX, "body")).toBe(".lightdash-root");
    expect(transform(PREFIX, ".lightdash-root .x")).toBe(".lightdash-root .x");
  });
});
