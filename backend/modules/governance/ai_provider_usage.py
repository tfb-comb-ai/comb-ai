from datetime import datetime, timezone
from decimal import Decimal, localcontext
from typing import Any

from contracts.ai_agent import AiProviderDiscovery, AiProviderQuota, AiProviderUsage


def amount(value: Any) -> Decimal:
    if (
        isinstance(value, bool)
        or not isinstance(value, (str, int, Decimal))
        or len(str(value)) > 128
    ):
        raise ValueError("Invalid amount")
    result = Decimal(value)
    if not result.is_finite() or abs(result.adjusted()) > 128:
        raise ValueError("Invalid amount")
    return result


def reset_time(value: Any) -> datetime | None:
    try:
        if type(value) is int and value > 0:
            return datetime.fromtimestamp(value / (1000 if value >= 10**12 else 1), timezone.utc)
        if isinstance(value, str):
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
            return parsed if parsed.tzinfo is not None else None
    except (ValueError, OverflowError, OSError):
        pass
    return None


def parse_usage(
    mode: str, body: dict[str, Any], result: AiProviderDiscovery, *, international: bool = False
) -> None:
    if body.get("success") is False or body.get("base_resp", {}).get("status_code", 0) != 0:
        raise ValueError("Upstream usage error")
    with localcontext() as context:
        context.prec = 256
        data = body.get("data", body)
        if not isinstance(data, dict):
            raise ValueError("Invalid usage response")
        if mode == "deepseek":
            for info in body["balance_infos"]:
                result.balances.append(
                    AiProviderUsage(
                        total_available=str(amount(info["total_balance"])), unit=info["currency"]
                    )
                )
        elif mode == "moonshot":
            result.balances.append(
                AiProviderUsage(
                    total_available=str(amount(data["available_balance"])),
                    unit=data.get("currency") or "balance",
                )
            )
        elif mode in {"siliconflow", "stepfun"}:
            field = "totalBalance" if mode == "siliconflow" else "balance"
            result.balances.append(
                AiProviderUsage(
                    total_available=str(amount(data[field])), unit="USD" if international else "CNY"
                )
            )
        elif mode == "openrouter":
            total, used = amount(data["total_credits"]), amount(data["total_usage"])
            result.balances.append(
                AiProviderUsage(
                    total_granted=str(total),
                    total_used=str(used),
                    total_available=str(total - used),
                    unit="USD",
                )
            )
        elif mode == "kimi":
            windows = [
                ("short_window", item["detail"])
                for item in body.get("limits", [])
                if isinstance(item, dict) and isinstance(item.get("detail"), dict)
            ]
            if isinstance(body.get("usage"), dict):
                windows.append(("total", body["usage"]))
            for label, window in windows:
                total, remaining = amount(window["limit"]), amount(window["remaining"])
                result.quotas.append(
                    AiProviderQuota(
                        label=label,
                        total=str(total),
                        remaining=str(remaining),
                        used=str(total - remaining),
                        reset_at=reset_time(window.get("resetTime")),
                    )
                )
        elif mode == "zhipu":
            for window in data["limits"]:
                if str(window.get("type", "")).upper() not in {"TOKENS_LIMIT", "CREDIT_LIMIT"}:
                    continue
                used = amount(window["percentage"])
                label = {3: "five_hour", 6: "weekly"}.get(window.get("unit"), "quota")
                result.quotas.append(
                    AiProviderQuota(
                        label=label,
                        used=str(used),
                        remaining=str(Decimal(100) - used),
                        total="100",
                        unit="%",
                        reset_at=reset_time(window.get("nextResetTime")),
                    )
                )
        elif mode == "minimax":
            item = next(
                (m for m in body["model_remains"] if m.get("model_name") == "general"), None
            )
            if item:
                minimax_windows = [("five_hour", "current_interval_remaining_percent", "end_time")]
                if item.get("current_weekly_status") == 1:
                    minimax_windows.append(
                        ("weekly", "current_weekly_remaining_percent", "weekly_end_time")
                    )
                for label, field, reset in minimax_windows:
                    if field in item:
                        remaining = amount(item[field])
                        result.quotas.append(
                            AiProviderQuota(
                                label=label,
                                remaining=str(remaining),
                                used=str(Decimal(100) - remaining),
                                total="100",
                                unit="%",
                                reset_at=reset_time(item.get(reset)),
                            )
                        )
        if not result.balances and not result.quotas:
            raise ValueError("No confirmed usage data")
