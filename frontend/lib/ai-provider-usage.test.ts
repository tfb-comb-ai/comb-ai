import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import { ProviderUsage } from "@/components/assistant-settings/provider-usage";

it("keeps exact balances in their own currencies and never fabricates unknown usage", () => {
  const markup = renderToStaticMarkup(
    createElement(ProviderUsage, {
      data: {
        models: [],
        catalog_updated_at: "test",
        balances: [
          { total_available: "1.1234567890123456789", unit: "CNY" },
          { total_available: "9.9999999999999999999", unit: "USD" },
        ],
      },
    }),
  );
  expect(markup).toContain("1.1234567890123456789");
  expect(markup).toContain("9.9999999999999999999");
  expect(markup).toContain("CNY");
  expect(markup).toContain("USD");
  expect(markup).not.toMatch(/NaN|undefined|已用|Used/);
});

it("retains New API unlimited quota and displays separate plan windows", () => {
  const markup = renderToStaticMarkup(
    createElement(ProviderUsage, {
      data: {
        models: [],
        catalog_updated_at: "test",
        usage: { unlimited: true, total_available: "-1", unit: "quota" },
        quotas: [{ label: "weekly", remaining: "70", used: "30", unit: "%" }],
      },
    }),
  );
  expect(markup).not.toMatch(/>[^<]*-1/);
  expect(markup).toContain("70");
  expect(markup).toContain("30");
  expect(markup).toContain("%");
});
