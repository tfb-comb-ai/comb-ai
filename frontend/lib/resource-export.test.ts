import { beforeEach, describe, expect, it, vi } from "vitest";
const request = vi.hoisted(() => vi.fn());
vi.mock("./api", () => ({ api: { request } }));
import { assertResourceExport } from "./resource-export";

describe("fresh resource export authorization", () => {
  beforeEach(() => {
    request.mockReset();
  });
  it("encodes resource and actual owner space and checks each download freshly", async () => {
    request.mockResolvedValue(undefined);
    await assertResourceExport("s/1", "report", "r?1");
    await assertResourceExport("s/1", "report", "r?1");
    expect(request.mock.calls).toEqual([
      ["/spaces/s%2F1/resources/report/r%3F1/export-check"],
      ["/spaces/s%2F1/resources/report/r%3F1/export-check"],
    ]);
  });
  it("propagates revoked permission rather than falling back to cached view", async () => {
    request.mockRejectedValue(new Error("No export"));
    await expect(assertResourceExport("s", "table", "r")).rejects.toThrow("No export");
  });
});
