"""竞品站点 sitemap 监控：差分发现新内页（常为新词落地页）。"""

from __future__ import annotations

import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse
from xml.etree import ElementTree as ET

import requests
import yaml

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "data" / "sites"
BASELINE_DIR = OUT_DIR / "baselines"
LATEST = OUT_DIR / "latest.json"
CONFIG = ROOT / "config" / "sites.yaml"
HISTORY_LIMIT = 300
MAX_CHILD = 40
MAX_URLS = 60000
UA = "NewWordMonitorRadar/0.1 (+sites-sitemap-monitor; contact support@trendmonitor.blog)"
LOCALE_CODES = {
    "en", "en-us", "en-gb", "zh", "zh-cn", "zh-tw", "zh-hk", "zh-hant", "zh-hans", "ja-jp", "ko-kr", "ja", "ko", "de", "fr", "it", "es",
    "es-mx", "es-es", "pt", "pt-br", "pt-pt", "hi", "ar", "bn", "id", "ms", "th", "he", "ru",
    "ur", "tr", "vi", "fa", "mr", "ta", "pl", "te", "ne", "da", "fi", "nl", "no", "sv", "uk",
    "cs", "ro", "hu", "el", "bg", "sk", "hr", "lt", "lv", "et", "sl", "sr",
}


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def load_site_configs() -> list[dict[str, Any]]:
    if CONFIG.exists():
        raw = yaml.safe_load(CONFIG.read_text(encoding="utf-8")) or {}
        sites = raw.get("sites") or []
        return [s for s in sites if s.get("enabled", True)]
    return [
        {
            "id": "filmora",
            "name": "Filmora",
            "home_url": "https://filmora.wondershare.com/",
            "sitemap_url": "https://filmora.wondershare.com/sitemap.xml",
        }
    ]


def keyword_from_url(url: str) -> tuple[str, str]:
    try:
        path = urlparse(url).path or "/"
        base = path.rstrip("/").split("/")[-1] or path
        kw = re.sub(r"\.html?$", "", base, flags=re.I)
        kw = re.sub(r"[-_]+", " ", kw).strip()
        return path, kw or path
    except Exception:  # noqa: BLE001
        return url, url


def has_locale_prefix(url: str) -> bool:
    try:
        seg = (urlparse(url).path or "/").lstrip("/").split("/", 1)[0].lower()
        return bool(seg) and seg in LOCALE_CODES
    except Exception:  # noqa: BLE001
        return False


def _local(tag: str) -> str:
    if "}" in tag:
        return tag.rsplit("}", 1)[-1]
    return tag


def _fetch(url: str, proxy_prefix: str = "") -> str:
    agents = [
        "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        UA,
    ]
    try:
        parsed = urlparse(url)
        origin = f"{parsed.scheme}://{parsed.netloc}/" if parsed.netloc else ""
    except Exception:  # noqa: BLE001
        origin = ""
    proxied = f"{proxy_prefix.rstrip('/')}/{url}" if proxy_prefix else ""
    candidates = [proxied, url] if proxied else [url, f"https://r.jina.ai/{url}"]
    last = None
    for candidate in candidates:
        if not candidate:
            continue
        for agent in agents:
            headers = {
                "User-Agent": agent,
                "Accept": "application/xml,text/xml,*/*",
                "Accept-Language": "en-US,en;q=0.9",
            }
            if origin:
                headers["Referer"] = origin
            if "r.jina.ai" in candidate:
                headers["X-Return-Format"] = "text"
            r = requests.get(
                candidate,
                headers=headers,
                timeout=90,
            )
            last = r
            if r.status_code in (403, 429, 503):
                continue
            if r.status_code >= 400:
                continue
            if "<loc" in r.text or "http" in r.text:
                return r.text
    if last is not None:
        last.raise_for_status()
    raise RuntimeError(f"拉取失败: {url}")


def _collect(
    sitemap_url: str,
    depth: int = 0,
    seen: set[str] | None = None,
    child_include: str = "",
    proxy_prefix: str = "",
) -> list[dict[str, str]]:
    seen = seen if seen is not None else set()
    if depth > 3 or sitemap_url in seen:
        return []
    seen.add(sitemap_url)
    xml = _fetch(sitemap_url, proxy_prefix=proxy_prefix if depth == 0 else "")
    root = ET.fromstring(xml)
    kind = _local(root.tag).lower()
    out: list[dict[str, str]] = []

    if kind == "sitemapindex":
        children = []
        for el in root:
            if _local(el.tag).lower() != "sitemap":
                continue
            loc = ""
            for child in el:
                if _local(child.tag).lower() == "loc" and child.text:
                    loc = child.text.strip()
                    break
            if loc and (not child_include or child_include in loc):
                children.append(loc)
            if len(children) >= MAX_CHILD:
                break
        for child in children:
            out.extend(_collect(child, depth + 1, seen, child_include, proxy_prefix))
            if len(out) >= MAX_URLS:
                return out[:MAX_URLS]
        return out[:MAX_URLS]

    for el in root:
        if _local(el.tag).lower() != "url":
            continue
        loc = ""
        lastmod = ""
        for child in el:
            t = _local(child.tag).lower()
            if t == "loc" and child.text:
                loc = child.text.strip()
            elif t == "lastmod" and child.text:
                lastmod = child.text.strip()
        if loc:
            out.append({"loc": loc, "lastmod": lastmod})
        if len(out) >= MAX_URLS:
            break
    return out


