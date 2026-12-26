from __future__ import annotations

from pydantic_ai.tools import ToolDefinition

from shuzi_assistant.agent import make_model
from shuzi_assistant.auth import Principal

ME = Principal("default", "u1", "viewer", "张三", "tok")


def test_tools_are_sent_without_strict_even_when_the_schema_qualifies():
    model = make_model("http://platform", ME)
    tool = ToolDefinition(
        name="code_example",
        parameters_json_schema={
            "type": "object",
            "properties": {"kind": {"type": "string"}},
            "required": ["kind"],
            "additionalProperties": False,
        },
        strict=True,
    )
    mapped = model._map_tool_definition(tool, {})  # type: ignore[attr-defined]
    assert "strict" not in mapped["function"]


def test_transient_upstream_errors_are_retried_three_times_with_backoff():

    model = make_model("http://platform", ME)
    assert model.client.max_retries == 3


def test_gateway_calls_carry_the_assistant_proof_when_the_key_is_set():

    import hashlib
    import hmac

    from shuzi_assistant.agent import assistant_proof

    expected = hmac.new(b"k", b"shuzi-llm-gateway\0tok", hashlib.sha256).hexdigest()
    assert assistant_proof("k", "tok") == expected
    assert assistant_proof("", "tok") is None and assistant_proof("k", "") is None
    with_key = make_model("http://platform", ME, secret_key="k")
    assert with_key.settings["extra_headers"]["X-Shuzi-Assistant-Proof"] == expected
    assert (
        "X-Shuzi-Assistant-Proof" not in make_model("http://platform", ME).settings["extra_headers"]
    )
