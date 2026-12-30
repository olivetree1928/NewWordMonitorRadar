export type SiteConfig = {
  id: string;
  name: string;
  home_url: string;
  sitemap_url: string;
  /** 同一站还有别的 sitemap（如博客），一起监控 */
  extra_sitemaps?: string[];
  /** 忽略 /zh/ /ja/ 等多语言路径，只保留主站页 */
  primary_locale_only?: boolean;
  /** sitemap index 里只跟文件名包含该片段的子地图，例如 "-en-" */
  child_include?: string;
  /** 直连被拦时优先走可读代理，例如 https://r.jina.ai/ */
  proxy_prefix?: string;
  enabled?: boolean;
};

export type SitePageItem = {
  site_id: string;
  site_name: string;
  url: string;
  path: string;
  keyword: string;
  lastmod: string;
  is_new: boolean;
  first_seen: string;
};

export interface SitesEnv {
  SITES_KV?: KVNamespace;
  NOTIFY_WEBHOOK?: string;
}

/** 可扩展站点列表（与 config/sites.yaml 保持同步） */
export const DEFAULT_SITES: SiteConfig[] = [
  {
    id: "filmora",
    name: "Filmora",
    home_url: "https://filmora.wondershare.com/",
    sitemap_url: "https://filmora.wondershare.com/sitemap.xml",
    enabled: true,
  },
  {
    id: "raphael",
    name: "Raphael",
    home_url: "https://raphael.app/",
    sitemap_url: "https://raphael.app/sitemap.xml",
    primary_locale_only: true,
    enabled: true,
  },
  {
    id: "pollo",
    name: "Pollo",
    home_url: "https://pollo.ai/",
    sitemap_url: "https://pollo.ai/sitemap.xml",
    primary_locale_only: true,
    enabled: true,
  },
  {
    id: "mediaio",
    name: "Media.io",
    home_url: "https://www.media.io/",
    sitemap_url: "https://www.media.io/sitemap.xml",
    enabled: true,
  },
  {
    id: "openart",
    name: "OpenArt",
    home_url: "https://openart.ai/",
    sitemap_url: "https://openart.ai/sitemap_index.xml",
    child_include: "-en-",
    primary_locale_only: true,
    enabled: true,
  },
  {
    id: "yeri",
    name: "Yeri",
    home_url: "https://yeri.ai/",
    sitemap_url: "https://yeri.ai/sitemap-pages.xml",
    // Cloudflare Worker 直连常被 403/429，优先经 Jina 拉 XML
    proxy_prefix: "https://r.jina.ai/",
    primary_locale_only: true,
    enabled: true,
  },
  {
    id: "heygen",
    name: "HeyGen",
    home_url: "https://www.heygen.com/",
    sitemap_url: "https://www.heygen.com/sitemap.xml",
    // 多语言版本各自独立 sitemap（sitemap-ja-jp.xml 等），主表只含英文；博客单独一份
    extra_sitemaps: ["https://www.heygen.com/sitemap-blogs.xml"],
    primary_locale_only: true,
    enabled: true,
  },
  {
    id: "higgsfield",
    name: "Higgsfield",
    home_url: "https://higgsfield.ai/",
    sitemap_url: "https://higgsfield.ai/sitemap-marketing.xml",
    // 不收用户社区博客 / 项目 / es、ko 镜像，噪音太大
    extra_sitemaps: [
      "https://higgsfield.ai/blog/sitemap.xml",
      "https://higgsfield.ai/apps/sitemap.xml",
      "https://higgsfield.ai/effects/sitemap.xml",
      "https://higgsfield.ai/creator-hub/sitemap.xml",
    ],
    primary_locale_only: true,
    enabled: true,
  },
];

const UA = "NewWordMonitorRadar/0.1 (+sites-sitemap-monitor; contact support@trendmonitor.blog)";
const MAX_CHILD_SITEMAPS = 40;
const MAX_URLS_PER_SITE = 60000;
const HISTORY_LIMIT = 300;

/** 常见语言前缀；避免把 /ai-xxx 这类产品路径误判成 locale */
const LOCALE_CODES = new Set([
  "en", "en-us", "en-gb", "zh", "zh-cn", "zh-tw", "zh-hk", "zh-hant", "zh-hans", "ja-jp", "ko-kr", "ja", "ko", "de", "fr", "it", "es",
  "es-mx", "es-es", "pt", "pt-br", "pt-pt", "hi", "ar", "bn", "id", "ms", "th", "he", "ru",
  "ur", "tr", "vi", "fa", "mr", "ta", "pl", "te", "ne", "da", "fi", "nl", "no", "sv", "uk",
  "cs", "ro", "hu", "el", "bg", "sk", "hr", "lt", "lv", "et", "sl", "sr",
]);

