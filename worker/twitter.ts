/**
 * 推特监控：模型厂商新品发布 / AI 博主 / 视频生成需求讨论。
 * 数据源（任选其一，按顺序优先）：
 *   1) TWITTERAPI_IO_KEY  → twitterapi.io 第三方接口
 *   2) X_BEARER_TOKEN     → X 官方 API v2 recent search
 * 都没配置时页面显示「待配置」，不会报错。
 */
import { extractModelsFromText, loadKnownKeys, normKey } from "./models";

export type TwitterEnv = {
  ASSETS: { fetch(req: Request): Promise<Response> };
  SITES_KV?: KVNamespace;
  TWITTERAPI_IO_KEY?: string;
  X_BEARER_TOKEN?: string;
  NOTIFY_WEBHOOK?: string;
};

export type GroupId = "vendors" | "bloggers" | "demand";

export type Tweet = {
  id: string;
  url: string;
  text: string;
  created_at: string;
  handle: string;
  name: string;
  likes: number;
  retweets: number;
  replies: number;
  views: number;
  group: GroupId;
  query?: string;
  models: string[];
  new_models: string[];
};

export type TermRecord = {
  name: string;
  first_seen: string;
  tweet_url: string;
  handle: string;
  text: string;
  group: GroupId;
  /** 该分组首次扫描时收录的存量词，不算新 */
  seeded?: boolean;
  is_new?: boolean;
};

type GroupState = { scanned_at: string; tweets: Tweet[]; error?: string };

export type TwitterLatest = {
  provider: string | null;
  configured: boolean;
  scanned_at: string;
  groups: Partial<Record<GroupId, GroupState>>;
  terms: TermRecord[];
  new_terms: number;
};

export const GROUP_META: Record<GroupId, { title: string; desc: string }> = {
  vendors: { title: "厂商新品", desc: "模型厂商官方账号的最新动态与发布" },
  bloggers: { title: "AI 博主", desc: "AI 资讯 / 创作者博主的实测与爆料" },
  demand: { title: "视频需求", desc: "用户在找什么视频生成工具、在讨论哪些模型" },
};

/** 厂商官方账号（handle 不存在时接口返回空，不影响其他） */
export const VENDOR_HANDLES = [
  "OpenAI", "GoogleDeepMind", "Google", "GoogleAIStudio", "xai", "midjourney", "runwayml",
  "Kling_ai", "LumaLabsAI", "pika_labs", "bfl_ml", "BlackForestLabs", "SeedreamAI", "BytePlusGlobal",
  "Alibaba_Wan", "Hailuo_AI", "MiniMax__AI", "PixVerse_", "Vidu_AI", "LTXStudio", "AIatMeta",
  "CapCutOfficial", "StabilityAI", "AdobeFirefly", "fal",
];

export const BLOGGER_HANDLES = [
  "rowancheung", "minchoi", "kimmonismus", "_akhaliq", "LinusEkenstam", "heyBarsee", "Scobleizer",
  "OfficialLoganK", "mattshumer_", "bilawalsidhu", "EHuanglu", "fofrAI", "ai_for_success",
  "TheAIGRID", "venturetwins", "CharaspowerAI", "Gorden_Sun", "op7418", "dotey",
];

const MODEL_WORDS =
  "Seedance OR Kling OR Veo OR Sora OR Wan OR Hailuo OR PixVerse OR Vidu OR Runway OR Luma OR Pika OR HappyWan OR Seedream OR FLUX OR Midjourney OR Genie";

/** 需求 / 讨论类搜索 */
export const DEMAND_QUERIES = [
  `(${MODEL_WORDS}) (launched OR released OR "now available" OR "just dropped" OR "new model")`,
  `("AI video" OR "video generator" OR "text to video" OR "image to video") ("looking for" OR "any tool" OR "any recommendations" OR "need a tool" OR "which one" OR "wish there was")`,
  `("video model" OR "video generation") (new OR launch OR release OR "API") -giveaway`,
  `(Seedance 2.6 OR "Kling 4.5" OR "Muse Video" OR HappyWan OR "PixVerse V7") (review OR tested OR comparison OR vs)`,
];

