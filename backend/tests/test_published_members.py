from modules.cube_gateway.metadata import published_members


def test_published_members_excludes_private_fields_and_sql():
    metadata = {
        "cubes": [
            {
                "name": "overview",
                "sql": "secret",
                "measures": [
                    {"name": "overview.total", "title": "Total", "type": "number"},
                    {"name": "overview.hidden", "isVisible": False, "type": "number"},
                ],
                "dimensions": [{"name": "overview.market", "type": "string"}],
            }
        ]
    }
    result = published_members(metadata, ["overview"])
    assert [m.name for m in result[0].measures] == ["total"]
    assert result[0].dimensions[0].name == "market"
    assert "secret" not in str(result)
    assert published_members(metadata, ["another"]) == []


def test_published_members_carries_description_format_and_agg_type():
    metadata = {
        "cubes": [
            {
                "name": "overview",
                "title": "总览",
                "description": "按资产的估值",
                "measures": [
                    {
                        "name": "overview.book_value",
                        "title": "账面价值",
                        "type": "number",
                        "aggType": "sum",
                        "format": "currency",
                        "description": "期末账面价值",
                    },
                    {"name": "overview.cnt", "type": "number", "aggType": "count"},
                ],
                "dimensions": [
                    {"name": "overview.market", "type": "string", "description": "市场"},
                    {"name": "overview.day", "type": "time"},
                ],
            }
        ]
    }
    [view] = published_members(metadata, ["overview"])
    assert (view.title, view.description) == ("总览", "按资产的估值")
    book, cnt = view.measures
    assert (book.agg_type, book.format, book.description) == ("sum", "currency", "期末账面价值")
    assert (cnt.agg_type, cnt.format, cnt.description) == ("count", None, "")
    assert view.dimensions[0].description == "市场"
    assert view.dimensions[1].agg_type is None


def test_published_members_carry_display_decimals_and_unit_from_the_model():

    native = {
        "cubes": [
            {
                "name": "ops",
                "measures": [
                    {"name": "rate", "type": "number", "meta": {"decimals": 2}},
                    {"name": "noi", "type": "sum", "meta": {"decimals": 2, "unit": "autoZh"}},
                    {"name": "bad", "type": "sum", "meta": {"decimals": -1, "unit": "lots"}},
                    {"name": "plain", "type": "sum"},
                ],
                "dimensions": [{"name": "park", "type": "string"}],
            }
        ],
        "views": [
            {
                "name": "v",
                "cubes": [
                    {
                        "join_path": "ops",
                        "includes": ["rate", {"name": "noi", "alias": "noi_total"}, "bad", "plain"],
                    }
                ],
            }
        ],
    }
    metadata = {
        "cubes": [
            {
                "name": "v",
                "measures": [
                    {"name": f"v.{n}", "type": "number"}
                    for n in ("rate", "noi_total", "bad", "plain")
                ],
                "dimensions": [],
            }
        ]
    }
    [view] = published_members(metadata, ["v"], {"native": native})
    got = {m.name: (m.decimals, m.unit) for m in view.measures}
    assert got == {
        "rate": (2, None),
        "noi_total": (2, "autoZh"),
        "bad": (None, None),
        "plain": (None, None),
    }


