from collections.abc import Iterable
from typing import Any

from contracts.row_policy import ALL_VALUES, RowPolicyChoice
from modules.demo.definitions import DemoDataset, _spec, col

SCOPES = {
    "sales": ("销售区域", "sales_store.region", ("华东", "华南", "华北", "西南", "全国")),
    "valuation": ("管理区域", "portfolio.region_id", ("R_EAST", "R_SOUTH", "R_NORTH")),
    "finance": (
        "公司",
        "finance_company.company_id",
        ("demo_finance_company_01", "demo_finance_company_02", "demo_finance_company_03"),
    ),
    "leasing": ("区域", "leasing_park.region", ("华东", "华南", "华北", "华中", "西南", "西北")),
    "budget": (
        "区域",
        "budget_cost_center.region",
        ("华东", "华南", "华北", "华中", "西南", "西北", "集团"),
    ),
    "fund": (
        "基金",
        "fund_master.fund_id",
        ("re_fund_01", "re_fund_02", "re_fund_03", "re_fund_04"),
    ),
    "develop": ("区域", "develop_project.region", ("华东", "华南", "华北", "华中", "西南", "西北")),
    "esg": ("区域", "esg_park.region", ("华东", "华南", "华北", "华中", "西南", "西北")),
    "service": ("区域", "service_park.region", ("华东", "华南", "华北", "华中", "西南", "西北")),
}

UNRESTRICTED = frozenset({"investor"})


def choice(key: str) -> RowPolicyChoice:
    return RowPolicyChoice(policy_id=f"rp_demo_{key}", member=SCOPES[key][1])


def rows(key: str, *, administrators: Iterable[str] = ()) -> list[dict[str, Any]]:
    scopes = SCOPES[key][2]
    grants = [(f"demo_{key}_owner", ALL_VALUES)]
    grants.extend((f"demo_{key}_editor", value) for value in scopes[:2])
    grants.append((f"demo_{key}_reader", scopes[0]))

    grants.extend((code, ALL_VALUES) for code in sorted(set(administrators)) if code)
    return [
        {"permission_id": f"{key}_{index:03d}", "user_code": code, "scope_value": value}
        for index, (code, value) in enumerate(dict.fromkeys(grants), 1)
    ]


def dataset(key: str) -> DemoDataset:
    label = SCOPES[key][0]
    return DemoDataset(
        _spec(
            f"demo_{key}_permissions",
            f"{label}权限表",
            ["permission_id"],
            [
                col("permission_id", "string", "授权编号", nullable=False),
                col("user_code", "string", "登录码", nullable=False),
                col("scope_value", "string", f"允许的{label}", nullable=False),
            ],
            f"按登录码授权{label}：管理员全部、协作编辑前两个范围、只读成员第一个范围；"
            "* 代表全部，无记录则无数据。修改当前权限表即可调整范围。",
        ),
        lambda _: rows(key),
    )
