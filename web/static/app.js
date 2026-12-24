const CAT_META = {
  video: { title: "视频模型", desc: "基线中的全部视频生成模型" },
  image: { title: "图片模型", desc: "基线中的全部图片生成模型" },
  world: { title: "世界模型", desc: "基线中的全部世界 / 仿真类模型" },
  all: { title: "全部基线", desc: "known_models 中的完整词表" },
};

const CAT_LABEL = {
  video: "视频",
  image: "图片",
  world: "世界",
  hybrid: "混合",
  unknown: "未分类",
};

const SOURCE_LABEL = {
  x_api: "X 扫描",
  seed_baseline_only: "仅基线",
  web_search_seed: "联网补录",
  manual_seed_google_announce: "手动补录",
};

function fmtLocal(iso) {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return iso;
  const p = (n) => String(n).padStart(2, "0");
  return `${t.getMonth() + 1}-${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}`;
}

let state = {
  data: null,
  cat: "all",
  showAllDiscovered: false,
};

async function loadData() {
  const res = await fetch("/api/latest", { cache: "no-store" });
  if (res.status === 401) {
    location.href = "/login?next=" + encodeURIComponent("/");
    return false;
  }
  if (!res.ok) {
    document.getElementById("newGrid").innerHTML =
      `<div class="empty">加载失败：${res.status}。请先运行 python main.py --seed-only</div>`;
    return false;
  }
  state.data = await res.json();
  renderMeta();
  renderNew();
  renderDiscovered();
  renderList();
  return true;
}

async function boot() {
  if (!(await loadData())) return;
  bindTabs();
  bindActions();
}

function setStatus(msg) {
  const el = document.getElementById("scanStatus");
  if (el) el.textContent = msg || "";
}

function bindActions() {
  const btnRefresh = document.getElementById("btnRefresh");
  const btnScan = document.getElementById("btnScan");
  btnRefresh?.addEventListener("click", async () => {
    btnRefresh.disabled = true;
    await loadData();
    setStatus(`已刷新 ${new Date().toLocaleTimeString()}`);
    btnRefresh.disabled = false;
  });
  btnScan?.addEventListener("click", async () => {
    btnScan.disabled = true;
    btnRefresh.disabled = true;
    const label = btnScan.textContent;
    try {
      let ids = [];
      try {
        const r = await fetch("/api/sites/latest", { cache: "no-store" });
        if (r.ok) ids = ((await r.json()).sites || []).map((s) => ({ id: s.id, name: s.name }));
      } catch {}
      for (let i = 0; i < ids.length; i++) {
        btnScan.textContent = `扫描站点 ${i + 1}/${ids.length}`;
        setStatus(`正在抓取 ${ids[i].name} 的 sitemap…`);
        try {
          await fetch(`/api/sites/scan?site=${encodeURIComponent(ids[i].id)}`, { method: "POST" });
        } catch {}
      }
      btnScan.textContent = "分析模型词…";
      setStatus("正在对比已知基线…");
      let msg = "";
      try {
        const r = await fetch("/api/models/scan", { method: "POST" });
        if (r.ok) {
          const j = await r.json();
          msg = `完成：发现 ${j.total} 个未收录模型页，其中新增 ${j.new_count} 个`;
        } else {
          msg = "站点已扫描（本环境不支持模型发现）";
        }
      } catch {
        msg = "站点已扫描";
      }
      await loadData();
      setStatus(`${msg} · ${new Date().toLocaleTimeString()}`);
    } finally {
      btnScan.textContent = label;
      btnScan.disabled = false;
      btnRefresh.disabled = false;
    }
  });
}

function renderDiscovered() {
  const block = document.getElementById("discoverBlock");
  const grid = document.getElementById("discoverGrid");
  const d = state.data.discovered;
  if (!d || !(d.candidates || []).length) {
    grid.innerHTML = `<div class="empty">${
      d ? "暂无未收录的模型页" : "尚未扫描。点右上角「重新扫描」，从监控站点 sitemap 里发现新模型词。"
    }</div>`;
    return;
  }
  document.getElementById("discoverNote").textContent =
    `共 ${d.total} 个未收录 · 新增 ${d.new_count} 个 · 最近分析 ${d.scanned_at || ""}`;
  const all = d.candidates;
  const items = state.showAllDiscovered ? all : all.slice(0, 18);
  grid.innerHTML = items
    .map((c, i) => {
      const u = (c.urls || [])[0];
      const link = u
        ? `<a href="${escapeAttr(u.url)}" target="_blank" rel="noopener">${escapeHtml(u.site)} 页面</a>`
        : "";
      return `
        <article class="card" style="animation-delay:${i * 25}ms">
          <p class="name">${escapeHtml(c.name)}</p>
          <div class="row">
            ${c.is_new ? `<span class="tag new-badge">NEW</span>` : ""}
            <span class="tag">${escapeHtml((c.sites || []).join(" / "))}</span>
          </div>
          <p class="src">${link}</p>
        </article>`;
    })
    .join("");
  if (all.length > 18) {
    grid.insertAdjacentHTML(
      "beforeend",
      `<div class="more-wrap" style="grid-column:1/-1"><button type="button" class="btn" id="btnMoreDisc">${
        state.showAllDiscovered ? "收起" : `显示全部 ${all.length} 个`
      }</button></div>`
    );
    document.getElementById("btnMoreDisc").addEventListener("click", () => {
      state.showAllDiscovered = !state.showAllDiscovered;
      renderDiscovered();
    });
  }
}

