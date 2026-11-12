import { describe, expect, it, vi } from "vitest";
import { SLOW_NOTICE_MS } from "@/lib/jarvis/brain-run";
import type { BrainResponse } from "@/server/brain";
import type { Mission } from "@/server/missions/types";
import { createHeardRunner, type HeardDeps } from "./heard";

const completed = { id: "m1", status: "COMPLETED", result: { output: "Your inbox is empty." } } as unknown as Mission;
const waiting = {
  id: "m1",
  status: "WAITING_USER",
  pendingToolApproval: { toolCallId: "t1", toolName: "send_email" },
} as unknown as Mission;

const reply = (text: string, choice = "time.read"): BrainResponse => ({ kind: "reply", text, choice, ok: true });

function harness(overrides: Partial<HeardDeps> = {}) {
  const spoken: string[] = [];
  const events: Record<string, unknown>[] = [];
  let clock = 0;
  let slow: (() => void) | null = null;
  const cancelSlow = vi.fn(() => {
    slow = null;
  });
  const deps: HeardDeps = {
    askBrain: vi.fn(async () => reply("It is 2 PM.")),
    mission: {
      createMission: vi.fn(async () => completed),
      getMission: vi.fn(async () => completed),
      sleep: vi.fn(async () => {}),
      now: () => clock,
      intervalMs: 1000,
      timeoutMs: 5000,
    },
    speak: vi.fn(async (text: string) => {
      spoken.push(text);
    }),
    emit: (metadata) => {
      events.push(metadata);
    },
    now: () => clock,
    after: vi.fn((ms: number, fn: () => void) => {
      expect(ms).toBe(SLOW_NOTICE_MS);
      slow = fn;
      return cancelSlow;
    }),
    ...overrides,
  };
  return {
    deps,
    spoken,
    events,
    cancelSlow,
    runner: createHeardRunner(deps),
    advance: (ms: number) => {
      clock += ms;
    },
    fireSlow: () => slow?.(),
  };
}

/** A brain that answers only when the test says so. */
function heldBrain() {
  let release: (value: BrainResponse) => void = () => {};
  const askBrain = vi.fn(() => new Promise<BrainResponse>((resolve) => (release = resolve)));
  return { askBrain, answer: (value: BrainResponse) => release(value) };
}

const brainDown = () =>
  vi.fn(async (): Promise<BrainResponse> => {
    throw new Error("brain down");
  });

