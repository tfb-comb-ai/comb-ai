/* 由后端契约自动生成，请勿手改。重新生成：make sync-types */

/**
 * 各类节点的默认配置，取自后端 pydantic 模型的默认值。
 *
 * **不要在前端另写一份。** 手写那份漂过：`database` 节点的 `dsn` 改成
 * `connection_id` 之后前端没跟着改，此后每个新建的数据库节点都带着一个
 * 契约不认识的字段，而 config 是 extra=forbid 的——加节点时不报，
 * 运行或发布时才报「多了一个 dsn」。
 */
export const NODE_DEFAULTS: Record<string, Record<string, unknown>> = {
  "aggregate": {
    "dedupe_by": [],
    "mode": "concat"
  },
  "condition": {
    "conditions": [],
    "logic": "and"
  },
  "database": {
    "column_mode": "all",
    "columns": [],
    "connection_id": "",
    "filters": [],
    "max_rows": 200000,
    "mode": "sql",
    "offset": 0,
    "order_by": [],
    "schema_name": "",
    "sql": "",
    "table": "",
    "timeout_seconds": 60
  },
  "end": {
    "note": ""
  },
  "file": {
    "delimiter": ",",
    "encoding": "utf-8",
    "format": "csv",
    "items_path": "$",
    "max_rows": 1000000,
    "path": "",
    "sheet": "",
    "url": ""
  },
  "http": {
    "body": "",
    "has_more_path": "",
    "headers": {},
    "interval_seconds": 10.0,
    "items_path": "$",
    "max_pages": 200,
    "message_path": "$.message",
    "method": "GET",
    "page_param": "",
    "pluck": "",
    "query": {},
    "ready_path": "",
    "success_path": "$.status",
    "timeout_seconds": 86400.0,
    "url": ""
  },
  "iterate": {
    "body": "",
    "concurrency": 4,
    "headers": {},
    "items_path": "$",
    "max_items": 10000,
    "method": "GET",
    "on_error": "stop",
    "query": {},
    "url": ""
  },
  "land": {
    "add_columns": [],
    "column_mapping": {},
    "dataset_id": "",
    "expected_columns": [],
    "expected_primary_key": [],
    "ignored_columns": [],
    "mode": "full",
    "new_table": null
  },
  "loop": {
    "body": "",
    "cursor_path": "",
    "has_more_path": "",
    "headers": {},
    "initial_cursor": "",
    "interval_seconds": 0.0,
    "items_path": "$",
    "max_iterations": 100,
    "method": "GET",
    "query": {},
    "url": ""
  },
  "notify": {
    "channel": "custom",
    "headers": {},
    "template": "",
    "url": ""
  },
  "object": {
    "access_key_id": "",
    "bucket": "",
    "delimiter": ",",
    "encoding": "utf-8",
    "endpoint_url": "",
    "format": "csv",
    "items_path": "$",
    "key": "",
    "region": "",
    "secret_access_key": ""
  },
  "poll": {
    "headers": {},
    "interval_seconds": 10.0,
    "items_path": "$.data",
    "message_path": "$.message",
    "query": {},
    "ready_path": "$.data",
    "success_path": "$.status",
    "timeout_seconds": 86400.0,
    "url": ""
  },
  "rename": {
    "keep_unmapped": true,
    "rules": []
  },
  "script": {
    "memory_mb": 256,
    "script": "",
    "source": "",
    "timeout_seconds": 30.0
  },
  "start": {
    "params": {}
  },
  "template": {
    "template": ""
  },
  "tool": {
    "items_path": "",
    "parameters": {},
    "provider_id": "",
    "provider_version": 0,
    "tool_name": ""
  },
  "transform": {
    "mode": "sql",
    "sql": "SELECT * FROM input",
    "steps": []
  },
  "write": {
    "connection_id": "",
    "mode": "append",
    "primary_key": [],
    "schema_name": "",
    "table": ""
  }
};
