"""模型新词雷达 + TikTok + Google Trends + Reddit — 本地网页服务。"""

from __future__ import annotations

import json
import sys
from datetime import datetime
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

ROOT = Path(__file__).resolve().parents[1]
REPORTS = ROOT / "data" / "reports"
STATIC = Path(__file__).resolve().parent / "static"

if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.google_trends_scanner import load_latest as load_trends_latest  # noqa: E402
from src.google_trends_scanner import run_trends_scan  # noqa: E402
from src.reddit_scanner import load_latest as load_reddit_latest  # noqa: E402
from src.reddit_scanner import run_reddit_scan  # noqa: E402
from src.tiktok_scanner import load_latest as load_tiktok_latest  # noqa: E402
from src.tiktok_scanner import run_tiktok_scan  # noqa: E402
from src.toolify_scanner import load_latest as load_toolify_latest  # noqa: E402
from src.toolify_scanner import run_toolify_scan  # noqa: E402
from src.webcafe_scanner import load_latest as load_webcafe_latest  # noqa: E402
from src.webcafe_scanner import run_webcafe_scan  # noqa: E402
from src.sites_scanner import list_site_pages  # noqa: E402
from src.sites_scanner import load_latest as load_sites_latest  # noqa: E402
from src.sites_scanner import run_sites_scan  # noqa: E402

from web.auth_middleware import AuthMiddleware  # noqa: E402

load_dotenv(ROOT / ".env")
app = FastAPI(title="模型新词雷达", version="0.7.0")
app.add_middleware(AuthMiddleware)
app.mount("/assets", StaticFiles(directory=STATIC), name="assets")


def _load_latest() -> dict:
    path = REPORTS / "latest.json"
    if not path.exists():
        raise HTTPException(404, "尚无日报，请先运行: python main.py --seed-only")
    return json.loads(path.read_text(encoding="utf-8"))


def _list_report_dates() -> list[str]:
    if not REPORTS.exists():
        return []
    return sorted((p.stem for p in REPORTS.glob("????-??-??.json")), reverse=True)


@app.get("/")
def index() -> FileResponse:
    return FileResponse(STATIC / "index.html")


@app.get("/login")
def login_page() -> FileResponse:
    return FileResponse(STATIC / "login.html")


@app.get("/tiktok")
def tiktok_page() -> FileResponse:
    return FileResponse(STATIC / "tiktok.html")


@app.get("/trends")
def trends_page() -> FileResponse:
    return FileResponse(STATIC / "trends.html")


@app.get("/reddit")
def reddit_page() -> FileResponse:
    return FileResponse(STATIC / "reddit.html")


@app.get("/toolify")
def toolify_page() -> FileResponse:
    return FileResponse(STATIC / "toolify.html")


@app.get("/webcafe")
def webcafe_page() -> FileResponse:
    return FileResponse(STATIC / "webcafe.html")


@app.get("/sites")
def sites_page() -> FileResponse:
    return FileResponse(STATIC / "sites.html")


@app.get("/api/latest")
def api_latest() -> dict:
    data = _load_latest()
    baseline = data.get("baseline_snapshot") or []
    cutoff = "2026-09-01"
    hot = [b for b in baseline if (b.get("first_seen") or "") >= cutoff]
    return {
        **data,
        "hot_baseline": hot,
        "report_dates": _list_report_dates(),
        "server_time": datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ"),
    }


@app.get("/api/report/{day}")
def api_report(day: str) -> dict:
    path = REPORTS / f"{day}.json"
    if not path.exists():
        raise HTTPException(404, f"无日报 {day}")
    return json.loads(path.read_text(encoding="utf-8"))


@app.get("/api/tiktok/latest")
def api_tiktok_latest() -> dict:
    data = load_tiktok_latest()
    if not data:
        raise HTTPException(404, "尚无 TikTok 数据，请 POST /api/tiktok/scan")
    return data


@app.post("/api/tiktok/scan")
def api_tiktok_scan() -> dict:
    try:
        return run_tiktok_scan()
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(500, f"扫描失败: {exc}") from exc


@app.get("/api/trends/latest")
def api_trends_latest() -> dict:
    data = load_trends_latest()
    if not data:
        raise HTTPException(404, "尚无 Google Trends 数据，请 POST /api/trends/scan")
    return data


@app.post("/api/trends/scan")
def api_trends_scan() -> dict:
    try:
        return run_trends_scan()
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(500, f"扫描失败: {exc}") from exc


@app.get("/api/reddit/latest")
def api_reddit_latest() -> dict:
    data = load_reddit_latest()
    if not data:
        raise HTTPException(404, "尚无 Reddit 数据，请 POST /api/reddit/scan")
    return data


@app.post("/api/reddit/scan")
def api_reddit_scan() -> dict:
    try:
        return run_reddit_scan()
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(500, f"扫描失败: {exc}") from exc


@app.get("/api/toolify/latest")
def api_toolify_latest() -> dict:
    data = load_toolify_latest()
    if not data:
        raise HTTPException(404, "尚无 Toolify 数据，请 POST /api/toolify/scan")
    return data


@app.post("/api/toolify/scan")
def api_toolify_scan() -> dict:
    try:
        return run_toolify_scan()
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(500, f"扫描失败: {exc}") from exc


@app.get("/api/webcafe/latest")
def api_webcafe_latest() -> dict:
    data = load_webcafe_latest()
    if not data:
        raise HTTPException(404, "尚无 Web.Cafe 数据，请 POST /api/webcafe/scan")
    return data


@app.post("/api/webcafe/scan")
def api_webcafe_scan(tab: str = "new", q: str = "") -> dict:
    try:
        return run_webcafe_scan(tab=tab, q=q)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(500, f"扫描失败: {exc}") from exc


@app.get("/api/sites/latest")
def api_sites_latest() -> dict:
    data = load_sites_latest()
    if not data:
        raise HTTPException(404, "尚无站点监控数据，请 POST /api/sites/scan")
    return data


@app.post("/api/sites/scan")
def api_sites_scan(site: str = "") -> dict:
    try:
        return run_sites_scan(site_ids=[site] if site else None)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(500, f"扫描失败: {exc}") from exc


@app.get("/api/sites/pages")
def api_sites_pages(site: str, q: str = "", limit: int = 200, offset: int = 0) -> dict:
    data = list_site_pages(site_id=site, q=q, limit=limit, offset=offset)
    if not data.get("ok"):
        raise HTTPException(404, data.get("error") or "not found")
    return data


@app.get("/api/health")
def health() -> dict:
    tt = load_tiktok_latest()
    tr = load_trends_latest()
    rd = load_reddit_latest()
    tf = load_toolify_latest()
    wc = load_webcafe_latest()
    st = load_sites_latest()
    return {
        "ok": True,
        "reports": _list_report_dates()[:5],
        "tiktok": bool(tt),
        "trends": bool(tr),
        "reddit": bool(rd),
        "reddit_ok": bool((rd or {}).get("ok")),
        "toolify": bool(tf),
        "toolify_count": (tf or {}).get("count"),
        "toolify_period": (tf or {}).get("period"),
        "webcafe": bool(wc),
        "webcafe_count": (wc or {}).get("count"),
        "sites": bool(st),
        "sites_url_total": (st or {}).get("url_total"),
        "sites_new_total": (st or {}).get("new_total"),
    }