def _baseline_path(site_id: str) -> Path:
    return BASELINE_DIR / f"{site_id}.txt"


def load_baseline(site_id: str) -> set[str]:
    path = _baseline_path(site_id)
    if not path.exists():
        return set()
    return {ln.strip() for ln in path.read_text(encoding="utf-8").splitlines() if ln.strip()}


def save_baseline(site_id: str, urls: list[str]) -> None:
    BASELINE_DIR.mkdir(parents=True, exist_ok=True)
    _baseline_path(site_id).write_text("\n".join(urls) + ("\n" if urls else ""), encoding="utf-8")


def load_latest() -> dict[str, Any] | None:
    if not LATEST.exists():
        return None
    return json.loads(LATEST.read_text(encoding="utf-8"))


def list_site_pages(
    site_id: str,
    q: str = "",
    limit: int = 200,
    offset: int = 0,
) -> dict[str, Any]:
    configs = {str(c.get("id")): c for c in load_site_configs()}
    site = configs.get(site_id)
    if not site:
        return {"ok": False, "error": f"unknown site: {site_id}", "items": [], "total": 0}
    limit = min(max(int(limit or 200), 1), 500)
    offset = max(int(offset or 0), 0)
    qn = (q or "").strip().lower()
    urls = sorted(load_baseline(site_id))
    items = []
    for url in urls:
        path, keyword = keyword_from_url(url)
        row = {
            "url": url,
            "path": path,
            "keyword": keyword,
            "site_id": site_id,
            "site_name": site.get("name") or site_id,
        }
        if qn and qn not in f"{keyword} {path} {url}".lower():
            continue
        items.append(row)
    return {
        "ok": True,
        "site_id": site_id,
        "site_name": site.get("name") or site_id,
        "home_url": site.get("home_url"),
        "primary_locale_only": bool(site.get("primary_locale_only")),
        "total": len(items),
        "offset": offset,
        "limit": limit,
        "items": items[offset : offset + limit],
        "note": (
            "已过滤多语言镜像，只显示主站英文页"
            if site.get("primary_locale_only")
            else "来自监控基线，按路径整理"
        ),
    }


def _notify(payload: dict[str, Any]) -> dict[str, Any]:
    hook = (os.getenv("NOTIFY_WEBHOOK") or "").strip()
    new_items = payload.get("new_items") or []
    if not hook or not new_items:
        return {"sent": False}
    lines = [f"• {x.get('keyword')} — {x.get('url')}" for x in new_items[:15]]
    more = ""
    n = int(payload.get("new_total") or 0)
    if n > len(lines):
        more = f"\n…另有 {n - len(lines)} 条"
    site_bits = " · ".join(
        f"{s.get('name')} +{s.get('new_count')}"
        for s in (payload.get("sites") or [])
        if int(s.get("new_count") or 0) > 0
    )
    text = (
        f"【站点内页监控】发现 {n} 条新内页（{site_bits or '—'}）\n"
        f"时间 {payload.get('scanned_at')}\n"
        + "\n".join(lines)
        + more
        + "\n面板 https://trendmonitor.blog/sites"
    )
    try:
        r = requests.post(
            hook,
            json={"content": text, "text": text, "msgtype": "text", "markdown": {"content": text}},
            timeout=20,
        )
        if r.status_code >= 400:
            return {"sent": False, "error": f"webhook HTTP {r.status_code}"}
        return {"sent": True}
    except Exception as exc:  # noqa: BLE001
        return {"sent": False, "error": str(exc)}


