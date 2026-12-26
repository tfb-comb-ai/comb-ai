from contracts.dataset import DatasetSpec
from contracts.schema import ColumnSpec, DatasetSchema


class ConfigLogicalSchema:
    def __init__(self, specs: list[DatasetSpec]) -> None:
        self._datasets: list[DatasetSchema] = [
            DatasetSchema(
                table=spec.table,
                source_id=spec.id,
                name=spec.name,
                localizations=spec.localizations,
                primary_key=spec.primary_key,
                columns=[
                    ColumnSpec(name=c.column, **c.model_dump(exclude={"column"}))
                    for c in spec.columns
                ],
            )
            for spec in specs
        ]

    def datasets(self) -> list[DatasetSchema]:

        return sorted(self._datasets, key=lambda d: (d.table, d.source_id))
