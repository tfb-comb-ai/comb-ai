from __future__ import annotations

import datetime
import hashlib
import io
import json
import re
import zipfile
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2] / "agent_skills"
LOGO = ROOT / "logo.png"

LOGO_512 = ROOT / "logo-512.png"


DISPLAY = ROOT / "display.json"


def display() -> dict[str, dict[str, str]]:
    found: dict[str, dict[str, str]] = json.loads(DISPLAY.read_text("utf-8"))
    return found


NAME = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
FRONTMATTER = re.compile(r"\A---\n(.*?)\n---\n", re.DOTALL)
EPOCH = (2026, 1, 1, 0, 0, 0)
MAX_DESCRIPTION = 1024

CLAUDE_MAX_DESCRIPTION = 200


class SkillError(ValueError): ...


@dataclass(frozen=True)
class Skill:
    name: str
    description: str
    path: Path

    version: str

    updated: str | None


def skill_dirs(root: Path | None = None) -> list[Path]:

    return sorted(p.parent for p in (root or ROOT).glob("*/SKILL.md"))


def check(skill: Path, *, max_description: int = MAX_DESCRIPTION) -> Skill:
    text = (skill / "SKILL.md").read_text(encoding="utf-8")
    match = FRONTMATTER.match(text)
    if not match:
        raise SkillError(f"{skill.name}/SKILL.md 开头缺少 --- 包起来的 frontmatter")
    fields = dict(line.split(":", 1) for line in match.group(1).splitlines() if ":" in line)
    name = fields.get("name", "").strip()
    if name != skill.name or not NAME.match(name) or len(name) > 64:
        raise SkillError(
            f"{skill.name}: frontmatter 的 name 要等于目录名（小写字母、数字、连字符，≤ 64）"
        )
    description = fields.get("description", "").strip()
    if not description or len(description) > max_description:
        raise SkillError(
            f"{skill.name}: description 不能为空、最多 {max_description} 个字符"
            f"（现在 {len(description)}）"
        )
    if "metadata" in fields:
        raise SkillError(f"{skill.name}: 不要在源文件里写 metadata，版本由打包时写入")
    version = skill_version(skill)
    record = recorded(skill.parent).get(name, {})
    updated = record.get("updated") if record.get("version") == version else None
    return Skill(name=name, description=description, path=skill, version=version, updated=updated)


def skills(root: Path | None = None, *, max_description: int = MAX_DESCRIPTION) -> list[Skill]:
    return [check(p, max_description=max_description) for p in skill_dirs(root)]


def _files(skill: Path) -> list[Path]:
    return sorted(p for p in skill.rglob("*") if p.is_file())


def skill_version(skill: Path) -> str:

    digest = hashlib.sha256()
    for path in _files(skill):
        digest.update(str(path.relative_to(skill)).encode("utf-8") + b"\0")
        digest.update(path.read_bytes() + b"\0")
    return digest.hexdigest()[:8]


def recorded(root: Path | None = None) -> dict[str, dict[str, str]]:

    path = (root or ROOT) / "versions.json"
    return json.loads(path.read_text("utf-8")) if path.exists() else {}


def stamp(root: Path | None = None, today: datetime.date | None = None) -> list[str]:

    root = root or ROOT
    old = recorded(root)
    new: dict[str, dict[str, str]] = {}
    changed = []
    for skill in skill_dirs(root):
        version = skill_version(skill)
        if old.get(skill.name, {}).get("version") == version:
            new[skill.name] = old[skill.name]
        else:
            new[skill.name] = {"version": version, "updated": str(today or datetime.date.today())}
            changed.append(skill.name)
    text = json.dumps(new, ensure_ascii=False, indent=2) + "\n"
    (root / "versions.json").write_text(text, "utf-8")
    return changed


def stamped(text: str, version: str, extra: dict[str, str] | None = None) -> str:

    match = FRONTMATTER.match(text)
    assert match, "check() 已核对过 frontmatter"
    head = match.group(1)
    lines = "".join(
        f"  {key}: {json.dumps(value, ensure_ascii=False)}\n"
        for key, value in (extra or {}).items()
    )
    return f'---\n{head}\nmetadata:\n  version: "{version}"\n{lines}---\n' + text[match.end() :]


def skills_note(root: Path | None = None) -> str:

    versions = ", ".join(f"{s.name} {s.version}" for s in skills(root))
    return (
        f" Current shuzi-* skill versions (metadata.version in SKILL.md): {versions}. "
        "If the user has these skills installed with a different version, suggest re-downloading "
        "them from the platform's 'Connect AI clients' page."
    )


def content_hash(root: Path | None = None) -> str:

    root = root or ROOT
    digest = hashlib.sha256()
    for skill in skill_dirs(root):
        for path in _files(skill):
            digest.update(str(path.relative_to(root)).encode("utf-8") + b"\0")
            digest.update(path.read_bytes() + b"\0")
    return digest.hexdigest()


def add(archive: zipfile.ZipFile, name: str, data: bytes) -> None:

    info = zipfile.ZipInfo(name, EPOCH)
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = 0o644 << 16
    archive.writestr(info, data)


def add_skill(
    archive: zipfile.ZipFile, skill: Path, prefix: str = "", extra: dict[str, str] | None = None
) -> None:

    version = skill_version(skill)
    for path in _files(skill):
        data = path.read_bytes()
        if path == skill / "SKILL.md":
            data = stamped(data.decode("utf-8"), version, extra).encode("utf-8")
        add(archive, prefix + str(path.relative_to(skill.parent)), data)


def skill_zip(skill: Path) -> bytes:

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        add_skill(archive, skill)
    return buffer.getvalue()


def build(out: Path, root: Path | None = None) -> list[Path]:

    out.mkdir(parents=True, exist_ok=True)
    built = []
    for skill in skills(root):
        target = out / f"{skill.name}.zip"
        target.write_bytes(skill_zip(skill.path))
        built.append(target)
    return built
