from __future__ import annotations

import re
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, field_validator

from contracts.errors import InvalidRequestError
from contracts.semantic_server import GROUPS, ParamSpec

MANIFEST = Path(__file__).with_name("versions.yml")
BASE_PARAMS = Path(__file__).with_name("params.yml")
DEFAULT_VERSION = "1.8.31"


BASE_PARAMS_VERSION = "1.7.8"
_PARAM = re.compile(r"^([a-z-]+)\.([A-Za-z0-9_]+)$")


class ParamChange(BaseModel):
    """某版本起参数的默认值 / 范围 / 可选值变了；只写变了的字段。"""

    model_config = ConfigDict(extra="forbid", frozen=True)
    default: str | None = None
    minimum: float | None = None
    maximum: float | None = None
    choices: list[str] | None = None
    units: list[str] | None = None
    restart: bool | None = None


class ParamDelta(BaseModel):
    """一个版本相对前一个清单版本的参数差异（键写成「分组.键」）。"""

    model_config = ConfigDict(extra="forbid", frozen=True)
    add: list[ParamSpec] = Field(default_factory=list)
    remove: list[str] = Field(default_factory=list)
    change: dict[str, ParamChange] = Field(default_factory=dict)

    rename: dict[str, str] = Field(default_factory=dict)


class Version(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    version: str = Field(pattern=r"^\d+\.\d+\.\d+$")

    status: Literal["stable", "trial", "unverified"]
    cube_image: str
    cubestore_image: str
    behavior: dict[str, bool] = Field(default_factory=dict)
    params: ParamDelta = Field(default_factory=ParamDelta)

    @field_validator("cube_image", "cubestore_image")
    @classmethod
    def _pinned(cls, image: str) -> str:

        if "@sha256:" not in image:
            raise ValueError(f"镜像必须按 sha256 摘要固定: {image}")
        return image


def parse(path: Path) -> list[Version]:
    listed = [Version.model_validate(item) for item in yaml.safe_load(path.read_text()) or []]
    if len({v.version for v in listed}) != len(listed):
        raise ValueError("版本清单里有重复的版本号")

    compose([item.params for item in sorted(listed, key=lambda v: key(v.version))])
    return listed


@lru_cache(maxsize=1)
def load() -> tuple[Version, ...]:
    return tuple(parse(MANIFEST))


def get(version: str) -> Version:
    for item in load():
        if item.version == version:
            return item
    raise InvalidRequestError(f"版本清单里没有 Cube {version}")


def key(version: str) -> tuple[int, ...]:
    return tuple(int(part) for part in version.split("."))


def inherited(version: str | None) -> Version:

    listed = load()
    exact = next((item for item in listed if item.version == version), None)
    if exact is not None:
        return exact
    if version and re.fullmatch(r"\d+\.\d+\.\d+", version):
        older = [item for item in listed if key(item.version) <= key(version)]
        if older:
            return max(older, key=lambda item: key(item.version))
        return min(listed, key=lambda item: key(item.version))
    return get(DEFAULT_VERSION)


def behavior(version: str | None, flag: str) -> bool:

    return inherited(version).behavior.get(flag, False)


@dataclass(frozen=True)
class Catalog:
    specs: dict[tuple[str, str], ParamSpec]

    renamed: dict[tuple[str, str], tuple[str, ...]] = field(default_factory=dict)


def _split(name: str) -> tuple[str, str]:
    match = _PARAM.fullmatch(name)
    if match is None or match.group(1) not in GROUPS:
        raise ValueError(f"参数要写成「分组.键」: {name}")
    return match.group(1), match.group(2)


@lru_cache(maxsize=1)
def base_params() -> tuple[ParamSpec, ...]:
    listed = [ParamSpec.model_validate(item) for item in yaml.safe_load(BASE_PARAMS.read_text())]
    if len({(p.group, p.key) for p in listed}) != len(listed):
        raise ValueError("基础参数清单里有重复的键")
    return tuple(listed)


def compose(deltas: list[ParamDelta]) -> Catalog:

    specs: dict[tuple[str, str], ParamSpec] = {(p.group, p.key): p for p in base_params()}
    renamed: dict[tuple[str, str], tuple[str, ...]] = {}
    for delta in deltas:
        for name in delta.remove:
            target = _split(name)
            if target not in specs:
                raise ValueError(f"要删除的参数不存在: {name}")
            del specs[target]
            renamed.pop(target, None)
        for name, new_key in delta.rename.items():
            group, old_key = _split(name)
            if (group, old_key) not in specs:
                raise ValueError(f"要改名的参数不存在: {name}")
            if (group, new_key) in specs:
                raise ValueError(f"改名后的参数已存在: {group}.{new_key}")
            spec = specs.pop((group, old_key))
            specs[(group, new_key)] = spec.model_copy(update={"key": new_key})
            renamed[(group, new_key)] = (old_key, *renamed.pop((group, old_key), ()))
        for name, change in delta.change.items():
            target = _split(name)
            if target not in specs:
                raise ValueError(f"要修改的参数不存在: {name}")
            specs[target] = specs[target].model_copy(
                update={f: getattr(change, f) for f in change.model_fields_set}
            )
        for spec in delta.add:
            if (spec.group, spec.key) in specs:
                raise ValueError(f"要新增的参数已存在: {spec.group}.{spec.key}")
            if not (spec.description.get("zh") and spec.description.get("en")):
                raise ValueError(f"新增参数要写中英文说明: {spec.group}.{spec.key}")
            specs[(spec.group, spec.key)] = spec
    return Catalog(specs=specs, renamed=renamed)


@lru_cache(maxsize=64)
def catalog(version: str | None) -> Catalog:

    if not version or not re.fullmatch(r"\d+\.\d+\.\d+", version):
        version = DEFAULT_VERSION
    listed = sorted(load(), key=lambda item: key(item.version))
    return compose([item.params for item in listed if key(item.version) <= key(version)])
