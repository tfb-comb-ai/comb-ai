"use client";

import { useId, type ReactNode } from "react";

import { cn } from "@/lib/utils";












export type EntryArtKind = "insights" | "knowledge" | "templates" | "extensions";

const TONES: Record<EntryArtKind, string> = {
  insights: "text-sky-600 dark:text-sky-400",
  knowledge: "text-emerald-600 dark:text-emerald-400",
  templates: "text-amber-500 dark:text-amber-400",
  extensions: "text-violet-600 dark:text-violet-400",
};

const PAPER = "fill-background stroke-border";
const SHADOW = "fill-foreground/[0.06]";
const INK = "fill-muted-foreground/25";
const LABEL = "fill-muted-foreground font-medium";


const Move = (p: { m: string; children: ReactNode }) => (
  <g className={cn("ea", p.m)}>{p.children}</g>
);


function Sheet(props: { x: number; y: number; w: number; h: number; r?: number; t?: string }) {
  const { x, y, w, h, r = 8, t } = props;
  return (
    <g transform={t}>
      <rect x={x} y={y + 3} width={w} height={h} rx={r} className={SHADOW} />
      <rect x={x} y={y} width={w} height={h} rx={r} className={PAPER} strokeWidth={1.5} />
    </g>
  );
}

const Bar = (p: { x: number; y: number; w: number; h?: number; className?: string }) => (
  <rect
    x={p.x}
    y={p.y}
    width={p.w}
    height={p.h ?? 4}
    rx={(p.h ?? 4) / 2}
    className={p.className ?? INK}
  />
);


const Text = (p: {
  x: number;
  y: number;
  size: number;
  className: string;
  anchor?: "start" | "middle" | "end";
  children: ReactNode;
}) => (
  <text
    x={p.x}
    y={p.y}
    fontSize={p.size}
    textAnchor={p.anchor}
    className={cn("tabular-nums", p.className)}
  >
    {p.children}
  </text>
);


const Ground = (p: { cx: number; rx: number }) => (
  <ellipse cx={p.cx} cy={99} rx={p.rx} ry={3.5} className="fill-foreground/[0.05]" />
);



function Insights() {
  const bars = [
    [52, 10],
    [63, 16],
    [74, 13],
    [85, 24],
    [96, 19],
  ] as const;
  const ring = 2 * Math.PI * 10;
  return (
    <>
      <Ground cx={96} rx={66} />
      <Move m="ea-lift">
        <Sheet x={40} y={6} w={122} h={86} r={10} />
        <circle cx={49} cy={15} r={1.6} className={INK} />
        <circle cx={54} cy={15} r={1.6} className={INK} />
        <circle cx={59} cy={15} r={1.6} className={INK} />
        <line x1={40} y1={22} x2={162} y2={22} className="stroke-border" strokeWidth={1} />
        <Bar x={50} y={28} w={22} h={3} />
        <Text x={50} y={46} size={12} className="fill-foreground font-semibold">
          128,640
        </Text>
        <rect
          x={98}
          y={37}
          width={26}
          height={10}
          rx={5}
          className="fill-current"
          fillOpacity={0.14}
        />
        <circle cx={103} cy={42} r={1.6} className="ea ea-ping fill-current" />
        <Text x={107} y={44.2} size={6} className="fill-current font-semibold">
          12.4%
        </Text>
        <line
          x1={50}
          y1={82.5}
          x2={110}
          y2={82.5}
          className="stroke-muted-foreground/30"
          strokeWidth={1}
        />
        {bars.map(([x, h], i) => (
          <rect
            key={x}
            x={x}
            y={82 - h}
            width={8}
            height={h}
            rx={2}
            className={cn(
              "ea",
              i % 2 ? "ea-bar-down" : "ea-bar-up",
              x === 85 ? "fill-current" : "fill-muted-foreground/20",
            )}
          />
        ))}
        <g transform="rotate(-90 140 66)">
          <circle
            cx={140}
            cy={66}
            r={10}
            fill="none"
            className="stroke-muted-foreground/15"
            strokeWidth={4}
          />
          <circle
            cx={140}
            cy={66}
            r={10}
            fill="none"
            className="stroke-current"
            strokeWidth={4}
            strokeLinecap="round"
            strokeDasharray={`${ring * 0.72} ${ring}`}
          />
        </g>
        <Text x={140} y={68} size={5.5} anchor="middle" className="fill-foreground font-semibold">
          72%
        </Text>
      </Move>
      <Move m="ea-settle">
        <Sheet x={6} y={50} w={54} h={42} r={8} />
        <rect
          x={13}
          y={57}
          width={10}
          height={10}
          rx={3}
          className="fill-current"
          fillOpacity={0.16}
        />
        <path
          d="M15.5 62 h5 M15.5 64.5 h3"
          className="stroke-current"
          strokeWidth={1.2}
          strokeLinecap="round"
        />
        <Bar x={27} y={58} w={24} h={3.5} className="fill-foreground/70" />
        <Bar x={27} y={64} w={16} h={3} />
        <Bar x={13} y={74} w={38} h={3} />
        <Bar x={13} y={81} w={28} h={3} />
        <circle cx={52} cy={57} r={1.8} className="fill-current" />
      </Move>
    </>
  );
}



