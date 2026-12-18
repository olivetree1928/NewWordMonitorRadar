/**
 * 从监控站点的 sitemap 基线里自动发现「模型落地页」，
 * 与已知模型基线对比，找出还没收录的模型词（如 seedance-2-6 → Seedance 2.6）。
 */
import { DEFAULT_SITES, loadBaseline, type SitesEnv } from "./sites";

export type DiscoveredModel = {
  name: string;
  key: string;
  first_seen: string;
  is_new: boolean;
  sites: string[];
  urls: { site: string; url: string }[];
};

type SeenRecord = {
  name: string;
  first_seen: string;
  /** 首次全量播种时收录的，不算「新」 */
  seeded?: boolean;
  sites: string[];
  urls: { site: string; url: string }[];
};

type ModelsLatest = {
  scanned_at: string;
  total: number;
  new_count: number;
  candidates: DiscoveredModel[];
};

const NEW_WINDOW_MS = 3 * 24 * 3600 * 1000;

/** 单 token 品牌 */
const BRANDS: Record<string, string> = {
  seedance: "Seedance",
  seedream: "Seedream",
  kling: "Kling",
  veo: "Veo",
  sora: "Sora",
  flux: "FLUX",
  wan: "Wan",
  happywan: "HappyWan",
  pixverse: "PixVerse",
  hailuo: "Hailuo",
  minimax: "MiniMax",
  vidu: "Vidu",
  runway: "Runway",
  pika: "Pika",
  luma: "Luma",
  hunyuan: "Hunyuan",
  midjourney: "Midjourney",
  ideogram: "Ideogram",
  imagen: "Imagen",
  genie: "Genie",
  muse: "Muse",
  magi: "MAGI",
  ltx: "LTX",
  recraft: "Recraft",
  firefly: "Firefly",
  hidream: "HiDream",
  qwen: "Qwen",
  omnihuman: "OmniHuman",
};

/** 双 token 品牌 */
const BRANDS2: Record<string, string> = {
  "nano-banana": "Nano Banana",
  "gpt-image": "GPT Image",
  "gemini-omni": "Gemini Omni",
  "grok-imagine": "Grok Imagine",
  "dream-machine": "Dream Machine",
  "muse-video": "Muse Video",
};

const SUFFIX_WORDS: Record<string, string> = {
  flash: "Flash",
  pro: "Pro",
  max: "Max",
  lite: "Lite",
  turbo: "Turbo",
  ultra: "Ultra",
  prime: "Prime",
  mini: "Mini",
  preview: "Preview",
  video: "Video",
  image: "Image",
  edit: "Edit",
  klein: "Klein",
  flex: "Flex",
  fast: "Fast",
  quality: "Quality",
  flare: "Flare",
  sunburst: "Sunburst",
  draft: "Draft",
};

export function normKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** 从 URL 最后一段提取模型名；没有版本号的返回 null */
export function modelFromUrl(url: string): string | null {
  let slug = "";
  try {
    const u = new URL(url);
    slug = (u.pathname.replace(/\/$/, "").split("/").pop() || "").toLowerCase();
  } catch {
    return null;
  }
  return modelFromSlug(slug.replace(/\.(html?|php)$/i, ""));
}

/** slug（seedance-2-6-flash）→ 规范模型名（Seedance 2.6 Flash） */
export function modelFromSlug(rawSlug: string): string | null {
  const slug = rawSlug.toLowerCase().replace(/_/g, "-");
  if (!slug || slug.length > 60) return null;
  const tokens = slug.split("-").filter(Boolean);
  if (tokens.length < 2) return null;

  let brand = "";
  let i = 0;
  const two = `${tokens[0]}-${tokens[1]}`;
  if (BRANDS2[two]) {
    brand = BRANDS2[two];
    i = 2;
  } else if (BRANDS[tokens[0]]) {
    brand = BRANDS[tokens[0]];
    i = 1;
  } else {
    return null;
  }

  const parts: string[] = [];
  let hasDigit = false;
  let pendingNum = "";
  const flush = () => {
    if (pendingNum) {
      parts.push(pendingNum);
      pendingNum = "";
    }
  };
  for (; i < tokens.length; i++) {
    const t = tokens[i];
    if (/^\d+$/.test(t)) {
      hasDigit = true;
      // 连续纯数字 2-6 -> 2.6；但只合并 1 位小数部分，避免把年份拼进来
      if (pendingNum && /^V?\d+$/.test(pendingNum) && t.length <= 2) {
        pendingNum = `${pendingNum}.${t}`;
      } else {
        flush();
        pendingNum = t;
      }
    } else if (/^\d+(\.\d+)+$/.test(t)) {
      hasDigit = true;
      flush();
      pendingNum = t;
    } else if (/^v\d+$/.test(t)) {
      // v4 后面若跟 -1 会合并成 V4.1
      hasDigit = true;
      flush();
      pendingNum = t.toUpperCase();
    } else if (/^v\d+\.\d+$/.test(t) || /^[a-z]\d+(\.\d+)?$/.test(t)) {
      hasDigit = true;
      flush();
      parts.push(t.toUpperCase());
    } else if (SUFFIX_WORDS[t]) {
      flush();
      parts.push(SUFFIX_WORDS[t]);
    } else {
      break;
    }
  }
  flush();
  if (!hasDigit) return null;
  const name = `${brand} ${parts.join(" ")}`.trim();
  return name.length > 48 ? null : name;
}

