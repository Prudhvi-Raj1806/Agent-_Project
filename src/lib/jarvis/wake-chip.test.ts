import { describe, expect, it } from "vitest";
import { parseSpellings, wakeChip } from "./wake-chip";

describe("wakeChip", () => {
  it("shows Listening while the listener is listening or answering", () => {
    expect(wakeChip("listening", true, false)).toEqual({ value: "Listening", ok: true });
    expect(wakeChip("busy", true, false)).toEqual({ value: "Listening", ok: true });
  });

  it("shows the mute as soon as the setting says so, before the listener has caught up", () => {
    expect(wakeChip("muted", true, true)).toEqual({ value: "Mic muted", ok: false });
    expect(wakeChip("listening", true, true)).toEqual({ value: "Mic muted", ok: false });
  });

  it("shows Off when the wake word is switched off, whatever the listener says", () => {
    expect(wakeChip("off", false, false)).toEqual({ value: "Off", ok: false });
    expect(wakeChip("listening", false, false)).toEqual({ value: "Off", ok: false });
    expect(wakeChip("not-running", false, false)).toEqual({ value: "Off", ok: false });
  });

  it("names the problem when it is switched on but cannot listen", () => {
    expect(wakeChip("no-mic", true, false)).toEqual({ value: "No microphone", ok: false });
    expect(wakeChip("not-running", true, false)).toEqual({ value: "Not running", ok: false });
    expect(wakeChip("loading", true, false)).toEqual({ value: "Starting", ok: false });
    expect(wakeChip("off", true, false)).toEqual({ value: "Starting", ok: false });
  });

  it("shows a placeholder until the first status arrives", () => {
    expect(wakeChip(undefined, true, false)).toEqual({ value: "…", ok: false });
  });
});

describe("parseSpellings", () => {
  it("splits on commas and drops blanks", () => {
    expect(parseSpellings("vida, vayda ,, veeda,")).toEqual(["vida", "vayda", "veeda"]);
    expect(parseSpellings("   ")).toEqual([]);
  });
});