describe("heard runner", () => {
  it("speaks the brain's reply", async () => {
    const h = harness();
    expect(await h.runner.handle("what time is it")).toBe("reply");
    expect(h.spoken).toEqual(["It is 2 PM."]);
    expect(h.deps.askBrain).toHaveBeenCalledWith("what time is it", []);
  });

  it("speaks the brain's question when the request was unclear", async () => {
    const line = "I didn't catch what you want. Say it another way?";
    const h = harness({ askBrain: vi.fn(async (): Promise<BrainResponse> => ({ kind: "unclear", text: line })) });
    expect(await h.runner.handle("mumble")).toBe("unclear");
    expect(h.spoken).toEqual([line]);
  });

  it("follows a hand-off to the end and speaks the mission's result", async () => {
    const handoff: BrainResponse = { kind: "handoff", text: "That needs Hermes. Handing it over.", missionId: "m1" };
    const h = harness({ askBrain: vi.fn(async () => handoff) });
    expect(await h.runner.handle("check my inbox")).toBe("mission");
    expect(h.deps.mission.getMission).toHaveBeenCalledWith("m1");
    expect(h.deps.mission.createMission).not.toHaveBeenCalled();
    expect(h.spoken).toEqual(["That needs Hermes. Handing it over.", "Your inbox is empty."]);
  });

  it("says nothing before the mission result when the hand-off has no line", async () => {
    const handoff: BrainResponse = { kind: "handoff", text: "", missionId: "m1" };
    const h = harness({ askBrain: vi.fn(async () => handoff) });
    await h.runner.handle("check my inbox");
    expect(h.spoken).toEqual(["Your inbox is empty."]);
  });

  it("sends an approval to the screen and approves nothing itself", async () => {
    const handoff: BrainResponse = { kind: "handoff", text: "", missionId: "m1" };
    const h = harness({ askBrain: vi.fn(async () => handoff) });
    h.deps.mission.getMission = vi.fn(async () => waiting);
    expect(await h.runner.handle("email my boss")).toBe("mission");
    expect(h.spoken).toHaveLength(1);
    expect(h.spoken[0]).toMatch(/Please allow or deny it on screen\.$/);
  });

  it("creates a mission directly when the brain cannot be reached", async () => {
    const h = harness({ askBrain: brainDown() });
    expect(await h.runner.handle("check my inbox")).toBe("mission");
    expect(h.deps.mission.createMission).toHaveBeenCalledWith("check my inbox");
    expect(h.spoken).toEqual(["Your inbox is empty."]);
  });

  it("says something went wrong when neither the brain nor a mission works", async () => {
    const h = harness({ askBrain: brainDown() });
    h.deps.mission.createMission = vi.fn(async () => {
      throw new Error("policy");
    });
    expect(await h.runner.handle("check my inbox")).toBe("error");
    expect(h.spoken).toEqual(["Something went wrong with that."]);
  });

  it("still reports an error when the speakers fail too", async () => {
    const h = harness({
      speak: vi.fn(async () => {
        throw new Error("no audio device");
      }),
    });
    expect(await h.runner.handle("what time is it")).toBe("error");
  });

  it("says 'One moment.' first when the brain is slow", async () => {
    const brain = heldBrain();
    const h = harness({ askBrain: brain.askBrain });
    const pending = h.runner.handle("what time is it");
    await Promise.resolve();
    h.fireSlow();
    brain.answer(reply("It is 2 PM."));
    expect(await pending).toBe("reply");
    expect(h.spoken).toEqual(["One moment.", "It is 2 PM."]);
  });

  it("cancels the slow notice when the brain answers in time", async () => {
    const h = harness();
    await h.runner.handle("what time is it");
    expect(h.cancelSlow).toHaveBeenCalledTimes(1);
    h.fireSlow();
    expect(h.spoken).toEqual(["It is 2 PM."]);
  });

  it("refuses a second request while one is running, without asking or speaking", async () => {
    const brain = heldBrain();
    const h = harness({ askBrain: brain.askBrain });
    const first = h.runner.handle("what time is it");
    await Promise.resolve();
    expect(await h.runner.handle("and the weather")).toBe("busy");
    expect(brain.askBrain).toHaveBeenCalledTimes(1);
    expect(h.spoken).toEqual([]);
    brain.answer(reply("It is 2 PM."));
    expect(await first).toBe("reply");
  });

  it("takes the next request once the first has finished", async () => {
    const h = harness();
    await h.runner.handle("what time is it");
    expect(await h.runner.handle("what time is it")).toBe("reply");
  });

  it("carries a chat exchange into the next request, and forgets it after five idle minutes", async () => {
    const h = harness({ askBrain: vi.fn(async () => reply("Hello.", "chat")) });
    await h.runner.handle("hi there");
    h.advance(5 * 60_000);
    await h.runner.handle("how are you");
    expect(h.deps.askBrain).toHaveBeenLastCalledWith("how are you", [
      { role: "user", content: "hi there" },
      { role: "assistant", content: "Hello." },
    ]);
    h.advance(5 * 60_000 + 1);
    await h.runner.handle("still there");
    expect(h.deps.askBrain).toHaveBeenLastCalledWith("still there", []);
  });

  it("keeps a skill's answer out of the chat history", async () => {
    const h = harness();
    await h.runner.handle("what time is it");
    await h.runner.handle("thanks");
    expect(h.deps.askBrain).toHaveBeenLastCalledWith("thanks", []);
  });

  it("records one event per handled request, with the text cut to 200 characters", async () => {
    const h = harness();
    await h.runner.handle("a".repeat(500));
    expect(h.events).toEqual([{ outcome: "reply", chars: 500, text: "a".repeat(200) }]);
  });

  it("records no event for a request it refused as busy", async () => {
    const brain = heldBrain();
    const h = harness({ askBrain: brain.askBrain });
    const first = h.runner.handle("one");
    await Promise.resolve();
    await h.runner.handle("two");
    expect(h.events).toEqual([]);
    brain.answer(reply("ok"));
    await first;
    expect(h.events).toHaveLength(1);
  });
});
