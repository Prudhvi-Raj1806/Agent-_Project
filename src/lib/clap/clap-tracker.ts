export interface ClapTrackerOptions {
  /** Instant RMS must exceed the rolling noise floor by this multiple to count as a spike. */
  spikeRatio?: number;
  /** Absolute RMS floor — ignores near-silence entirely so a near-zero noise floor can't trivially trip the ratio check. */
  minRms?: number;
  /** Minimum gap between individual spikes, so one loud clap's decay tail isn't counted twice. */
  cooldownMs?: number;
  /** Max gap between the first and second clap to count as a "double clap." */
  doubleClapWindowMs?: number;
  /** EMA smoothing factor for the rolling noise floor, applied only on non-spike samples. */
  noiseFloorAlpha?: number;
  /**
   * After a double clap, ignore everything for this long. The welcome routine speaks a greeting and starts music,
   * and that sound reads as more claps; without a lockout it triggers itself again and again.
   */
  lockoutMs?: number;
}

const DEFAULTS: Required<ClapTrackerOptions> = {
  spikeRatio: 3.0,
  minRms: 0.02,
  cooldownMs: 250,
  doubleClapWindowMs: 700,
  noiseFloorAlpha: 0.02,
  lockoutMs: 60_000,
};

/**
 * Pure double-clap detector over a stream of RMS samples — no audio capture,
 * no DOM. Kept separate from the Web Audio plumbing (use-clap-detector.ts)
 * specifically so the detection math is unit-testable without a microphone.
 */
export class ClapTracker {
  private readonly opts: Required<ClapTrackerOptions>;
  private noiseFloor: number;
  private lastSpikeAt = -Infinity;
  private firstClapAt = 0;
  private lockedUntil = -Infinity;

  constructor(opts: ClapTrackerOptions = {}) {
    this.opts = { ...DEFAULTS, ...opts };
    this.noiseFloor = this.opts.minRms;
  }

  /**
   * Feed one RMS sample at time `now` (ms, monotonic). Returns true exactly when a double-clap completes.
   * `suspended` (music is playing) makes it ignore the sample: nothing counts, no lockout starts, a half-finished
   * clap is forgotten, and the noise floor starts conservatively again for when listening resumes.
   */
  push(rms: number, now: number, suspended = false): boolean {
    if (suspended) {
      this.firstClapAt = 0;
      this.noiseFloor = this.opts.minRms;
      return false;
    }

    const { spikeRatio, minRms, cooldownMs, doubleClapWindowMs, noiseFloorAlpha, lockoutMs } = this.opts;

    if (now < this.lockedUntil) {
      // Locked out after a double clap: nothing counts, but the noise floor keeps following the room.
      this.noiseFloor = this.noiseFloor * (1 - noiseFloorAlpha) + rms * noiseFloorAlpha;
      this.firstClapAt = 0;
      return false;
    }
    const isSpike = rms > minRms && rms > this.noiseFloor * spikeRatio && now - this.lastSpikeAt > cooldownMs;

    if (isSpike) {
      this.lastSpikeAt = now;
      if (this.firstClapAt && now - this.firstClapAt <= doubleClapWindowMs) {
        this.firstClapAt = 0;
        this.lockedUntil = now + lockoutMs;
        return true;
      }
      this.firstClapAt = now;
      return false;
    }

    this.noiseFloor = this.noiseFloor * (1 - noiseFloorAlpha) + rms * noiseFloorAlpha;
    if (this.firstClapAt && now - this.firstClapAt > doubleClapWindowMs) this.firstClapAt = 0;
    return false;
  }
}
