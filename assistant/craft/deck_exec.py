from __future__ import annotations

import base64
import io
import json
import re
import struct
import subprocess
import tempfile
import time
import zipfile
import zlib
from collections.abc import Callable
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET

DECKCRAFT = "deckcraft"
THUMB_SCALE = 1.0
CHECK_SCALE = 0.25
MAX_THUMBS = 40
_CT = "{http://schemas.openxmlformats.org/package/2006/content-types}"
_REL = "{http://schemas.openxmlformats.org/package/2006/relationships}"
_P = "{http://schemas.openxmlformats.org/presentationml/2006/main}"
_SZ = re.compile(r'<a:(?:rPr|defRPr|endParaRPr)\b[^>]*\bsz="(\d+)"')
Spawn = Callable[..., "subprocess.CompletedProcess[bytes]"]


def finding(code: str, message: str, *, slide: int | None = None, error: bool) -> dict[str, Any]:
    return {
        "code": code,
        "severity": "error" if error else "warning",
        "slide": slide,
        "field": None,
        "message": message,
    }


def _parts(z: zipfile.ZipFile) -> dict[str, bytes]:
    return {i.filename: z.read(i) for i in z.infolist() if not i.is_dir()}


def structure(data: bytes, slides: int) -> list[dict[str, Any]]:

    out: list[dict[str, Any]] = []
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
        parts = _parts(z)
    except (zipfile.BadZipFile, OSError) as error:
        return [finding("structure", f"写出来的文件不是合法的 zip 包：{error}", error=True)]
    trees: dict[str, ET.Element] = {}
    for name, body in parts.items():
        if name.endswith((".xml", ".rels")):
            try:
                trees[name] = ET.fromstring(body)
            except ET.ParseError as error:
                out.append(finding("structure", f"{name} 不是格式正确的 XML：{error}", error=True))
    types = trees.get("[Content_Types].xml")
    if types is None:
        return [*out, finding("structure", "缺少 [Content_Types].xml", error=True)]
    defaults = {e.get("Extension", "").lower() for e in types.iter(f"{_CT}Default")}
    overrides = {e.get("PartName", "") for e in types.iter(f"{_CT}Override")}
    for name in parts:
        if name == "[Content_Types].xml":
            continue
        if f"/{name}" not in overrides and name.rsplit(".", 1)[-1].lower() not in defaults:
            out.append(finding("structure", f"{name} 没有内容类型", error=True))
    for part in overrides:
        if part.lstrip("/") not in parts:
            out.append(finding("structure", f"内容类型里登记的 {part} 不在包里", error=True))
    for name, tree in trees.items():
        if not name.endswith(".rels"):
            continue
        base = name.replace("_rels/", "").removesuffix(".rels")
        folder = base.rsplit("/", 1)[0] if "/" in base else ""
        for rel in tree.iter(f"{_REL}Relationship"):
            if rel.get("TargetMode") == "External":
                continue
            target = rel.get("Target", "")
            path = target.lstrip("/") if target.startswith("/") else _join(folder, target)
            if path not in parts:
                out.append(finding("structure", f"{name} 指向不存在的部件 {target}", error=True))
    pres = trees.get("ppt/presentation.xml")
    count = len(list(pres.iter(f"{_P}sldId"))) if pres is not None else 0
    if count != slides:
        out.append(finding("structure", f"文件里有 {count} 页，应当是 {slides} 页", error=True))
    for n in range(1, slides + 1):
        body = parts.get(f"ppt/slides/slide{n}.xml", b"").decode("utf-8", "replace")
        for para in re.findall(r"<a:p>(.*?)</a:p>", body, re.S):
            if para.count("<a:pPr") > 1:
                out.append(
                    finding("structure", "有一段字里写了多个段落属性（pPr）", slide=n, error=True)
                )
                break
        small = [int(s) for s in _SZ.findall(body) if int(s) < 900]
        if small:
            out.append(
                finding(
                    "font_small",
                    f"第 {n} 页有 {min(small) / 100:g}pt 的字，低于 9pt：投影时看不清",
                    slide=n,
                    error=False,
                )
            )
    return out


