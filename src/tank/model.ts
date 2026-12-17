import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { config, weaponKeys, type Config } from '../config';
import { TrackPath, type SidePoint, type TrackPoint } from './trackPath';
import { weaponColors } from './weapons';

/** Left and right, as the sign of the tank's local X axis. */
const SIDES = [1, -1] as const;
/** Fraction of the spacing between track links that a link fills; the rest is the gap. */
const LINK_FILL = 0.78;
const WHEEL_SIDES = 10;
/** Sides of the barrel and the other round parts. Few, to match the blocky world. */
const ROUND_SIDES = 8;

/**
 * A solid stretched between two outlines with the same number of corners, such
 * as a hull's left and right side, or a turret's base and its smaller roof.
 * Each outline must be flat and convex.
 */
function loft(from: THREE.Vector3[], to: THREE.Vector3[]): THREE.BufferGeometry {
  const corners: THREE.Vector3[] = [];
  const count = from.length;
  for (let i = 0; i < count; i++) {
    const next = (i + 1) % count;
    corners.push(from[i], from[next], to[next], from[i], to[next], to[i]);
  }
  for (let i = 1; i < count - 1; i++) {
    corners.push(from[0], from[i + 1], from[i], to[0], to[i], to[i + 1]);
  }
  // Which way the faces point depends on which way round the outlines were listed.
  // Faces must point outwards to be drawn, so measure and turn them all over if needed.
  let volume = 0;
  const cross = new THREE.Vector3();
  for (let i = 0; i < corners.length; i += 3) {
    volume += corners[i].dot(cross.crossVectors(corners[i + 1], corners[i + 2]));
  }
  if (volume < 0) {
    for (let i = 0; i < corners.length; i += 3) {
      [corners[i + 1], corners[i + 2]] = [corners[i + 2], corners[i + 1]];
    }
  }
  const geometry = new THREE.BufferGeometry().setFromPoints(corners);
  geometry.computeVertexNormals();
  return geometry;
}

/** A box centred on a point. */
function box(
  sizeX: number,
  sizeY: number,
  sizeZ: number,
  x: number,
  y: number,
  z: number,
): THREE.BufferGeometry {
  return new THREE.BoxGeometry(sizeX, sizeY, sizeZ).translate(x, y, z);
}

/** A round bar lying front to back, centred on a point. */
function tube(radius: number, length: number, x: number, y: number, z: number) {
  return new THREE.CylinderGeometry(radius, radius, length, ROUND_SIDES)
    .rotateX(Math.PI / 2)
    .translate(x, y, z);
}

/** A round bar lying front to back that comes to a point at the front, its base centred on a point. */
function spike(radius: number, length: number, x: number, y: number, z: number) {
  return new THREE.ConeGeometry(radius, length, ROUND_SIDES)
    .rotateX(Math.PI / 2)
    .translate(x, y, z + length / 2);
}

/** A ball, centred on a point. */
function ball(radius: number, x: number, y: number, z: number) {
  return new THREE.SphereGeometry(radius, ROUND_SIDES, 5).rotateX(Math.PI / 2).translate(x, y, z);
}

/** A round slab standing upright, centred on a point. */
function drum(radius: number, height: number, x: number, y: number, z: number) {
  return new THREE.CylinderGeometry(radius, radius, height, ROUND_SIDES)
    .rotateY(Math.PI / ROUND_SIDES)
    .translate(x, y, z);
}

/**
 * Collects the shapes that make up the model and joins those that share a paint
 * and move together into one mesh each, so the many small details cost little to draw.
 */
class Parts {
  private readonly batches = new Map<THREE.Object3D, Map<THREE.Material, THREE.BufferGeometry[]>>();

  add(parent: THREE.Object3D, paint: THREE.Material, ...shapes: THREE.BufferGeometry[]): void {
    let byPaint = this.batches.get(parent);
    if (!byPaint) this.batches.set(parent, (byPaint = new Map()));
    let list = byPaint.get(paint);
    if (!list) byPaint.set(paint, (list = []));
    for (const shape of shapes) {
      // Joining needs every shape in the same form: separate triangles, positions and normals only.
      const plain = shape.index ? shape.toNonIndexed() : shape;
      plain.deleteAttribute('uv');
      if (plain !== shape) shape.dispose();
      list.push(plain);
    }
  }

