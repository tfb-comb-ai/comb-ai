









import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const PptxGenJS = require("pptxgenjs");
const JSZip = require("jszip");

const PT = 1 / 72;
const HEX = /^[0-9A-F]{6}$/i;
const CJK = /[⺀-鿿豈-﫿︰-﹏＀-￯]/;

function fail(message) {
  process.stderr.write(`deck-build: ${message}\n`);
  process.exit(2);
}


function color(value) {
  if (typeof value !== "string" || !HEX.test(value)) fail(`颜色不对：${JSON.stringify(value)}`);
  return value.toUpperCase();
}

const inch = (pt) => Math.round(pt * PT * 10000) / 10000;



function runOptions(theme, para, cjk) {
  return {
    fontFace: theme.font,
    fontSize: para.size,
    bold: !!para.bold,
    color: color(para.color),


    lang: cjk ? "zh-CN" : "en-US",
  };
}



function scriptRuns(text) {
  const out = [];
  for (const ch of text) {
    const cjk = CJK.test(ch);
    const last = out[out.length - 1];
    if (last && (last.cjk === cjk || ch === " ")) last.text += ch;
    else out.push({ text: ch, cjk });
  }
  return out;
}

function paragraphOptions(para, item) {
  const o = {
    align: para.align || "left",

    lineSpacing: Math.round(para.size * 1.3 * 10) / 10,
    paraSpaceAfter: para.space_after || 0,
  };
  if (para.bullet) {

    o.bullet = { indent: Math.round(para.size * 0.9) };
    if (para.level > 0) o.indentLevel = para.level;
  }
  return o;
}

function textRuns(theme, item) {
  const runs = [];
  item.paragraphs.forEach((para, p) => {
    const pieces = scriptRuns(para.text);
    pieces.forEach((piece, i) => {
      const options = { ...runOptions(theme, para, piece.cjk), ...paragraphOptions(para, item) };

      if (i === pieces.length - 1 && p < item.paragraphs.length - 1) options.breakLine = true;
      runs.push({ text: piece.text, options });
    });
  });
  return runs;
}

function addText(slide, theme, item) {
  const options = {
    x: inch(item.x),
    y: inch(item.y),
    w: inch(item.w),
    h: inch(item.h),
    valign: item.valign || "top",


    margin: item.inset,


    fit: "none",
    wrap: true,
  };
  if (item.placeholder) {

    options.placeholder = item.placeholder;
  } else {

    options.isTextBox = true;
  }
  slide.addText(textRuns(theme, item), options);
}

function addShape(pres, slide, item) {
  const rounded = item.shape === "roundRect";
  const options = {
    x: inch(item.x),
    y: inch(item.y),
    w: inch(item.w),
    h: inch(item.h),
    fill: { color: color(item.fill) },
    line: { color: color(item.fill), width: 0 },
  };

  if (rounded) options.rectRadius = inch(item.radius || 8);
  slide.addShape(rounded ? pres.shapes.ROUNDED_RECTANGLE : pres.shapes.RECTANGLE, options);
}

function addTable(slide, theme, item) {
  const rows = item.rows.map((row) =>
    row.map((cell) => ({
      text: cell.text,
      options: {
        bold: !!cell.bold,
        color: color(cell.color),
        fill: { color: color(cell.fill) },
        align: cell.align || "left",
        valign: "middle",
        fontFace: theme.font,
        fontSize: item.size,
        lang: "zh-CN",

        margin: [item.margin, item.margin, item.margin, item.margin],
      },
    })),
  );
  slide.addTable(rows, {
    x: inch(item.x),
    y: inch(item.y),
    w: inch(item.w),
    colW: item.col_w.map(inch),
    rowH: item.row_h.map(inch),

    autoPage: false,
    border: { type: "solid", pt: 0.75, color: color(item.border) },
    fontFace: theme.font,
    fontSize: item.size,
  });
}

const CHART = { bar: "bar", column: "bar", line: "line", area: "area", pie: "pie", doughnut: "doughnut" };

