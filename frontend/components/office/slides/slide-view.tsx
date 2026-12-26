"use client";









import { memo, useMemo, type CSSProperties, type ReactNode } from "react";

import type {
  Border,
  ChartElement,
  Deck,
  Fill,
  ImageElement,
  LineElement,
  ShapeElement,
  Slide,
  SlideElement,
  TableElement,
  TextBody,
} from "@/lib/office/vendor/what-iff/pptx/deck-model";
import { chartSvgDataUrl } from "@/lib/office/vendor/what-iff/shared/chart-svg";
import { shapePath } from "@/lib/office/vendor/what-iff/slides/shape-paths";
import { paragraphsToHtml } from "@/lib/office/vendor/what-iff/slides/text-dom";


export const PX_PER_PT = 4 / 3;

export const SLIDE_CSS = `
.sz-slide{position:relative;overflow:hidden;font-family:Calibri,"PingFang SC","Microsoft YaHei",sans-serif;color:#000;user-select:none}
.sz-slide *{box-sizing:border-box}
.sz-slide .sz-text{font-size:18pt;line-height:1.2;overflow-wrap:break-word;outline:none;min-height:1em}
.sz-slide .sz-text p{margin:0}
.sz-slide .sz-text ul,.sz-slide .sz-text ol{margin:0;padding-left:1.25em}
.sz-slide .sz-text a{color:inherit}
.sz-slide [contenteditable=true]{user-select:text;cursor:text}
.sz-slide table{border-collapse:collapse;table-layout:fixed}
`;


export const safeSrc = (src: string | undefined) =>
  src && /^(data:image\/|blob:)/i.test(src) ? src : undefined;

const cssColor = (color: string | undefined, fallback = "transparent") =>
  color && /^#[0-9a-f]{3,8}$/i.test(color) ? color : fallback;

export function fillCss(fill: Fill | null | undefined): CSSProperties {
  if (!fill) return {};
  if (fill.type === "color")
    return { backgroundColor: cssColor(fill.color), opacity: fill.opacity ?? undefined };
  if (fill.type === "gradient")
    return {
      backgroundImage: `linear-gradient(${90 + fill.angle}deg, ${fill.stops
        .map((s) => `${cssColor(s.color)} ${Math.max(0, Math.min(100, s.pos))}%`)
        .join(", ")})`,
    };
  const src = safeSrc(fill.src);
  return src ? { backgroundImage: `url("${src}")`, backgroundSize: "cover" } : {};
}

const borderCss = (b: Border | undefined | null) =>
  b ? `${b.width}pt ${b.style} ${cssColor(b.color, "#000")}` : undefined;

export interface Editing {
  id: string;

  cell?: [number, number];

  html: string;
}

export interface ViewHooks {
  editing?: Editing | null;

  editorRef?: (node: HTMLDivElement | null) => void;
  onInput?: () => void;
}

const vAlign = (body: TextBody) =>
  body.vAlign === "middle" ? "center" : body.vAlign === "bottom" ? "flex-end" : "flex-start";

function TextBlock({
  body,
  editing,
  hooks,
}: {
  body: TextBody;
  editing: Editing | null;
  hooks?: ViewHooks;
}) {
  const html = useMemo(() => paragraphsToHtml(body.paragraphs), [body.paragraphs]);
  const [l, t, r, b] = body.inset;
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        padding: `${t}pt ${r}pt ${b}pt ${l}pt`,
        display: "flex",
        flexDirection: "column",
        justifyContent: vAlign(body),
      }}
    >
      {editing ? (
        <div
          className="sz-text"
          contentEditable
          suppressContentEditableWarning
          ref={hooks?.editorRef}
          onInput={hooks?.onInput}
          data-slot="slide-text-editor"
          style={{ whiteSpace: body.wrap ? "pre-wrap" : "pre" }}

          dangerouslySetInnerHTML={{ __html: editing.html }}
        />
      ) : (
        <div
          className="sz-text"
          style={{ whiteSpace: body.wrap ? "pre-wrap" : "pre" }}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      )}
    </div>
  );
}

