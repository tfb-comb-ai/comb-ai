"use client";

import { useEffect, useRef, useState } from "react";

import { useAppearance } from "@/components/appearance/provider";
import { translateHostText } from "@/i18n/host-text";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { COLOR_SCHEMES } from "@/lib/color-schemes.gen";
import { drawLight } from "@/lib/comb-week-art";
import { combDay, watchCombDay } from "@/lib/comb-week";
import { useLicense } from "@/lib/hooks";
import { cn } from "@/lib/utils";

const NAMES = COLOR_SCHEMES.filter((item) => item.group === "week").map((item) => item.name);


export function ownDay(scheme: string, today: number): number | null {
  if (scheme === "week") return today;
  const fixed = /^week-([1-7])$/.exec(scheme);
  return fixed ? Number(fixed[1]) : null;
}






export function WeekDays() {
  const community = useLicense().data?.edition === "community";
  return community ? <Cards /> : null;
}

function Cards() {
  const { scheme, resolvedMode } = useAppearance();
  const { locale } = useLocale();
  const [today, setToday] = useState(() => combDay(new Date()));
  const [trial, setTrial] = useState<number | null>(null);
  const live = useRef({ scheme, trial });
  live.current = { scheme, trial };

  const restore = () => {
    if (live.current.trial === null) return;
    const root = document.documentElement;
    root.dataset.scheme = live.current.scheme;
    root.dataset.combDay = String(combDay(new Date()));
    live.current.trial = null;
    setTrial(null);
  };
  const pick = (day: number) => {
    if (day === ownDay(scheme, today)) return restore();
    const root = document.documentElement;
    root.dataset.scheme = "week";
    root.dataset.combDay = String(day);
    live.current.trial = day;
    setTrial(day);
  };

  useEffect(() => {
    let first = true;
    const stop = watchCombDay((day) => {
      setToday(day);
      if (!first) restore();
      first = false;
    });
    return () => {
      stop();
      restore();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  const nav = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = nav.current;
    if (!el) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    let first = true;
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.round(entry!.contentRect.width);
      clearTimeout(timer);
      if (first) setWidth(next);
      else timer = setTimeout(() => setWidth(next), 150);
      first = false;
    });
    observer.observe(el);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, []);
  const dark = resolvedMode === "dark";
  useEffect(() => {
    if (!width) return;
    const frame = requestAnimationFrame(() =>
      nav.current?.querySelectorAll("canvas").forEach((canvas, j) => drawLight(canvas, j, dark)),
    );
    return () => cancelAnimationFrame(frame);
  }, [width, dark]);

  const shown = trial ?? ownDay(scheme, today);
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "short" });
  return (
    <div className="shrink-0 px-3 pt-2">
      <nav
        ref={nav}
        aria-label={translateHostText("每周配色")}
        className="grid grid-cols-7 gap-2 max-[860px]:gap-[5px] max-[520px]:gap-1"
      >
        {NAMES.map((name, j) => {
          const day = j + 1;
          const isToday = day === today;
          return (
            <button
              key={name}
              type="button"
              aria-pressed={day === shown}
              aria-current={isToday ? "date" : undefined}
              onClick={() => pick(day)}
              className={cn(
                "bg-card/80 text-foreground block min-w-0 overflow-hidden rounded-[14px] text-left shadow-[0_2px_9px_#1733490c] max-[860px]:rounded-lg",
                "focus-visible:outline-ring outline-offset-2 focus-visible:outline-2",
                "motion-safe:transition-[transform,box-shadow] motion-safe:duration-200 motion-safe:active:scale-[.983]",
                day === shown &&
                  "shadow-[0_0_0_2px_var(--background),0_0_0_4px_var(--primary)] max-[860px]:shadow-[0_0_0_1px_var(--background),0_0_0_2.5px_var(--primary)]",
              )}
            >
              <canvas
                aria-hidden
                className="block h-[clamp(78px,7.6vw,116px)] w-full max-[860px]:h-[88px] max-[520px]:h-[68px]"
              />
              <span className="flex items-baseline justify-center gap-2 px-3 pt-[9px] pb-[11px] max-[860px]:block max-[860px]:px-px max-[860px]:py-[7px] max-[860px]:text-center">
                <small
                  className={cn(
                    "block text-[13px] max-[860px]:text-xs max-[520px]:text-[11px]",
                    isToday && "text-primary font-bold",
                  )}
                >
                  {isToday && <span aria-hidden>● </span>}
                  {weekday.format(new Date(2024, 0, day))}
                </small>
                <b className="block text-[15px] font-semibold [overflow-wrap:anywhere] max-[860px]:text-xs max-[520px]:text-[11px]">
                  {translateHostText(name)}
                </b>
              </span>
            </button>
          );
        })}
      </nav>
      <div className="flex min-h-7 items-center justify-end text-xs">
        {trial !== null && (
          <button
            type="button"
            onClick={() => {
              restore();

              const day = ownDay(live.current.scheme, today) ?? today;
              nav.current?.querySelectorAll("button")[day - 1]?.focus();
            }}
            className="text-primary focus-visible:outline-ring rounded-sm px-1 py-1 font-semibold underline underline-offset-4 focus-visible:outline-2"
          >
            {
              scheme === "week"
                ? translate("host:m_c4aa445b580a")
                : translate("host:m_8ff81d95dcc4")
            }
          </button>
        )}
      </div>
    </div>
  );
}
