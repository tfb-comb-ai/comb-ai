from __future__ import annotations

import os
from typing import Any

import httpx
import yaml

from evals.models import HERE


def load() -> dict[str, Any]:
    raw: dict[str, Any] = yaml.safe_load((HERE / "metric_catalog.yaml").read_text(encoding="utf-8"))
    return raw


def seed(client: httpx.Client, token: str) -> list[str]:

    catalog = load()
    headers = {"Authorization": f"Bearer {token}"}
    done: list[str] = []
    for item in catalog["metrics"]:
        body = {
            "id": item["code"],
            "model_id": catalog["model_id"],
            "member_lineage": item["member"],
            "name": item["name"],
            "alias": item.get("alias", []),
            "description": item.get("description", ""),
            "definition": item.get("definition", ""),
        }
        created = client.post("/api/v1/metrics", json={"items": [body]}, headers=headers)
        if created.status_code == 200:
            metric_id = created.json()[0]["id"]
        elif created.status_code == 409:
            params = created.json().get("error", {}).get("params", {})
            metric_id = params.get("metric_id") or item["code"]
        else:
            created.raise_for_status()
        current = client.get(f"/api/v1/metrics/{metric_id}", headers=headers)
        current.raise_for_status()
        if current.json()["status"] != item["status"]:
            changed = client.post(
                f"/api/v1/metrics/{metric_id}/status", json={"to": item["status"]}, headers=headers
            )
            changed.raise_for_status()
        done.append(f"{item['name']}（{metric_id}）：{item['status']}")
    return done


def main() -> int:
    base = os.environ.get("ASSISTANT_EVAL_PLATFORM") or os.environ.get("ASSISTANT_EVAL_BASE")
    token = os.environ.get("ASSISTANT_EVAL_TOKEN")
    if not base or not token:
        print("要 ASSISTANT_EVAL_PLATFORM（或 ASSISTANT_EVAL_BASE）和 ASSISTANT_EVAL_TOKEN")
        return 2
    with httpx.Client(base_url=base, timeout=60) as client:
        for line in seed(client, token):
            print(line)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
