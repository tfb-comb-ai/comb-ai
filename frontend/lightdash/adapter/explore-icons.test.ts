import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ExternalSourceType, type SummaryExplore } from "@lightdash/common";
import { getExploreIcon } from "../frontend/features/externalSources/utils/exploreIcons";
import { toSummaryExplores } from "./cube/explore";
import { MODEL } from "./cube/model.test.fixture";

describe("模型列表图标", () => {
  const explore = toSummaryExplores([MODEL])[0];

  it("展开已发布语义模型时，其视图图标能渲染为 SVG", () => {
    const markup = renderToStaticMarkup(createElement(getExploreIcon(explore)));
    expect(markup).toContain("<svg");
    expect(markup).toContain("tabler-icon-table");
  });

  it.each([ExternalSourceType.CSV, ExternalSourceType.GOOGLE_SHEETS])(
    "%s 来源的图标仍是有效组件",
    (sourceType) => {
      const externalExplore: SummaryExplore = {
        ...explore,
        externalSource: { sourceUuid: "source", tableUuid: "table", sourceType },
      };
      const markup = renderToStaticMarkup(createElement(getExploreIcon(externalExplore)));
      expect(markup).toContain("<svg");
      expect(markup).toContain("tabler-icon-file-spreadsheet");
    },
  );
});
