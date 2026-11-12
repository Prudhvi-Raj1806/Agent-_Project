import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ parseURL: vi.fn() }));

vi.mock("rss-parser", () => ({
  default: class {
    parseURL = mocks.parseURL;
  },
}));
vi.mock("@/server/logging/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

const imaItem = {
  id: "ima-1",
  title: "From IMA",
  url: "https://example.com/ima",
  text: "Body",
  source: "WIRED",
  category: "AI",
  pubDate: "2026-11-12T20:00:00.000Z",
  summary: null,
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("getNews", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("IMA_BACKEND_URL", "https://ima.test");
    fetchMock.mockReset();
    mocks.parseURL.mockReset();
    mocks.parseURL.mockResolvedValue({
      items: [{ title: "From RSS", contentSnippet: "s", isoDate: "2026-11-12T19:00:00.000Z", link: "https://r.test" }],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("reads the IMA backend and leaves the RSS feeds alone", async () => {
    fetchMock.mockResolvedValue(jsonResponse([imaItem]));
    const { getNews } = await import("./service");

    const items = await getNews();

    expect(fetchMock).toHaveBeenCalledWith("https://ima.test/api/feed", expect.anything());
    expect(items.map((i) => i.title)).toEqual(["From IMA"]);
    expect(mocks.parseURL).not.toHaveBeenCalled();
  });

  it("caches the result and shares one request between concurrent callers", async () => {
    fetchMock.mockImplementation(async () => jsonResponse([imaItem]));
    const { getNews } = await import("./service");

    await Promise.all([getNews(), getNews()]);
    await getNews();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("falls back to the RSS feeds when the backend fails, and retries it soon after", async () => {
    fetchMock.mockRejectedValueOnce(new Error("timeout"));
    fetchMock.mockImplementation(async () => jsonResponse([imaItem]));
    const { getNews } = await import("./service");

    const first = await getNews();
    expect(first.length).toBeGreaterThan(0);
    expect(first.every((i) => i.title === "From RSS")).toBe(true);

    vi.advanceTimersByTime(61_000);
    const second = await getNews();
    expect(second.map((i) => i.title)).toEqual(["From IMA"]);
  });

  it("falls back when the backend answers with an empty feed", async () => {
    fetchMock.mockResolvedValue(jsonResponse([]));
    const { getNews } = await import("./service");

    expect((await getNews()).every((i) => i.title === "From RSS")).toBe(true);
  });

  it("uses only the RSS feeds when the backend is switched off", async () => {
    vi.stubEnv("IMA_BACKEND_URL", "off");
    const { getNews } = await import("./service");

    await getNews();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.parseURL).toHaveBeenCalled();
  });
});