def _join(folder: str, target: str) -> str:
    parts = [p for p in folder.split("/") if p]
    for piece in target.split("/"):
        if piece == "..":
            if parts:
                parts.pop()
        elif piece and piece != ".":
            parts.append(piece)
    return "/".join(parts)


def decode_png(data: bytes) -> tuple[int, int, list[bytes]]:

    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("不是 PNG")
    pos, idat, palette = 8, bytearray(), b""
    width = height = depth = ctype = interlace = 0
    while pos < len(data):
        (length,) = struct.unpack(">I", data[pos : pos + 4])
        kind = data[pos + 4 : pos + 8]
        body = data[pos + 8 : pos + 8 + length]
        pos += 12 + length
        if kind == b"IHDR":
            width, height, depth, ctype, _, _, interlace = struct.unpack(">IIBBBBB", body)
        elif kind == b"PLTE":
            palette = body
        elif kind == b"IDAT":
            idat += body
        elif kind == b"IEND":
            break
    if depth != 8 or interlace:
        raise ValueError("只认 8 位、不隔行的 PNG")
    channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[ctype]
    stride = width * channels
    raw = zlib.decompress(bytes(idat))
    rows: list[bytes] = []
    prev = bytearray(stride)
    for y in range(height):
        start = y * (stride + 1)
        kind, line = raw[start], bytearray(raw[start + 1 : start + 1 + stride])
        if kind == 1:
            for i in range(channels, stride):
                line[i] = (line[i] + line[i - channels]) & 255
        elif kind == 2:
            for i in range(stride):
                line[i] = (line[i] + prev[i]) & 255
        elif kind == 3:
            for i in range(stride):
                left = line[i - channels] if i >= channels else 0
                line[i] = (line[i] + ((left + prev[i]) >> 1)) & 255
        elif kind == 4:
            for i in range(stride):
                a = line[i - channels] if i >= channels else 0
                b = prev[i]
                c = prev[i - channels] if i >= channels else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pred = a if pa <= pb and pa <= pc else (b if pb <= pc else c)
                line[i] = (line[i] + pred) & 255
        prev = line
        rows.append(_rgb(bytes(line), ctype, palette))
    return width, height, rows


