import { nextHistory, SLOW_NOTICE_MS, type Exchange } from "@/lib/jarvis/brain-run";
import { resumeMissionToSettled, runMissionToSettled, type MissionRunDeps } from "@/lib/jarvis/mission-run";
import { missionSpeech } from "@/lib/jarvis/mission-speech";
import { handleRequest, type BrainResponse } from "@/server/brain";
import { emitEvent } from "@/server/events/service";
import { startMission } from "@/server/missions/orchestrator";
import { createMission, requireMission } from "@/server/missions/service";
import { getOwnerActor } from "@/server/security/policy";
import { speakOnPc } from "./pc-playback";

/**
 * Runs a request the wake word listener heard, with no window open: the mini
 * brain first, a Hermes mission when it hands off, and the answer through this
 * PC's speakers. It is the headless twin of `ask` on the Jarvis screen.
 *
 * It never answers an approval. A mission that stops for one is spoken as
 * "allow or deny it on screen" and left for the owner.
 */

export type HeardOutcome = "reply" | "mission" | "unclear" | "busy" | "error";

export interface HeardDeps {
  askBrain(text: string, history: Exchange[]): Promise<BrainResponse>;
  mission: MissionRunDeps;
  /** Speaks one line on this PC and resolves when it has finished. */
  speak(text: string): Promise<void>;
  /** Records one handled request. */
  emit(metadata: Record<string, unknown>): void;
  now(): number;
  /** Runs `fn` after `ms` unless the returned cancel is called first. */
  after(ms: number, fn: () => void): () => void;
}

const SLOW_LINE = "One moment.";
const ERROR_LINE = "Something went wrong with that.";
/** Spoken requests this close together are one conversation. */
const HISTORY_TTL_MS = 5 * 60_000;
const LOGGED_TEXT_LENGTH = 200;

export function createHeardRunner(deps: HeardDeps): { handle(text: string): Promise<HeardOutcome> } {
  let busy = false;
  let history: Exchange[] = [];
  let lastAt: number | null = null;

  async function answer(text: string): Promise<HeardOutcome> {
    let slowLine: Promise<void> | null = null;
    const cancelSlow = deps.after(SLOW_NOTICE_MS, () => {
      slowLine = deps.speak(SLOW_LINE).catch(() => {});
    });

    let response: BrainResponse | null = null;
    try {
      response = await deps.askBrain(text, history);
    } catch {
      // The brain could not be reached at all; fall back to a plain mission below.
    } finally {
      cancelSlow();
    }
    if (slowLine) await slowLine;

    if (!response) {
      const mission = await runMissionToSettled(text, deps.mission);
      await deps.speak(missionSpeech(mission));
      return "mission";
    }

    if (response.kind === "handoff") {
      if (response.text) await deps.speak(response.text);
      const mission = await resumeMissionToSettled(response.missionId, deps.mission);
      await deps.speak(missionSpeech(mission));
      return "mission";
    }

    await deps.speak(response.text);
    if (response.kind === "unclear") return "unclear";
    if (response.choice === "chat" && response.ok) history = nextHistory(history, text, response.text);
    return "reply";
  }

  async function handle(text: string): Promise<HeardOutcome> {
    if (busy) return "busy";
    busy = true;
    let outcome: HeardOutcome = "error";
    try {
      if (lastAt !== null && deps.now() - lastAt > HISTORY_TTL_MS) history = [];
      outcome = await answer(text);
    } catch {
      outcome = "error";
      await deps.speak(ERROR_LINE).catch(() => {});
    } finally {
      lastAt = deps.now();
      busy = false;
      try {
        deps.emit({ outcome, chars: text.length, text: text.slice(0, LOGGED_TEXT_LENGTH) });
      } catch {
        // Logging must never change what the owner hears.
      }
    }
    return outcome;
  }

  return { handle };
}

function defaultHeardDeps(): HeardDeps {
  return {
    askBrain: (text, history) => handleRequest({ text, history }),
    mission: {
      // Created and started exactly as the Missions API does, so policy, approvals and verification all apply.
      createMission: async (objective) => {
        const mission = createMission({ objective }, getOwnerActor());
        startMission(mission.id);
        return mission;
      },
      getMission: async (id) => requireMission(id),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      now: () => Date.now(),
      intervalMs: 1_000,
      timeoutMs: 180_000,
    },
    speak: async (text) => {
      await speakOnPc(text);
    },
    emit: (metadata) => {
      emitEvent({ type: "voice.wake.heard", source: "voice", metadata });
    },
    now: () => Date.now(),
    after: (ms, fn) => {
      const timer = setTimeout(fn, ms);
      return () => clearTimeout(timer);
    },
  };
}

let runner: ReturnType<typeof createHeardRunner> | null = null;

/** The one runner for this server process, so "one request at a time" and the chat history hold across calls. */
export function handleHeard(text: string): Promise<HeardOutcome> {
  runner ??= createHeardRunner(defaultHeardDeps());
  return runner.handle(text);
}