function Knowledge() {
  const clip = useId();
  return (
    <>
      <Ground cx={92} rx={68} />
      <Move m="ea-fan-left">
        <g transform="rotate(-9 46 48)">
          <Sheet x={14} y={16} w={50} h={60} />
          <circle cx={29} cy={33} r={5} className={INK} />
          <path d="M21 68 l13 -16 l8 9 l7 -7 l11 14 z" className={INK} />
        </g>
      </Move>
      <Move m="ea-drift">
        <g transform="rotate(5 78 44)">
          <Sheet x={50} y={6} w={52} h={70} />
          <rect x={57} y={13} width={18} height={8} rx={2} className="fill-foreground/[0.07]" />
          <Text x={66} y={19} size={5.2} anchor="middle" className={LABEL}>
            DOC
          </Text>
          {[
            [28, 36],
            [35, 30],
            [42, 36],
            [49, 22],
            [56, 30],
          ].map(([y, w]) => (
            <Bar key={y} x={58} y={y} w={w} h={3} />
          ))}
        </g>
      </Move>
      <Move m="ea-lift">
        <Sheet x={76} y={36} w={70} h={58} r={9} />
        <clipPath id={clip}>
          <rect x={76} y={36} width={70} height={58} rx={9} />
        </clipPath>
        <g clipPath={`url(#${clip})`}>
          <rect x={76} y={36} width={70} height={13} className="fill-current" fillOpacity={0.14} />
          <rect x={99} y={63} width={24} height={15} className="ea ea-step fill-current" />
          <g className="stroke-border" strokeWidth={1.2}>
            <line x1={99} y1={36} x2={99} y2={94} />
            <line x1={123} y1={36} x2={123} y2={94} />
            <line x1={76} y1={49} x2={146} y2={49} />
            <line x1={76} y1={63} x2={146} y2={63} />
            <line x1={76} y1={78} x2={146} y2={78} />
          </g>
        </g>
        <Text x={87.5} y={45} size={5.2} anchor="middle" className="fill-current font-semibold">
          CSV
        </Text>
        <rect
          x={76}
          y={36}
          width={70}
          height={58}
          rx={9}
          fill="none"
          className="stroke-border"
          strokeWidth={1.5}
        />
      </Move>
    </>
  );
}