function ShapeView({ el, hooks }: { el: ShapeElement; hooks?: ViewHooks }) {
  const w = Math.max(el.width, 0.01);
  const h = Math.max(el.height, 0.01);
  const path =
    el.path && el.viewBox
      ? {
          d: el.path,
          box: `${el.viewBox.x} ${el.viewBox.y} ${el.viewBox.width} ${el.viewBox.height}`,
        }
      : { d: shapePath(el.shapeType, w, h, el.adjustments), box: `0 0 ${w} ${h}` };
  const gradientId = `g-${el.id}`;
  const fill = el.fill;
  const paint = !fill
    ? "none"
    : fill.type === "color"
      ? cssColor(fill.color)
      : fill.type === "gradient"
        ? `url(#${gradientId})`
        : "none";
  const drawn = fill || el.border;
  const editing = hooks?.editing?.id === el.id ? hooks.editing : null;
  return (
    <>
      {drawn ? (
        <svg
          width="100%"
          height="100%"
          viewBox={path.box}
          preserveAspectRatio="none"
          style={{
            position: "absolute",
            inset: 0,
            overflow: "visible",
            transform:
              el.flipH || el.flipV ? `scale(${el.flipH ? -1 : 1},${el.flipV ? -1 : 1})` : undefined,
          }}
        >
          {fill?.type === "gradient" ? (
            <defs>
              <linearGradient id={gradientId} gradientTransform={`rotate(${fill.angle} .5 .5)`}>
                {fill.stops.map((s, i) => (
                  <stop key={i} offset={`${s.pos}%`} stopColor={cssColor(s.color)} />
                ))}
              </linearGradient>
            </defs>
          ) : null}
          {fill?.type === "image" && safeSrc(fill.src) ? (
            <>
              <defs>
                <clipPath id={`c-${el.id}`}>
                  <path d={path.d} />
                </clipPath>
              </defs>
              <image
                href={safeSrc(fill.src)}
                width={w}
                height={h}
                preserveAspectRatio="xMidYMid slice"
                clipPath={`url(#c-${el.id})`}
              />
            </>
          ) : null}
          <path
            d={path.d}
            fill={paint}
            fillOpacity={fill?.type === "color" ? fill.opacity : undefined}
            stroke={el.border ? cssColor(el.border.color, "#000") : "none"}
            strokeWidth={el.border?.width ?? 0}
            strokeDasharray={
              el.border?.style === "dashed"
                ? "4 3"
                : el.border?.style === "dotted"
                  ? "1 2"
                  : undefined
            }
          />
        </svg>
      ) : null}
      {el.text ? <TextBlock body={el.text} editing={editing} hooks={hooks} /> : null}
    </>
  );
}

function marker(id: string, type: string, color: string, start: boolean): ReactNode {
  if (type === "none") return null;
  const shape =
    type === "oval" ? (
      <circle cx="5" cy="5" r="4" fill={color} />
    ) : type === "diamond" ? (
      <path d="M5,0L10,5L5,10L0,5Z" fill={color} />
    ) : type === "arrow" ? (
      <path d="M0,0L10,5L0,10" fill="none" stroke={color} strokeWidth="1.5" />
    ) : (
      <path d="M0,0L10,5L0,10Z" fill={color} />
    );
  return (
    <marker
      id={id}
      viewBox="0 0 10 10"
      refX={start ? 0 : 10}
      refY="5"
      markerWidth="4"
      markerHeight="4"
      orient={start ? "auto-start-reverse" : "auto"}
    >
      {shape}
    </marker>
  );
}

function LineView({ el }: { el: LineElement }) {
  const color = cssColor(el.border.color, "#000");
  const x1 = el.flipH ? el.width : 0;
  const x2 = el.flipH ? 0 : el.width;
  const y1 = el.flipV ? el.height : 0;
  const y2 = el.flipV ? 0 : el.height;
  const head = `h-${el.id}`;
  const tail = `t-${el.id}`;
  return (
    <svg
      width="100%"
      height="100%"
      viewBox={`0 0 ${Math.max(el.width, 0.01)} ${Math.max(el.height, 0.01)}`}
      preserveAspectRatio="none"
      style={{ position: "absolute", inset: 0, overflow: "visible", pointerEvents: "none" }}
    >
      <defs>
        {marker(head, el.headEnd.type, color, true)}
        {marker(tail, el.tailEnd.type, color, false)}
      </defs>

      <line
        x1={x1}
        y1={y1}
        x2={x2}
        y2={y2}
        stroke="transparent"
        strokeWidth={Math.max(8, el.border.width)}
        style={{ pointerEvents: "stroke" }}
      />
      <line
        x1={x1}
        y1={y1}
        x2={x2}
        y2={y2}
        stroke={color}
        strokeWidth={el.border.width}
        strokeDasharray={
          el.border.style === "dashed" ? "4 3" : el.border.style === "dotted" ? "1 2" : undefined
        }
        markerStart={el.headEnd.type !== "none" ? `url(#${head})` : undefined}
        markerEnd={el.tailEnd.type !== "none" ? `url(#${tail})` : undefined}
      />
    </svg>
  );
}

