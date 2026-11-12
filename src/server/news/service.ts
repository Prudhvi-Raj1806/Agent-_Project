import Parser from "rss-parser";
import { logger } from "@/server/logging/logger";
import type { NewsCategory, NewsItem } from "@/lib/data/types";
import { fetchImaFeed, imaBaseUrl } from "./ima";

/**
 * Tech news for IMA. The source is the IMA backend (see ./ima); the public
 * RSS feeds below are the fallback for when it is unreachable or still waking
 * up — it is hosted on Render, where a sleeping service can take most of a
 * minute to answer. Cached in-memory with a TTL so page loads don't re-fetch
 * every time. An RSS feed that's down is skipped, not fatal.
 */

const parser = new Parser({ timeout: 5000 });

interface FeedConfig {
  url: string;
  source: string;
  category: NewsCategory;
  take: number;
}

const FEEDS: FeedConfig[] = [
  {
    url: "https://techcrunch.com/category/artificial-intelligence/feed/",
    source: "TechCrunch",
    category: "AI/ML",
    take: 4,
  },
  {
    url: "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml",
    source: "The Verge",
    category: "AI/ML",
    take: 3,
  },
  {
    url: "https://hnrss.org/newest?q=AI+OR+LLM+OR+%22machine+learning%22",
    source: "Hacker News",
    category: "Developer Tools",
    take: 3,
  },
  {
    url: "http://export.arxiv.org/rss/cs.AI",
    source: "ArXiv",
    category: "Research",
    take: 3,
  },
];

const CACHE_TTL_MS = 20 * 60_000;
/** How long a fallback result is kept before the IMA backend is tried again. */
const FALLBACK_TTL_MS = 60_000;
/** The backend sends its whole archive; this is how much of it the app keeps. */
const IMA_MAX_ITEMS = 60;
/** A warm backend answers in about 4s. Past this, show the fallback instead. */
const IMA_TIMEOUT_MS = 12_000;

let cache: { value: NewsItem[]; expiresAt: number } | null = null;
let inFlight: Promise<NewsItem[]> | null = null;

async function fetchFeed(config: FeedConfig): Promise<NewsItem[]> {
  try {
    const feed = await parser.parseURL(config.url);
    return feed.items.slice(0, config.take).map((item, i) => ({
      id: `${config.source.toLowerCase().replace(/\s+/g, "-")}-${i}`,
      title: (item.title ?? "Untitled").trim(),
      summary: (item.contentSnippet ?? "").trim().slice(0, 240),
      source: config.source,
      category: config.category,
      publishedAt: item.isoDate ?? new Date().toISOString(),
      url: item.link,
    }));
  } catch (err) {
    logger.warn("news.feed.failed", { source: config.source, error: String(err) });
    return [];
  }
}

async function fetchRssNews(): Promise<NewsItem[]> {
  const results = await Promise.all(FEEDS.map(fetchFeed));
  return results.flat().sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
}

async function loadNews(): Promise<{ value: NewsItem[]; ttlMs: number }> {
  const baseUrl = imaBaseUrl();
  if (!baseUrl) return { value: await fetchRssNews(), ttlMs: CACHE_TTL_MS };

  try {
    const value = await fetchImaFeed(baseUrl, IMA_MAX_ITEMS, IMA_TIMEOUT_MS);
    if (value.length > 0) return { value, ttlMs: CACHE_TTL_MS };
    logger.warn("news.ima.empty", { baseUrl });
  } catch (err) {
    logger.warn("news.ima.failed", { baseUrl, error: String(err) });
  }
  // The failed request has already started waking a sleeping backend, so the
  // short TTL means the next page load usually gets the real feed.
  return { value: await fetchRssNews(), ttlMs: FALLBACK_TTL_MS };
}

export async function getNews(): Promise<NewsItem[]> {
  if (cache && Date.now() < cache.expiresAt) return cache.value;
  // The home page and the world-state snapshot ask at the same moment; the
  // feed is a 9 MB download, so they share one request.
  inFlight ??= loadNews()
    .then(({ value, ttlMs }) => {
      cache = { value, expiresAt: Date.now() + ttlMs };
      return value;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}
