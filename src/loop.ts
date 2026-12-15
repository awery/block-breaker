/**
 * Fixed-timestep accumulator. Game logic always advances in equal steps no matter
 * how long frames take; rendering blends between the last two steps using the
 * returned alpha.
 */
export class FixedTimestep {
  private accumulator = 0;

  /**
   * Feed in the time since the last frame and run as many fixed steps as fit.
   *
   * @param frameSeconds time since the previous frame
   * @param stepSeconds length of one fixed step
   * @param maxFrameSeconds cap on `frameSeconds`, so a long stall (a background tab,
   *   a breakpoint) does not trigger a burst of catch-up steps
   * @returns how far the leftover time reaches into the next step, in [0, 1)
   */
  advance(
    frameSeconds: number,
    stepSeconds: number,
    maxFrameSeconds: number,
    step: (stepSeconds: number) => void,
  ): number {
    this.accumulator += Math.min(Math.max(frameSeconds, 0), maxFrameSeconds);
    while (this.accumulator >= stepSeconds) {
      step(stepSeconds);
      this.accumulator -= stepSeconds;
    }
    return this.accumulator / stepSeconds;
  }
}
