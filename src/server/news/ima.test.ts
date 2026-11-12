import { describe, expect, it } from "vitest";
import { toNewsItems } from "./ima";

const base = {
  id: "abc",
  title: "A title",
  url: "https://example.com/a",
  imageUrl: null,
  text: "Body text",
  source: "WIRED",
  category: "AI",
  importanceScore: null,
  pubDate: "Thu, 12 Nov 2026 20:35:11 +0000",
  summary: null,
  clickCount: 0,
};

describe("toNewsItems", () => {
  it("maps a backend item onto NewsItem", () => {
    expect(toNewsItems([base], 10)).toEqual([
      {
        id: "abc",
        title: "A title",
        summary: "Body text",
        source: "WIRED",
        category: "AI/ML",
        publishedAt: "2026-11-12T20:35:11.000Z",
        url: "https://example.com/a",
      },
    ]);
  });

  it("prefers the backend's summary over the raw text and caps its length", () => {
    const [item] = toNewsItems([{ ...base, summary: "Short summary.", text: "x".repeat(5000) }], 10);
    expect(item.summary).toBe("Short summary.");
    const [long] = toNewsItems([{ ...base, text: "y".repeat(5000) }], 10);
    expect(long.summary).toHaveLength(240);
  });

  it("decodes HTML entities and collapses whitespace", () => {
    const [item] = toNewsItems([{ ...base, title: "Tom &amp; Jerry&#8217;s &#x41;I", text: "a\n\n  b&nbsp;c" }], 10);
    expect(item.title).toBe("Tom & Jerry’s AI");
    expect(item.summary).toBe("a b c");
  });

  it("maps categories and falls back to General", () => {
    const cats = ["DevTools", "Hardware", "Policy", "Security", "Startups/Funding", "General", null, "Nonsense"];
    const items = toNewsItems(
      cats.map((category, i) => ({ ...base, id: `id-${i}`, category })),
      20
    );
    expect(items.map((i) => i.category)).toEqual([
      "Developer Tools",
      "Hardware",
      "Policy",
      "Security",
      "Startups",
      "General",
      "General",
      "General",
    ]);
  });

  it("tidies noisy source names", () => {
    const sources = ["Ars Technica - All content", "Archive: 2026 - GitHub Changelog", "Stratechery by Ben Thompson"];
    const items = toNewsItems(
      sources.map((source, i) => ({ ...base, id: `id-${i}`, source })),
      20
    );
    expect(items.map((i) => i.source)).toEqual(["Ars Technica", "GitHub Changelog", "Stratechery"]);
  });

  it("drops a url that is not http(s)", () => {
    const [item] = toNewsItems([{ ...base, url: "javascript:alert(1)" }], 10);
    expect(item.url).toBeUndefined();
  });

  it("skips malformed and duplicate items, and applies the limit", () => {
    const raw = [
      base,
      { ...base }, // duplicate id
      { ...base, id: "no-title", title: "" },
      { ...base, id: "bad-date", pubDate: "not a date" },
      null,
      "junk",
      { ...base, id: "second" },
      { ...base, id: "third" },
    ];
    expect(toNewsItems(raw, 2).map((i) => i.id)).toEqual(["abc", "second"]);
  });

  it("returns nothing for a non-array payload", () => {
    expect(toNewsItems({ error: "nope" }, 10)).toEqual([]);
  });
});
