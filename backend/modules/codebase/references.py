from __future__ import annotations

from collections.abc import Callable
from typing import Any

from modules.codebase.codecs import REPORT_KINDS, Resource, dump_yaml, files_of, load_yaml
from modules.data_platform.materialize import internal_asset_id

Ref = tuple[str, str]


def _dataset_tables(resource: Resource, files: dict[str, str]) -> set[str]:
    own = files_of(resource, files)
    return {
        name.rpartition(".")[0]
        for name in own
        if "/" not in name and name != "dataset.yaml" and name.endswith((".sql", ".py", ".yaml"))
    }


class Index:
    def __init__(self, resources: list[Resource], files: dict[str, str]) -> None:
        self.resources = resources
        self.files = files
        self.by_ref: dict[Ref, Resource] = {(r.kind, r.code): r for r in resources}
        self.internal: dict[str, str] = {
            internal_asset_id(r.code, table): r.code
            for r in resources
            if r.kind == "dataset"
            for table in _dataset_tables(r, files)
        }
        self.edges: dict[Ref, set[Ref]] = {
            (r.kind, r.code): {ref for ref in self._uses(r) if ref != (r.kind, r.code)}
            for r in resources
        }

    def _asset(self, value: str) -> Ref | None:
        if ("table", value) in self.by_ref:
            return ("table", value)
        dataset = self.internal.get(value)
        return ("dataset", dataset) if dataset else None

    def _resolve(self, hint: str, value: str) -> Ref | None:
        if hint == "asset":
            return self._asset(value)
        if hint == "chart":
            return ("chart", value) if ("chart", value) in self.by_ref else None
        return (hint, value) if (hint, value) in self.by_ref else None

    def _uses(self, resource: Resource) -> set[Ref]:
        found: set[Ref] = set()

        def note(hint: str, value: Any) -> Any:
            if isinstance(value, str) and value:
                ref = self._resolve(hint, value)
                if ref is not None:
                    found.add(ref)
            return value

        _walk(resource, self.files, note)
        return found

    def used_by(self, ref: Ref) -> set[Ref]:
        return {source for source, targets in self.edges.items() if ref in targets}

    def downstream(self, refs: set[Ref]) -> set[Ref]:

        seen: set[Ref] = set()
        queue = list(refs)
        while queue:
            for source in self.used_by(queue.pop()):
                if source not in seen and source not in refs:
                    seen.add(source)
                    queue.append(source)
        return seen


def _walk(
    resource: Resource,
    files: dict[str, str],
    visit: Callable[[str, Any], Any],
    *,
    write: bool = False,
) -> dict[str, str]:

    own = files_of(resource, files)
    changed: dict[str, str] = {}

    def edit(name: str, change: Callable[[dict[str, Any]], None]) -> None:
        text = own.get(name)
        if text is None:
            return
        data = load_yaml(text, resource.file(name), [])
        if not data:
            return
        before = repr(data)
        change(data)
        if write and repr(data) != before:
            changed[name] = dump_yaml(data, text)

    def ref_value(value: Any) -> Any:

        if isinstance(value, str) and value.startswith("asset:"):
            return "asset:" + str(visit("asset", value[len("asset:") :]))
        return value

    if resource.kind == "dataset":
        for name in own:
            if "/" in name or not name.endswith(".yaml") or name == "dataset.yaml":
                continue

            def table(data: dict[str, Any]) -> None:
                inputs = data.get("inputs")
                if isinstance(inputs, list):
                    data["inputs"] = [ref_value(v) for v in inputs]
                elif isinstance(inputs, dict):
                    data["inputs"] = {k: ref_value(v) for k, v in inputs.items()}
                if data.get("source") == "asset" and data.get("asset"):
                    data["asset"] = visit("asset", str(data["asset"]))

            edit(name, table)
    elif resource.kind == "model":
        for name in own:
            if not (name.startswith("cubes/") and name.endswith((".yml", ".yaml"))):
                continue

            def cube(data: dict[str, Any]) -> None:
                value = data.get("sql_table")
                if not isinstance(value, str):
                    return
                if value.startswith("asset:"):
                    data["sql_table"] = ref_value(value)
                elif "." in value and ":" not in value:
                    dataset, _, rest = value.partition(".")
                    data["sql_table"] = f"{visit('dataset', dataset)}.{rest}"

            edit(name, cube)
    elif resource.kind in REPORT_KINDS:
        manifest = f"{resource.kind}.yaml"

        def report(data: dict[str, Any]) -> None:
            if data.get("model"):
                data["model"] = visit("model", str(data["model"]))
            if resource.kind in ("graphic", "perspective"):
                if data.get("dataset"):
                    data["dataset"] = visit("dataset", str(data["dataset"]))
                elif data.get("table"):
                    data["table"] = visit("asset", str(data["table"]))
            for tile in data.get("tiles") or []:
                props = tile.get("properties") if isinstance(tile, dict) else None
                if isinstance(props, dict) and props.get("chart"):
                    props["chart"] = visit("chart", str(props["chart"]))

        edit(manifest, report)

        def embedded(data: dict[str, Any]) -> None:
            if data.get("model"):
                data["model"] = visit("model", str(data["model"]))

        for name in own:
            if name.startswith("charts/") and name.endswith((".yaml", ".yml")):
                edit(name, embedded)
    elif resource.kind == "workflow":

        def flow(data: dict[str, Any]) -> None:
            for node in data.get("nodes") or []:
                config = node.get("config") if isinstance(node, dict) else None
                if not isinstance(config, dict):
                    continue
                if node.get("kind") == "script" and config.get("script"):
                    config["script"] = visit("script", str(config["script"]))
                if node.get("kind") == "land" and config.get("dataset_id"):
                    config["dataset_id"] = visit("asset", str(config["dataset_id"]))

        edit("workflow.yaml", flow)
    return changed


def rewrite(index: Index, resource: Resource, old: Ref, new_code: str) -> dict[str, str]:

    kind, code = old
    renamed_internal = (
        {
            internal_asset_id(code, table): internal_asset_id(new_code, table)
            for table in _dataset_tables(index.by_ref[old], index.files)
        }
        if kind == "dataset"
        else {}
    )

    def visit(hint: str, value: Any) -> Any:
        if hint == "asset":
            if kind == "table" and value == code:
                return new_code
            return renamed_internal.get(value, value)
        if hint == kind and value == code:
            return new_code
        return value

    return _walk(resource, index.files, visit, write=True)
