"""Web.Cafe 新词发现服务扫描（官方 API + WEBCAFE_TOKEN）。"""

from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import requests

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "data" / "webcafe"
LATEST = OUT_DIR / "latest.json"

API_BASE = "https://seo.web.cafe/api/v1"
SOURCE_URL = "https://new.web.cafe/keywords"
DOCS_URL = "https://seo.web.cafe/api/#keyword-data-service"

TAB_LABELS = {
    "new": "新词",
    "resurgence": "二次爆火",
    "evergreen": "长期大词",
    "game": "游戏",
    "all": "全部",
    "skip": "不值得做",
}


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _token() -> str:
    return (os.getenv("WEBCAFE_TOKEN") or "").strip()


def _headers() -> dict[str, str]:
    tok = _token()
    if not tok:
        raise RuntimeError(
            "缺少 WEBCAFE_TOKEN。请到 https://seo.web.cafe/api/#token 创建令牌后写入 .env"
        )
    return {
        "Authorization": f"Bearer {tok}",
        "Accept": "application/json",
        "User-Agent": "NewWordMonitorRadar/0.1 (+webcafe-scanner)",
    }


def api_get(path: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
    r = requests.get(
        f"{API_BASE}{path}",
        headers=_headers(),
        params=params or {},
        timeout=45,
    )
    data = r.json() if r.content else {}
    if r.status_code >= 400 or not data.get("ok", True):
        msg = (
            (data.get("meta") or {}).get("message")
            or data.get("error")
            or data.get("message")
            or f"HTTP {r.status_code}"
        )
        raise RuntimeError(str(msg))
    return data


def normalize_item(raw: dict[str, Any]) -> dict[str, Any]:
    brief = raw.get("brief") or {}
    kind = str(raw.get("kind") or "")
    return {
        "keyword": raw.get("keyword") or "",
        "slug": raw.get("slug") or "",
        "kind": kind,
        "kind_label": TAB_LABELS.get(kind, kind or "—"),
        "category": raw.get("category") or "",
        "verdict": raw.get("verdict") or "",
        "verdict_reasons": raw.get("verdict_reasons") or [],
        "verdict_suggestion": raw.get("verdict_suggestion") or "",
        "heat_ratio": raw.get("heat_ratio"),
        "growth_pct": raw.get("growth_pct"),
        "trend_now": raw.get("trend_now") or "",
        "appear_date": raw.get("appear_date") or "",
        "burst_date": raw.get("burst_date") or "",
        "page_count": raw.get("page_count") or 0,
        "targeted_count": raw.get("targeted_count") or 0,
        "spark": raw.get("spark") or [],
        "what": (brief.get("what") if isinstance(brief, dict) else "") or "",
        "want": (brief.get("want") if isinstance(brief, dict) else "") or "",
        "how": (brief.get("how") if isinstance(brief, dict) else "") or "",
        "page_url": raw.get("page_url")
        or (f"{SOURCE_URL}/{raw.get('slug')}" if raw.get("slug") else SOURCE_URL),
        "detail_api_url": raw.get("detail_api_url") or "",
    }


def fetch_keywords(
    *,
    tab: str = "new",
    q: str = "",
    max_pages: int = 5,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    items: list[dict[str, Any]] = []
    meta: dict[str, Any] = {"total": 0, "pages_fetched": 0}
    for page in range(1, max_pages + 1):
        payload = api_get(
            "/keywords",
            {"tab": tab, "q": q, "page": page},
        )
        data = payload.get("data") or {}
        batch = data.get("items") or []
        meta["total"] = data.get("total") or meta["total"]
        meta["pages_fetched"] = page
        meta["has_more"] = bool(data.get("has_more"))
        items.extend(normalize_item(x) for x in batch if isinstance(x, dict))
        if not batch or not data.get("has_more"):
            break
    return items, meta


def fetch_latest_batch_summary() -> dict[str, Any] | None:
    try:
        payload = api_get("/keywords/batches", {"page": 1})
        data = payload.get("data") or {}
        batches = data.get("items") or data.get("batches") or []
        if isinstance(batches, list) and batches:
            b0 = batches[0]
            if isinstance(b0, dict):
                return {
                    "id": b0.get("id"),
                    "completed_at": b0.get("completed_at") or b0.get("finished_at"),
                    "count": b0.get("count") or b0.get("keyword_count"),
                    "raw": b0,
                }
    except Exception:  # noqa: BLE001
        return None
    return None


def run_webcafe_scan(
    *,
    tab: str = "new",
    q: str = "",
    max_pages: int = 5,
) -> dict[str, Any]:
    items, page_meta = fetch_keywords(tab=tab, q=q, max_pages=max_pages)
    latest_batch = fetch_latest_batch_summary()
    worth = sum(1 for x in items if x.get("verdict") == "worth")
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    result = {
        "scanned_at": _now(),
        "source": "webcafe",
        "source_url": SOURCE_URL,
        "docs_url": DOCS_URL,
        "api_base": API_BASE,
        "tab": tab,
        "tab_label": TAB_LABELS.get(tab, tab),
        "query": q,
        "count": len(items),
        "total_available": page_meta.get("total"),
        "pages_fetched": page_meta.get("pages_fetched"),
        "has_more": page_meta.get("has_more"),
        "worth_count": worth,
        "latest_batch": latest_batch,
        "items": items,
        "note": (
            f"Web.Cafe {TAB_LABELS.get(tab, tab)} · API 拉取 "
            f"{len(items)} 条（库内匹配约 {page_meta.get('total') or '—'}）"
        ),
        "ok": True,
    }
    LATEST.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    return result


def load_latest() -> dict[str, Any] | None:
    if not LATEST.exists():
        return None
    return json.loads(LATEST.read_text(encoding="utf-8"))


if __name__ == "__main__":
    from dotenv import load_dotenv

    load_dotenv(ROOT / ".env")
    data = run_webcafe_scan()
    print(json.dumps({"ok": data["ok"], "count": data["count"], "total": data["total_available"]}, ensure_ascii=False))
