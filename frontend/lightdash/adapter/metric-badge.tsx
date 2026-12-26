"use client";
/* SHUZI-PATCH



 */
import { metricHref } from "@/lib/metrics";
import { mt } from "@/lib/metric-text";

type Badge = { id: string; name: string; status: "draft" | "certified" | "review" | "deprecated" };

export function MetricBadge({ item }: { item: unknown }) {
  const metric = (item as { shuziMetric?: Badge } | null)?.shuziMetric;
  if (!metric || metric.status === "draft") return null;
  const title =
    metric.status === "certified"
      ? mt.badgeCertified(metric.name)
      : metric.status === "review"
        ? mt.badgeReview(metric.name)
        : mt.badgeDeprecated(metric.name);
  const color =
    metric.status === "certified" ? "#059669" : metric.status === "review" ? "#d97706" : "#9ca3af";
  return (
    <a
      href={metricHref(metric.id)}
      target="_blank"
      rel="noreferrer"
      title={title}
      aria-label={title}
      data-metric-badge={metric.status}
      onClick={(event) => event.stopPropagation()}
      style={{ display: "inline-flex", flex: "0 0 auto", color }}
    >
      {metric.status === "certified" ? (
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" />
          <path d="M9 12l2 2 4-4" />
        </svg>
      ) : (
        <svg width="8" height="8" viewBox="0 0 8 8">
          <circle cx="4" cy="4" r="4" fill="currentColor" />
        </svg>
      )}
    </a>
  );
}