def test_published_members_carry_closed_filter_values_from_the_model():

    native = {
        "cubes": [
            {
                "name": "sig",
                "measures": [{"name": "nav", "type": "avg", "meta": {"filter_values": [1, 2]}}],
                "dimensions": [
                    {
                        "name": "ma_window",
                        "type": "string",
                        "meta": {"filter_values": [20, 60, 120, 250]},
                    },
                    {
                        "name": "mode",
                        "type": "string",
                        "meta": {
                            "filter_values": [
                                {"value": "latest", "label": "最新成分"},
                                {"value": "pit", "label": "时点成分"},
                            ]
                        },
                    },
                    {"name": "bad", "type": "string", "meta": {"filter_values": [True, False]}},
                    {"name": "dup", "type": "string", "meta": {"filter_values": ["a", "a"]}},
                    {"name": "plain", "type": "string"},
                ],
            }
        ],
        "views": [
            {
                "name": "v",
                "cubes": [
                    {
                        "join_path": "sig",
                        "includes": [
                            "nav",
                            {"name": "ma_window", "alias": "a"},
                            "mode",
                            "bad",
                            "dup",
                            "plain",
                        ],
                    }
                ],
            }
        ],
    }
    metadata = {
        "cubes": [
            {
                "name": "v",
                "measures": [{"name": "v.nav", "type": "number"}],
                "dimensions": [
                    {"name": f"v.{n}", "type": "string"}
                    for n in ("a", "mode", "bad", "dup", "plain")
                ],
            }
        ]
    }
    [view] = published_members(metadata, ["v"], {"native": native})
    got = {
        m.name: None if m.filter_values is None else [(f.value, f.label) for f in m.filter_values]
        for m in view.dimensions
    }
    assert got == {
        "a": [("20", None), ("60", None), ("120", None), ("250", None)],
        "mode": [("latest", "最新成分"), ("pit", "时点成分")],
        "bad": None,
        "dup": None,
        "plain": None,
    }
    assert view.measures[0].filter_values is None


def test_published_members_carry_synonyms_of_members_and_views():

    native = {
        "cubes": [
            {
                "name": "ops",
                "measures": [
                    {
                        "name": "noi",
                        "type": "sum",
                        "meta": {"synonyms": [" 营收 ", "Revenue", "revenue", "x" * 31, ""]},
                    },
                    {
                        "name": "many",
                        "type": "sum",
                        "meta": {"synonyms": [f"s{i}" for i in range(15)]},
                    },
                    {"name": "bad", "type": "sum", "meta": {"synonyms": "营收"}},
                    {"name": "plain", "type": "sum"},
                ],
                "dimensions": [{"name": "park", "type": "string", "meta": {"synonyms": ["园区"]}}],
            }
        ],
        "views": [
            {
                "name": "v",
                "meta": {"synonyms": ["运营"]},
                "cubes": [
                    {
                        "join_path": "ops",
                        "includes": [
                            {"name": "noi", "alias": "noi_total"},
                            "many",
                            "bad",
                            "plain",
                            "park",
                        ],
                    }
                ],
            }
        ],
    }
    metadata = {
        "cubes": [
            {
                "name": "v",
                "measures": [
                    {"name": f"v.{n}", "type": "number"}
                    for n in ("noi_total", "many", "bad", "plain")
                ],
                "dimensions": [{"name": "v.park", "type": "string"}],
            }
        ]
    }
    [view] = published_members(metadata, ["v"], {"native": native})
    assert view.synonyms == ["运营"]
    got = {m.name: m.synonyms for m in view.measures}
    assert got == {
        "noi_total": ["营收", "Revenue"],
        "many": [f"s{i}" for i in range(10)],
        "bad": None,
        "plain": None,
    }
    assert view.dimensions[0].synonyms == ["园区"]


def test_published_members_carry_drill_members_only_for_visible_view_dimensions():

    metadata = {
        "cubes": [
            {
                "name": "sales",
                "measures": [
                    {
                        "name": "sales.amount",
                        "type": "number",
                        "drillMembers": [
                            "sales.region",
                            "orders.secret",
                            "sales.hidden",
                            "sales.id",
                        ],
                    },
                    {"name": "sales.cnt", "type": "number", "drillMembers": ["orders.secret"]},
                    {"name": "sales.plain", "type": "number"},
                ],
                "dimensions": [
                    {"name": "sales.id", "type": "number"},
                    {"name": "sales.region", "type": "string"},
                    {"name": "sales.hidden", "type": "string", "public": False},
                ],
            }
        ]
    }
    [view] = published_members(metadata, ["sales"])
    amount, cnt, plain = view.measures
    assert amount.drill_members == ["region", "id"]
    assert cnt.drill_members is None
    assert plain.drill_members is None
    assert all(d.drill_members is None for d in view.dimensions)