def run_sites_scan(site_ids: list[str] | None = None, notify: bool = True) -> dict[str, Any]:
    scanned_at = _now()
    all_configs = load_site_configs()
    partial = bool(site_ids)
    configs = all_configs
    if partial:
        want = set(site_ids or [])
        configs = [c for c in all_configs if c.get("id") in want]

    prev = load_latest() or {}
    prev_sites: list[dict[str, Any]] = list(prev.get("sites") or [])
    history: list[dict[str, Any]] = list(prev.get("items") or [])

    site_summaries: list[dict[str, Any]] = []
    new_items: list[dict[str, Any]] = []
    url_total = 0

    for site in configs:
        sid = str(site.get("id") or "")
        name = str(site.get("name") or sid)
        try:
            entries = _collect(
                str(site["sitemap_url"]),
                child_include=str(site.get("child_include") or ""),
                proxy_prefix=str(site.get("proxy_prefix") or ""),
            )
            for extra in site.get("extra_sitemaps") or []:
                entries.extend(
                    _collect(
                        str(extra),
                        child_include=str(site.get("child_include") or ""),
                        proxy_prefix=str(site.get("proxy_prefix") or ""),
                    )
                )
            urls = list(dict.fromkeys(e["loc"] for e in entries))
            if site.get("primary_locale_only"):
                urls = [u for u in urls if not has_locale_prefix(u)]
            lastmod_map = {e["loc"]: e.get("lastmod") or "" for e in entries}
            url_total += len(urls)
            baseline = load_baseline(sid)
            first_run = len(baseline) == 0
            fresh: list[dict[str, Any]] = []
            if not first_run:
                for loc in urls:
                    if loc in baseline:
                        continue
                    path, keyword = keyword_from_url(loc)
                    fresh.append(
                        {
                            "site_id": sid,
                            "site_name": name,
                            "url": loc,
                            "path": path,
                            "keyword": keyword,
                            "lastmod": lastmod_map.get(loc, ""),
                            "is_new": True,
                            "first_seen": scanned_at,
                        }
                    )
            save_baseline(sid, urls)
            new_items.extend(fresh)
            site_summaries.append(
                {
                    "id": sid,
                    "name": name,
                    "home_url": site.get("home_url"),
                    "sitemap_url": site.get("sitemap_url"),
                    "url_count": len(urls),
                    "baseline_count": len(baseline),
                    "new_count": len(fresh),
                    "first_run": first_run,
                    "error": None,
                }
            )
        except Exception as exc:  # noqa: BLE001
            baseline = load_baseline(sid)
            site_summaries.append(
                {
                    "id": sid,
                    "name": name,
                    "home_url": site.get("home_url"),
                    "sitemap_url": site.get("sitemap_url"),
                    "url_count": len(baseline),
                    "baseline_count": len(baseline),
                    "new_count": 0,
                    "first_run": False,
                    "error": str(exc),
                }
            )
            url_total += len(baseline)

    if new_items:
        seen = {x["url"] for x in new_items}
        history = new_items + [h for h in history if h.get("url") not in seen]
    history = history[:HISTORY_LIMIT]

    merged_sites = site_summaries
    if partial:
        updated = {str(s.get("id")) for s in site_summaries}
        merged_sites = site_summaries + [s for s in prev_sites if str(s.get("id")) not in updated]
        order = {str(c.get("id")): i for i, c in enumerate(all_configs)}
        merged_sites.sort(key=lambda s: order.get(str(s.get("id")), 99))
    merged_url_total = sum(int(s.get("url_count") or 0) for s in merged_sites)

    result: dict[str, Any] = {
        "scanned_at": scanned_at,
        "source": "sites",
        "trigger": "manual",
        "ok": True,
        "site_count": len(merged_sites),
        "url_total": merged_url_total,
        "new_total": len(new_items),
        "sites": merged_sites,
        "new_items": new_items,
        "items": history,
        "history_count": len(history),
        "notify": {"sent": False},
        "note": "",
    }

    first_runs = sum(1 for s in site_summaries if s.get("first_run"))
    if first_runs and not new_items:
        result["note"] = (
            "首次建基线完成："
            + " · ".join(f"{s['name']} {s['url_count']} 页" for s in site_summaries)
            + "。之后出现的新内页会标 NEW 并推送通知。"
        )
    elif new_items:
        notify_res = _notify(result) if notify else {"sent": False}
        result["notify"] = notify_res
        tip = (
            "已推送通知。"
            if notify_res.get("sent")
            else (
                f"通知失败：{notify_res.get('error')}"
                if notify_res.get("error")
                else "未配置 NOTIFY_WEBHOOK，仅面板可见。"
            )
        )
        result["note"] = f"发现 {len(new_items)} 条新内页（可当新词跟进）。{tip}"
    else:
        result["note"] = f"本轮无新内页 · 共监控 {len(merged_sites)} 站 / {merged_url_total} URL"

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    LATEST.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    return result


if __name__ == "__main__":
    data = run_sites_scan()
    print(json.dumps({k: data[k] for k in ("scanned_at", "url_total", "new_total", "note", "sites")}, ensure_ascii=False, indent=2))
