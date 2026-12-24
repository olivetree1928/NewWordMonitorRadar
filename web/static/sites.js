const state = { data: null, catalog: null, catalogTimer: null };

async function boot() {
  document.getElementById("btnScan").addEventListener("click", rescan);
  document.getElementById("q").addEventListener("input", renderList);
  document.getElementById("siteFilter").addEventListener("change", renderList);
  document.getElementById("view").addEventListener("change", renderList);
  document.getElementById("catalogSite").addEventListener("change", () => loadCatalog());
  document.getElementById("catalogQ").addEventListener("input", () => {
    clearTimeout(state.catalogTimer);
    state.catalogTimer = setTimeout(() => loadCatalog(), 220);
  });
  await load();
}

async function load() {
  const res = await fetch("/api/sites/latest");
  if (res.status === 401) {
    location.href = "/login?next=" + encodeURIComponent("/sites");
    return;
  }
  if (!res.ok) {
    document.getElementById("pageList").innerHTML =
      `<div class="empty">尚无扫描缓存。点击「重新扫描」拉取站点 sitemap（首次仅建基线）。</div>`;
    return;
  }
  state.data = await res.json();
  renderAll();
  await loadCatalog();
}

async function rescan() {
  const btn = document.getElementById("btnScan");
  btn.disabled = true;
  btn.textContent = "扫描中…";
  try {
    const res = await fetch("/api/sites/scan", { method: "POST" });
    const data = await res.json();
    if (!res.ok && data.ok !== true) throw new Error(data.error || JSON.stringify(data));
    state.data = data;
    renderAll();
    await loadCatalog();
    if (data.new_total > 0) {
      alert(`发现 ${data.new_total} 条新内页`);
    }
  } catch (err) {
    alert(`扫描失败：${err.message || err}`);
  } finally {
    btn.disabled = false;
    btn.textContent = "重新扫描";
  }
}

function renderAll() {
  const d = state.data || {};
  const sites = d.sites || [];
  document.getElementById("scanAt").textContent = `扫描 ${d.scanned_at || "—"}`;
  document.getElementById("capSummary").textContent = d.note || "";
  document.getElementById("statSites").textContent = d.site_count ?? sites.length;
  document.getElementById("statUrls").textContent = d.url_total ?? 0;
  document.getElementById("statNew").textContent = d.new_total ?? 0;
  document.getElementById("statHist").textContent = d.history_count ?? (d.items || []).length;
  document.getElementById("sitesNote").textContent =
    (d.notify && d.notify.sent && "已推送 webhook 通知") ||
    (d.notify && d.notify.error) ||
    "定时任务每 6 小时自动扫一次";

  const sel = document.getElementById("siteFilter");
  const cur = sel.value || "all";
  sel.innerHTML =
    `<option value="all">全部站点</option>` +
    sites
      .map((s) => `<option value="${escapeAttr(s.id)}">${escapeHtml(s.name)}</option>`)
      .join("");
  if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;

  const cat = document.getElementById("catalogSite");
  const catCur = cat.value || (sites[0] && sites[0].id) || "";
  cat.innerHTML = sites
    .map((s) => `<option value="${escapeAttr(s.id)}">${escapeHtml(s.name)}（${s.url_count || 0}）</option>`)
    .join("");
  if ([...cat.options].some((o) => o.value === catCur)) cat.value = catCur;

  document.getElementById("siteCards").innerHTML = sites
    .map((s) => {
      const err = s.error
        ? `<p class="err">${escapeHtml(s.error)}</p>`
        : s.first_run
          ? `<p>首次建基线 · ${s.url_count} URL</p>`
          : `<p>监控中 ${s.url_count || 0} 页 · 本轮新页 <b>${s.new_count || 0}</b></p>`;
      return `
        <article class="site-card">
          <h3>${escapeHtml(s.name)}</h3>
          ${err}
          <p><a href="${escapeAttr(s.home_url)}" target="_blank" rel="noopener">官网</a>
             · <button type="button" class="linkish" data-site="${escapeAttr(s.id)}">看页面列表</button></p>
        </article>`;
    })
    .join("") || `<div class="empty">暂无站点配置</div>`;

  document.querySelectorAll(".linkish[data-site]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById("catalogSite").value = btn.getAttribute("data-site");
      loadCatalog();
      document.getElementById("catalogList").scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });

  renderList();
}

