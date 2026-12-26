from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date
from pathlib import Path

from modules.codebase.codecs import dump_yaml, localized
from modules.demo import data, en

FOLDER = "HTML 报告"
_DIR = Path(__file__).parent


@dataclass(frozen=True)
class DemoPage:
    code: str
    name: str
    description: str
    file: str
    folder: str = FOLDER


PAGES: dict[str, list[DemoPage]] = {
    "sales": [
        DemoPage(
            code="销售经营月报",
            name="销售经营月报",
            description="当月收入、毛利、订单与较上月变化，各月趋势、当月品类与门店排行，可按月份和区域筛选",
            file="销售经营月报.html",
        ),
        DemoPage(
            code="售后退款预警",
            name="售后退款预警",
            description="当月退款与退货率（默认近 3 个月）、退款走势、退货率最高的商品、各渠道",
            file="售后退款预警.html",
        ),
    ],
    "finance": [
        DemoPage(
            code="经营与预算月报",
            name="经营与预算月报",
            description="营业收入、净利润、预算达成率与净利率，近 12 个月实际与预算、各公司达成",
            file="经营与预算月报.html",
        ),
        DemoPage(
            code="财务三表摘要",
            name="财务三表摘要",
            description="期末现金、资产总额、资产负债率与经营现金流，资产与负债权益结构、三类现金流",
            file="财务三表摘要.html",
        ),
    ],
    "valuation": [
        DemoPage(
            code="估值日报",
            name="估值日报",
            description="最新估值日的总市值、浮动盈亏与持仓，资产类别占比、行业市值与浮盈最多的持仓",
            file="估值日报.html",
        ),
        DemoPage(
            code="组合对比",
            name="组合对比",
            description="三个组合的净值走势与规模（近半年）、止月持仓盈亏、各月买入与卖出成交",
            file="组合对比.html",
        ),
    ],
    "leasing": [
        DemoPage(
            code="租赁经营驾驶舱",
            name="租赁经营驾驶舱",
            description="最新月末的出租率、租金收入、NOI 与平均租金，24 个月趋势、区域与园区排行",
            file="租赁经营驾驶舱.html",
        ),
        DemoPage(
            code="租约到期预警",
            name="租约到期预警",
            description="加权平均剩余租期、1 年内到期面积与租金、按年到期分布、即将到期的大租户",
            file="租约到期预警.html",
        ),
        DemoPage(
            code="应收与回款",
            name="应收与回款",
            description="近 12 个月应收与回款率、未收与逾期、账龄结构、逾期最多的租户",
            file="应收与回款.html",
        ),
    ],
    "budget": [
        DemoPage(
            code="预算执行月报",
            name="预算执行月报",
            description="本年累计收入、利润与达成率，全年预计；当年按月实际、预算与最新预测，区域与科目",
            file="预算执行月报.html",
        ),
        DemoPage(
            code="差异归因",
            name="差异归因",
            description="租金差异拆成数量影响与价格影响的瀑布图，差异最不利的园区，运营成本执行",
            file="差异归因.html",
        ),
        DemoPage(
            code="资本性支出跟踪",
            name="资本性支出跟踪",
            description="资本性支出预算、承诺、发生与执行率，按类别、区域与项目",
            file="资本性支出跟踪.html",
        ),
    ],
    "fund": [
        DemoPage(
            code="基金业绩看板",
            name="基金业绩看板",
            description="最新季末的基金净值、DPI、TVPI、IRR，各基金季度净值、出资与分配节奏、业绩对比",
            file="基金业绩看板.html",
        ),
        DemoPage(
            code="资产估值与NOI",
            name="资产估值与 NOI",
            description="组合市值、资本化率、年化 NOI、出租率，NOI 趋势与园区市值排行",
            file="资产估值与NOI.html",
        ),
    ],
    "develop": [
        DemoPage(
            code="项目进度总览",
            name="项目进度总览",
            description="在建项目数、加权进度与偏差、预租率，24 个月进度趋势、阶段分布、各项目进度",
            file="项目进度总览.html",
        ),
        DemoPage(
            code="投资执行与偏差",
            name="投资执行与偏差",
            description="累计投资计划与实际、投资执行率与合同签约率，分项执行、当月投资、预计超支最多的项目",
            file="投资执行与偏差.html",
        ),
    ],
    "esg": [
        DemoPage(
            code="能耗与碳排",
            name="能耗与碳排",
            description="本年用电、碳排与单位面积强度及同比，今年与去年逐月对比、区域碳排强度、用电大户",
            file="能耗与碳排.html",
        ),
        DemoPage(
            code="光伏与绿电",
            name="光伏与绿电",
            description="光伏装机、本年发电与绿电占比、绿色建筑认证，发电与自用趋势、认证结构、光伏园区排行",
            file="光伏与绿电.html",
        ),
    ],
    "service": [
        DemoPage(
            code="服务效率看板",
            name="服务效率看板",
            description="当月工单量、响应、SLA 与人均处理量，线上占比与响应走势、渠道、类别与人效",
            file="服务效率看板.html",
        ),
        DemoPage(
            code="SLA与满意度",
            name="SLA 与满意度",
            description="本年 SLA、一次修复率、满意度与处理时长，满意度走势、各优先级、最差的园区",
            file="SLA与满意度.html",
        ),
    ],
    "investor": [
        DemoPage(
            code="资产组合概览",
            name="资产组合概览",
            description="组合市值、年化 NOI、资本化率与出租率，NOI 走势、市值区域分布、前 10 资产",
            file="资产组合概览.html",
        ),
        DemoPage(
            code="基金业绩",
            name="基金业绩",
            description="基金净值、DPI、TVPI 与 IRR，各基金季末净值与 TVPI 走势、最新季末业绩",
            file="基金业绩.html",
        ),
        DemoPage(
            code="ESG披露",
            name="ESG 披露",
            description="本年用电、碳排、单位面积碳排与绿电占比及同比，月度走势、认证结构、区域强度",
            file="ESG披露.html",
        ),
    ],
}


