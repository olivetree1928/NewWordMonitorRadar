const state = { data: null };

async function boot() {
  document.getElementById("btnScan").addEventListener("click", rescan);
  document.getElementById("q").addEventListener("input", renderList);
  document.getElementById("sort").addEventListener("change", renderList);
  document.getElementById("tab").addEventListener("change", rescan);
  await load();
}

async function load() {
  const res = await fetch("/api/webcafe/latest");
  if (res.status === 401) {
    location.href = "/login?next=" + encodeURIComponent("/webcafe");
    return;
  }
  if (!res.ok) {
    document.getElementById("kwList").innerHTML =
      `<div class="empty">尚无数据。配置 WEBCAFE_TOKEN 后点击「重新扫描」。</div>`;
    return;
  }
  state.data = await res.json();
  if (state.data.tab) document.getElementById("tab").value = state.data.tab;
  renderAll();
}

async function rescan() {
  const btn = document.getElementById("btnScan");
  btn.disabled = true;
  btn.textContent = "扫描中…";
  try {
    const tab = document.getElementById("tab").value;
    const res = await fetch(`/api/webcafe/scan?tab=${encodeURIComponent(tab)}`, {
      method: "POST",
    });
    const data = await res.json();
    if (!res.ok && !data.items) throw new Error(data.error || JSON.stringify(data));
    state.data = data;
    renderAll();
  } catch (err) {
    alert(`扫描失败：${err.message || err}`);
  } finally {
    btn.disabled = false;
    btn.textContent = "重新扫描";
  }
}

function renderAll() {
  const d = state.data;
  const items = d.items || [];
  document.getElementById("scanAt").textContent = `扫描 ${d.scanned_at || "—"}`;
  document.getElementById("capSummary").textContent = d.note || "";
  document.getElementById("statCount").textContent = d.count ?? items.length;
  document.getElementById("statTotal").textContent = d.total_available ?? "—";
  document.getElementById("statWorth").textContent = d.worth_count ?? 0;
  document.getElementById("statTab").textContent = d.tab_label || d.tab || "—";
  document.getElementById("listNote").textContent =
    `${d.tab_label || "新词"} · 已拉 ${d.pages_fetched || 1} 页` +
    (d.has_more ? "（还有更多）" : "");
  if (d.source_url) document.getElementById("sourceLink").href = d.source_url;
  renderList();
}

function filteredSorted() {
  const q = document.getElementById("q").value.trim().toLowerCase();
  const sort = document.getElementById("sort").value;
  let items = [...(state.data.items || [])];
  if (q) {
    items = items.filter((x) => {
      const blob = `${x.keyword} ${x.what || ""} ${x.want || ""} ${x.category || ""}`.toLowerCase();
      return blob.includes(q);
    });
  }
  if (sort === "date") {
    items.sort((a, b) => String(b.appear_date || "").localeCompare(String(a.appear_date || "")));
  } else if (sort === "name") {
    items.sort((a, b) => String(a.keyword).localeCompare(String(b.keyword)));
  } else {
    items.sort((a, b) => (b.heat_ratio || 0) - (a.heat_ratio || 0));
  }
  return items;
}

function renderList() {
  const items = filteredSorted();
  const box = document.getElementById("kwList");
  if (!items.length) {
    box.innerHTML = `<div class="empty">没有匹配结果</div>`;
    return;
  }
  box.innerHTML = items
    .map((t, i) => {
      const tags = [
        t.kind_label,
        t.category,
        t.verdict === "worth" ? "值得做" : t.verdict,
        t.trend_now,
      ]
        .filter(Boolean)
        .map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`)
        .join("");
      const brief = [t.what, t.want, t.how].filter(Boolean).join(" · ") || "暂无简述";
      return `
        <article class="row-item tt" style="animation-delay:${i * 16}ms">
          <div>
            <p class="title">${escapeHtml(t.keyword)}</p>
            <p class="sub">${escapeHtml(brief)}</p>
            <div class="metric-grid">
              <div class="metric"><b>${t.heat_ratio ?? "—"}</b><span>热度比</span></div>
              <div class="metric"><b>${escapeHtml(t.appear_date || "—")}</b><span>出现</span></div>
              <div class="metric"><b>${t.page_count ?? 0}/${t.targeted_count ?? 0}</b><span>内页/专页</span></div>
            </div>
            <div class="tag-row">${tags}</div>
          </div>
          <div class="actions">
            <a href="${escapeAttr(t.page_url)}" target="_blank" rel="noopener">详情</a>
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
