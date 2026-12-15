/** A point in the tank's side view: `z` forward, `y` up. */
export interface SidePoint {
  z: number;
  y: number;
}

/** A place on the track loop and the direction the track runs there (a unit vector). */
export interface TrackPoint extends SidePoint {
  tangentZ: number;
  tangentY: number;
}

interface Segment {
  /** Distance along the loop at which the segment starts, and its length. */
  start: number;
  length: number;
  /** Straight run: where it starts and its direction. */
  line?: { z: number; y: number; directionZ: number; directionY: number };
  /** Bend round a wheel: its centre and the angle it starts from. */
  arc?: { z: number; y: number; fromAngle: number };
}

/**
 * The loop a tank track follows, seen from the side: a belt pulled tight round
 * wheels of equal radius. Straight runs join the wheels and the belt bends round
 * each one.
 *
 * `wheels` are the centres of the wheels at the corners of the loop, in the
 * order the track passes them, going clockwise when forward is to the right:
 * backwards along the ground, up at the rear, forwards along the top, down at the
 * front. They must form a convex shape. `radius` is the distance from each wheel
 * centre to the middle of the belt.
 */
export class TrackPath {
  /** Length of the whole loop. */
  readonly length: number;
  private readonly segments: Segment[] = [];

  constructor(
    wheels: readonly SidePoint[],
    private readonly radius: number,
  ) {
    let distance = 0;
    const count = wheels.length;
    for (let i = 0; i < count; i++) {
      const from = wheels[i];
      const to = wheels[(i + 1) % count];
      const after = wheels[(i + 2) % count];
      const run = Math.hypot(to.z - from.z, to.y - from.y);
      const directionZ = (to.z - from.z) / run;
      const directionY = (to.y - from.y) / run;
      // The belt runs along the outside of the wheels: to the left of the direction of travel.
      const outAngle = Math.atan2(directionZ, -directionY);
      this.segments.push({
        start: distance,
        length: run,
        line: {
          z: from.z + Math.cos(outAngle) * radius,
          y: from.y + Math.sin(outAngle) * radius,
          directionZ,
          directionY,
        },
      });
      distance += run;

      // Then round the wheel until the belt points at the next one.
      const nextOutAngle = Math.atan2(after.z - to.z, -(after.y - to.y));
      let sweep = (outAngle - nextOutAngle) % (Math.PI * 2);
      if (sweep < 0) sweep += Math.PI * 2;
      this.segments.push({
        start: distance,
        length: sweep * radius,
        arc: { z: to.z, y: to.y, fromAngle: outAngle },
      });
      distance += sweep * radius;
    }
    this.length = distance;
  }

  /** The point `distance` along the loop from its start; any distance wraps round. */
  pointAt(distance: number, out: TrackPoint): TrackPoint {
    let d = distance % this.length;
    if (d < 0) d += this.length;
    let segment = this.segments[this.segments.length - 1];
    for (const candidate of this.segments) {
      if (d < candidate.start + candidate.length) {
        segment = candidate;
        break;
      }
    }
    const along = d - segment.start;
    if (segment.line) {
      const { z, y, directionZ, directionY } = segment.line;
      out.z = z + directionZ * along;
      out.y = y + directionY * along;
      out.tangentZ = directionZ;
      out.tangentY = directionY;
    } else if (segment.arc) {
      const angle = segment.arc.fromAngle - along / this.radius;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      out.z = segment.arc.z + cos * this.radius;
      out.y = segment.arc.y + sin * this.radius;
      out.tangentZ = sin;
      out.tangentY = -cos;
    }
    return out;
  }
}
