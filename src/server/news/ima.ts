import type { NewsCategory, NewsItem } from "@/lib/data/types";

/**
 * The IMA backend — the owner's own news aggregator. `GET /api/feed` returns
 * its whole archive as one JSON array, newest first (about 10,000 items and
 * 9 MB when this was written, with no paging), so the list is cut down here.
 */

const DEFAULT_BASE_URL = "https://ima-9ay9.onrender.com";
const SUMMARY_MAX = 240;

/** `null` when the backend is switched off with `IMA_BACKEND_URL=off`. */
export function imaBaseUrl(): string | null {
  const raw = process.env.IMA_BACKEND_URL?.trim();
  if (!raw) return DEFAULT_BASE_URL;
  if (raw.toLowerCase() === "off") return null;
  return raw.replace(/\/+$/, "");
}

const CATEGORIES: Record<string, NewsCategory> = {
  AI: "AI/ML",
  DevTools: "Developer Tools",
  Hardware: "Hardware",
  Policy: "Policy",
  Security: "Security",
  "Startups/Funding": "Startups",
  General: "General",
};

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body: string) => {
    if (body[0] !== "#") return NAMED_ENTITIES[body.toLowerCase()] ?? match;
    const code = body[1].toLowerCase() === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

function clean(value: unknown): string {
  return typeof value === "string" ? decodeEntities(value).replace(/\s+/g, " ").trim() : "";
}

/** "Ars Technica - All content" and "Archive: 2026 - GitHub Changelog" are feed titles, not names. */
function tidySource(source: string): string {
  return source
    .replace(/^Archive:\s*\d{4}\s*-\s*/i, "")
    .replace(/\s+-\s+All content$/i, "")
    .replace(/\s+by\s+.+$/i, "");
}

function httpUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

/** Maps the backend's payload onto `NewsItem`s, skipping anything malformed. */
export function toNewsItems(raw: unknown, limit: number): NewsItem[] {
  if (!Array.isArray(raw)) return [];
  const items: NewsItem[] = [];
  const seen = new Set<string>();

  for (const entry of raw) {
    if (items.length >= limit) break;
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;

    const id = typeof record.id === "string" ? record.id : "";
    const title = clean(record.title);
    const published = Date.parse(typeof record.pubDate === "string" ? record.pubDate : "");
    if (!id || !title || Number.isNaN(published) || seen.has(id)) continue;
    seen.add(id);

    items.push({
      id,
      title,
      summary: (clean(record.summary) || clean(record.text)).slice(0, SUMMARY_MAX),
      source: tidySource(clean(record.source)) || "IMA",
      category: CATEGORIES[typeof record.category === "string" ? record.category : ""] ?? "General",
      publishedAt: new Date(published).toISOString(),
      url: httpUrl(record.url),
    });
  }
  return items;
}

/** Throws when the backend is unreachable, slow, or answers with an error. */
export async function fetchImaFeed(baseUrl: string, limit: number, timeoutMs: number): Promise<NewsItem[]> {
  const res = await fetch(`${baseUrl}/api/feed`, {
    cache: "no-store",
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`IMA backend answered ${res.status}`);
  return toNewsItems(await res.json(), limit);
}
