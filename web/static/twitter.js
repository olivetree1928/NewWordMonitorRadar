const GROUPS = {
  vendors: { title: "厂商新品", desc: "模型厂商官方账号的最新动态与发布" },
  bloggers: { title: "AI 博主", desc: "AI 资讯 / 创作者博主的实测与爆料" },
  demand: { title: "视频需求", desc: "用户在找什么视频生成工具、在讨论哪些模型" },
};

const state = { data: null, group: "vendors" };

async function load() {
  const res = await fetch("/api/twitter/latest", { cache: "no-store" });
  if (res.status === 401) {
    location.href = "/login?next=" + encodeURIComponent("/twitter");
    return false;
  }
  if (!res.ok) {
    document.getElementById("tweetList").innerHTML = `<div class="empty">加载失败：${res.status}</div>`;
    return false;
  }
  state.data = await res.json();
  renderAll();
  return true;
}

function setStatus(msg) {
  document.getElementById("scanStatus").textContent = msg || "";
}

function renderAll() {
  const d = state.data || {};
  const g = d.groups || {};
  document.getElementById("scanAt").textContent = d.scanned_at ? `扫描 ${d.scanned_at}` : "尚未扫描";
  document.getElementById("providerName").textContent =
    d.provider === "twitterapi.io" ? "twitterapi.io" : d.provider === "x_api" ? "X 官方 API" : "未配置";
  document.getElementById("statNewTerms").textContent = d.new_terms ?? 0;
  document.getElementById("statVendors").textContent = (g.vendors?.tweets || []).length;
  document.getElementById("statBloggers").textContent = (g.bloggers?.tweets || []).length;
  document.getElementById("statDemand").textContent = (g.demand?.tweets || []).length;

  const banner = document.getElementById("banner");
  if (!d.configured) {
    banner.hidden = false;
    banner.innerHTML =
      "尚未配置推特数据源。页面和抓取逻辑已就绪，配置任意一个 Key 即可开始：<br />" +
      "<code>wrangler secret put TWITTERAPI_IO_KEY</code>（twitterapi.io，便宜）　或　" +
      "<code>wrangler secret put X_BEARER_TOKEN</code>（X 官方 API）";
  } else {
    banner.hidden = true;
  }
  renderTerms();
  renderTweets();
}

function renderTerms() {
  const d = state.data || {};
  const terms = (d.terms || []).filter((t) => t.is_new);
  const grid = document.getElementById("termsGrid");
  const all = d.terms || [];
  document.getElementById("termsNote").textContent =
    `近 3 天新增 ${terms.length} 个 · 累计收录 ${all.length} 个（首次扫描的存量词不算新）`;
  if (!terms.length) {
    grid.innerHTML = `<div class="empty">${
      d.scanned_at ? "近 3 天没有从推文里发现新的模型词" : "还没有扫描数据"
    }</div>`;
    return;
  }
  grid.innerHTML = terms
    .map(
      (t, i) => `
      <article class="card" style="animation-delay:${i * 30}ms">
        <p class="name">${esc(t.name)}</p>
        <div class="row"><span class="tag new-badge">NEW</span><span class="tag">${esc(GROUPS[t.group]?.title || "")}</span></div>
        <p class="src">@${esc(t.handle)} <a href="${attr(t.tweet_url)}" target="_blank" rel="noopener">查看推文</a></p>
      </article>`
    )
    .join("");
}

function fmt(n) {
  n = Number(n || 0);
  if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
  return String(n);
}

function ago(iso) {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso || "";
  const m = Math.floor((Date.now() - t) / 60000);
  if (m < 60) return `${Math.max(m, 1)} 分钟前`;
  if (m < 1440) return `${Math.floor(m / 60)} 小时前`;
  return `${Math.floor(m / 1440)} 天前`;
}