function renderMeta() {
  const d = state.data;
  const meta = d.meta || {};
  const times = [meta.scanned_at, d.discovered && d.discovered.scanned_at].filter(Boolean);
  const latest = times.sort().pop();
  const scanEl = document.getElementById("scanDate");
  scanEl.textContent = latest ? `更新 ${fmtLocal(latest)}` : `日报 ${d.date || "—"}`;
  scanEl.title = `最近扫描 ${latest || "—"}（UTC）· 日报 ${d.date || "—"}`;
  const srcEl = document.getElementById("scanSource");
  srcEl.textContent = `${SOURCE_LABEL[meta.source] || meta.source || "—"} · 日报 ${d.date || "—"}`;
  srcEl.title = meta.note || "";
  document.getElementById("statNew").textContent = (d.new_terms || []).length;
  document.getElementById("statHot").textContent = (d.hot_baseline || []).length;
  document.getElementById("statAccounts").textContent = meta.account_count ?? 0;
  document.getElementById("statTweets").textContent = meta.tweet_count ?? 0;
  document.getElementById("serverTime").textContent = `UTC ${d.server_time || ""}`;
}

function renderNew() {
  const grid = document.getElementById("newGrid");
  const terms = state.data.new_terms || [];
  if (!terms.length) {
    grid.innerHTML =
      `<div class="empty">本日暂无相对基线的新词。下方可浏览近月热词与完整基线。</div>`;
    return;
  }
  grid.innerHTML = terms
    .map((t, i) => {
      const cat = t.category || "unknown";
      const isTweet = /x\.com|twitter\.com/.test(t.tweet_url || "");
      const link = t.tweet_url
        ? `<a href="${escapeAttr(t.tweet_url)}" target="_blank" rel="noopener">${isTweet ? "查看推文" : "查看来源"}</a>`
        : "";
      const who = t.source_label ? escapeHtml(t.source_label) : `@${escapeHtml(t.source_handle || "—")}`;
      return `
        <article class="card" style="animation-delay:${i * 40}ms">
          <p class="name">${escapeHtml(t.name)}</p>
          <div class="row">
            <span class="tag ${cat}">${CAT_LABEL[cat] || cat}</span>
            <span class="tag ${t.confidence === "high" ? "high" : ""}">${escapeHtml(t.confidence || "")}</span>
          </div>
          <p class="src">${who} ${link}</p>
        </article>`;
    })
    .join("");
}

function filteredModels() {
  const baseline = state.data.baseline_snapshot || [];
  if (state.cat === "all") return baseline;
  if (state.cat === "video" || state.cat === "image" || state.cat === "world") {
    return baseline.filter((m) => m.category === state.cat);
  }
  return baseline;
}

function renderList() {
  const meta = CAT_META[state.cat];
  document.getElementById("catTitle").textContent = meta.title;
  document.getElementById("catDesc").textContent = meta.desc;
  const list = document.getElementById("modelList");
  const items = filteredModels();
  if (!items.length) {
    list.innerHTML = `<div class="empty">这一类暂无数据</div>`;
    return;
  }
  list.innerHTML = items
    .map((m, i) => {
      const note = m.note ? ` · ${m.note}` : "";
      return `
        <article class="row-item" style="animation-delay:${i * 30}ms">
          <div>
            <p class="title">${escapeHtml(m.name)}</p>
            <p class="sub">
              <span class="tag ${m.category || ""}">${CAT_LABEL[m.category] || m.category || ""}</span>
              ${escapeHtml(m.vendor || "")}${escapeHtml(note)}
            </p>
          </div>
          <div class="when">${escapeHtml(m.first_seen || "—")}</div>
        </article>`;
    })
    .join("");
}

function bindTabs() {
  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.cat = btn.dataset.cat;
      renderList();
    });
  });
}

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function escapeAttr(s) {
  return escapeHtml(s).replaceAll("'", "&#39;");
}

boot();