from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path
from typing import Any

import httpx

SKILLS = Path(__file__).resolve().parents[1] / "agent_skills"
MAX_ROUNDS = 25


def _token(api: str) -> str:
    if os.environ.get("SHUZI_TOKEN"):
        return os.environ["SHUZI_TOKEN"]
    user = os.environ.get("SHUZI_USER", "demo_leasing_owner")
    file = Path(
        os.environ.get("SHUZI_CREDENTIALS")
        or Path.home() / ".local/state/shuzi-demo/credentials.json"
    )
    account = next(a for a in json.loads(file.read_text())["accounts"] if a["code"] == user)
    res = httpx.post(
        f"{api}/api/v1/auth/password",
        data={"username": account["code"], "password": account["password"]},
        timeout=30,
    )
    res.raise_for_status()
    return str(res.json()["access_token"])


class Mcp:
    def __init__(self, api: str, token: str) -> None:
        self.http = httpx.Client(
            base_url=api,
            headers={
                "authorization": f"Bearer {token}",
                "accept": "application/json, text/event-stream",
                "mcp-protocol-version": "2025-06-18",
            },
            timeout=120,
        )
        self.seq = 0

    def rpc(self, method: str, params: dict[str, Any] | None = None) -> Any:
        self.seq += 1
        body = {"jsonrpc": "2.0", "id": self.seq, "method": method, "params": params or {}}
        res = self.http.post("/api/v1/mcp", json=body)
        res.raise_for_status()
        data = res.json()
        if "error" in data:
            raise RuntimeError(data["error"])
        return data["result"]


def _skills() -> list[tuple[str, str, str]]:
    out = []
    for path in sorted(SKILLS.glob("*/SKILL.md")):
        text = path.read_text()
        head = text.split("---")[1]
        desc = next(
            (
                line.split(":", 1)[1].strip()
                for line in head.splitlines()
                if line.startswith("description:")
            ),
            "",
        )
        out.append((path.parent.name, desc, text))
    return out


def run_one(
    question: str, mcp: Mcp, instructions: str, tools: list[dict[str, Any]]
) -> dict[str, Any]:
    llm = httpx.Client(
        base_url=os.environ["LLM_BASE"],
        headers={"authorization": f"Bearer {os.environ['LLM_KEY']}"},
        timeout=180,
    )
    skills = _skills()
    system = (
        instructions
        + "\n\nSkills (read the full text with load_skill before following one):\n"
        + "\n".join(f"- {name}: {desc}" for name, desc, _ in skills)
        + f"\n\nToday is {time.strftime('%Y-%m-%d')}."
    )
    specs = [
        {
            "type": "function",
            "function": {
                "name": t["name"],
                "description": t.get("description", ""),
                "parameters": t.get("inputSchema") or {"type": "object"},
            },
        }
        for t in tools
    ] + [
        {
            "type": "function",
            "function": {
                "name": "load_skill",
                "description": "Read a skill's full instructions",
                "parameters": {
                    "type": "object",
                    "properties": {"name": {"type": "string"}},
                    "required": ["name"],
                },
            },
        }
    ]
    messages: list[dict[str, Any]] = [
        {"role": "system", "content": system},
        {"role": "user", "content": question},
    ]
    steps: list[dict[str, Any]] = []
    llm_s = tool_s = 0.0
    prompt_tokens = completion_tokens = 0
    started = time.monotonic()
    for _ in range(MAX_ROUNDS):
        t0 = time.monotonic()
        res = llm.post(
            "/chat/completions",
            json={
                "model": os.environ.get("LLM_MODEL", "deepseek-v4.1-flash"),
                "messages": messages,
                "tools": specs,
            },
        )
        res.raise_for_status()
        body = res.json()
        llm_s += time.monotonic() - t0
        usage = body.get("usage") or {}
        prompt_tokens += usage.get("prompt_tokens", 0)
        completion_tokens += usage.get("completion_tokens", 0)
        msg = body["choices"][0]["message"]
        messages.append({k: v for k, v in msg.items() if k in ("role", "content", "tool_calls")})
        calls = msg.get("tool_calls") or []
        if not calls:
            return {
                "question": question,
                "rounds": len([s for s in steps if s.get("first")]) + 1,
                "tool_calls": len(steps),
                "total_s": round(time.monotonic() - started, 1),
                "llm_s": round(llm_s, 1),
                "tool_s": round(tool_s, 1),
                "prompt_tokens": prompt_tokens,
                "completion_tokens": completion_tokens,
                "steps": steps,
                "answer": msg.get("content") or "",
            }
        for i, call in enumerate(calls):
            name = call["function"]["name"]
            try:
                args = json.loads(call["function"].get("arguments") or "{}")
            except json.JSONDecodeError:
                args = {}
            t1 = time.monotonic()
            if name == "load_skill":
                text = next((s[2] for s in skills if s[0] == args.get("name")), "no such skill")
                error = False
            else:
                try:
                    result = mcp.rpc("tools/call", {"name": name, "arguments": args})
                    text = "\n".join(c.get("text", "") for c in result.get("content", []))
                    error = bool(result.get("isError"))
                except Exception as exc:  # noqa: BLE001
                    text, error = f"error: {exc}", True
            spent = time.monotonic() - t1
            tool_s += spent
            steps.append(
                {
                    "tool": name,
                    "args": args,
                    "s": round(spent, 2),
                    "error": error,
                    "chars": len(text),
                    "first": i == 0,
                }
            )
            messages.append({"role": "tool", "tool_call_id": call["id"], "content": text})
    return {"question": question, "error": "too many rounds", "steps": steps}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("questions", nargs="+")
    parser.add_argument("--json")
    args = parser.parse_args()
    api = os.environ.get("SHUZI_API", "http://127.0.0.1:8000")
    mcp = Mcp(api, _token(api))
    init = mcp.rpc(
        "initialize",
        {
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": {"name": "bench", "version": "1"},
        },
    )
    instructions = init.get("instructions", "")
    tools = mcp.rpc("tools/list")["tools"]
    results = []
    for q in args.questions:
        r = run_one(q, mcp, instructions, tools)
        results.append(r)
        print(
            f"\n== {q}\n轮数 {r.get('rounds')}  工具 {r.get('tool_calls')} 次"
            f"  总 {r.get('total_s')}s（大模型 {r.get('llm_s')}s / 工具 {r.get('tool_s')}s）"
            f"  token {r.get('prompt_tokens')}+{r.get('completion_tokens')}"
        )
        for s in r["steps"]:
            mark = "✗" if s["error"] else " "
            shown = json.dumps(s["args"], ensure_ascii=False)[:120]
            print(f"  {mark} {s['tool']} {shown}  {s['s']}s {s['chars']}字")
        print("  答：" + (r.get("answer") or r.get("error", ""))[:600].replace("\n", "\n     "))
    if args.json:
        Path(args.json).write_text(json.dumps(results, ensure_ascii=False, indent=2))
    sys.exit(0)


if __name__ == "__main__":
    main()
