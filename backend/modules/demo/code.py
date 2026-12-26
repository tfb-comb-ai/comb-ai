from __future__ import annotations

import copy
import hashlib
import re
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date
from typing import TYPE_CHECKING, Any

import yaml

from modules.codebase.codecs import Context, dump_yaml, localized
from modules.codebase.codecs import dataset as dataset_codec
from modules.codebase.codecs import model as model_codec
from modules.demo import collections as demo_collections
from modules.demo import en
from modules.demo import pages as demo_pages
from modules.demo.definitions import AsCodeFile

if TYPE_CHECKING:
    from modules.demo.scenarios import DemoScenario

MARKER = "shuzi-demo.yaml"


VERSION = 4


@dataclass(frozen=True)
class Marker:
    scenario: str
    version: int

    baseline: date | None

    digest: str | None = None


def digest(files: Mapping[str, str]) -> str:
    h = hashlib.sha256()
    for path in sorted(p for p in files if p != MARKER):
        h.update(path.encode() + b"\0" + files[path].encode() + b"\0")
    return h.hexdigest()


def stamped(files: dict[str, str]) -> dict[str, str]:

    body = yaml.safe_load(files[MARKER]) or {}
    return files | {MARKER: dump_yaml(body | {"digest": digest(files)})}


def marker_of(text: str) -> Marker:
    body = yaml.safe_load(text) or {}
    baseline = body.get("baseline")
    return Marker(
        scenario=str(body.get("scenario", "")),
        version=int(body.get("version", 1)),
        baseline=date.fromisoformat(str(baseline)) if baseline else None,
        digest=str(body["digest"]) if body.get("digest") else None,
    )


_UNSAFE = re.compile(r"[\s/\\:*?\"<>|]+")


def _code(name: str) -> str:

    return _UNSAFE.sub("_", name).strip("_")[:100] or "report"


def _localize(body: dict[str, Any], description: str | None = None) -> None:
    if "localizations" not in body and (
        loc := en.text(name=str(body["name"]), description=description)
    ):
        body["localizations"] = localized(loc)


def report_files(files: list[AsCodeFile]) -> dict[str, str]:

    out: dict[str, str] = {}
    charts: dict[str, str] = {}
    for item in files:
        if not item.path.endswith(".chart.yml"):
            continue
        body = yaml.safe_load(item.content)
        folder = item.path.removesuffix(".chart.yml").rpartition("/")[0]
        code = _code(str(body["name"]))
        directory = "/".join(p for p in ("报表", folder, code) if p)
        _localize(body)
        keep = ("name", "description", "localizations", "model", "view", "config")
        out[f"{directory}/chart.yaml"] = dump_yaml({k: body[k] for k in keep if k in body})
        charts[item.path.removesuffix(".chart.yml")] = code
    for item in files:
        if not item.path.endswith(".dashboard.yml"):
            continue
        body = yaml.safe_load(item.content)
        tiles: list[dict[str, Any]] = copy.deepcopy(body.get("tiles") or [])
        for tile in tiles:
            props = tile.get("properties") or {}
            if "chartKey" in props:
                props["chart_key"] = props.pop("chartKey")
            elif "chartPath" in props:
                props["chart"] = charts[str(props.pop("chartPath"))]
        folder = item.path.removesuffix(".dashboard.yml").rpartition("/")[0]
        directory = "/".join(p for p in ("报表", folder, _code(str(body["name"]))) if p)
        settings = body.get("settings") or {}
        _localize(body, settings.get("description"))

        for rule in (settings.get("filters") or {}).get("dimensions", []):
            rule.pop("label", None)
        head = {k: body[k] for k in ("name", "localizations") if k in body}
        out[f"{directory}/dashboard.yaml"] = dump_yaml(
            head | {"tiles": tiles, "settings": settings}
        )
        for key, chart in (body.get("charts") or {}).items():
            out[f"{directory}/charts/{key}.yaml"] = dump_yaml(
                {"model": chart["model"], "view": chart["view"], "config": chart["config"]}
            )
    return out


def files(scenario: DemoScenario, today: date, space_id: str) -> dict[str, str]:
    ctx = Context(space_id=space_id)
    out: dict[str, str] = {
        MARKER: dump_yaml(
            {"scenario": scenario.key, "version": VERSION, "baseline": today.isoformat()}
        )
    }
    if scenario.collection_id:
        draft = en.dataset(demo_collections.draft(scenario, today, space_id))
        for name, text in dataset_codec.encode(draft, {}, ctx).items():
            if text is not None:
                out[f"数据/{draft.id}/{name}"] = text
    for model in scenario.models:
        unbound = en.model(model).model_copy(update={"space_id": space_id, "row_policy": None})
        for name, text in model_codec.encode(unbound, {}, ctx).items():
            if text is not None:
                out[f"模型/{model.id}/{name}"] = text
    out.update(report_files(scenario.report_files(today)))

    out.update(demo_pages.files(scenario.key, today))
    readme = demo_pages.readme(scenario.key)
    if readme:
        out["README.md"] = readme
    return out