async function loadCatalog() {
  const site = document.getElementById("catalogSite").value;
  const box = document.getElementById("catalogList");
  if (!site) {
    box.innerHTML = `<div class="empty">先选择站点</div>`;
    return;
  }
  box.innerHTML = `<div class="empty">加载中…</div>`;
  const q = document.getElementById("catalogQ").value.trim();
  const params = new URLSearchParams({ site, limit: "300", q });
  try {
    const res = await fetch(`/api/sites/pages?${params}`);
    if (res.status === 401) {
      location.href = "/login?next=" + encodeURIComponent("/sites");
      return;
    }
    const data = await res.json();
    if (!res.ok || data.ok === false) throw new Error(data.error || "加载失败");
    state.catalog = data;
    renderCatalog();
  } catch (err) {
    box.innerHTML = `<div class="empty">${escapeHtml(err.message || err)}</div>`;
  }
}

function renderCatalog() {
  const d = state.catalog || {};
  const items = d.items || [];
  document.getElementById("catalogNote").textContent =
    `${d.note || "主站页面"} · 共 ${d.total ?? items.length} 条` +
    (items.length < (d.total || 0) ? `（先显示 ${items.length}）` : "");
  const box = document.getElementById("catalogList");
  if (!items.length) {
    box.innerHTML = `<div class="empty">没有匹配页面</div>`;
    return;
  }
  box.innerHTML = items
    .map((t, i) => `
      <article class="row-item tt catalog-row" style="animation-delay:${Math.min(i, 40) * 8}ms">
        <div>
          <p class="title">${escapeHtml(t.keyword)} ${t.is_new ? `<span class="badge-new">NEW</span>` : ""}</p>
          <p class="sub">${escapeHtml(t.path || "")}${t.first_seen ? ` · 发现于 ${escapeHtml(t.first_seen)}` : ""}${t.lastmod ? ` · 更新 ${escapeHtml(String(t.lastmod).slice(0, 10))}` : ""}</p>
        </div>
        <div class="actions">
          <a href="${escapeAttr(t.url)}" target="_blank" rel="noopener">打开</a>
        </div>
      </article>`)
    .join("");
}

function filteredItems() {
  const d = state.data || {};
  const view = document.getElementById("view").value;
  const site = document.getElementById("siteFilter").value;
  const q = document.getElementById("q").value.trim().toLowerCase();
  let items = view === "new" ? [...(d.new_items || [])] : [...(d.items || [])];
  if (view === "new" && !items.length && (d.items || []).some((x) => x.is_new)) {
    items = (d.items || []).filter((x) => x.is_new);
  }
  if (site !== "all") items = items.filter((x) => x.site_id === site);
  if (q) {
    items = items.filter((x) => {
      const blob = `${x.keyword} ${x.path} ${x.url} ${x.site_name}`.toLowerCase();
      return blob.includes(q);
    });
  }
  return items;
}

function renderList() {
  const items = filteredItems();
  const box = document.getElementById("pageList");
  const view = document.getElementById("view").value;
  document.getElementById("listNote").textContent =
    view === "new"
      ? `本轮新页 ${items.length} 条`
      : `历史累计新页（最多保留 300）· 当前筛选 ${items.length}`;

  if (!items.length) {
    box.innerHTML = `<div class="empty">${
      view === "new" ? "本轮没有新内页" : "还没有历史新页记录"
    }</div>`;
    return;
  }

  box.innerHTML = items
    .map((t, i) => {
      const neu = t.is_new ? `<span class="badge-new">NEW</span>` : "";
      return `
        <article class="row-item tt" style="animation-delay:${i * 12}ms">
          <div>
            <p class="title">${escapeHtml(t.keyword)} ${neu}</p>
            <p class="sub">${escapeHtml(t.site_name || "")} · ${escapeHtml(t.path || "")}</p>
            <div class="metric-grid">
              <div class="metric"><b>${escapeHtml(t.first_seen || "—")}</b><span>发现时间</span></div>
              <div class="metric"><b>${escapeHtml(t.lastmod || "—")}</b><span>lastmod</span></div>
            </div>
          </div>
          <div class="actions">
            <a href="${escapeAttr(t.url)}" target="_blank" rel="noopener">打开</a>
          </div>
        </article>`;
    })
    .join("");
}

function escapeHtml(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
function escapeAttr(s) {
  return escapeHtml(s).replaceAll("'", "&#39;");
}

boot();