/** 从推文/任意文本里抽取模型名（需带版本号） */
export function extractModelsFromText(text: string): string[] {
  const brandWords = [
    ...Object.keys(BRANDS2).map((k) => k.replace("-", "[\\s-]?")),
    ...Object.keys(BRANDS),
  ].sort((a, b) => b.length - a.length);
  const suffixAlt = Object.keys(SUFFIX_WORDS).join("|");
  const ver = `v?\\d+(?:\\.\\d+)?|[a-z]\\d+|${suffixAlt}`;
  const re = new RegExp(`(?<![a-z0-9])(${brandWords.join("|")})((?:[\\s-]+(?:${ver}))*)(?![a-z0-9])`, "gi");
  const out = new Set<string>();
  const cleaned = text.replace(/https?:\/\/\S+/g, " ").replace(/[@#]\w+/g, " ");
  for (const m of cleaned.matchAll(re)) {
    const slug = `${m[1]}${m[2]}`
      .toLowerCase()
      .replace(/[\s]+/g, "-")
      .replace(/(\d)\.(\d)/g, "$1-$2");
    const name = modelFromSlug(slug);
    if (name) out.add(name);
  }
  return [...out];
}

export async function loadKnownKeys(
  assets: { fetch(req: Request): Promise<Response> },
  origin: string
): Promise<Set<string>> {
  const keys = new Set<string>();
  try {
    const res = await assets.fetch(new Request(new URL("/data/reports/latest.json", origin)));
    if (!res.ok) return keys;
    const data = (await res.json()) as {
      baseline_snapshot?: { name?: string; aliases?: string[] }[];
      new_terms?: { name?: string }[];
    };
    for (const b of data.baseline_snapshot || []) {
      if (b.name) keys.add(normKey(b.name));
      for (const a of b.aliases || []) keys.add(normKey(a));
    }
    for (const t of data.new_terms || []) {
      if (t.name) keys.add(normKey(t.name));
    }
  } catch {
    /* ignore */
  }
  return keys;
}

export async function loadModelsLatest(env: SitesEnv): Promise<ModelsLatest | null> {
  if (!env.SITES_KV) return null;
  const raw = await env.SITES_KV.get("models:latest");
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ModelsLatest;
  } catch {
    return null;
  }
}

export async function scanModelsFromBaselines(
  env: SitesEnv & { ASSETS: { fetch(req: Request): Promise<Response> } },
  origin: string,
  opts: { notify?: boolean } = {}
): Promise<ModelsLatest> {
  const kv = env.SITES_KV;
  const known = await loadKnownKeys(env.ASSETS, origin);
  const found = new Map<string, { name: string; sites: Set<string>; urls: { site: string; url: string }[] }>();

  for (const site of DEFAULT_SITES) {
    if (site.enabled === false) continue;
    const urls = await loadBaseline(kv, site.id);
    for (const url of urls) {
      const name = modelFromUrl(url);
      if (!name) continue;
      const key = normKey(name);
      // “Seedance 2.5 Video” 这类仅多了 Video/Image 后缀的，视为已知
      if (known.has(key) || known.has(key.replace(/(video|image)$/, ""))) continue;
      let rec = found.get(key);
      if (!rec) {
        rec = { name, sites: new Set(), urls: [] };
        found.set(key, rec);
      }
      rec.sites.add(site.name);
      if (rec.urls.length < 6) rec.urls.push({ site: site.name, url });
    }
  }

  const seenRaw = kv ? await kv.get("models:seen") : null;
  let seen: Record<string, SeenRecord> = {};
  if (seenRaw) {
    try {
      seen = JSON.parse(seenRaw) as Record<string, SeenRecord>;
    } catch {
      seen = {};
    }
  }
  const firstRun = Object.keys(seen).length === 0;
  const now = new Date();
  const nowIso = now.toISOString().replace(/\.\d{3}Z$/, "Z");

  for (const [key, rec] of found) {
    if (!seen[key]) {
      seen[key] = {
        name: rec.name,
        first_seen: nowIso,
        seeded: firstRun,
        sites: [...rec.sites],
        urls: rec.urls,
      };
    } else {
      seen[key].sites = [...new Set([...seen[key].sites, ...rec.sites])];
      seen[key].urls = rec.urls;
    }
  }

  const candidates: DiscoveredModel[] = [];
  for (const [key, rec] of found) {
    const s = seen[key];
    const isNew = !s.seeded && now.getTime() - Date.parse(s.first_seen) < NEW_WINDOW_MS;
    const item: DiscoveredModel = {
      name: s.name,
      key,
      first_seen: s.first_seen,
      is_new: isNew,
      sites: [...rec.sites],
      urls: rec.urls,
    };
    candidates.push(item);
  }
  // 本轮刚首次发现的
  const justFound = candidates.filter((c) => seen[c.key].first_seen === nowIso && !seen[c.key].seeded);

  candidates.sort((a, b) => {
    if (a.is_new !== b.is_new) return a.is_new ? -1 : 1;
    return b.name.localeCompare(a.name, "en", { numeric: true });
  });

  const result: ModelsLatest = {
    scanned_at: nowIso,
    total: candidates.length,
    new_count: candidates.filter((c) => c.is_new).length,
    candidates,
  };

  if (kv) {
    await kv.put("models:seen", JSON.stringify(seen));
    await kv.put("models:latest", JSON.stringify(result));
  }

  const hook = (env.NOTIFY_WEBHOOK || "").trim();
  if (opts.notify && hook && justFound.length) {
    const text =
      `🧠 站点发现 ${justFound.length} 个新模型词\n` +
      justFound.map((c) => `• ${c.name}  ${c.urls[0]?.url || ""}`).join("\n");
    try {
      await fetch(hook, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text, msg_type: "text", content: { text }, items: justFound }),
      });
    } catch (err) {
      console.error("models notify failed", err);
    }
  }
  return result;
}
