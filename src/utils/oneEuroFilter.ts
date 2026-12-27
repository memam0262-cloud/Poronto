/**
 * One-Euro Filter (Casiez et al., CHI 2012) for velocity-adaptive AR head tracking:
 * - Minimizes micro-jitter when the head is stationary (low minCutoff)
 * - Minimizes tracking lag/drift during rapid head turns (high beta velocity gain)
 * - Normalizes by frame delta time so 30fps, 60fps, and 120fps displays behave identically.
 */

export class OneEuroFilter {
  private minCutoff: number;
  private beta: number;
  private dCutoff: number;
  private xPrev: number | null = null;
  private dxPrev = 0;
  private tPrev: number | null = null;

  constructor(minCutoff = 1.6, beta = 0.04, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  private alpha(cutoff: number, dtSec: number): number {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dtSec);
  }

  public reset(): void {
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = null;
  }

  public filter(value: number, timestampMs: number): number {
    if (this.xPrev === null || this.tPrev === null) {
      this.xPrev = value;
      this.dxPrev = 0;
      this.tPrev = timestampMs;
      return value;
    }

    const dtSec = Math.max(0.004, Math.min(0.12, (timestampMs - this.tPrev) / 1000));
    this.tPrev = timestampMs;

    const dx = (value - this.xPrev) / dtSec;
    const aD = this.alpha(this.dCutoff, dtSec);
    const dxHat = aD * dx + (1 - aD) * this.dxPrev;
    this.dxPrev = dxHat;

    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const aX = this.alpha(cutoff, dtSec);
    const xHat = aX * value + (1 - aX) * this.xPrev;
    this.xPrev = xHat;

    return xHat;
  }
}

export class OneEuroAngleFilter {
  private inner: OneEuroFilter;
  private unwrappedPrev: number | null = null;

  constructor(minCutoff = 1.8, beta = 0.06, dCutoff = 1.0) {
    this.inner = new OneEuroFilter(minCutoff, beta, dCutoff);
  }

  public reset(): void {
    this.inner.reset();
    this.unwrappedPrev = null;
  }

  public filter(rad: number, timestampMs: number): number {
    if (this.unwrappedPrev === null) {
      this.unwrappedPrev = rad;
      return this.inner.filter(rad, timestampMs);
    }

    let delta = rad - this.unwrappedPrev;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;

    const unwrapped = this.unwrappedPrev + delta;
    this.unwrappedPrev = unwrapped;
    return this.inner.filter(unwrapped, timestampMs);
  }
}
