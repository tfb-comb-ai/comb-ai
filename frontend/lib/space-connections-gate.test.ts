import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";







const ROOT = join(__dirname, "..");
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");

describe("空间的数据连接页", () => {
  const source = read("components/spaces/space-data-connections.tsx");

  it("所有人都进同一个可维护的页面，由空间权限决定按钮", () => {
    expect(source).toMatch(/<ConnectionsPage\b[^>]*scope="space"/);
    expect(source).not.toMatch(/\brole\b/);
    expect(source).not.toMatch(/useSpaceIdentity/);
  });

  it("新建按钮按空间的「新建连接」权限显示", () => {
    const page = read("app/(app)/admin/connections/page.tsx");
    expect(page).toMatch(/permissions\.includes\("connections\.create"\)/);
  });
});
