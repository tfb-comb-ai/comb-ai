from __future__ import annotations

import json

import pytest

from contracts.errors import InvalidRequestError
from modules.capability.openapi import base_url_of, discover, parse_document

_NESTED = """
openapi: 3.0.0
info: {title: t, version: "1"}
servers: [{url: "https://api.example.com/v1"}]
paths:
  /orders:
    get:
      operationId: listOrders
      summary: 列出订单
      parameters:
        - {name: page, in: query, schema: {type: integer, default: 1}}
        - {name: status, in: query, schema: {type: string, enum: [open, closed]}}
        - {name: X-Token, in: header, required: true, schema: {type: string}}
      responses:
        "200":
          content:
            application/json:
              schema:
                type: object
                properties:
                  data:
                    type: object
                    properties:
                      rows:
                        type: array
                        items: {$ref: "#/components/schemas/Order"}
  /orders/{id}:
    post:
      operationId: updateOrder
      parameters: [{name: id, in: path, required: true, schema: {type: string}}]
      requestBody:
        content:
          application/json:
            schema:
              type: object
              required: [amount]
              properties:
                amount: {type: number}
                memo: {type: string}
      responses: {"200": {description: ok}}
components:
  schemas:
    Order:
      type: object
      properties:
        id: {type: string}
        amount: {type: number}
        parent: {$ref: "#/components/schemas/Order"}
"""


def _tool(tools, name):
    return next(item for item in tools if item.name == name)


def test_嵌套出参不会被截断():

    shape = _tool(discover(_NESTED), "listOrders").output_shape
    rows = shape["properties"]["data"]["properties"]["rows"]
    assert rows["type"] == "array"
    assert set(rows["items"]["properties"]) == {"id", "amount", "parent"}


def test_自引用schema按环判停而不是展到上限():

    shape = _tool(discover(_NESTED), "listOrders").output_shape
    order = shape["properties"]["data"]["properties"]["rows"]["items"]

    assert order["properties"]["parent"] == {}

    assert len(json.dumps(shape)) < 1000


def test_参数按位置分流并识别枚举():
    tool = _tool(discover(_NESTED), "listOrders")
    by_name = {item.name: item for item in tool.params}
    assert by_name["page"].type == "integer"
    assert by_name["page"].default == 1

    assert by_name["status"].type == "select"
    assert [o.value for o in by_name["status"].options] == ["open", "closed"]
    assert by_name["X-Token"].raw["in"] == "header"
    assert by_name["X-Token"].required


def test_路由信息不在参数里():

    tool = _tool(discover(_NESTED), "listOrders")
    assert tool.raw == {
        "method": "get",
        "path": "/orders",
        "base": "https://api.example.com/v1",
    }
    assert all(not item.name.startswith("__") for item in tool.params)


def test_body与path参数都进得来():
    tool = _tool(discover(_NESTED), "updateOrder")
    by_name = {item.name: item for item in tool.params}
    assert by_name["id"].raw["in"] == "path"
    assert by_name["id"].required, "path 参数一律必填"
    assert by_name["amount"].raw["in"] == "body"
    assert by_name["amount"].required
    assert not by_name["memo"].required


def test_只有GET和HEAD算重跑安全():

    tools = discover(_NESTED)
    assert _tool(tools, "listOrders").safe_to_repeat is True
    assert _tool(tools, "updateOrder").safe_to_repeat is False


def test_swagger2的地址是拼出来的():
    doc = parse_document(
        json.dumps(
            {
                "swagger": "2.0",
                "host": "api.example.com",
                "basePath": "/v2",
                "schemes": ["https"],
                "paths": {"/x": {"get": {"operationId": "x", "responses": {}}}},
            }
        )
    )
    assert base_url_of(doc) == "https://api.example.com/v2"


def test_没有地址就报错不猜():

    doc = parse_document('{"openapi":"3.0.0","paths":{"/x":{"get":{"responses":{}}}}}')
    with pytest.raises(InvalidRequestError, match="服务器地址"):
        base_url_of(doc)
    assert base_url_of(doc, "https://fallback.example.com/") == "https://fallback.example.com"


def test_operationId撞名不会互相覆盖():

    text = json.dumps(
        {
            "openapi": "3.0.0",
            "servers": [{"url": "https://a.example.com"}],
            "paths": {
                "/a": {"get": {"operationId": "same", "responses": {}}},
                "/b": {"get": {"operationId": "same", "responses": {}}},
            },
        }
    )
    names = [item.name for item in discover(text)]
    assert len(names) == 2
    assert len(set(names)) == 2


def test_没有paths的文档直接拒掉():
    with pytest.raises(InvalidRequestError, match="没有 paths"):
        parse_document('{"openapi":"3.0.0"}')
    with pytest.raises(InvalidRequestError, match="空的"):
        parse_document("   ")


def test_外部ref不去拉():

    text = json.dumps(
        {
            "openapi": "3.0.0",
            "servers": [{"url": "https://a.example.com"}],
            "paths": {
                "/a": {
                    "get": {
                        "operationId": "a",
                        "parameters": [{"$ref": "https://evil.example.com/p.json"}],
                        "responses": {},
                    }
                }
            },
        }
    )

    assert discover(text)[0].params == []