  build(): void {
    for (const [parent, byPaint] of this.batches) {
      for (const [paint, shapes] of byPaint) {
        const mesh = new THREE.Mesh(mergeGeometries(shapes), paint);
        for (const shape of shapes) shape.dispose();
        // Lamps glow; they neither cast nor show shadows.
        const lit = !(paint instanceof THREE.MeshBasicMaterial);
        mesh.castShadow = lit;
        mesh.receiveShadow = lit;
        parent.add(mesh);
      }
    }
  }
}

/** The paints that can differ from one tank to the next. Any left out come from the config. */
export type TankColors = Partial<
  Pick<Config['tank'], 'hullColor' | 'turretColor' | 'trimColor' | 'barrelColor'>
>;

/**
 * What the tank looks like: a hull with a sloped nose, two tracks of moving
 * links, a turret that turns and a barrel that tips. Built from simple shapes,
 * sized as fractions of the tank size in the config, with flat-shaded faces.
 *
 * The model's origin is the middle of the tank's underside; +Z is forward and
 * +X is the tank's left.
 */
export class TankModel {
  readonly root = new THREE.Group();
  /** Turns about its Y axis. */
  readonly turret = new THREE.Group();
  /** Tips about its X axis; the gun points along its +Z. */
  readonly barrel = new THREE.Group();
  /** Sits where the next shot leaves the gun: the tip of the barrel, or of one of several. */
  readonly muzzle = new THREE.Object3D();
  /** Where the barrel is hinged, in the turret's frame. Recoil slides the barrel back from here. */
  readonly barrelHinge = new THREE.Vector3();
  /** Distance of each track's centre line from the middle of the tank. */
  readonly trackOffset: number;
  /** How far ahead of and behind the middle of the tank the tracks rest on the ground. */
  readonly groundReach: number;

  private readonly trackPath: TrackPath;
  private readonly linkPitch: number;
  private readonly linksPerTrack: number;
  private readonly wheelRadius: number;
  private readonly wheelCentres: SidePoint[];
  private readonly links: THREE.InstancedMesh;
  private readonly wheels: THREE.InstancedMesh;
  private readonly hubs: THREE.InstancedMesh;
  private readonly drawnTravel = [NaN, NaN];
  private readonly trackPoint: TrackPoint = { z: 0, y: 0, tangentZ: 0, tangentY: 1 };
  private readonly part = new THREE.Object3D();
  private readonly materials: THREE.Material[] = [];
  /** A gun for each weapon, of which one is fitted, and where its shots leave from, in the barrel's frame. */
  private readonly guns: THREE.Group[] = [];
  private readonly tubes: THREE.Vector3[][] = [];
  private gun = 0;
  private tube = 0;

