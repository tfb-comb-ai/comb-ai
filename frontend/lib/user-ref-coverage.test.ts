import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";







const ROOT = join(__dirname, "..");
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");

const CARD = /<PersonLabel\b[^>]*\bcard=/;
const wired = (source: string) =>
  /<UserRef\b|<WhoWhen\b|<MemberChips\b|<MemberEditor\b/.test(source) || CARD.test(source);

const COVERED = [

  "components/spaces/space-members.tsx",
  "components/spaces/roles-and-groups.tsx",
  "components/spaces/member-permission-dialog.tsx",
  "components/spaces/resource-access.tsx",
  "components/spaces/resource-people-panel.tsx",
  "components/spaces/space-directory.tsx",

  "components/inbox-button.tsx",
  "components/code/review-dialog.tsx",
  "components/code/apply-review-dialog.tsx",
  "components/code/history-dialog.tsx",
  "components/code/draft-bar.tsx",

  "components/explorers/report-access-dialogs.tsx",
  "components/explorers/report-library.tsx",
  "components/explorers/report-meta.tsx",
  "components/report-center/parts.tsx",
  "components/metric-center/detail.tsx",
  "components/metric-center/catalog.tsx",

  "components/semantic-model/note-node.tsx",
  "components/semantic-model/trial-view-as.tsx",

  "components/spaces/data-access-groups.tsx",
  "components/spaces/member-editor.tsx",
  "components/spaces/row-policies.tsx",
  "components/spaces/row-policy-report.tsx",

  "components/settings/sso-pending.tsx",
  "components/settings/mcp-call-settings.tsx",
  "components/assistant-settings/mcp-oauth-card.tsx",
  "components/assistant-settings/memory-tab.tsx",
  "app/(app)/settings/outbound/page.tsx",
  "app/(app)/settings/timezone/page.tsx",

  "components/studio/my-table-detail.tsx",
];


const NO_OTHER_PERSON = [
  "components/settings/identity-keys.tsx",
  "components/studio/workbench.tsx",
  "app/(app)/workbench/page.tsx",
];


const NOT_WIRED = [
  "components/nav-user.tsx",
  "app/login/page.tsx",
  "components/user-picker.tsx",
  "components/office/presence-bar.tsx",
];

describe("人员信息卡覆盖", () => {
  it.each(COVERED)("%s 显示人的地方接了人员信息卡", (file) => {
    expect(wired(read(file)), `${file} 里没有 <UserRef / <WhoWhen / <PersonLabel card=`).toBe(true);
  });

  it("不显示别人的文件都还在（改名 / 删除时这份清单要跟着改）", () => {
    for (const file of NO_OTHER_PERSON) expect(existsSync(join(ROOT, file)), file).toBe(true);
  });

  it("PersonLabel 的 card= 跨行也认，别的元素的 data-card= 不算", () => {
    expect(CARD.test("<PersonLabel\n  person={p}\n  card={{ space: s }}\n/>")).toBe(true);
    expect(CARD.test('<section data-card="a" data-card-title="b">')).toBe(false);
    expect(CARD.test("<PersonLabel person={p} />\n<div card=1>")).toBe(false);
  });

  it.each(NOT_WIRED)("%s 不接信息卡", (file) => {
    const source = read(file);
    expect(source).not.toMatch(/<UserRef\b/);
    expect(CARD.test(source)).toBe(false);
  });
});