function chartBase(theme, item) {
  const c = theme.colors;
  const font = theme.font;


  return {
    x: inch(item.x),
    y: inch(item.y),
    w: inch(item.w),
    h: inch(item.h),
    chartColors: theme.palette.map(color),
    catAxisLabelFontFace: font,
    valAxisLabelFontFace: font,
    dataLabelFontFace: font,
    legendFontFace: font,
    catAxisLabelFontSize: 12,
    valAxisLabelFontSize: 11,
    dataLabelFontSize: 11,
    legendFontSize: 12,
    catAxisLabelColor: color(c.muted),
    valAxisLabelColor: color(c.muted),
    dataLabelColor: color(c.text),
    legendColor: color(c.text),
    valGridLine: { color: color(c.grid), size: 0.75 },
    catGridLine: { style: "none" },
    catAxisLineShow: true,
    valAxisLineShow: false,
    showLegend: !!item.legend,

    legendPos: "r",
    valAxisLabelFormatCode: item.format_code,
    dataLabelFormatCode: item.format_code,
    showValue: !!item.show_values,
    showCatAxisTitle: !!item.x_title,
    catAxisTitle: item.x_title || undefined,
    showValAxisTitle: !!item.y_title,
    valAxisTitle: item.y_title || undefined,
    catAxisTitleFontFace: font,
    valAxisTitleFontFace: font,
    catAxisTitleColor: color(c.muted),
    valAxisTitleColor: color(c.muted),
    catAxisTitleFontSize: 12,
    valAxisTitleFontSize: 12,
  };
}

function seriesData(item, list) {
  return list.map((s) => ({ name: s.name, labels: item.categories, values: s.values }));
}

function addChart(pres, slide, theme, item) {
  const options = chartBase(theme, item);
  const kind = item.chart_type;
  if (kind === "combo") {
    const bars = item.series.filter((s) => s.type === "column");
    const lines = item.series.filter((s) => s.type === "line");
    const secondary = item.series.some((s) => s.secondary);
    const part = (type, list, extra) => ({
      type,
      data: seriesData(item, list),
      options: { chartColors: list.map((s) => color(theme.palette[item.series.indexOf(s) % theme.palette.length])), ...extra },
    });
    const types = [
      part(pres.charts.BAR, bars, { barDir: "col", barGapWidthPct: 60 }),
      part(pres.charts.LINE, lines, {
        lineSize: 2.25,
        lineDataSymbol: "circle",
        lineDataSymbolSize: 7,
        secondaryValAxis: secondary,
        secondaryCatAxis: secondary,
      }),
    ];
    if (secondary) {


      options.valAxes = [
        { showValAxisTitle: !!item.y_title, valAxisTitle: item.y_title || undefined, valAxisLabelFormatCode: item.format_code },
        { showValAxisTitle: false, valGridLine: { style: "none" }, valAxisLabelFormatCode: item.secondary_format_code || item.format_code },
      ];
      options.catAxes = [{ catAxisTitle: item.x_title || undefined, showCatAxisTitle: !!item.x_title }, { catAxisHidden: true }];
    }
    options.dataLabelPosition = "t";
    options.showValue = false;

    slide.addChart(types, options);
    return;
  }
  if (kind === "bar" || kind === "column") {
    options.barDir = kind === "bar" ? "bar" : "col";
    options.barGapWidthPct = 60;
    if (item.stacked) {
      options.barGrouping = "stacked";

      options.dataLabelPosition = "ctr";
      options.dataLabelColor = "FFFFFF";
    } else {
      options.dataLabelPosition = "outEnd";
    }
    if (kind === "bar") options.catAxisOrientation = "maxMin";
  } else if (kind === "line") {
    options.lineSize = 2.25;
    options.lineDataSymbol = "circle";
    options.lineDataSymbolSize = 7;
    options.dataLabelPosition = "t";
  } else if (kind === "area") {
    options.barGrouping = item.stacked ? "stacked" : "standard";
    options.showValue = false;
  } else {

    options.showPercent = true;
    options.showValue = false;
    options.showLabel = false;
    options.dataLabelColor = "FFFFFF";
    options.dataLabelPosition = kind === "pie" ? "bestFit" : undefined;
    options.dataLabelFormatCode = "0%";
    if (kind === "doughnut") options.holeSize = 55;
    delete options.valAxisLabelFormatCode;
  }
  slide.addChart(pres.charts[CHART[kind].toUpperCase()], seriesData(item, item.series), options);
}

