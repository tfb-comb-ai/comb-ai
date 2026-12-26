from __future__ import annotations

from dataclasses import dataclass, field

from contracts.report_library import CHART_TIME_GRAINS
from contracts.semantic_model import PublishedSemanticModel


@dataclass
class ExploreFields:
    dimensions: set[str] = field(default_factory=set)
    metrics: set[str] = field(default_factory=set)

    @property
    def all(self) -> set[str]:
        return self.dimensions | self.metrics


def explore_name(model_id: str, view: str) -> str:
    return f"{model_id}__{view}"


def explore_fields(
    model: PublishedSemanticModel, *, model_id: str | None = None
) -> dict[str, ExploreFields]:

    prefix = model_id or model.id
    out: dict[str, ExploreFields] = {}
    for view in model.members:
        fields = ExploreFields()
        for dimension in view.dimensions:
            fields.dimensions.add(f"{view.name}_{dimension.name}")
            if dimension.type == "time":
                for grain in CHART_TIME_GRAINS:
                    fields.dimensions.add(f"{view.name}_{dimension.name}_{grain}")
        for measure in view.measures:
            fields.metrics.add(f"{view.name}_{measure.name}")
        out[explore_name(prefix, view.name)] = fields
    return out


def field_collisions(model: PublishedSemanticModel) -> list[tuple[str, str, list[str]]]:

    out: list[tuple[str, str, list[str]]] = []
    for view in model.members:
        sources: dict[str, list[str]] = {}
        for dimension in view.dimensions:
            sources.setdefault(f"{view.name}_{dimension.name}", []).append(f"维度 {dimension.name}")
            if dimension.type == "time":
                for grain in CHART_TIME_GRAINS:
                    sources.setdefault(f"{view.name}_{dimension.name}_{grain}", []).append(
                        f"维度 {dimension.name} 的 {grain} 粒度"
                    )
        for measure in view.measures:
            sources.setdefault(f"{view.name}_{measure.name}", []).append(f"指标 {measure.name}")
        for field_id, found in sources.items():
            if len(found) > 1:
                out.append((view.name, field_id, found))
    return out
