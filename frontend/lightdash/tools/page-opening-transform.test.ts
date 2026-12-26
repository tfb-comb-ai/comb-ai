import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "@babel/parser";
import { describe, expect, it } from "vitest";
import { transformExplorePageOpening } from "./page-opening-transform";

const path = "frontend/src/pages/Explorer.tsx";
const upstream = `import { memo } from 'react';
const ExplorerContent = memo(() => {
  return <Page sidebar={<ExploreSideBar />}><Explorer /></Page>;
});
export default ExplorerContent;
`;

describe("取数目录导航的受控上游接缝", () => {
  it("同步源码接入公开回调，保留其余上游页面且重复应用幂等", () => {
    const transformed = transformExplorePageOpening(path, upstream);
    expect(transformed).toContain("useExplorePageOpening()");
    expect(transformed).toContain("<ExploreSideBar onExploreClick={handleOpenExplore} />");
    expect(transformed).toContain("<Explorer />");
    expect(transformed).toContain("SHUZI-PATCH");
    expect(transformExplorePageOpening(path, transformed)).toBe(transformed);
    expect(() =>
      parse(transformed, { sourceType: "module", plugins: ["typescript", "jsx"] }),
    ).not.toThrow();
  });

  it("不修改其他页面，也不覆盖上游已经设置的自定义导航", () => {
    expect(transformExplorePageOpening("frontend/src/pages/SavedExplorer.tsx", upstream)).toBe(
      upstream,
    );
    expect(() =>
      transformExplorePageOpening(path, upstream.replace("<ExploreSideBar />", "<Another />")),
    ).toThrow(/缺少公开导航接缝/);
    expect(() =>
      transformExplorePageOpening(
        path,
        upstream.replace("<ExploreSideBar />", "<ExploreSideBar onExploreClick={original} />"),
      ),
    ).toThrow(/已有 onExploreClick/);
  });

  it("当前生成物包含接缝，后续同步不会把用户偏好导航覆盖掉", () => {
    const current = readFileSync(join(__dirname, "../frontend/pages/Explorer.tsx"), "utf8");
    expect(current).toContain("@/lightdash/adapter/explore-page-opening");
    expect(current).toContain("onExploreClick={handleOpenExplore}");
    expect(transformExplorePageOpening("frontend/pages/Explorer.tsx", current)).toBe(current);
  });
});