function addImage(slide, item, images) {

  const data = images[item.image];
  if (typeof data !== "string" || !/^image\/(png|jpeg|gif);base64,/.test(data)) fail("图片只能是 data URI（png / jpeg / gif）");

  slide.addImage({ data, x: inch(item.x), y: inch(item.y), w: inch(item.w), h: inch(item.h) });
}


async function dedupeMedia(zip) {
  const first = new Map();
  const rename = new Map();
  for (const name of Object.keys(zip.files).filter((n) => /^ppt\/media\/[^/]+$/.test(n)).sort()) {
    const digest = createHash("sha256").update(await zip.files[name].async("uint8array")).digest("hex");
    if (first.has(digest)) rename.set(name.slice(4), first.get(digest).slice(4));
    else first.set(digest, name);
  }
  if (!rename.size) return;
  for (const name of Object.keys(zip.files).filter((n) => n.endsWith(".rels"))) {
    const xml = await zip.files[name].async("string");
    const fixed = xml.replace(/Target="\.\.\/(media\/[^"]+)"/g, (whole, target) =>
      rename.has(target) ? `Target="../${rename.get(target)}"` : whole,
    );
    if (fixed !== xml) zip.file(name, fixed);
  }
  for (const gone of rename.keys()) zip.remove(`ppt/${gone}`);
}

function defineMasters(pres, plan) {
  const t = plan.theme;
  const c = t.colors;
  for (const [name, m] of Object.entries(plan.masters)) {

    if (!/^[A-Z]+$/.test(name)) fail(`版式名不对：${name}`);
    const objects = [
      {
        placeholder: {
          options: {
            name: "title",
            type: "title",
            x: inch(m.title[0]),
            y: inch(m.title[1]),
            w: inch(m.title[2]),
            h: inch(m.title[3]),
            fontFace: t.font,
            color: color(m.dark ? c.dark_text : c.primary),
            valign: m.title_valign || "middle",
            margin: 4,
          },
          text: "",
        },
      },
    ];
    if (t.logo && m.logo) {
      objects.push({ image: { data: t.logo.data, x: inch(m.logo[0]), y: inch(m.logo[1]), w: inch(t.logo.w), h: inch(t.logo.h) } });
    }
    const master = { title: name, background: { color: color(m.dark ? c.dark_bg : c.bg) }, objects };
    if (m.slide_number) {
      master.slideNumber = {
        x: inch(m.slide_number[0]),
        y: inch(m.slide_number[1]),
        w: inch(m.slide_number[2]),
        h: inch(m.slide_number[3]),
        fontFace: t.font,
        fontSize: 10,
        color: color(c.muted),
        align: "right",
      };
    }
    pres.defineSlideMaster(master);
  }
}



