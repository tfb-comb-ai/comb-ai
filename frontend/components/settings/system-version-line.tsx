"use client";

import { useLocale } from "@/i18n/provider";
import { formatInstant } from "@/lib/format";
import { useSystemVersion, versionParts } from "@/lib/system-version";


export function SystemVersionLine({ visible }: { visible: boolean }) {
  const { t } = useLocale();
  const { data } = useSystemVersion(visible);
  if (!visible || !data) return null;
  const parts = versionParts(data);
  return (
    <p
      className="text-muted-foreground mt-auto px-2 pt-4 text-[10px] leading-relaxed break-all"
      data-testid="system-version"
      title={data.revision || undefined}
    >
      {parts
        ? t("common:settings.versionLabel", { version: parts.join(" · ") })
        : t("common:settings.versionLocal")}
      {parts && data.built_at ? (
        <>
          <br />
          {t("common:settings.versionBuiltAt", { time: formatInstant(data.built_at) })}
        </>
      ) : null}
    </p>
  );
}
