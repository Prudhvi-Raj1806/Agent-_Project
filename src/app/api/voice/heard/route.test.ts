import { beforeEach, describe, expect, it, vi } from "vitest";

const handleHeard = vi.hoisted(() => vi.fn());
vi.mock("@/server/voice/heard", () => ({ handleHeard }));

import { POST } from "./route";

const HOST = "127.0.0.1:3000";
const post = (body: unknown, headers: Record<string, string> = { "x-access-via": "local" }) =>
  POST(
    new Request(`http://${HOST}/api/voice/heard`, {
      method: "POST",
      headers: { "Content-Type": "application/json", host: HOST, ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

describe("POST /api/voice/heard", () => {
  beforeEach(() => {
    handleHeard.mockReset();
    handleHeard.mockResolvedValue("reply");
  });

  it("refuses a request the proxy did not stamp", async () => {
    expect((await post({ text: "what time is it" }, {})).status).toBe(403);
    expect(handleHeard).not.toHaveBeenCalled();
  });

  it("refuses the phone", async () => {
    expect((await post({ text: "what time is it" }, { "x-access-via": "tailscale" })).status).toBe(403);
    expect(handleHeard).not.toHaveBeenCalled();
  });

  it("refuses a page from another site, even on this PC", async () => {
    const res = await post({ text: "what time is it" }, { "x-access-via": "local", origin: "http://evil.test" });
    expect(res.status).toBe(403);
    expect(handleHeard).not.toHaveBeenCalled();
  });

  it.each([
    ["empty text", { text: "   " }],
    ["missing text", {}],
    ["text that is not text", { text: 7 }],
    ["2,001 characters", { text: "a".repeat(2001) }],
    ["a list", ["what time is it"]],
    ["invalid JSON", "{not json"],
  ])("answers 400 for %s", async (_name, body) => {
    expect((await post(body)).status).toBe(400);
    expect(handleHeard).not.toHaveBeenCalled();
  });

  it("runs the trimmed request and returns its outcome", async () => {
    const res = await post({ text: "  what time is it  " });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ outcome: "reply" });
    expect(handleHeard).toHaveBeenCalledWith("what time is it");
  });

  it("accepts exactly 2,000 characters", async () => {
    expect((await post({ text: "a".repeat(2000) })).status).toBe(200);
  });

  it("reports busy as an outcome, not a failure", async () => {
    handleHeard.mockResolvedValue("busy");
    const res = await post({ text: "what time is it" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ outcome: "busy" });
  });
});