def _rgb(line: bytes, ctype: int, palette: bytes) -> bytes:
    if ctype == 2:
        return line
    if ctype == 6:
        out = bytearray()
        for i in range(0, len(line), 4):
            a = line[i + 3]
            out += bytes(((c * a + 255 * (255 - a)) // 255) for c in line[i : i + 3])
        return bytes(out)
    if ctype == 0:
        return bytes(v for g in line for v in (g, g, g))
    if ctype == 4:
        return bytes(
            v
            for i in range(0, len(line), 2)
            for v in [(line[i] * line[i + 1] + 255 * (255 - line[i + 1])) // 255] * 3
        )
    return b"".join(palette[i * 3 : i * 3 + 3] for i in line)


def pixel_findings(png: bytes, slide: int) -> list[dict[str, Any]]:

    width, height, rows = decode_png(png)
    lum = [[(r * 299 + g * 587 + b * 114) // 1000 for r, g, b in _triples(row)] for row in rows]
    flat = [v for row in lum for v in row]
    mean = sum(flat) / len(flat)
    var = sum((v - mean) ** 2 for v in flat) / len(flat)
    if var < 4:
        return [
            finding("blank_render", f"第 {slide} 页渲染出来是一整片空白", slide=slide, error=True)
        ]
    band = max(1, round(min(width, height) * 0.015))
    border = [lum[y][x] for y in (0, height - 1) for x in range(width)] + [
        lum[y][x] for x in (0, width - 1) for y in range(height)
    ]
    background = max(set(border), key=border.count)
    sides = {
        "上": [lum[y][x] for y in range(band) for x in range(width)],
        "下": [lum[y][x] for y in range(height - band, height) for x in range(width)],
        "左": [lum[y][x] for x in range(band) for y in range(height)],
        "右": [lum[y][x] for x in range(width - band, width) for y in range(height)],
    }
    hit = [side for side, values in sides.items() if _off(values, background) > 0.02]
    if hit:
        return [
            finding(
                "edge_content",
                f"第 {slide} 页的{'、'.join(hit)}边缘有内容贴着页边（可能被裁掉了）",
                slide=slide,
                error=False,
            )
        ]
    return []


def _triples(row: bytes) -> list[tuple[int, int, int]]:
    return [(row[i], row[i + 1], row[i + 2]) for i in range(0, len(row), 3)]


def _off(values: list[int], background: int) -> float:
    return sum(1 for v in values if abs(v - background) > 40) / max(len(values), 1)


def numbered(paths: Any) -> list[Path]:

    return sorted(paths, key=lambda p: int(re.sub(r"\D", "", p.stem) or 0))


def _titles_of(info: Any) -> list[str]:
    slides = info.get("slides") if isinstance(info, dict) else None
    return [
        " ".join(str(s.get("title") or "").split()) for s in slides or [] if isinstance(s, dict)
    ]


def run(
    job: dict[str, Any],
    cli_dir: Path,
    *,
    node: str | None,
    deck_dir: Path | None,
    timeout: float,
    memory_mb: int,
    spawn: Spawn,
) -> dict[str, Any]:
    builder = deck_dir / "build.mjs" if deck_dir else None
    if not node or builder is None or not builder.is_file() or not Path(node).is_file():
        return {"fatal": "执行器里没有演示生成器（Node 或 craft/deck）"}
    if not (deck_dir / "node_modules" / "pptxgenjs").is_dir():  # type: ignore[operator]
        return {"fatal": "执行器里没有演示生成器的依赖（craft/deck/node_modules）"}
    if job.get("probe"):
        return {"ok": True, "probe": True}
    plan = job.get("plan")
    if not isinstance(plan, dict) or not isinstance(plan.get("slides"), list):
        return {"fatal": "一单里没有版面计划"}
    titles = [" ".join(str(t).split()) for t in job.get("titles") or []]
    texts = [[str(x) for x in t] for t in job.get("texts") or []]
    deadline = time.monotonic() + timeout
    with tempfile.TemporaryDirectory(prefix="deck-") as tmp:
        work = Path(tmp)
        (work / "home").mkdir()
        (work / "plan.json").write_text(json.dumps(plan, ensure_ascii=False))
        out = work / "out.pptx"

        def left() -> float:
            return max(1.0, deadline - time.monotonic())

        argv = [
            node,
            "--permission",
            f"--allow-fs-read={deck_dir}",
            f"--allow-fs-read={work}",
            f"--allow-fs-write={work}",
            "--disallow-code-generation-from-strings",
            "--max-old-space-size=768",
            str(builder),
            str(work / "plan.json"),
            str(out),
        ]
        try:
            proc = spawn(argv, work, timeout=left(), memory_mb=memory_mb)
        except subprocess.TimeoutExpired:
            return {"fatal": f"生成演示超过 {int(timeout)} 秒，已停止"}
        if proc.returncode != 0 or not out.is_file():
            err = proc.stderr.decode(errors="replace").strip().splitlines()
            return {"ok": False, "error": (err[-1] if err else f"退出码 {proc.returncode}")[:500]}
        data = out.read_bytes()
        findings = structure(data, len(plan["slides"]))
        result: dict[str, Any] = {
            "ok": True,
            "file": base64.b64encode(data).decode(),
            "findings": findings,
            "thumbnails": [],
            "render": {"status": "not_rendered", "reason": ""},
        }
        version = str(job.get("deckcraft") or "")
        cli = cli_dir / f"{DECKCRAFT}-{version}" / "bin" / f"{DECKCRAFT}-cli"
        if not re.fullmatch(r"[0-9][0-9A-Za-z.\-]{0,30}", version) or not cli.is_file():
            result["render"]["reason"] = (
                f"执行器里没有 DeckCraft {version or '（没给版本）'} 命令行"
            )
            return result

        try:
            info_proc = spawn(
                [str(cli), "info", str(out)], work, timeout=left(), memory_mb=memory_mb
            )
            md = work / "outline.md"
            md_proc = spawn(
                [str(cli), "convert", str(out), str(md)], work, timeout=left(), memory_mb=memory_mb
            )
        except subprocess.TimeoutExpired:
            result["render"]["reason"] = "DeckCraft 打开文件超时"
            return result
        try:
            info = json.loads(info_proc.stdout) if info_proc.returncode == 0 else None
        except ValueError:
            info = None
        if info is None:
            err = info_proc.stderr.decode(errors="replace").strip().splitlines()
            findings.append(
                finding(
                    "opens",
                    f"DeckCraft 打不开生成的文件：{(err[-1] if err else '没有输出')[:200]}",
                    error=True,
                )
            )
            result["render"]["reason"] = "DeckCraft 打不开这个文件"
            return result
        got = _titles_of(info)
        if titles and got != titles:
            first = next(
                (i for i, (a, b) in enumerate(zip(got, titles, strict=False)) if a != b),
                min(len(got), len(titles)),
            )
            findings.append(
                finding(
                    "outline",
                    f"DeckCraft 读到的第 {first + 1} 页标题是「{got[first] if first < len(got) else '（没有）'}」，"
                    f"应当是「{titles[first] if first < len(titles) else '（没有）'}」",
                    slide=first + 1,
                    error=True,
                )
            )
        outline = (
            md.read_text("utf-8", "replace") if md_proc.returncode == 0 and md.is_file() else ""
        )
        flat = re.sub(r"\s+", "", outline)
        for n, wanted in enumerate(texts, 1):
            missing = [w for w in wanted if re.sub(r"\s+", "", w)[:12] not in flat]
            if missing:
                findings.append(
                    finding(
                        "text_missing",
                        f"第 {n} 页的「{missing[0][:20]}」在 DeckCraft 读出的大纲里找不到",
                        slide=n,
                        error=False,
                    )
                )

        thumbs, checks = work / "thumbs", work / "checks"
        try:
            t_proc = spawn(
                [str(cli), "render", str(out), "--all", "--scale", str(THUMB_SCALE), str(thumbs)],
                work,
                timeout=left(),
                memory_mb=memory_mb,
            )
            c_proc = spawn(
                [str(cli), "render", str(out), "--all", "--scale", str(CHECK_SCALE), str(checks)],
                work,
                timeout=left(),
                memory_mb=memory_mb,
            )
        except subprocess.TimeoutExpired:
            result["render"]["reason"] = "渲染超时"
            return result
        pages = numbered(thumbs.glob("slide-*.png")) if t_proc.returncode == 0 else []
        small = numbered(checks.glob("slide-*.png")) if c_proc.returncode == 0 else []
        if len(pages) != len(plan["slides"]) or len(small) != len(plan["slides"]):
            err = (t_proc.stderr or c_proc.stderr).decode(errors="replace").strip().splitlines()
            result["render"]["reason"] = f"渲染没成：{(err[-1] if err else '页数不对')[:200]}"
            return result
        for n, png in enumerate(small, 1):
            try:
                findings.extend(pixel_findings(png.read_bytes(), n))
            except (ValueError, zlib.error, struct.error, KeyError) as error:
                findings.append(
                    finding(
                        "render_check", f"第 {n} 页的渲染图读不了：{error}", slide=n, error=False
                    )
                )
        result["thumbnails"] = [
            base64.b64encode(p.read_bytes()).decode() for p in pages[:MAX_THUMBS]
        ]
        result["render"] = {"status": "ok", "reason": "", "width": 960, "height": 540}
        return result
