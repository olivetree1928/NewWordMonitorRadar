const state = { data: null };

async function boot() {
  document.getElementById("btnScan").addEventListener("click", rescan);
  document.getElementById("q").addEventListener("input", renderList);
  document.getElementById("siteFilter").addEventListener("change", renderList);
  document.getElementById("view").addEventListener("change", renderList);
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
      `<div class="empty">尚无扫描缓存。点击「重新扫描」拉取 Filmora 等站点 sitemap（首次仅建基线）。</div>`;
    return;
  }
  state.data = await res.json();
  renderAll();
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

  document.getElementById("siteCards").innerHTML = sites
    .map((s) => {
      const err = s.error
        ? `<p class="err">${escapeHtml(s.error)}</p>`
        : s.first_run
          ? `<p>首次建基线 · ${s.url_count} URL</p>`
          : `<p>存量 ${s.baseline_count || s.url_count} · 本轮新页 <b>${s.new_count || 0}</b></p>`;
      return `
        <article class="site-card">
          <h3>${escapeHtml(s.name)}</h3>
          ${err}
          <p><a href="${escapeAttr(s.home_url)}" target="_blank" rel="noopener">官网</a>
             · <a href="${escapeAttr(s.sitemap_url)}" target="_blank" rel="noopener">sitemap</a></p>
        </article>`;
    })
    .join("") || `<div class="empty">暂无站点配置</div>`;

  renderList();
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