function hasLocalePrefix(url: string): boolean {
  try {
    const seg = new URL(url).pathname.replace(/^\//, "").split("/")[0]?.toLowerCase() || "";
    return Boolean(seg) && LOCALE_CODES.has(seg);
  } catch {
    return false;
  }
}

function nowIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function decodeXml(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

export function keywordFromUrl(url: string): { path: string; keyword: string } {
  try {
    const u = new URL(url);
    const path = u.pathname || "/";
    const base = path.replace(/\/$/, "").split("/").pop() || path;
    const keyword = base
      .replace(/\.html?$/i, "")
      .replace(/[-_]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return { path, keyword: keyword || path };
  } catch {
    return { path: url, keyword: url };
  }
}

const FETCH_UAS = [
  "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  UA,
];

async function fetchText(url: string, proxyPrefix = ""): Promise<string> {
  let lastStatus = 0;
  let lastErr = "";
  let origin = "";
  try {
    origin = new URL(url).origin + "/";
  } catch {
    origin = "";
  }
  const proxied = proxyPrefix ? `${proxyPrefix.replace(/\/?$/, "/")}${url}` : "";
  const allOrigins = `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`;
  const candidates = proxied
    ? [proxied, allOrigins, url]
    : [url, `https://r.jina.ai/${url}`, allOrigins];
  for (const candidate of candidates) {
    for (const agent of FETCH_UAS) {
      try {
        const res = await fetch(candidate, {
          headers: {
            "User-Agent": agent,
            Accept: "application/xml,text/xml,text/plain,*/*",
            "Accept-Language": "en-US,en;q=0.9",
            ...(origin ? { Referer: origin } : {}),
            ...(candidate.includes("r.jina.ai") ? { "X-Return-Format": "text" } : {}),
          },
          redirect: "follow",
        });
        lastStatus = res.status;
        if (res.status === 403 || res.status === 429 || res.status === 503) continue;
        if (!res.ok) {
          lastErr = `HTTP ${res.status}`;
          continue;
        }
        const text = await res.text();
        if (text.includes("<loc") || text.includes("&lt;loc") || /https?:\/\/\S+/i.test(text)) {
          return text;
        }
        lastErr = "empty sitemap body";
      } catch (e) {
        lastErr = e instanceof Error ? e.message : String(e);
      }
    }
  }
  throw new Error(`拉取失败 HTTP ${lastStatus}${lastErr ? ` (${lastErr})` : ""}: ${url}`);
}

function extractLocs(xml: string): string[] {
  const out: string[] = [];
  const re = /<loc[^>]*>\s*([^<]+?)\s*<\/loc>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const loc = decodeXml(m[1].trim());
    if (loc) out.push(loc);
  }
  return out;
}

/** 线性扫描 <url> 块抽 loc + lastmod；对十几 MB 的大 sitemap 也够快 */
function extractUrlEntries(xml: string): { loc: string; lastmod: string }[] {
  const out: { loc: string; lastmod: string }[] = [];
  const parts = xml.split(/<url[\s>]/i);
  for (let i = 1; i < parts.length; i++) {
    const p = parts[i];
    const end = p.indexOf("</url>");
    const block = end >= 0 ? p.slice(0, end) : p;
    const a = block.indexOf("<loc");
    if (a < 0) continue;
    const a2 = block.indexOf(">", a);
    const a3 = block.indexOf("</loc>", a2);
    if (a2 < 0 || a3 < 0) continue;
    const loc = decodeXml(block.slice(a2 + 1, a3).trim());
    let lastmod = "";
    const b = block.indexOf("<lastmod");
    if (b >= 0) {
      const b2 = block.indexOf(">", b);
      const b3 = block.indexOf("</lastmod>", b2);
      if (b2 >= 0 && b3 >= 0) lastmod = block.slice(b2 + 1, b3).trim();
    }
    if (loc) out.push({ loc, lastmod });
  }
  if (!out.length) return extractLocs(xml).map((loc) => ({ loc, lastmod: "" }));
  return out;
}
async function collectSitemapUrls(
  sitemapUrl: string,
  depth = 0,
  seen = new Set<string>(),
  childInclude = "",
  proxyPrefix = ""
): Promise<{ loc: string; lastmod: string }[]> {
  if (depth > 3) return [];
  if (seen.has(sitemapUrl)) return [];
  seen.add(sitemapUrl);

  const xml = await fetchText(sitemapUrl, depth === 0 ? proxyPrefix : "");
  const isIndex = /<sitemapindex[\s>]/i.test(xml);

  if (isIndex) {
    let childLocs = extractLocs(xml);
    if (childInclude) {
      childLocs = childLocs.filter((u) => u.includes(childInclude));
    }
    childLocs = childLocs.slice(0, MAX_CHILD_SITEMAPS);
    const all: { loc: string; lastmod: string }[] = [];
    for (const child of childLocs) {
      const part = await collectSitemapUrls(child, depth + 1, seen, childInclude, proxyPrefix);
      for (const row of part) {
        all.push(row);
        if (all.length >= MAX_URLS_PER_SITE) return all;
      }
    }
    return all;
  }

  return extractUrlEntries(xml).slice(0, MAX_URLS_PER_SITE);

}

export async function loadBaseline(kv: KVNamespace | undefined, siteId: string): Promise<Set<string>> {
  if (!kv) return new Set();
  const raw = await kv.get(`baseline:${siteId}`);
  if (!raw) return new Set();
  if (raw.startsWith("[")) {
    try {
      const arr = JSON.parse(raw) as string[];
      return new Set(Array.isArray(arr) ? arr : []);
    } catch {
      return new Set();
    }
  }
  return new Set(raw.split("\n").map((s) => s.trim()).filter(Boolean));
}

async function saveBaseline(kv: KVNamespace | undefined, siteId: string, urls: string[]): Promise<void> {
  if (!kv) return;
  // 换行存储更省体积
  await kv.put(`baseline:${siteId}`, urls.join("\n"));
}

async function loadHistory(kv: KVNamespace | undefined): Promise<SitePageItem[]> {
  if (!kv) return [];
  const raw = await kv.get("history");
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw) as SitePageItem[];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

async function saveHistory(kv: KVNamespace | undefined, items: SitePageItem[]): Promise<void> {
  if (!kv) return;
  await kv.put("history", JSON.stringify(items.slice(0, HISTORY_LIMIT)));
}

export async function notifyNewPages(
  env: SitesEnv,
  payload: {
    scanned_at: string;
    new_total: number;
    sites: { id: string; name: string; new_count: number }[];
    items: SitePageItem[];
  }
): Promise<{ sent: boolean; error?: string }> {
  const hook = (env.NOTIFY_WEBHOOK || "").trim();
  if (!hook || payload.new_total <= 0) return { sent: false };

  const lines = payload.items.slice(0, 15).map((x) => `• ${x.keyword} — ${x.url}`);
  const more = payload.new_total > lines.length ? `\n…另有 ${payload.new_total - lines.length} 条` : "";
  const siteBits = payload.sites
    .filter((s) => s.new_count > 0)
    .map((s) => `${s.name} +${s.new_count}`)
    .join(" · ");
  const text =
    `【站点内页监控】发现 ${payload.new_total} 条新内页（${siteBits || "—"}）\n` +
    `时间 ${payload.scanned_at}\n` +
    lines.join("\n") +
    more +
    `\n面板 https://trendmonitor.blog/sites`;

  try {
    const res = await fetch(hook, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        content: text,
        text,
        msgtype: "text",
        markdown: { content: text },
      }),
    });
    if (!res.ok) {
      return { sent: false, error: `webhook HTTP ${res.status}` };
    }
    return { sent: true };
  } catch (e) {
    return { sent: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function scanSitesLive(
  env: SitesEnv,
  opts: {
    persist?: boolean;
    notify?: boolean;
    trigger?: string;
    siteIds?: string[];
  } = {}
): Promise<Record<string, unknown>> {
  const persist = opts.persist !== false;
  const notify = opts.notify !== false;
  const trigger = opts.trigger || "manual";
  const scannedAt = nowIso();
  const kv = env.SITES_KV;

  const allEnabled = DEFAULT_SITES.filter((s) => s.enabled !== false);
  let sites = allEnabled;
  const partial = Boolean(opts.siteIds?.length);
  if (partial) {
    const want = new Set(opts.siteIds);
    sites = allEnabled.filter((s) => want.has(s.id));
  }

  const prevLatest = (await loadSitesLatest(env, null)) || {};
  const prevSites = Array.isArray(prevLatest.sites)
    ? (prevLatest.sites as Record<string, unknown>[])
    : [];

  const siteSummaries: Record<string, unknown>[] = [];
  const newItems: SitePageItem[] = [];
  let newTotal = 0;
  let urlTotal = 0;

  for (const site of sites) {
    try {
      const entries = await collectSitemapUrls(
        site.sitemap_url,
        0,
        new Set(),
        site.child_include || "",
        site.proxy_prefix || ""
      );
      for (const extra of site.extra_sitemaps || []) {
        entries.push(
          ...(await collectSitemapUrls(extra, 0, new Set(), site.child_include || "", site.proxy_prefix || ""))
        );
      }
      let urls = [...new Set(entries.map((e) => e.loc))];
      if (site.primary_locale_only) {
        urls = urls.filter((u) => !hasLocalePrefix(u));
      }
      const lastmodMap = new Map(entries.map((e) => [e.loc, e.lastmod]));
      urlTotal += urls.length;

      const baseline = await loadBaseline(kv, site.id);
      const firstRun = baseline.size === 0;
      const fresh: SitePageItem[] = [];

      if (!firstRun) {
        for (const loc of urls) {
          if (baseline.has(loc)) continue;
          const { path, keyword } = keywordFromUrl(loc);
          fresh.push({
            site_id: site.id,
            site_name: site.name,
            url: loc,
            path,
            keyword,
            lastmod: lastmodMap.get(loc) || "",
            is_new: true,
            first_seen: scannedAt,
          });
        }
      }

      if (persist) {
        await saveBaseline(kv, site.id, urls);
        const lm: Record<string, string> = {};
        for (const u of urls) {
          const v = lastmodMap.get(u);
          if (v) lm[u] = v;
        }
        await kv?.put(`lastmod:${site.id}`, JSON.stringify(lm));
      }

      newTotal += fresh.length;
      newItems.push(...fresh);
      siteSummaries.push({
        id: site.id,
        name: site.name,
        home_url: site.home_url,
        sitemap_url: site.sitemap_url,
        url_count: urls.length,
        baseline_count: baseline.size,
        new_count: fresh.length,
        first_run: firstRun,
        error: null,
      });
    } catch (e) {
      const baseline = await loadBaseline(kv, site.id);
      siteSummaries.push({
        id: site.id,
        name: site.name,
        home_url: site.home_url,
        sitemap_url: site.sitemap_url,
        url_count: baseline.size,
        baseline_count: baseline.size,
        new_count: 0,
        first_run: false,
        error: e instanceof Error ? e.message : String(e),
      });
      urlTotal += baseline.size;
    }
  }

  let history = await loadHistory(kv);
  if (newItems.length) {
    const seen = new Set(newItems.map((x) => x.url));
    history = [...newItems, ...history.filter((h) => !seen.has(h.url))].slice(0, HISTORY_LIMIT);
    if (persist) await saveHistory(kv, history);
  }

  let notifyResult: { sent: boolean; error?: string } = { sent: false };
  if (notify && newTotal > 0) {
    notifyResult = await notifyNewPages(env, {
      scanned_at: scannedAt,
      new_total: newTotal,
      sites: siteSummaries.map((s) => ({
        id: String(s.id),
        name: String(s.name),
        new_count: Number(s.new_count || 0),
      })),
      items: newItems,
    });
  }

  // 单站扫描时合并旧结果，避免覆盖掉其它已监控站点
  let mergedSites = siteSummaries;
  if (partial) {
    const updated = new Set(siteSummaries.map((s) => String(s.id)));
    mergedSites = [
      ...siteSummaries,
      ...prevSites.filter((s) => !updated.has(String(s.id))),
    ];
    // 按配置顺序排列
    const order = new Map(allEnabled.map((s, i) => [s.id, i]));
    mergedSites.sort(
      (a, b) => (order.get(String(a.id)) ?? 99) - (order.get(String(b.id)) ?? 99)
    );
  }
  const mergedUrlTotal = mergedSites.reduce((n, s) => n + Number(s.url_count || 0), 0);

  const firstRuns = siteSummaries.filter((s) => s.first_run).length;
  const note =
    firstRuns > 0 && newTotal === 0
      ? `首次建基线完成：${siteSummaries.map((s) => `${s.name} ${s.url_count} 页`).join(" · ")}。之后出现的新内页会标 NEW 并推送通知。`
      : newTotal > 0
        ? `发现 ${newTotal} 条新内页（可当新词跟进）。${notifyResult.sent ? "已推送通知。" : notifyResult.error ? `通知失败：${notifyResult.error}` : "未配置 NOTIFY_WEBHOOK，仅面板可见。"}`
        : `本轮无新内页 · 共监控 ${mergedSites.length} 站 / ${mergedUrlTotal} URL`;

  const result: Record<string, unknown> = {
    scanned_at: scannedAt,
    source: "sites",
    trigger,
    ok: true,
    site_count: mergedSites.length,
    url_total: mergedUrlTotal,
    new_total: newTotal,
    sites: mergedSites,
    new_items: newItems,
    items: history,
    history_count: history.length,
    notify: notifyResult,
    note,
  };

  if (persist && kv) {
    await kv.put("latest", JSON.stringify(result));
  }

  return result;
}

export async function loadSitesLatest(
  env: SitesEnv,
  assetFallback: unknown | null
): Promise<Record<string, unknown> | null> {
  if (env.SITES_KV) {
    const raw = await env.SITES_KV.get("latest");
    if (raw) {
      try {
        return JSON.parse(raw) as Record<string, unknown>;
      } catch {
        /* fall through */
      }
    }
  }
  if (assetFallback && typeof assetFallback === "object") {
    return assetFallback as Record<string, unknown>;
  }
  return null;
}

/** 从基线拉干净页面列表（一行一页，不看原始乱 sitemap） */
export async function listSitePages(
  env: SitesEnv,
  siteId: string,
  opts: { q?: string; limit?: number; offset?: number } = {}
): Promise<Record<string, unknown>> {
  const site = DEFAULT_SITES.find((s) => s.id === siteId);
  if (!site) {
    return { ok: false, error: `unknown site: ${siteId}`, items: [], total: 0 };
  }
  const q = (opts.q || "").trim().toLowerCase();
  const limit = Math.min(Math.max(opts.limit ?? 200, 1), 500);
  const offset = Math.max(opts.offset ?? 0, 0);
  const baseline = [...(await loadBaseline(env.SITES_KV, siteId))].sort();
  // 监控以来发现的新页 → 置顶（按发现时间倒序），其余按路径字母序
  const firstSeen = new Map<string, string>();
  for (const h of await loadHistory(env.SITES_KV)) {
    if (h.site_id === siteId && !firstSeen.has(h.url)) firstSeen.set(h.url, h.first_seen);
  }
  let lastmods: Record<string, string> = {};
  const lastmodRaw = (await env.SITES_KV?.get(`lastmod:${siteId}`)) ?? null;
  try {
    lastmods = JSON.parse(lastmodRaw || "{}");
  } catch {
    lastmods = {};
  }
  const mapped = baseline.map((url) => {
    const { path, keyword } = keywordFromUrl(url);
    const fs = firstSeen.get(url) || "";
    const lastmod = lastmods[url] || "";
    const ts = Date.parse(lastmod);
    return {
      url, path, keyword, site_id: site.id, site_name: site.name,
      first_seen: fs, is_new: Boolean(fs), lastmod, _ts: Number.isNaN(ts) ? 0 : ts,
    };
  });
  // 排序：监控期间新发现的页 → sitemap lastmod 倒序 → 无 lastmod 的按路径
  mapped.sort((a, b) => {
    if (a.is_new !== b.is_new) return a.is_new ? -1 : 1;
    if (a.is_new && a.first_seen !== b.first_seen) return a.first_seen < b.first_seen ? 1 : -1;
    return b._ts - a._ts;
  });
  const withLastmod = mapped.filter((x) => x._ts > 0).length;
  const filtered = q
    ? mapped.filter((x) => `${x.keyword} ${x.path} ${x.url}`.toLowerCase().includes(q))
    : mapped;
  return {
    ok: true,
    site_id: site.id,
    site_name: site.name,
    home_url: site.home_url,
    primary_locale_only: Boolean(site.primary_locale_only),
    total: filtered.length,
    offset,
    limit,
    items: filtered.slice(offset, offset + limit).map(({ _ts, ...rest }) => rest),
    with_lastmod: withLastmod,
    note:
      (site.primary_locale_only ? "已过滤多语言镜像，只显示主站英文页 · " : "") +
      (withLastmod
        ? `按 sitemap 更新时间倒序（${withLastmod} 页有时间）`
        : lastmodRaw === null
          ? "还没拿到该站更新时间（下次扫描成功后按更新时间排序）"
          : "该站 sitemap 不提供更新时间，只能把监控期间新发现的页置顶"),
  };
}