const KEEP_PER_GROUP = 200;
const KEEP_DAYS = 14;
const NEW_TERM_WINDOW_MS = 3 * 24 * 3600 * 1000;

function nowIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function providerOf(env: TwitterEnv): "twitterapi.io" | "x_api" | null {
  if ((env.TWITTERAPI_IO_KEY || "").trim()) return "twitterapi.io";
  if ((env.X_BEARER_TOKEN || "").trim()) return "x_api";
  return null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getJson(url: string, headers: Record<string, string>): Promise<any> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url, { headers });
    if (res.status === 429) {
      // twitterapi.io 免费档 5 秒 1 次
      await sleep(5500);
      continue;
    }
    if (!res.ok) {
      const body = (await res.text()).slice(0, 200);
      throw new Error(`HTTP ${res.status} ${body}`);
    }
    return res.json();
  }
  throw new Error("rate limited");
}

function toIso(raw: unknown): string {
  const t = Date.parse(String(raw || ""));
  return Number.isNaN(t) ? String(raw || "") : new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z");
}

type RawTweet = Omit<Tweet, "group" | "models" | "new_models" | "query">;

async function searchTweets(
  env: TwitterEnv,
  provider: "twitterapi.io" | "x_api",
  query: string,
  sinceDays: number
): Promise<RawTweet[]> {
  const since = new Date(Date.now() - sinceDays * 24 * 3600 * 1000);
  if (provider === "twitterapi.io") {
    const q = `${query} since:${since.toISOString().slice(0, 10)}`;
    const url = `https://api.twitterapi.io/twitter/tweet/advanced_search?queryType=Latest&query=${encodeURIComponent(q)}`;
    const j = await getJson(url, { "X-API-Key": env.TWITTERAPI_IO_KEY!.trim() });
    const arr: any[] = j.tweets || j.data?.tweets || [];
    return arr.map((t) => ({
      id: String(t.id),
      url: t.url || `https://x.com/${t.author?.userName || "i"}/status/${t.id}`,
      text: String(t.text || ""),
      created_at: toIso(t.createdAt),
      handle: t.author?.userName || "",
      name: t.author?.name || "",
      likes: Number(t.likeCount || 0),
      retweets: Number(t.retweetCount || 0),
      replies: Number(t.replyCount || 0),
      views: Number(t.viewCount || 0),
    }));
  }
  const params = new URLSearchParams({
    query,
    max_results: "50",
    start_time: since.toISOString().replace(/\.\d{3}Z$/, "Z"),
    "tweet.fields": "created_at,public_metrics,author_id",
    expansions: "author_id",
    "user.fields": "username,name",
  });
  const j = await getJson(`https://api.x.com/2/tweets/search/recent?${params}`, {
    Authorization: `Bearer ${env.X_BEARER_TOKEN!.trim()}`,
  });
  const users = new Map<string, { username: string; name: string }>();
  for (const u of j.includes?.users || []) users.set(u.id, u);
  return (j.data || []).map((t: any) => {
    const u = users.get(t.author_id);
    const m = t.public_metrics || {};
    return {
      id: String(t.id),
      url: `https://x.com/${u?.username || "i"}/status/${t.id}`,
      text: String(t.text || ""),
      created_at: toIso(t.created_at),
      handle: u?.username || "",
      name: u?.name || "",
      likes: Number(m.like_count || 0),
      retweets: Number(m.retweet_count || 0),
      replies: Number(m.reply_count || 0),
      views: Number(m.impression_count || 0),
    };
  });
}

function chunk<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

function queriesFor(group: GroupId, provider: "twitterapi.io" | "x_api"): { q: string; days: number }[] {
  if (group === "demand") {
    // 官方 recent search 不支持 min_faves
    const extra = provider === "twitterapi.io" ? " min_faves:3" : "";
    return DEMAND_QUERIES.map((q) => ({ q: `${q} -is:retweet lang:en${extra}`, days: 3 }));
  }
  const handles = group === "vendors" ? VENDOR_HANDLES : BLOGGER_HANDLES;
  return chunk(handles, 4).map((hs) => ({
    q: `(${hs.map((h) => `from:${h}`).join(" OR ")}) -is:retweet`,
    days: group === "vendors" ? 7 : 4,
  }));
}

