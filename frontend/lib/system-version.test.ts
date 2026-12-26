import { describe, expect, it } from "vitest";

import { versionParts } from "@/lib/system-version";

describe("versionParts", () => {
  it("shows the version tag first, then the short commit", () => {
    expect(
      versionParts({ revision: "6255afc1d728dc2e7f023ead174e19e1b60ae08b", version: "v1.2.0" }),
    ).toEqual(["v1.2.0", "6255afc1d728"]);
    expect(versionParts({ revision: "6255afc1d728dc2e7f023ead174e19e1b60ae08b" })).toEqual([
      "6255afc1d728",
    ]);
  });

  it("says nothing was recorded for local builds", () => {
    expect(versionParts({ revision: "", version: "v1.2.0" })).toBeNull();
    expect(versionParts({})).toBeNull();
  });
});