function ImageView({ el }: { el: ImageElement }) {
  const src = safeSrc(el.src);
  const crop = el.crop ?? { top: 0, bottom: 0, left: 0, right: 0 };
  const fw = 1 / Math.max(0.01, 1 - crop.left - crop.right);
  const fh = 1 / Math.max(0.01, 1 - crop.top - crop.bottom);
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        overflow: "hidden",
        borderRadius:
          el.geometry === "ellipse" ? "50%" : el.geometry === "roundRect" ? "8%" : undefined,
        border: borderCss(el.border),
        transform:
          el.flipH || el.flipV ? `scale(${el.flipH ? -1 : 1},${el.flipV ? -1 : 1})` : undefined,
      }}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          draggable={false}
          style={{
            position: "absolute",
            width: `${fw * 100}%`,
            height: `${fh * 100}%`,
            left: `${-crop.left * fw * 100}%`,
            top: `${-crop.top * fh * 100}%`,
            maxWidth: "none",
          }}
        />
      ) : null}
    </div>
  );
}

function ChartView({ el }: { el: ChartElement }) {
  const src = useMemo(
    () =>
      chartSvgDataUrl(
        {
          type: el.chartType,
          barDirection: el.barDirection,
          series: el.series,
          colors: el.colors,
          holeSize: el.holeSize,
          grouping: el.grouping,
        },
        { width: Math.max(40, el.width), height: Math.max(40, el.height) },
      ),
    [el],
  );
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      draggable={false}
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
    />
  );
}

function TableView({ el, hooks }: { el: TableElement; hooks?: ViewHooks }) {
  const editing = hooks?.editing?.id === el.id ? hooks.editing : null;
  return (
    <table style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}>
      <colgroup>
        {el.colWidths.map((w, i) => (
          <col key={i} style={{ width: `${w}pt` }} />
        ))}
      </colgroup>
      <tbody>
        {el.rows.map((row, r) => (
          <tr key={r} style={{ height: `${el.rowHeights[r] ?? 20}pt` }}>
            {row.map((cell, c) =>
              cell.covered ? null : (
                <td
                  key={c}
                  rowSpan={cell.rowSpan > 1 ? cell.rowSpan : undefined}
                  colSpan={cell.colSpan > 1 ? cell.colSpan : undefined}
                  data-cell={`${r},${c}`}
                  style={{
                    position: "relative",
                    padding: 0,
                    ...fillCss(cell.fill),
                    borderTop: borderCss(cell.borders.top),
                    borderBottom: borderCss(cell.borders.bottom),
                    borderLeft: borderCss(cell.borders.left),
                    borderRight: borderCss(cell.borders.right),
                  }}
                >
                  <TextBlock
                    body={cell.text}
                    editing={editing?.cell?.[0] === r && editing.cell[1] === c ? editing : null}
                    hooks={hooks}
                  />
                </td>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ElementView({
  el,
  hooks,
  interactive,
}: {
  el: SlideElement;
  hooks?: ViewHooks;
  interactive?: boolean;
}) {
  const style: CSSProperties = {
    position: "absolute",
    left: `${el.left}pt`,
    top: `${el.top}pt`,
    width: `${el.width}pt`,
    height: `${el.height}pt`,
    transform: el.rotate ? `rotate(${el.rotate}deg)` : undefined,
    pointerEvents: interactive && el.kind !== "line" ? "auto" : "none",
    cursor: interactive ? "move" : undefined,
  };
  let body: ReactNode = null;
  switch (el.kind) {
    case "shape":
      body = <ShapeView el={el} hooks={hooks} />;
      break;
    case "line":
      body = <LineView el={el} />;
      break;
    case "image":
      body = <ImageView el={el} />;
      break;
    case "chart":
      body = <ChartView el={el} />;
      break;
    case "table":
      body = <TableView el={el} hooks={hooks} />;
      break;
    case "group":
      body = el.children.map((child) => <ElementView key={child.id} el={child} />);
      break;
  }
  return (
    <div style={style} data-element={interactive ? el.id : undefined} data-kind={el.kind}>
      {body}
    </div>
  );
}

const background = (slide: Slide): CSSProperties =>
  slide.background ? fillCss(slide.background) : { backgroundColor: "#ffffff" };


export const SlideStatic = memo(function SlideStatic({
  deck,
  slide,
}: {
  deck: Pick<Deck, "size">;
  slide: Slide;
}) {
  return (
    <div
      className="sz-slide"
      style={{
        width: `${deck.size.width}pt`,
        height: `${deck.size.height}pt`,
        ...background(slide),
      }}
    >
      {slide.layoutElements.map((el) => (
        <ElementView key={el.id} el={el} />
      ))}
      {slide.elements.map((el) => (
        <ElementView key={el.id} el={el} />
      ))}
    </div>
  );
});


export function ScaledSlide({
  deck,
  slide,
  width,
}: {
  deck: Pick<Deck, "size">;
  slide: Slide;

  width: number;
}) {
  const scale = width / (deck.size.width * PX_PER_PT);
  return (
    <div style={{ width, height: deck.size.height * PX_PER_PT * scale, overflow: "hidden" }}>
      <div style={{ transform: `scale(${scale})`, transformOrigin: "0 0" }}>
        <SlideStatic deck={deck} slide={slide} />
      </div>
    </div>
  );
}

export { background as slideBackground };