function escapeXml(s) {
  return s.replace(/[<>&"']/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[ch]);
}



function patchTheme(xml, theme) {
  const c = theme.colors;
  const slots = {
    dk1: c.text, lt1: c.bg, dk2: c.dark_bg, lt2: c.surface,
    accent1: theme.palette[0], accent2: theme.palette[1], accent3: theme.palette[2],
    accent4: theme.palette[3], accent5: theme.palette[4], accent6: theme.palette[5],
  };
  let out = xml;
  for (const [slot, hex] of Object.entries(slots)) {
    const re = new RegExp(`<a:${slot}>.*?</a:${slot}>`, "s");
    out = out.replace(re, `<a:${slot}><a:srgbClr val="${color(hex)}"/></a:${slot}>`);
  }
  const face = escapeXml(theme.font);
  out = out.replace(/<a:ea typeface="[^"]*"\/>/g, `<a:ea typeface="${face}"/>`);
  out = out.replace(/<a:font script="Hans" typeface="[^"]*"\/>/g, `<a:font script="Hans" typeface="${face}"/>`);
  return out.replace(/<a:clrScheme name="[^"]*">/, `<a:clrScheme name="shuzi-${escapeXml(theme.name)}">`);
}


function patchChart(xml, theme) {
  const face = escapeXml(theme.font);
  return xml.replace(/<a:latin typeface="([^"]*)"\s*\/>(?!<a:ea)/g, `<a:latin typeface="$1"/><a:ea typeface="${face}"/>`);
}



function patchParagraphs(xml) {
  return xml.replace(/<a:p>(.*?)<\/a:p>/gs, (whole, body) => {
    const first = body.indexOf("<a:r>");
    if (first < 0) return whole;
    const head = body.slice(0, first);
    const rest = body.slice(first).replace(/<a:pPr\b[^>]*\/>|<a:pPr\b[^>]*>.*?<\/a:pPr>/gs, "");
    return `<a:p>${head}${rest}</a:p>`;
  });
}

async function patch(buffer, theme) {
  const zip = await JSZip.loadAsync(buffer);
  for (const name of Object.keys(zip.files)) {
    const file = zip.files[name];
    if (file.dir) continue;
    let xml = null;
    if (/^ppt\/theme\/theme\d+\.xml$/.test(name)) xml = patchTheme(await file.async("string"), theme);
    else if (/^ppt\/charts\/chart\d+\.xml$/.test(name)) xml = patchChart(await file.async("string"), theme);
    else if (/^ppt\/(slides|slideLayouts|slideMasters)\/[^/]+\.xml$/.test(name)) xml = patchParagraphs(await file.async("string"));
    if (xml !== null) zip.file(name, xml);
  }
  await dedupeMedia(zip);


  const types = await zip.file("[Content_Types].xml").async("string");
  zip.file(
    "[Content_Types].xml",
    types.replace(/<Override PartName="\/([^"]+)"[^>]*\/>/g, (whole, part) => (zip.file(part) ? whole : "")),
  );


  const clean = new JSZip();
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  names.sort((a, b) => (a === "[Content_Types].xml" ? -1 : b === "[Content_Types].xml" ? 1 : 0));
  for (const n of names) clean.file(n, await zip.files[n].async("uint8array"), { createFolders: false });
  return clean.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

async function main() {
  const [src, out] = process.argv.slice(2);
  if (!src || !out) fail("用法：node build.mjs <plan.json | -> <out.pptx>");
  const plan = JSON.parse(readFileSync(src === "-" ? 0 : src, "utf8"));
  if (plan.version !== 1) fail(`不认识的计划版本：${plan.version}`);
  const theme = plan.theme;

  const pres = new PptxGenJS();


  pres.layout = "LAYOUT_WIDE";
  pres.title = plan.meta.title;
  pres.subject = plan.meta.subject || "";
  pres.author = plan.meta.author;

  pres.theme = { headFontFace: theme.font, bodyFontFace: theme.font };
  defineMasters(pres, plan);
  let section = null;
  for (const page of plan.slides) {

    if (page.section) {
      section = page.section;
      pres.addSection({ title: section });
    }
    const slide = pres.addSlide(section ? { masterName: page.master, sectionTitle: section } : { masterName: page.master });
    for (const item of page.items) {
      if (item.type === "text") addText(slide, theme, item);
      else if (item.type === "shape") addShape(pres, slide, item);
      else if (item.type === "table") addTable(slide, theme, item);
      else if (item.type === "chart") addChart(pres, slide, theme, item);
      else if (item.type === "image") addImage(slide, item, plan.images || {});
      else fail(`不认识的元素：${item.type}`);
    }

    if (page.notes) slide.addNotes(page.notes);
  }

  const buffer = await pres.write({ outputType: "nodebuffer" });
  writeFileSync(out, await patch(buffer, theme));
  process.stdout.write(`wrote ${out}\n`);
}

main().catch((error) => fail(error && error.stack ? error.stack : String(error)));
