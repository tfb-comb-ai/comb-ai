from collections.abc import Callable
from dataclasses import dataclass
from datetime import date

from contracts.semantic_model import SemanticModelDraft
from modules.demo import (
    budget,
    definitions,
    develop,
    esg,
    finance,
    fund,
    investor,
    leasing,
    permissions,
    reports,
    sales,
    service,
)
from modules.demo.definitions import AsCodeFile, DemoDataset


@dataclass(frozen=True)
class DemoScenario:
    key: str
    name: str
    datasets: tuple[DemoDataset, ...]
    models: tuple[SemanticModelDraft, ...]
    report_files: Callable[[date], list[AsCodeFile]]
    dashboard_names: tuple[str, ...]
    collection_id: str | None = None


def _initial_models(key: str, drafts: list[SemanticModelDraft]) -> tuple[SemanticModelDraft, ...]:

    return tuple(
        draft.model_copy(update={"row_policy": permissions.choice(key)})
        if draft.row_policy is None
        else draft
        for draft in drafts
    )


SCENARIOS = (
    DemoScenario(
        key="sales",
        name=sales.SPACE_NAME,
        datasets=(*sales.DATASETS, permissions.dataset("sales")),
        models=_initial_models("sales", sales.MODELS),
        report_files=sales.files,
        dashboard_names=tuple(sales.DASHBOARD_NAMES),
        collection_id="demo_sales_preparation",
    ),
    DemoScenario(
        key="valuation",
        name="演示 · 资产估值",
        datasets=(*definitions.DATASETS, permissions.dataset("valuation")),
        models=_initial_models("valuation", definitions.MODELS),
        report_files=reports.files,
        dashboard_names=("估值总览", "交易总览", "净值总览"),
        collection_id="demo_valuation_preparation",
    ),
    DemoScenario(
        key="finance",
        name=finance.SPACE_NAME,
        datasets=(*finance.DATASETS, permissions.dataset("finance")),
        models=_initial_models("finance", finance.MODELS),
        report_files=finance.files,
        dashboard_names=tuple(finance.DASHBOARD_NAMES),
        collection_id="demo_finance_preparation",
    ),
    DemoScenario(
        key="leasing",
        name=leasing.SPACE_NAME,
        datasets=(*leasing.DATASETS, permissions.dataset("leasing")),
        models=_initial_models("leasing", leasing.MODELS),
        report_files=leasing.files,
        dashboard_names=tuple(leasing.DASHBOARD_NAMES),
        collection_id="demo_leasing_preparation",
    ),
    DemoScenario(
        key="budget",
        name=budget.SPACE_NAME,
        datasets=(*budget.DATASETS, permissions.dataset("budget")),
        models=_initial_models("budget", budget.MODELS),
        report_files=budget.files,
        dashboard_names=tuple(budget.DASHBOARD_NAMES),
        collection_id="demo_budget_preparation",
    ),
    DemoScenario(
        key="fund",
        name=fund.SPACE_NAME,
        datasets=(*fund.DATASETS, permissions.dataset("fund")),
        models=_initial_models("fund", fund.MODELS),
        report_files=fund.files,
        dashboard_names=tuple(fund.DASHBOARD_NAMES),
        collection_id="demo_fund_preparation",
    ),
    DemoScenario(
        key="develop",
        name=develop.SPACE_NAME,
        datasets=(*develop.DATASETS, permissions.dataset("develop")),
        models=_initial_models("develop", develop.MODELS),
        report_files=develop.files,
        dashboard_names=tuple(develop.DASHBOARD_NAMES),
        collection_id="demo_develop_preparation",
    ),
    DemoScenario(
        key="esg",
        name=esg.SPACE_NAME,
        datasets=(*esg.DATASETS, permissions.dataset("esg")),
        models=_initial_models("esg", esg.MODELS),
        report_files=esg.files,
        dashboard_names=tuple(esg.DASHBOARD_NAMES),
        collection_id="demo_esg_preparation",
    ),
    DemoScenario(
        key="service",
        name=service.SPACE_NAME,
        datasets=(*service.DATASETS, permissions.dataset("service")),
        models=_initial_models("service", service.MODELS),
        report_files=service.files,
        dashboard_names=tuple(service.DASHBOARD_NAMES),
        collection_id="demo_service_preparation",
    ),
    DemoScenario(
        key="investor",
        name=investor.SPACE_NAME,
        datasets=tuple(investor.DATASETS),
        models=tuple(investor.MODELS),
        report_files=investor.files,
        dashboard_names=tuple(investor.DASHBOARD_NAMES),
        collection_id="demo_investor_preparation",
    ),
)
