from __future__ import annotations

from typing import Any

from contracts.errors import InvalidRequestError
from contracts.flow import DatabaseConfig, TransformConfig


def _http(config: Any) -> list[str]:
    problems = []
    if not config.url.strip():
        problems.append("没填地址")
    if config.page_param and not config.has_more_path:
        problems.append("配了分页参数却没配「还有没有下一页」，会一直翻到上限")
    if config.ready_path.strip():
        if config.method != "GET":
            problems.append("「等结果就绪」要用 GET——反复 POST 可能在上游反复建任务")
        if config.page_param:
            problems.append("「等结果就绪」和分页不能同时用")
    return problems


def _poll(config: Any) -> list[str]:
    problems = []
    if not config.url.strip():
        problems.append("没填地址")
    if not config.ready_path.strip():
        problems.append("没填「完成标志位置」，轮询不知道什么时候算完")
    return problems


def _iterate(config: Any) -> list[str]:
    return [] if config.url.strip() else ["没填地址"]


_BLANK_SQL = "SELECT * FROM input"


def _transform(config: TransformConfig) -> list[str]:
    if config.mode != "steps":
        return [] if config.sql.strip() else ["没写 SQL"]

    live = [step for step in config.steps if step.enabled]
    if not live:
        wrote_sql = config.sql.strip() not in ("", _BLANK_SQL)
        if wrote_sql:
            return ["切到了步骤模式但一步都没配，数据会原样透传——原来写的 SQL 还在，切回去就是"]
        return ["一步都没配，这个节点什么也不做"]

    from modules.flow.transform_steps import compile_steps

    try:
        compile_steps(config.steps)
    except InvalidRequestError as exc:
        return [exc.message]
    return []


def _rename(config: Any) -> list[str]:
    if not config.rules:
        return ["一条映射都没配"]
    blanks = [i + 1 for i, r in enumerate(config.rules) if not r.source or not r.target]
    return [f"第 {'、'.join(map(str, blanks))} 条映射还空着"] if blanks else []


def _template(config: Any) -> list[str]:
    return [] if config.template.strip() else ["模板是空的"]


def _condition(config: Any) -> list[str]:
    if not config.conditions:
        return ["一个条件都没配"]
    blanks = [i + 1 for i, c in enumerate(config.conditions) if not str(c.left).strip()]
    return [f"第 {'、'.join(map(str, blanks))} 个条件没填左值"] if blanks else []


def _loop(config: Any) -> list[str]:
    problems = []
    if not config.url.strip():
        problems.append("没填地址")
    if not config.cursor_path.strip() and not config.has_more_path.strip():
        problems.append("没配停止条件（游标位置或 has_more），只会一直打到轮数上限")
    return problems


def _database(config: DatabaseConfig) -> list[str]:
    problems = []
    if not config.connection_id:
        problems.append("没选数据源")
    if config.mode == "ui":
        if not config.table.strip():
            problems.append("没选数据表")
        if config.column_mode != "all" and not config.columns:
            problems.append("选了「指定列」却一列都没选")
        if config.offset and not config.order_by:
            problems.append("要跳过前几行就必须先排序，否则「第几行」没有定义")
    elif not config.sql.strip():
        problems.append("没写 SQL")
    return problems + _conditions_filled(getattr(config, "filters", []))


def _conditions_filled(filters: list[Any]) -> list[str]:
    blanks = [i + 1 for i, f in enumerate(filters) if not str(f.column).strip()]
    return [f"第 {'、'.join(map(str, blanks))} 个过滤条件没选列"] if blanks else []


def _object(config: Any) -> list[str]:
    missing = [
        name
        for name, filled in (
            ("服务地址", config.endpoint_url),
            ("桶名", config.bucket),
            ("对象路径", config.key),
            ("Access Key", config.access_key_id),
            ("Secret Key", config.secret_access_key),
        )
        if not str(filled).strip()
    ]
    return [f"没填{'、'.join(missing)}"] if missing else []


def _file(config: Any) -> list[str]:
    if not config.url.strip() and not config.path.strip():
        return ["地址和路径都没填，二选一"]
    if config.url.strip() and config.path.strip():
        return ["地址和路径只能填一个，现在两个都填了"]
    return []


def _notify(config: Any) -> list[str]:
    problems = []
    if not config.url.strip():
        problems.append("没填 webhook 地址")
    if not config.template.strip():
        problems.append("消息模板是空的，推过去会是一条空消息")
    return problems


def _write(config: Any) -> list[str]:
    problems = []
    if not config.connection_id:
        problems.append("没选数据源")
    if not config.table.strip():
        problems.append("没填目标表")
    if config.mode == "upsert" and not config.primary_key:
        problems.append("选了「按主键覆盖」却没指定主键，那会变成清空整表")
    return problems


def _land(config: Any) -> list[str]:
    if config.dataset_id and config.new_table:
        return ["选择已有表和首次创建不能同时配置"]
    return [] if config.dataset_id or config.new_table else ["没选数据集，也未配置首次创建的表结构"]


def _aggregate(config: Any) -> list[str]:
    return []


def _script(config: Any) -> list[str]:
    if not config.script:
        return ["没选脚本"]
    if not config.source.strip():
        return [f"脚本 {config.script} 是空的"]
    return []


def _tool(config: Any) -> list[str]:

    problems: list[str] = []
    if not config.provider_id:
        return ["没选外部能力"]
    if not config.tool_name:
        problems.append("选了能力但没选具体工具")
    if not config.provider_version:
        problems.append("选了工具但没钉能力版本")
    return problems


_CHECKERS: dict[str, Any] = {
    "script": _script,
    "tool": _tool,
    "http": _http,
    "poll": _poll,
    "iterate": _iterate,
    "transform": _transform,
    "rename": _rename,
    "template": _template,
    "condition": _condition,
    "loop": _loop,
    "database": _database,
    "object": _object,
    "file": _file,
    "notify": _notify,
    "write": _write,
    "land": _land,
    "aggregate": _aggregate,
}


def checker_of(kind: str) -> Any:

    return _CHECKERS.get(kind)