def html(key: str, page: DemoPage) -> str:
    return (_DIR / key / page.file).read_text(encoding="utf-8")


def readme(key: str) -> str | None:
    path = _DIR / key / "README.md"
    return path.read_text(encoding="utf-8") if path.is_file() else None


_TOKEN = re.compile(r"\{\{(最新月|最新季|最新年)(?:-(\d+))?\}\}")


def resolve(text: str, today: date) -> str:

    last = data.month_ends(today)[-1]
    months = last.year * 12 + last.month - 1
    quarters = last.year * 4 + (last.month - 1) // 3 - (0 if last.month % 3 == 0 else 1)

    def swap(found: re.Match[str]) -> str:
        back = int(found[2] or 0)
        if found[1] == "最新月":
            year, month = divmod(months - back, 12)
            return f"{year}-{month + 1:02d}"
        if found[1] == "最新季":
            year, quarter = divmod(quarters - back, 4)
            return f"{year}Q{quarter + 1}"
        return str(last.year - back)

    out = _TOKEN.sub(swap, text)
    left = re.search(r"\{\{[^{}]*\}\}", out)
    if left:
        raise ValueError(f"认不出的占位：{left[0]}（只认 最新月 / 最新季 / 最新年，可带 -N）")
    return out


def files(key: str, today: date) -> dict[str, str]:

    out: dict[str, str] = {}
    for page in PAGES.get(key, []):
        directory = f"报表/{page.folder}/{page.code}"
        out[f"{directory}/dataapp.yaml"] = dump_yaml(
            {
                "name": page.name,
                "description": page.description,
                "localizations": localized(en.text(name=page.name, description=page.description)),
            }
        )
        out[f"{directory}/index.html"] = resolve(html(key, page), today)
    return out