function renderTweets() {
  const meta = GROUPS[state.group];
  document.getElementById("gTitle").textContent = meta.title;
  document.getElementById("gDesc").textContent = meta.desc;
  const box = document.getElementById("tweetList");
  const d = state.data || {};
  const gs = d.groups?.[state.group];
  if (!gs) {
    box.innerHTML = `<div class="empty">${
      d.configured ? "这一组还没有扫描，点右上角「重新扫描」" : "配置数据源 Key 后才会有推文"
    }</div>`;
    return;
  }
  let items = [...(gs.tweets || [])];
  const q = document.getElementById("q").value.trim().toLowerCase();
  if (q) {
    items = items.filter((t) =>
      `${t.text} ${t.handle} ${t.name} ${(t.models || []).join(" ")}`.toLowerCase().includes(q)
    );
  }
  if (document.getElementById("onlyModels").checked) items = items.filter((t) => (t.models || []).length);
  if (document.getElementById("sort").value === "hot") {
    items.sort((a, b) => b.likes + b.retweets * 2 - (a.likes + a.retweets * 2));
  }
  if (gs.error) setStatus(`部分查询失败：${gs.error}`);
  if (!items.length) {
    box.innerHTML = `<div class="empty">没有匹配的推文</div>`;
    return;
  }
  box.innerHTML = items
    .slice(0, 120)
    .map((t, i) => {
      const tags = (t.models || [])
        .map((m) => `<span class="tag model ${(t.new_models || []).includes(m) ? "fresh" : ""}">${esc(m)}</span>`)
        .join(" ");
      return `
      <article class="tw-card" style="animation-delay:${Math.min(i, 20) * 15}ms">
        <div class="tw-head"><b>${esc(t.name || t.handle)}</b><span class="h">@${esc(t.handle)}</span><span class="t">${esc(ago(t.created_at))}</span></div>
        <p class="tw-text">${esc(t.text)}</p>
        <div class="tw-foot">
          ${tags}
          <span class="mt">♥ ${fmt(t.likes)}</span><span class="mt">↻ ${fmt(t.retweets)}</span>
          <span class="mt">💬 ${fmt(t.replies)}</span><span class="mt">👁 ${fmt(t.views)}</span>
          <a href="${attr(t.url)}" target="_blank" rel="noopener">打开推文</a>
        </div>
      </article>`;
    })
    .join("");
}

async function scan() {
  const btn = document.getElementById("btnScan");
  const refresh = document.getElementById("btnRefresh");
  if (!state.data?.configured) {
    setStatus("未配置数据源，无法扫描。");
    return;
  }
  btn.disabled = true;
  refresh.disabled = true;
  const label = btn.textContent;
  try {
    const order = ["vendors", "bloggers", "demand"];
    for (let i = 0; i < order.length; i++) {
      btn.textContent = `扫描 ${i + 1}/${order.length}`;
      setStatus(`正在抓取「${GROUPS[order[i]].title}」…`);
      const r = await fetch(`/api/twitter/scan?group=${order[i]}`, { method: "POST" });
      if (r.ok) {
        state.data = await r.json();
        renderAll();
      } else {
        setStatus(`「${GROUPS[order[i]].title}」扫描失败：${r.status}`);
      }
    }
    setStatus(`扫描完成 ${new Date().toLocaleTimeString()}`);
  } finally {
    btn.textContent = label;
    btn.disabled = false;
    refresh.disabled = false;
  }
}

function esc(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
function attr(s) {
  return esc(s).replaceAll("'", "&#39;");
}

document.querySelectorAll(".tab").forEach((b) =>
  b.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
    state.group = b.dataset.g;
    renderTweets();
  })
);
document.getElementById("q").addEventListener("input", renderTweets);
document.getElementById("sort").addEventListener("change", renderTweets);
document.getElementById("onlyModels").addEventListener("change", renderTweets);
document.getElementById("btnScan").addEventListener("click", scan);
document.getElementById("btnRefresh").addEventListener("click", async () => {
  await load();
  setStatus(`已刷新 ${new Date().toLocaleTimeString()}`);
});

load();
