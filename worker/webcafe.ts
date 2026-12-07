export type WebCafeItem = {
  keyword: string;
  slug: string;
  kind: string;
  kind_label: string;
  category: string;
  verdict: string;
  verdict_reasons: string[];
  verdict_suggestion: string;
  heat_ratio: number | null;
  growth_pct: number | null;
  trend_now: string;
  appear_date: string;
  burst_date: string;
  page_count: number;
  targeted_count: number;
  spark: number[];
  what: string;
  want: string;
  how: string;
  page_url: string;
  detail_api_url: string;
};

export interface WebCafeEnv {
  WEBCAFE_TOKEN?: string;
}

const API_BASE = "https://seo.web.cafe/api/v1";
const SOURCE_URL = "https://new.web.cafe/keywords";
const DOCS_URL = "https://seo.web.cafe/api/#keyword-data-service";

const TAB_LABELS: Record<string, string> = {
  new: "新词",
  resurgence: "二次爆火",
  evergreen: "长期大词",
  game: "游戏",
  all: "全部",
  skip: "不值得做",
};

function normalizeItem(raw: Record<string, unknown>): WebCafeItem {
  const brief = (raw.brief as Record<string, unknown>) || {};
  const kind = String(raw.kind || "");
  const slug = String(raw.slug || "");
  return {
    keyword: String(raw.keyword || ""),
    slug,
    kind,
    kind_label: TAB_LABELS[kind] || kind || "—",
    category: String(raw.category || ""),
    verdict: String(raw.verdict || ""),
    verdict_reasons: Array.isArray(raw.verdict_reasons)
      ? (raw.verdict_reasons as string[])
      : [],
    verdict_suggestion: String(raw.verdict_suggestion || ""),
    heat_ratio: typeof raw.heat_ratio === "number" ? raw.heat_ratio : null,
    growth_pct: typeof raw.growth_pct === "number" ? raw.growth_pct : null,
    trend_now: String(raw.trend_now || ""),
    appear_date: String(raw.appear_date || ""),
    burst_date: String(raw.burst_date || ""),
    page_count: Number(raw.page_count || 0),
    targeted_count: Number(raw.targeted_count || 0),
    spark: Array.isArray(raw.spark) ? (raw.spark as number[]) : [],
    what: String(brief.what || ""),
    want: String(brief.want || ""),
    how: String(brief.how || ""),
    page_url: String(raw.page_url || (slug ? `${SOURCE_URL}/${slug}` : SOURCE_URL)),
    detail_api_url: String(raw.detail_api_url || ""),
  };
}

async function apiGet(
  env: WebCafeEnv,
  path: string,
  params: Record<string, string | number> = {}
): Promise<Record<string, unknown>> {
  const tok = (env.WEBCAFE_TOKEN || "").trim();
  if (!tok) {
    throw new Error("缺少 WEBCAFE_TOKEN。请在 Worker secrets 配置后重试。");
  }
  const url = new URL(`${API_BASE}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  const res = await fetch(url.toString(), {
    headers: {
      Authorization: `Bearer ${tok}`,
      Accept: "application/json",
      "User-Agent": "NewWordMonitorRadar/0.1 (+worker-webcafe)",
    },
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const meta = (data.meta as Record<string, unknown>) || {};
  if (!res.ok || data.ok === false) {
    throw new Error(String(meta.message || data.error || data.message || `HTTP ${res.status}`));
  }
  return data;
}

export async function scanWebCafeLive(
  env: WebCafeEnv,
  opts: { tab?: string; q?: string; maxPages?: number } = {}
): Promise<Record<string, unknown>> {
  const tab = opts.tab || "new";
  const q = opts.q || "";
  const maxPages = opts.maxPages ?? 5;
  const items: WebCafeItem[] = [];
  let total = 0;
  let pagesFetched = 0;
  let hasMore = false;

  for (let page = 1; page <= maxPages; page++) {
    const payload = await apiGet(env, "/keywords", { tab, q, page });
    const data = (payload.data as Record<string, unknown>) || {};
    const batch = Array.isArray(data.items) ? (data.items as Record<string, unknown>[]) : [];
    total = Number(data.total || total);
    pagesFetched = page;
    hasMore = Boolean(data.has_more);
    for (const row of batch) items.push(normalizeItem(row));
    if (!batch.length || !hasMore) break;
  }

  let latestBatch: Record<string, unknown> | null = null;
  try {
    const batchesPayload = await apiGet(env, "/keywords/batches", { page: 1 });
    const bdata = (batchesPayload.data as Record<string, unknown>) || {};
    const list = (bdata.items || bdata.batches) as unknown;
    if (Array.isArray(list) && list[0] && typeof list[0] === "object") {
      const b0 = list[0] as Record<string, unknown>;
      latestBatch = {
        id: b0.id,
        completed_at: b0.completed_at || b0.finished_at,
        count: b0.count || b0.keyword_count,
      };
    }
  } catch {
    latestBatch = null;
  }

  const worth = items.filter((x) => x.verdict === "worth").length;
  return {
    scanned_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    source: "webcafe",
    source_url: SOURCE_URL,
    docs_url: DOCS_URL,
    api_base: API_BASE,
    tab,
    tab_label: TAB_LABELS[tab] || tab,
    query: q,
    count: items.length,
    total_available: total,
    pages_fetched: pagesFetched,
    has_more: hasMore,
    worth_count: worth,
    latest_batch: latestBatch,
    items,
    note: `Web.Cafe ${TAB_LABELS[tab] || tab} · API 拉取 ${items.length} 条（库内匹配约 ${total || "—"}）`,
    ok: true,
  };
}