export async function loadTwitterLatest(env: TwitterEnv): Promise<TwitterLatest> {
  const provider = providerOf(env);
  const empty: TwitterLatest = {
    provider,
    configured: Boolean(provider),
    scanned_at: "",
    groups: {},
    terms: [],
    new_terms: 0,
  };
  if (!env.SITES_KV) return empty;
  const raw = await env.SITES_KV.get("tw:latest");
  if (!raw) return empty;
  try {
    const d = JSON.parse(raw) as TwitterLatest;
    d.provider = provider;
    d.configured = Boolean(provider);
    const now = Date.now();
    for (const t of d.terms || []) t.is_new = !t.seeded && now - Date.parse(t.first_seen) < NEW_TERM_WINDOW_MS;
    d.new_terms = (d.terms || []).filter((t) => t.is_new).length;
    return d;
  } catch {
    return empty;
  }
}

/** 扫描一个或全部分组，合并进 KV */
export async function scanTwitter(
  env: TwitterEnv,
  origin: string,
  opts: { groups?: GroupId[]; notify?: boolean } = {}
): Promise<TwitterLatest> {
  const provider = providerOf(env);
  const prev = await loadTwitterLatest(env);
  if (!provider) return prev;

  const groups = opts.groups?.length ? opts.groups : (["vendors", "bloggers", "demand"] as GroupId[]);
  const known = await loadKnownKeys(env.ASSETS, origin);
  const terms = new Map<string, TermRecord>((prev.terms || []).map((t) => [normKey(t.name), t]));
  const newlyFound: TermRecord[] = [];
  const cutoff = Date.now() - KEEP_DAYS * 24 * 3600 * 1000;

  for (const group of groups) {
    const seeded = !prev.groups[group];
    const merged = new Map<string, Tweet>();
    for (const t of prev.groups[group]?.tweets || []) {
      if (Date.parse(t.created_at) >= cutoff) merged.set(t.id, t);
    }
    let error: string | undefined;
    for (const { q, days } of queriesFor(group, provider)) {
      try {
        const rows = await searchTweets(env, provider, q, days);
        for (const r of rows) {
          const models = extractModelsFromText(r.text);
          const newModels = models.filter((m) => !known.has(normKey(m)));
          merged.set(r.id, { ...r, group, query: group === "demand" ? q.slice(0, 80) : undefined, models, new_models: newModels });
          for (const m of newModels) {
            const key = normKey(m);
            if (!terms.has(key)) {
              const rec: TermRecord = {
                name: m,
                first_seen: nowIso(),
                tweet_url: r.url,
                handle: r.handle,
                text: r.text.slice(0, 200),
                group,
                seeded,
              };
              terms.set(key, rec);
              if (!seeded) newlyFound.push(rec);
            }
          }
        }
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
        console.error("twitter query failed", group, error);
      }
    }
    const tweets = [...merged.values()]
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
      .slice(0, KEEP_PER_GROUP);
    prev.groups[group] = { scanned_at: nowIso(), tweets, error };
  }

  const allTerms = [...terms.values()]
    .sort((a, b) => Date.parse(b.first_seen) - Date.parse(a.first_seen))
    .slice(0, 300);
  const result: TwitterLatest = {
    provider,
    configured: true,
    scanned_at: nowIso(),
    groups: prev.groups,
    terms: allTerms,
    new_terms: 0,
  };
  if (env.SITES_KV) await env.SITES_KV.put("tw:latest", JSON.stringify(result));

  const hook = (env.NOTIFY_WEBHOOK || "").trim();
  if (opts.notify && hook && newlyFound.length) {
    const text =
      `🐦 推特发现 ${newlyFound.length} 个新模型词\n` +
      newlyFound.map((t) => `• ${t.name}  @${t.handle}  ${t.tweet_url}`).join("\n");
    try {
      await fetch(hook, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text, msg_type: "text", content: { text }, items: newlyFound }),
      });
    } catch (err) {
      console.error("twitter notify failed", err);
    }
  }
  return loadTwitterLatest(env);
}
