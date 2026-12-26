import { expect, it } from "vitest";
import { reportFingerprint } from "./report-session";

it("ignores JSONB object key order but not array order", () => {
  expect(reportFingerprint([{ a: 1, b: 2 }])).toBe(reportFingerprint([{ b: 2, a: 1 }]));
  expect(reportFingerprint([{ a: 1 }, { b: 2 }])).not.toBe(reportFingerprint([{ b: 2 }, { a: 1 }]));
});
