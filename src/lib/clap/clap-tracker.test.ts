import { describe, expect, it } from "vitest";
import { ClapTracker } from "./clap-tracker";

const QUIET = 0.005;
const CLAP = 0.4;

describe("ClapTracker", () => {
  it("does not trigger on ambient quiet alone", () => {
    const tracker = new ClapTracker();
    let triggered = false;
    for (let t = 0; t < 2000; t += 20) {
      triggered ||= tracker.push(QUIET, t);
    }
    expect(triggered).toBe(false);
  });

  it("does not trigger on a single isolated clap", () => {
    const tracker = new ClapTracker();
    let t = 0;
    for (; t < 500; t += 20) tracker.push(QUIET, t);
    expect(tracker.push(CLAP, t)).toBe(false);
    for (t += 20; t < 3000; t += 20) {
      expect(tracker.push(QUIET, t)).toBe(false);
    }
  });

  it("triggers on two claps within the double-clap window", () => {
    const tracker = new ClapTracker({ doubleClapWindowMs: 700, cooldownMs: 250 });
    let t = 0;
    for (; t < 500; t += 20) tracker.push(QUIET, t);
    expect(tracker.push(CLAP, t)).toBe(false); // first clap
    t += 300; // well past cooldown, well within the double-clap window
    expect(tracker.push(CLAP, t)).toBe(true); // second clap completes it
  });

  it("does not trigger when the second clap arrives after the double-clap window", () => {
    const tracker = new ClapTracker({ doubleClapWindowMs: 700, cooldownMs: 250 });
    let t = 0;
    for (; t < 500; t += 20) tracker.push(QUIET, t);
    expect(tracker.push(CLAP, t)).toBe(false);
    t += 900; // outside the 700ms window
    expect(tracker.push(CLAP, t)).toBe(false); // treated as a fresh "first clap" instead
    t += 300;
    expect(tracker.push(CLAP, t)).toBe(true); // now it completes against that new first clap
  });

  it("collapses a clap's decay tail (rapid re-spikes within cooldown) into one clap", () => {
    const tracker = new ClapTracker({ cooldownMs: 250, doubleClapWindowMs: 700 });
    let t = 0;
    for (; t < 500; t += 20) tracker.push(QUIET, t);
    expect(tracker.push(CLAP, t)).toBe(false); // clap 1
    t += 50; // inside cooldown — decay tail, not a second clap
    expect(tracker.push(CLAP * 0.8, t)).toBe(false);
    t += 50;
    expect(tracker.push(CLAP * 0.6, t)).toBe(false);
    t += 300; // now past cooldown and still within the double-clap window
    expect(tracker.push(CLAP, t)).toBe(true); // this is the real second clap
  });

  it("ignores a gradually loud but non-spiky background (e.g. music) once the noise floor adapts", () => {
    const tracker = new ClapTracker();
    let triggered = false;
    // A steady moderate level should raise the noise floor over time rather than reading as claps.
    for (let t = 0; t < 5000; t += 20) {
      triggered ||= tracker.push(0.05, t);
    }
    expect(triggered).toBe(false);
  });

  it("does not trigger again while the sound the routine itself makes plays on", () => {
    const tracker = new ClapTracker();
    let t = 0;
    for (; t < 500; t += 20) tracker.push(QUIET, t);
    tracker.push(CLAP, t); // clap 1
    t += 300;
    expect(tracker.push(CLAP, t)).toBe(true); // clap 2: the welcome routine starts

    // The routine speaks a greeting and resumes music: pulses every 320 ms, each loud enough to look like a clap.
    let again = false;
    const end = t + 20_000;
    for (t += 20; t < end; t += 20) {
      const phase = (t / 20) % 16;
      again ||= tracker.push(phase < 5 ? 0.15 : QUIET, t);
    }
    expect(again).toBe(false);
  });

  it("listens for claps again once the lockout has passed", () => {
    const tracker = new ClapTracker({ lockoutMs: 10_000 });
    let t = 0;
    for (; t < 500; t += 20) tracker.push(QUIET, t);
    tracker.push(CLAP, t);
    t += 300;
    expect(tracker.push(CLAP, t)).toBe(true);
    for (t += 20; t < 12_000; t += 20) tracker.push(QUIET, t);
    tracker.push(CLAP, t);
    t += 300;
    expect(tracker.push(CLAP, t)).toBe(true);
  });

  it("does not carry a half-finished clap out of the lockout", () => {
    const tracker = new ClapTracker({ lockoutMs: 10_000 });
    let t = 0;
    for (; t < 500; t += 20) tracker.push(QUIET, t);
    tracker.push(CLAP, t);
    t += 300;
    expect(tracker.push(CLAP, t)).toBe(true);
    t += 5_000;
    expect(tracker.push(CLAP, t)).toBe(false); // inside the lockout: ignored, not remembered as a first clap
    for (t += 20; t < 10_400; t += 20) tracker.push(QUIET, t);
    expect(tracker.push(CLAP, t)).toBe(false); // lockout over: this is only a first clap
  });

  it("ignores everything while suspended (music playing), even two loud claps", () => {
    const tracker = new ClapTracker();
    let t = 0;
    for (; t < 500; t += 20) tracker.push(QUIET, t, true);
    expect(tracker.push(CLAP, t, true)).toBe(false);
    t += 300;
    expect(tracker.push(CLAP, t, true)).toBe(false);
  });

  it("claps made while suspended neither start a lockout nor count once it ends", () => {
    const tracker = new ClapTracker();
    let t = 0;
    for (; t < 500; t += 20) tracker.push(QUIET, t, true);
    tracker.push(CLAP, t, true);
    t += 300;
    tracker.push(CLAP, t, true);
    for (t += 20; t < 1_500; t += 20) tracker.push(QUIET, t, false);
    tracker.push(CLAP, t);
    t += 300;
    expect(tracker.push(CLAP, t)).toBe(true); // heard at once: no lockout was started while suspended
  });

  it("does not carry a first clap across a suspension", () => {
    const tracker = new ClapTracker();
    let t = 0;
    for (; t < 500; t += 20) tracker.push(QUIET, t);
    tracker.push(CLAP, t); // first clap
    t += 100;
    tracker.push(QUIET, t, true); // music starts
    t += 300;
    expect(tracker.push(CLAP, t, false)).toBe(false); // only a first clap again
  });

  it("is conservative about the noise floor right after a suspension", () => {
    const tracker = new ClapTracker();
    let t = 0;
    // Loud music raises the floor while suspended; coming out, music-level sound must not read as claps.
    for (; t < 3_000; t += 20) tracker.push(0.2, t, true);
    let triggered = false;
    for (; t < 6_000; t += 20) triggered ||= tracker.push(0.05, t, false);
    expect(triggered).toBe(false);
  });
});
