import { translate } from "@/i18n/runtime";

import type { ConnectionKindInfo, LicenseStatus } from "@/lib/contracts.gen";
import { useLicense } from "@/lib/hooks";

export type LicenseTone = "ok" | "warn" | "bad" | "muted";

const TONES: Record<LicenseStatus["state"], LicenseTone> = {
  valid: "ok",
  expiring: "warn",
  grace: "warn",
  invalid: "bad",
  frozen: "bad",
  community: "muted",
  missing: "muted",
};


export function licenseView(s: LicenseStatus): { tone: LicenseTone; canEdit: boolean } {
  return {
    tone: TONES[s.state],
    canEdit: s.edition === "enterprise" && s.source !== "env",
  };
}


export function featureLabel(key: string): string {
  const labels: Record<string, string> = {
    multi_tenant: translate("host:m_53303e54d5f6"),
    cube_cluster: translate("host:m_053a26a4b1c8"),
    external_git: translate("host:m_a8325fa21076"),
    approval: translate("host:m_2d349fb1b2ad"),
    object_store: translate("host:m_0f5408ee47b6"),
    perf: translate("host:m_124c7658dccd"),
    warehouse_direct: translate("host:m_1c5354da9bf0"),
    assistant_admin: translate("host:m_a3eb0bb44914"),
    office_pro: translate("host:m_486329236417"),
    portal_pro: translate("host:m_60a149b7c5a4"),
    directory_sync: translate("host:m_8f11a82f0fba"),
  };
  return labels[key] ?? key;
}

export function stateLabel(state: LicenseStatus["state"]): string {
  const labels: Record<LicenseStatus["state"], string> = {
    community: translate("host:m_524e34d6df2d"),
    missing: translate("host:m_e2702d24f7f0"),
    invalid: translate("host:m_35942284c4dd"),
    valid: translate("host:m_11afd2a53439"),
    expiring: translate("host:m_d3bec7add37b"),
    grace: translate("host:m_9b5ad762b275"),
    frozen: translate("host:m_a8c3698b5b8c"),
  };
  return labels[state];
}


export function expiryLabel(expiresAt: string | null | undefined): string {
  if (!expiresAt) return "";
  return Number(expiresAt.slice(0, 4)) >= 2099 ? translate("host:m_3e71ccc89a43") : expiresAt;
}

const ENTITLED_STATES: readonly LicenseStatus["state"][] = ["valid", "expiring", "grace", "frozen"];





export function featureEntitled(s: LicenseStatus | undefined, feature: string): boolean {
  return !!s && ENTITLED_STATES.includes(s.state) && (s.features ?? []).includes(feature);
}


export function canOpenDirect(
  kind: Pick<ConnectionKindInfo, "supports_direct_query" | "direct_query_feature"> | undefined,
  license: LicenseStatus | undefined,
): boolean {
  if (!kind?.supports_direct_query) return false;
  return !kind.direct_query_feature || featureEntitled(license, kind.direct_query_feature);
}

export function useFeature(feature: string): boolean {
  return featureEntitled(useLicense().data, feature);
}