  /** @param colors paints that differ from the config's, to tell one tank from another */
  constructor(colors: TankColors = {}) {
    const t = { ...config.tank, ...colors };
    const { width, height, length } = t;
    const keep = <T extends THREE.Material>(made: T): T => {
      this.materials.push(made);
      return made;
    };
    // Flat faces throughout: it suits the blocky world, and a turning wheel visibly turns.
    const paint = (color: string) =>
      keep(new THREE.MeshLambertMaterial({ color, flatShading: true }));
    const hullPaint = paint(t.hullColor);
    const turretPaint = paint(t.turretColor);
    const steel = paint(t.barrelColor);
    const rubber = paint(t.treadColor);
    const wheelPaint = paint(t.wheelColor);
    const trim = paint(t.trimColor);
    const lamp = keep(new THREE.MeshBasicMaterial({ color: t.lightColor }));
    const tailLamp = keep(new THREE.MeshBasicMaterial({ color: t.tailLightColor }));
    const parts = new Parts();
    const { root, turret, barrel } = this;

    // --- Tracks ---------------------------------------------------------------
    // Each is a belt of links round a row of wheels: road wheels along the ground,
    // and a wheel raised at each end so the belt slopes up front and rear.
    const treadWidth = width * 0.22;
    const treadHeight = height * 0.5;
    const treadX = width / 2 - treadWidth / 2;
    const linkThickness = height * 0.045;
    const wheelRadius = height * 0.12;
    const wheelWidth = treadWidth * 0.84;
    const lowY = wheelRadius + linkThickness;
    const highY = treadHeight - linkThickness - wheelRadius;
    const endZ = length / 2 - linkThickness - wheelRadius;
    const groundZ = endZ - length * 0.1;
    this.trackOffset = treadX;
    this.groundReach = groundZ;
    this.wheelRadius = wheelRadius;
    this.trackPath = new TrackPath(
      [
        { z: groundZ, y: lowY },
        { z: -groundZ, y: lowY },
        { z: -endZ, y: highY },
        { z: endZ, y: highY },
      ],
      wheelRadius + linkThickness / 2,
    );
    this.linksPerTrack = Math.max(8, Math.round(this.trackPath.length / t.trackLinkSpacing));
    this.linkPitch = this.trackPath.length / this.linksPerTrack;

    // The corner wheels, plus as many road wheels as fit between the two on the ground.
    const roadGaps = Math.max(1, Math.round((groundZ * 2) / (wheelRadius * 2.9)));
    this.wheelCentres = [
      { z: endZ, y: highY },
      { z: -endZ, y: highY },
    ];
    for (let i = 0; i <= roadGaps; i++) {
      this.wheelCentres.push({ z: groundZ - (i / roadGaps) * groundZ * 2, y: lowY });
    }

    const instanced = (geometry: THREE.BufferGeometry, material: THREE.Material, count: number) => {
      const mesh = new THREE.InstancedMesh(geometry, material, count);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // The parts move every frame, so skip the per-mesh culling test rather than keep its bounds fresh.
      mesh.frustumCulled = false;
      root.add(mesh);
      return mesh;
    };
    this.links = instanced(
      new THREE.BoxGeometry(treadWidth, linkThickness, this.linkPitch * LINK_FILL),
      rubber,
      this.linksPerTrack * 2,
    );
    const wheelCount = this.wheelCentres.length * 2;
    this.wheels = instanced(
      new THREE.CylinderGeometry(wheelRadius, wheelRadius, wheelWidth, WHEEL_SIDES).rotateZ(
        Math.PI / 2,
      ),
      wheelPaint,
      wheelCount,
    );
    // A bar across each wheel face, in hull colour.
    this.hubs = instanced(
      new THREE.BoxGeometry(wheelWidth + height * 0.03, wheelRadius * 1.15, wheelRadius * 0.42),
      hullPaint,
      wheelCount,
    );

    const guardTop = treadHeight + height * 0.05;
    for (const side of SIDES) {
      const x = side * treadX;
      // Dark frame behind the wheels, so the hull does not show through between them.
      const frameBottom = lowY - wheelRadius * 0.3;
      const frameTop = highY + wheelRadius * 0.3;
      parts.add(
        root,
        rubber,
        box(
          treadWidth * 0.5,
          frameTop - frameBottom,
          groundZ + endZ,
          x,
          (frameBottom + frameTop) / 2,
          0,
        ),
      );
      // Guard over the top run, short enough to show the track wrapping round each end.
      parts.add(
        root,
        hullPaint,
        box(treadWidth * 1.08, height * 0.05, length * 0.8, x, guardTop - height * 0.025, 0),
      );
      // Stowage box on the guard, beside the engine.
      parts.add(
        root,
        turretPaint,
        box(
          treadWidth * 0.72,
          height * 0.1,
          length * 0.2,
          x,
          guardTop + height * 0.05,
          -length * 0.22,
        ),
      );
    }

    // --- Hull -----------------------------------------------------------------
    // A tub between the tracks. Seen from the side: flat floor, a nose that comes
    // to a point with a long sloped plate back up to the deck, and an angled tail.
    const hullWidth = width - treadWidth * 2 + width * 0.025;
    const floorY = height * 0.14;
    const deckY = height * 0.63;
    const noseZ = length * 0.49;
    const noseY = height * 0.36;
    const deckFrontZ = length * 0.3;
    const deckRearZ = -length * 0.435;
    const tailZ = -length * 0.485;
    const tailY = height * 0.4;
    const profile: [z: number, y: number][] = [
      [-length * 0.41, floorY],
      [length * 0.385, floorY],
      [noseZ, noseY],
      [deckFrontZ, deckY],
      [deckRearZ, deckY],
      [tailZ, tailY],
    ];
    parts.add(
      root,
      hullPaint,
      loft(
        profile.map(([z, y]) => new THREE.Vector3(hullWidth / 2, y, z)),
        profile.map(([z, y]) => new THREE.Vector3(-hullWidth / 2, y, z)),
      ),
    );
    // Stripe across the back of the deck.
    parts.add(
      root,
      trim,
      box(
        hullWidth * 1.01,
        height * 0.06,
        length * 0.035,
        0,
        deckY - height * 0.02,
        deckRearZ + length * 0.025,
      ),
    );
    // Engine grille: a dark panel with raised slats.
    const grilleZ = deckRearZ + length * 0.115;
    const grilleLength = length * 0.11;
    parts.add(
      root,
      steel,
      box(hullWidth * 0.66, height * 0.02, grilleLength, 0, deckY + height * 0.005, grilleZ),
    );
    const slats = 4;
    for (let i = 0; i < slats; i++) {
      const z = grilleZ + ((i + 0.5) / slats - 0.5) * grilleLength;
      parts.add(
        root,
        rubber,
        box(hullWidth * 0.6, height * 0.03, grilleLength * 0.1, 0, deckY + height * 0.015, z),
      );
    }
    // Driver's hatch at the front of the deck.
    parts.add(
      root,
      turretPaint,
      box(
        hullWidth * 0.26,
        height * 0.025,
        length * 0.075,
        hullWidth * 0.22,
        deckY + height * 0.0125,
        deckFrontZ - length * 0.05,
      ),
    );
    // Lamps part way down the nose plate.
    const lampSize = height * 0.1;
    const lampDown = 0.45;
    for (const side of SIDES) {
      parts.add(
        root,
        lamp,
        box(
          lampSize,
          lampSize,
          lampSize * 0.6,
          side * hullWidth * 0.36,
          deckY + (noseY - deckY) * lampDown + lampSize * 0.3,
          deckFrontZ + (noseZ - deckFrontZ) * lampDown,
        ),
      );
    }
    // Red lights part way down the tail plate, wider than they are tall.
    for (const side of SIDES) {
      parts.add(
        root,
        tailLamp,
        box(
          lampSize * 1.6,
          lampSize * 0.8,
          lampSize * 0.6,
          side * hullWidth * 0.34,
          deckY + (tailY - deckY) * lampDown + lampSize * 0.2,
          deckRearZ + (tailZ - deckRearZ) * lampDown,
        ),
      );
    }

    // --- Turret ---------------------------------------------------------------
    // Eight-sided, narrower at the front, with walls that lean in to a smaller roof.
    const turretWidth = width * 0.55;
    const turretHeight = height * 0.29;
    const turretLength = length * 0.43;
    turret.position.set(0, deckY, -length * 0.04);
    root.add(turret);
    const outline: [x: number, z: number][] = [
      [-0.5, 1],
      [0.5, 1],
      [1, 0.35],
      [1, -0.6],
      [0.62, -1],
      [-0.62, -1],
      [-1, -0.6],
      [-1, 0.35],
    ];
    const roofScaleX = 0.74;
    const roofScaleZ = 0.8;
    const roofShiftZ = -turretLength * 0.05;
    parts.add(
      turret,
      turretPaint,
      loft(
        outline.map(
          ([x, z]) => new THREE.Vector3((x * turretWidth) / 2, 0, (z * turretLength) / 2),
        ),
        outline.map(
          ([x, z]) =>
            new THREE.Vector3(
              ((x * turretWidth) / 2) * roofScaleX,
              turretHeight,
              ((z * turretLength) / 2) * roofScaleZ + roofShiftZ,
            ),
        ),
      ),
    );
    // Commander's cupola with a hatch lid.
    const cupolaX = -turretWidth * 0.2;
    const cupolaZ = -turretLength * 0.18;
    const cupolaHeight = height * 0.07;
    parts.add(
      turret,
      turretPaint,
      drum(turretWidth * 0.15, cupolaHeight, cupolaX, turretHeight + cupolaHeight / 2, cupolaZ),
    );
    parts.add(
      turret,
      trim,
      drum(
        turretWidth * 0.11,
        height * 0.03,
        cupolaX,
        turretHeight + cupolaHeight + height * 0.015,
        cupolaZ,
      ),
    );

    // --- Guns -----------------------------------------------------------------
    // Hinged just inside the turret's front, on a block where they meet the turret.
    // Each weapon has a gun of its own, with trim in the colour of its crates, so
    // that what a tank is about to fire can be seen from across the arena.
    const barrelLength = length * 0.56;
    const barrelRadius = height * 0.065;
    this.barrelHinge.set(0, turretHeight * 0.5, turretLength * 0.36);
    barrel.position.copy(this.barrelHinge);
    turret.add(barrel);
    const mountLength = turretLength * 0.14;
    const barrelStart = mountLength * 0.4;
    parts.add(
      barrel,
      steel,
      box(turretWidth * 0.36, turretHeight * 0.7, mountLength, 0, 0, mountLength * 0.4),
    );
    const fit = (key: (typeof weaponKeys)[number], tubes: [x: number, y: number, z: number][]) => {
      const gun = new THREE.Group();
      gun.visible = false;
      barrel.add(gun);
      const index = weaponKeys.indexOf(key);
      this.guns[index] = gun;
      this.tubes[index] = tubes.map(([x, y, z]) => new THREE.Vector3(x, y, z));
      return { gun, accent: paint(weaponColors[key]) };
    };

    // Cannon: a long barrel with a thicker sleeve at the base and a muzzle brake at the tip.
    {
      const { gun } = fit('cannon', [[0, 0, barrelLength]]);
      parts.add(
        gun,
        steel,
        tube(barrelRadius, barrelLength - barrelStart, 0, 0, (barrelStart + barrelLength) / 2),
        tube(barrelRadius * 1.4, barrelLength * 0.22, 0, 0, barrelStart + barrelLength * 0.14),
        tube(barrelRadius * 1.6, barrelLength * 0.09, 0, 0, barrelLength * 0.94),
      );
    }

    // Machine gun: two thin barrels side by side in a cooling jacket, fed from a box on the side.
    {
      const reach = barrelLength * 0.66;
      const apart = barrelRadius * 1.25;
      const jacket = reach * 0.4;
      const { gun, accent } = fit('machineGun', [
        [apart, 0, reach],
        [-apart, 0, reach],
      ]);
      for (const side of SIDES) {
        parts.add(
          gun,
          steel,
          tube(
            barrelRadius * 0.58,
            reach - barrelStart,
            side * apart,
            0,
            (barrelStart + reach) / 2,
          ),
          tube(barrelRadius * 0.85, reach * 0.07, side * apart, 0, reach * 0.965),
        );
      }
      parts.add(
        gun,
        steel,
        box(
          apart * 2 + barrelRadius * 2.6,
          barrelRadius * 2.8,
          jacket,
          0,
          0,
          barrelStart + jacket / 2,
        ),
      );
      // Slots along the jacket, and the box of rounds.
      for (let i = 0; i < 3; i++) {
        parts.add(
          gun,
          rubber,
          box(
            apart * 2 + barrelRadius * 2.7,
            barrelRadius * 0.9,
            jacket * 0.14,
            0,
            0,
            barrelStart + jacket * (0.25 + i * 0.25),
          ),
        );
      }
      parts.add(
        gun,
        accent,
        box(
          barrelRadius * 2.6,
          barrelRadius * 3.2,
          jacket * 0.55,
          apart + barrelRadius * 2.9,
          -barrelRadius * 0.4,
          barrelStart + jacket * 0.4,
        ),
      );
    }

    // Mortar: a short fat tube, banded, that points at the sky.
    {
      const reach = barrelLength * 0.46;
      const bore = barrelRadius * 2.3;
      const { gun, accent } = fit('mortar', [[0, 0, reach]]);
      parts.add(
        gun,
        steel,
        tube(bore, reach - barrelStart, 0, 0, (barrelStart + reach) / 2),
        tube(bore * 1.28, reach * 0.2, 0, 0, barrelStart + reach * 0.12),
        tube(bore * 1.2, reach * 0.12, 0, 0, reach * 0.94),
      );
      parts.add(gun, accent, tube(bore * 1.1, reach * 0.1, 0, 0, reach * 0.6));
      parts.add(gun, rubber, tube(bore * 0.78, reach * 0.02, 0, 0, reach + reach * 0.005));
    }

    // Rockets: a box of six tubes, three across and two deep, with the rockets' noses showing.
    {
      const podWidth = turretWidth * 0.68;
      const podHeight = turretHeight * 1.05;
      const reach = barrelLength * 0.56;
      // Clear of the deck when the gun is level.
      const lift = podHeight / 2 - this.barrelHinge.y + height * 0.02;
      const across = podWidth * 0.3;
      const up = podHeight * 0.24;
      const tubes: [number, number, number][] = [];
      for (const row of [1, -1]) {
        for (const column of [-1, 0, 1]) tubes.push([column * across, lift + row * up, reach]);
      }
      // One from each end in turn, so a salvo ripples across the box.
      const order = [0, 5, 2, 3, 1, 4].map((index) => tubes[index]);
      const { gun, accent } = fit('rockets', order);
      const start = barrelStart * 0.5;
      parts.add(gun, steel, box(podWidth, podHeight, reach - start, 0, lift, (start + reach) / 2));
      parts.add(
        gun,
        accent,
        box(podWidth * 1.03, podHeight * 1.04, reach * 0.09, 0, lift, start + reach * 0.3),
        box(podWidth * 1.03, podHeight * 1.04, reach * 0.09, 0, lift, reach * 0.86),
      );
      for (const [x, y] of tubes) {
        parts.add(gun, rubber, tube(podHeight * 0.17, reach * 0.03, x, y, reach + reach * 0.005));
        parts.add(gun, accent, spike(podHeight * 0.12, reach * 0.11, x, y, reach));
      }
    }

    // Mega bomb: a launcher too wide for the turret, with the bomb's nose sticking out of it.
    {
      const bore = turretHeight * 0.62;
      const reach = barrelLength * 0.52;
      const lift = bore * 1.12 - this.barrelHinge.y + height * 0.02;
      const { gun, accent } = fit('megaBomb', [[0, lift, reach + bore * 0.8]]);
      const start = barrelStart * 0.5;
      parts.add(
        gun,
        steel,
        tube(bore, reach - start, 0, lift, (start + reach) / 2),
        tube(bore * 1.12, reach * 0.16, 0, lift, start + reach * 0.14),
        tube(bore * 1.14, reach * 0.12, 0, lift, reach * 0.94),
      );
      parts.add(
        gun,
        accent,
        tube(bore * 1.05, reach * 0.07, 0, lift, reach * 0.42),
        tube(bore * 1.05, reach * 0.07, 0, lift, reach * 0.62),
        ball(bore * 0.8, 0, lift, reach),
      );
      parts.add(gun, steel, tube(bore * 0.2, bore * 0.3, 0, lift, reach + bore * 0.8));
    }

    barrel.add(this.muzzle);
    this.setGun(0);

    parts.build();
  }

