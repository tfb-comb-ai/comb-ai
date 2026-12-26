from __future__ import annotations

import copy
from typing import Any

from modules.codebase.renames import column_renames, model_renames


def native(*, measure: str = "amount", view: str = "revenue", alias: str | None = None) -> dict:
    include: Any = {"name": measure, "alias": alias} if alias else measure
    return {
        "cubes": [
            {
                "name": "orders",
                "dimensions": [
                    {"name": "region", "sql": "region", "type": "string"},
                    {"name": "created", "sql": "created", "type": "time"},
                ],
                "measures": [{"name": measure, "sql": "amt", "type": "sum"}],
            }
        ],
        "views": [
            {
                "name": view,
                "cubes": [{"join_path": "orders", "includes": ["region", "created", include]}],
            }
        ],
    }


def renames(before, after, before_lineage=None, after_lineage=None):  # type: ignore[no-untyped-def]
    return model_renames((before, before_lineage or {}), (after, after_lineage or {}))


def test_a_measure_renamed_in_the_editor_is_a_field_rename() -> None:
    found = renames(native(), native(measure="sales"), {}, {"orders.sales": "orders.amount"})
    assert found.views == {}
    assert found.fields == {"revenue": {"amount": "sales"}}
    assert found.report_renames("finance") == [
        {
            "explore": "finance__revenue",
            "type": "field",
            "from": "revenue_amount",
            "to": "revenue_sales",
        }
    ]


def test_deleting_and_adding_a_member_is_not_a_rename() -> None:

    assert not renames(native(), native(measure="sales"))


def test_an_alias_change_is_a_rename_without_any_recorded_id() -> None:
    found = renames(native(alias="金额"), native(alias="销售额"))
    assert found.fields == {"revenue": {"金额": "销售额"}}


def test_a_view_rename_comes_first_then_fields_use_the_new_view() -> None:
    found = renames(
        native(),
        native(view="sales", measure="total"),
        {},
        {"sales": "revenue", "orders.total": "orders.amount"},
    )
    assert found.views == {"revenue": "sales"}
    assert found.report_renames("m") == [
        {"explore": "m__revenue", "type": "view", "from": "revenue", "to": "sales"},
        {"explore": "m__sales", "type": "field", "from": "sales_amount", "to": "sales_total"},
    ]


def test_a_time_dimension_is_renamed_at_every_grain() -> None:
    before = native()
    after = copy.deepcopy(before)
    after["cubes"][0]["dimensions"][1]["name"] = "ordered"
    after["views"][0]["cubes"][0]["includes"][1] = "ordered"
    found = renames(before, after, {}, {"orders.ordered": "orders.created"})
    pairs = [(r["from"], r["to"]) for r in found.report_renames("m")]
    assert ("revenue_created", "revenue_ordered") in pairs
    assert ("revenue_created_month", "revenue_ordered_month") in pairs
    assert len(pairs) == 7


def test_a_cube_rename_only_moves_prefixed_fields() -> None:
    before = native()
    before["views"][0]["cubes"][0]["prefix"] = True
    after = copy.deepcopy(before)
    after["cubes"][0]["name"] = "orders2"
    after["views"][0]["cubes"][0]["join_path"] = "orders2"
    found = renames(before, after, {}, {"orders2": "orders"})
    assert found.fields == {
        "revenue": {
            "orders_amount": "orders2_amount",
            "orders_created": "orders2_created",
            "orders_region": "orders2_region",
        }
    }

    plain = native()
    renamed = copy.deepcopy(plain)
    renamed["cubes"][0]["name"] = "orders2"
    renamed["views"][0]["cubes"][0]["join_path"] = "orders2"
    assert not renames(plain, renamed, {}, {"orders2": "orders"})


def test_a_source_exposed_twice_in_one_view_is_not_guessed() -> None:
    before = native()
    before["views"][0]["cubes"][0]["includes"].append({"name": "amount", "alias": "amount2"})
    after = copy.deepcopy(before)
    after["views"][0]["cubes"][0]["includes"][2] = {"name": "amount", "alias": "amount1"}
    assert not renames(before, after)


def test_new_or_deleted_models_have_no_renames() -> None:
    assert not model_renames(None, (native(), {}))
    assert not model_renames((native(), {}), None)


def test_dataset_column_renames_come_from_the_recorded_id() -> None:
    before = [{"id": "orders", "columns": [{"column": "amt"}, {"column": "id"}]}]
    after = [
        {
            "id": "orders",
            "columns": [{"column": "amount"}, {"column": "id"}],
            "lineage": {"columns": {"amount": "orders.amt"}},
        }
    ]
    assert column_renames(before, after) == {"orders": {"amt": "amount"}}

    plain = [{"id": "orders", "columns": [{"column": "amount"}, {"column": "id"}]}]
    assert column_renames(before, plain) == {}


def test_a_field_renamed_in_the_editor_is_suggested() -> None:
    from modules.codebase.renames import suggest_field

    now = native(measure="sales")
    assert suggest_field(now, {"orders.sales": "orders.amount"}, "revenue", "revenue_amount") == (
        "revenue_sales"
    )

    assert suggest_field(now, {}, "revenue", "revenue_amount") is None

    assert suggest_field(now, {"orders.sales": "orders.amount"}, "other", "other_amount") is None


def test_a_time_grain_keeps_its_suffix() -> None:
    from modules.codebase.renames import suggest_field

    now = native()
    now["cubes"][0]["dimensions"][1]["name"] = "ordered"
    now["views"][0]["cubes"][0]["includes"][1] = "ordered"
    lineage_ = {"orders.ordered": "orders.created"}
    assert suggest_field(now, lineage_, "revenue", "revenue_created_month") == (
        "revenue_ordered_month"
    )
    assert suggest_field(now, lineage_, "revenue", "revenue_created") == "revenue_ordered"


def test_two_exposures_of_the_renamed_member_are_not_guessed() -> None:
    from modules.codebase.renames import suggest_field

    now = native(measure="sales")
    now["views"][0]["cubes"][0]["includes"].append({"name": "sales", "alias": "sales2"})
    assert (
        suggest_field(now, {"orders.sales": "orders.amount"}, "revenue", "revenue_amount") is None
    )
