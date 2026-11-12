import { beforeEach, describe, expect, it, vi } from "vitest";

const wakeConfig = vi.hoisted(() => vi.fn());
vi.mock("@/server/voice/wake", () => ({ wakeConfig }));

import { GET } from "./route";

const get = (via: string | null) =>
  GET(new Request("http://127.0.0.1:3000/api/voice/wake-config", { headers: via ? { "x-access-via": via } : {} }));

describe("GET /api/voice/wake-config", () => {
  beforeEach(() => {
    wakeConfig.mockReset();
    wakeConfig.mockReturnValue({ enabled: true, muted: false, phrases: ["hey veda"] });
  });

  it("refuses a request the proxy did not stamp", async () => {
    expect((await get(null)).status).toBe(403);
    expect(wakeConfig).not.toHaveBeenCalled();
  });

  it("refuses the phone", async () => {
    expect((await get("tailscale")).status).toBe(403);
    expect(wakeConfig).not.toHaveBeenCalled();
  });

  it("gives the PC the current wake config", async () => {
    const res = await get("local");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ enabled: true, muted: false, phrases: ["hey veda"] });
  });
});