  /** Fit the gun of a weapon, by its place in `weaponKeys`. Its shots leave from the tip of it. */
  setGun(index: number): void {
    const fitted = this.guns[index] ? index : 0;
    this.guns[this.gun].visible = false;
    this.guns[fitted].visible = true;
    this.gun = fitted;
    this.tube = 0;
    this.muzzle.position.copy(this.tubes[fitted][0]);
  }

  /** A shot has left the gun: with more than one barrel or tube, the next leaves from the next. */
  nextTube(): void {
    const tubes = this.tubes[this.gun];
    this.tube = (this.tube + 1) % tubes.length;
    this.muzzle.position.copy(tubes[this.tube]);
  }

  /** Lay one track's links round its loop and turn its wheels. `index` 0 is the left track. */
  drawTrack(index: number, travel: number): void {
    if (this.drawnTravel[index] === travel) return;
    this.drawnTravel[index] = travel;
    const { links, wheels, hubs, part } = this;
    const x = SIDES[index] * this.trackOffset;

    // Links are all alike, so only the position within one spacing matters.
    const shift = travel % this.linkPitch;
    for (let i = 0; i < this.linksPerTrack; i++) {
      const point = this.trackPath.pointAt(i * this.linkPitch + shift, this.trackPoint);
      part.position.set(x, point.y, point.z);
      part.rotation.set(Math.atan2(-point.tangentY, point.tangentZ), 0, 0);
      part.updateMatrix();
      links.setMatrixAt(index * this.linksPerTrack + i, part.matrix);
    }
    links.instanceMatrix.needsUpdate = true;

    const spin = travel / this.wheelRadius;
    this.wheelCentres.forEach((centre, i) => {
      part.position.set(x, centre.y, centre.z);
      part.rotation.set(spin, 0, 0);
      part.updateMatrix();
      const slot = index * this.wheelCentres.length + i;
      wheels.setMatrixAt(slot, part.matrix);
      hubs.setMatrixAt(slot, part.matrix);
    });
    wheels.instanceMatrix.needsUpdate = true;
    hubs.instanceMatrix.needsUpdate = true;
  }

  /** Free the model's GPU memory. */
  dispose(): void {
    this.root.traverse((object) => {
      if (object instanceof THREE.InstancedMesh) object.dispose();
      if (object instanceof THREE.Mesh) (object.geometry as THREE.BufferGeometry).dispose();
    });
    for (const material of this.materials) material.dispose();
  }
}