function Templates() {
  const bubble =
    "M22 10 H118 A14 14 0 0 1 132 24 V54 A14 14 0 0 1 118 68 H44 L26 84 L29 68 H22 A14 14 0 0 1 8 54 V24 A14 14 0 0 1 22 10 Z";
  return (
    <>
      <Ground cx={84} rx={64} />
      <Move m="ea-lift">
        <path d={bubble} transform="translate(0 3)" className={SHADOW} />
        <path d={bubble} className={PAPER} strokeWidth={1.5} strokeLinejoin="round" />
        <Bar x={22} y={26} w={22} h={5} />
        <rect
          x={50}
          y={22.5}
          width={34}
          height={12}
          rx={6}
          className="fill-current stroke-current"
          fillOpacity={0.12}
          strokeWidth={1.5}
          strokeDasharray="3 3"
        />
        <line
          x1={54}
          y1={25.5}
          x2={54}
          y2={31.5}
          className="ea ea-caret stroke-current"
          strokeWidth={1.5}
          strokeLinecap="round"
        />
        <rect x={50} y={22.5} width={34} height={12} rx={6} className="ea ea-fill fill-current" />
        <Bar x={90} y={26} w={28} h={5} />
        <Bar x={22} y={44} w={34} h={5} />
        <rect x={62} y={40.5} width={36} height={12} rx={6} className="fill-current" />
        <Text x={80} y={48.6} size={6} anchor="middle" className="fill-background font-semibold">
          2026
        </Text>
        <Bar x={104} y={44} w={14} h={5} />
      </Move>
      <Move m="ea-menu">
        <rect x={110} y={33} width={52} height={36} rx={7} className={SHADOW} />
        <rect x={110} y={30} width={52} height={36} rx={7} className={PAPER} strokeWidth={1.2} />
        <rect
          x={114}
          y={34}
          width={44}
          height={9}
          rx={3}
          className="fill-current"
          fillOpacity={0.14}
        />
        <Text x={117} y={40.4} size={5.2} className="fill-current font-semibold">
          /
        </Text>
        <Bar x={122} y={37} w={26} h={3} className="fill-current" />
        <Bar x={122} y={48} w={30} h={3} />
        <Bar x={122} y={57} w={22} h={3} />
        <Text x={117} y={51.4} size={5.2} className={LABEL}>
          /
        </Text>
        <Text x={117} y={60.4} size={5.2} className={LABEL}>
          /
        </Text>
      </Move>
      <rect x={124} y={75} width={36} height={22} rx={7} className={SHADOW} />
      <Move m="ea-press">
        <rect x={124} y={72} width={36} height={22} rx={7} className="fill-current" />
        <line
          x1={139}
          y1={88}
          x2={146}
          y2={78}
          className="stroke-background"
          strokeWidth={2.5}
          strokeLinecap="round"
        />
      </Move>
    </>
  );
}



function Extensions() {
  return (
    <>
      <Ground cx={84} rx={72} />
      <rect
        x={8}
        y={74}
        width={152}
        height={16}
        rx={8}
        className="fill-muted-foreground/10 stroke-border"
        strokeWidth={1.5}
      />
      <Move m="ea-nudge-left">
        <Sheet x={16} y={44} w={36} h={30} r={7} />
        <rect x={25} y={60} width={4} height={7} rx={1} className={INK} />
        <rect x={31} y={55} width={4} height={12} rx={1} className={INK} />
        <rect x={37} y={58} width={4} height={9} rx={1} className={INK} />
      </Move>
      <rect
        x={66}
        y={44}
        width={36}
        height={30}
        rx={7}
        fill="none"
        className="stroke-current"
        strokeOpacity={0.6}
        strokeWidth={1.5}
        strokeDasharray="3 3"
      />
      <Move m="ea-nudge-right">
        <Sheet x={116} y={44} w={36} h={30} r={7} />
        <Text x={134} y={62} size={6} anchor="middle" className={LABEL}>
          SQL
        </Text>
      </Move>
      <path
        d="M79.5 38.5 l4.5 4 l4.5 -4"
        fill="none"
        className="ea ea-hint stroke-current"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Move m="ea-drop">
        <rect x={66} y={7} width={36} height={30} rx={7} className={SHADOW} />
        <rect x={66} y={4} width={36} height={30} rx={7} className="fill-current" />
        <path
          d="M84 11 Q85.6 17.4 92 19 Q85.6 20.6 84 27 Q82.4 20.6 76 19 Q82.4 17.4 84 11 Z"
          className="ea ea-spin fill-background"
        />
      </Move>
    </>
  );
}

const ART = {
  insights: Insights,
  knowledge: Knowledge,
  templates: Templates,
  extensions: Extensions,
};

export function EntryArt({ kind, className }: { kind: EntryArtKind; className?: string }) {
  const Art = ART[kind];
  return (
    <svg
      viewBox="0 0 168 104"
      aria-hidden
      data-entry-art={kind}
      className={cn("entry-art h-auto shrink-0 overflow-visible", TONES[kind], className)}
    >
      <Art />
    </svg>
  );
}
