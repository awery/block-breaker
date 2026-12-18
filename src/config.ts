/**
 * Every tuning number in the game lives here. Systems read these values live, so
 * changes made in the debug panel (F3) take effect immediately, except where a
 * section says otherwise.
 *
 * The debug panel is generated from this object: add a value here and it shows up
 * there. Give it a slider by adding an entry to `configRanges` below.
 */
export const config = {
  sim: {
    /** Fixed game-logic and physics rate, in Hz. */
    tickRate: 60,
    /** Longest frame the simulation will try to catch up on, in seconds. */
    maxFrameTime: 0.25,
    /** 1 = real time. Below 1 is slow motion. */
    timeScale: 1,
    /** The time scale the slow-motion key switches to. */
    slowMotion: 0.25,
  },
  render: {
    fov: 60,
    near: 0.1,
    /** Kept just past `fogFar`, so chunks hidden by fog are not drawn at all. */
    far: 460,
    /** Caps resolution on high-density screens, where full resolution costs more than it shows. */
    maxPixelRatio: 1.5,
    /**
     * 4x multisample anti-aliasing. Smooths block edges but is the largest per-pixel
     * cost on integrated GPUs. Fixed when the page loads: change it here, not in the panel.
     */
    antialias: false,
    skyColor: '#8ec9f0',
    fogNear: 140,
    fogFar: 420,
    shadows: true,
    shadowMapSize: 2048,
    /** Half-width of the square area around the camera that receives shadows. */
    shadowRange: 70,
    glassOpacity: 0.45,
    /**
     * How strongly the surface of the blocks shows: brick courses, planks, roof tiles,
     * the mottling of grass. 0 is flat colour, 1 as the patterns were drawn.
     */
    detail: 0.7,
    /** The sea, on maps that have one. */
    waterColor: '#2a78a3',
    waterOpacity: 0.86,
  },
  light: {
    sunColor: '#fff4d6',
    sunIntensity: 2.6,
    /** Compass direction the sun shines from, in degrees. */
    sunAzimuth: 35,
    /** Height of the sun above the horizon, in degrees. */
    sunElevation: 50,
    hemiSkyColor: '#cfe8ff',
    hemiGroundColor: '#6b5a45',
    hemiIntensity: 1.1,
  },
  /** Chunk meshing. Worker count is fixed when the page loads; the rest applies live. */
  mesh: {
    maxWorkers: 4,
    /** Most chunks sent for re-meshing in one frame. */
    maxChunksPerFrame: 8,
    /** Most chunks being meshed at once across all workers. */
    maxInFlight: 16,
    /** How much corners and creases darken, 0 to 1. */
    aoStrength: 0.55,
    /** Random brightness variation per block, 0 to 1. */
    colorNoise: 0.07,
  },
  /** World size and seed. Press "Regenerate world" in the panel to apply changes. */
  world: {
    seed: 20261205,
    /** World size in chunks of 32 blocks. */
    chunksX: 16,
    chunksY: 2,
    chunksZ: 16,
    /** Which map to build: see `mapNames`. Chosen on the start screen. */
    map: 'village' as MapName,
    /**
     * Build a tower, a wall and a bridge just in front of the spawn point, for
     * trying out destruction. Turned on by ?debug in the URL.
     */
    testScene: false,
  },
  /** The village map's terrain. Heights and distances are in blocks. Needs "Regenerate world". */
  terrain: {
    baseHeight: 19,
    hillAmplitude: 11,
    /** Distance between hilltops. */
    hillScale: 120,
    detailAmplitude: 2,
    detailScale: 30,
    /** Layers of dirt between the grass and the stone. */
    dirtDepth: 3,
    /** Ground at or below this height is sand. */
    sandLevel: 9,
    villageHeight: 16,
    /** Radius of the flat area around the world centre. */
    villageRadius: 88,
    /** Width of the band where the flat village blends into the hills. */
    villageBlend: 40,
    /** Distance from the world centre to the valley. */
    valleyOffset: 135,
    /** How far the valley wanders from a straight line. */
    valleyMeander: 22,
    valleyMeanderScale: 220,
    valleyFloorHeight: 5,
    valleyFloorWidth: 14,
    /** Horizontal run of each valley side; smaller is steeper. */
    valleyWallWidth: 12,
  },
  /**
   * The buildings of the village, and what stands out in its hills. The harbour shares the
   * first few values, the windows and doors, the towers' sizes and the trees' shape.
   * Needs "Regenerate world".
   */
  structures: {
    /** Structures keep this far from the world edge. */
    edgeMargin: 10,
    /** Structures keep this far from each other. */
    spacing: 4,
    /** Largest height difference allowed under a building before a site is rejected. */
    maxSiteRelief: 4,
    /** Radius kept empty around the spawn point at the world centre. */
    spawnClearRadius: 14,
    /** Random positions tried for each structure before giving up on it. */
    siteAttempts: 80,
    /** Windows and doors, shared by houses and towers. Sill is the wall rows below a window. */
    windowSill: 1,
    windowWidth: 2,
    windowHeight: 2,
    doorWidth: 2,
    doorHeight: 3,
    /** The most houses there are: they fill the roadsides that the bigger buildings leave. */
    houses: 46,
    houseMinSize: 7,
    houseMaxSize: 11,
    houseMinWallHeight: 5,
    houseMaxWallHeight: 6,
    towers: 8,
    /** How many of the towers stand along the village's roads; the rest go in the hills. */
    villageTowers: 3,
    towerMinSize: 7,
    towerMaxSize: 10,
    towerMinHeight: 20,
    towerMaxHeight: 40,
    towerFloorSpacing: 5,
    /** The old wall across the road behind the village, with a gate where the road goes through. */
    wallLength: 150,
    wallHeight: 7,
    wallThickness: 2,
    /** How far outside the village edge the wall runs. */
    wallOffset: 10,
    /** Width of the bridge in the debug test scene. */
    bridgeWidth: 7,
    waterTowerLegHeight: 13,
    waterTowerTankRadius: 4,
    waterTowerTankHeight: 6,
    pyramids: 3,
    pyramidMinSize: 23,
    pyramidMaxSize: 33,
    /** Pyramids are set into slopes, so they tolerate rougher ground than buildings. */
    pyramidMaxRelief: 8,
    trees: 430,
    treeMinTrunk: 4,
    treeMaxTrunk: 7,
    treeLeafRadius: 2.6,
    /** Chance that a block on the outside of a tree's crown is left out. */
    treeLeafGaps: 0.3,
  },
  /**
   * The plan of the village: a square in the middle where the player starts, two roads that
   * cross at it, a lane round the back of the houses, and what stands along them. Lengths
   * are in blocks. Needs "Regenerate world".
   */
  village: {
    /** Length of a side of the square. */
    squareSize: 40,
    /** Width of the two roads, and of the lane. */
    roadWidth: 8,
    laneWidth: 6,
    /** How far the roads wander from a straight line out in the country, and the distance between bends. */
    roadWander: 16,
    roadWanderScale: 110,
    /**
     * Blocks of road for each block it climbs. To keep to this the roads cut into the hills,
     * and into the sides of the valley, which is how a tank gets down into it and out again.
     */
    roadGrade: 3,
    /** Widest bank cut or built up beside a road. */
    roadBank: 12,
    /** Distance from the middle of the square to the lane, and how much that varies round it (0 to 1). */
    laneRadius: 58,
    laneWobble: 0.14,
    /** Space between a road and the front of a building, and the least between one building's plot and the next. */
    setback: 2,
    plotGap: 2,
    /** Chance that there is an alley wide enough for a tank between a house and the next, and not just the least space. */
    alleys: 0.45,
    /** Chance that a place by the road outside the lane has a house on it: the houses thin out there. */
    outlying: 0.45,
    /** How many of each stand along the roads. Houses take the room that is left. */
    barns: 5,
    workshops: 3,
    inns: 1,
    farms: 3,
    /** A doorway a tank drives through: into a barn, a workshop or the church, under an inn, and through the wall of a yard. */
    gateWidth: 7,
    gateHeight: 5,
    /** A barn: across its front, from front to back, and up to the eaves. */
    barnWidth: 13,
    barnMinLength: 16,
    barnMaxLength: 22,
    barnWallHeight: 6,
    /** Chance that a barn by the road has a doorway in the back as well. */
    barnThrough: 0.6,
    /** A farm: its yard along the road and back from it, and the height of the wall round the yard. */
    farmWidth: 40,
    farmDepth: 32,
    yardWallHeight: 4,
    churchTowerHeight: 28,
    /** Chance that a house has a garden behind it, how deep the garden is, and the height of the hedge or wall round it. */
    gardens: 0.6,
    gardenDepth: 8,
    gardenFence: 3,
    /** Fields round the village with a hedge about each: a tank drives through a hedge but is not seen through one. */
    fields: 9,
    fieldMinSize: 26,
    fieldMaxSize: 44,
    hedgeHeight: 3,
    /** Blocks of field for each bale of hay left lying in it. */
    fieldPerBale: 150,
    /** Distance between the trees that line the roads out of the village. */
    avenueSpacing: 12,
    /** Share of the trees that are big ones and that are bushes, and the size of a big one. */
    bigTrees: 0.2,
    bushes: 0.14,
    bigTreeMinTrunk: 8,
    bigTreeMaxTrunk: 12,
    bigTreeRadius: 5,
  },
  /**
   * The harbour map: a paved container yard on a straight quay, with piers out into the
   * sea in front and hills behind. The sea is towards +Z, the way the tank faces at the
   * start. Heights and distances are in blocks. Needs "Regenerate world".
   */
  harbour: {
    /** Height of the quay, the yard and the piers, and of the sea bed. */
    quayHeight: 16,
    seaBedHeight: 8,
    /** How far below the quay the water lies. */
    waterDrop: 2.4,
    /** From the world centre: how far it is to the quay's edge, how far back the yard reaches, and how far it reaches to either side. */
    quayOffset: 78,
    yardDepth: 116,
    yardHalfWidth: 150,
    /** Width of the open strip along the water, where the cranes stand. */
    apronWidth: 16,
    /** The yard is divided into lots of this size, with lanes this wide between them. The middle one is left open for the start. */
    lotWidth: 46,
    lotDepth: 34,
    laneWidth: 10,
    /** How many lots get a hangar, a row of storage tanks, or an office tower on open ground. Containers fill the rest. */
    hangars: 4,
    tankFarms: 1,
    offices: 1,
    /** A hangar: its walls up to the eaves, how far the roof rises from there to the middle, and the doorway in each end. */
    hangarWallHeight: 9,
    hangarRoofRise: 5,
    hangarDoorWidth: 10,
    hangarDoorHeight: 6,
    /** Distance between the steel frames of a hangar. */
    hangarBaySpacing: 7,
    /** A container is this long, and this wide and high. Shorter ones are half as long. */
    containerLength: 8,
    containerSize: 3,
    /** Highest stack, the chance that a place in a row is left empty, and the width of the aisles between groups of rows. */
    maxStack: 3,
    containerGaps: 0.16,
    aisleWidth: 8,
    piers: 3,
    pierLength: 56,
    pierWidth: 24,
    /** Distance between the middles of the piers, and between the piles each stands on. */
    pierSpacing: 90,
    pileSpacing: 8,
    cranes: 3,
    /** How high a crane's legs reach above the quay, and how far its boom reaches over the water. */
    craneHeight: 22,
    craneBoom: 18,
    /** A ship moored along one of the piers. */
    ship: true,
    shipLength: 60,
    shipBeam: 14,
    /** The hills behind the port: their usual height, how much they vary, and the distance between hilltops. */
    hillHeight: 24,
    hillAmplitude: 7,
    hillScale: 110,
    /** Width of the band where the level ground of the port becomes hills. */
    landBlend: 45,
    /** How much further out to sea the land reaches at either end of the quay, and the run of beach from dry land to the sea bed. */
    bayDepth: 46,
    beachWidth: 26,
    /** Height of the wall round the landward sides of the yard, and the width of the gates in it. */
    wallHeight: 4,
    gateWidth: 12,
    trees: 700,
  },
  tank: {
    /** Size in blocks. The model and the collision footprint both follow these. */
    width: 4,
    height: 2,
    length: 6,
    /** Blocks per second. */
    topSpeed: 12,
    reverseSpeed: 5,
    /** Blocks per second squared: speeding up, braking against the direction of travel, and rolling to a stop. */
    acceleration: 14,
    brakeDeceleration: 34,
    coastDeceleration: 12,
    /** Top speed and acceleration multiplier while boosting. */
    boostMultiplier: 1.7,
    /** Degrees per second, and how quickly that rate is reached in degrees per second squared. */
    turnRate: 90,
    turnAcceleration: 600,
    /** Top speed lost per unit of uphill slope (1 = a 45 degree climb). */
    slopeSlowdown: 0.7,
    /** Highest ledge the tank drives up, in blocks. */
    maxStep: 1,
    /** The collision footprint is this much smaller than the model on each side. */
    collisionInset: 0.2,
    /** Distance between the ground probes under the hull. Below 0.7 so nothing a block wide slips between them. */
    sampleSpacing: 0.65,
    /**
     * Steepest the hull leans, in degrees. Ground that falls away more steeply than this
     * is an edge: the tank hangs on it, slides off as it drives on, and then falls.
     */
    maxTilt: 55,
    gravity: 32,
    /** Fraction of speed kept, reversed, when driving straight into something. */
    bounce: 0.15,
    /** Speed lost per second while scraping along an obstacle. */
    scrapeFriction: 2.5,
    /** How far the tank may shuffle per step to make room when it turns against an obstacle. */
    turnNudge: 0.12,
    /** How quickly the visible hull settles onto the ground: height, then tilt. Higher is snappier. */
    heightSmoothing: 22,
    tiltSmoothing: 11,
    /** Degrees per second. */
    turretTurnRate: 120,
    barrelPitchRate: 70,
    /** Barrel elevation limits in degrees. */
    barrelMinPitch: -8,
    barrelMaxPitch: 38,
    /** How far the barrel swings with a weapon that lobs its shells. */
    lobMinPitch: 45,
    lobMaxPitch: 85,
    /** Respawn (R) looks for level ground between these distances from the tank. */
    respawnMinDistance: 6,
    respawnSearchRadius: 60,
    /**
     * A respawn spot is compared with the ground on a ring this far around it: it may be
     * at most one step below that ground (not in a pit) and `respawnMaxRise` above it (not on a roof).
     */
    respawnRingRadius: 12,
    respawnMaxRise: 6,
    /** Firing: how far the barrel slides back, how much the hull rocks (as a slope), the speed lost, and how quickly it all recovers. */
    recoilBarrel: 0.45,
    recoilHull: 0.09,
    recoilSpeed: 1.6,
    recoilRecovery: 9,
    hullColor: '#ffb627',
    turretColor: '#ff8a1f',
    barrelColor: '#3d4656',
    treadColor: '#2a2e35',
    wheelColor: '#66738a',
    /** Distance between the links of the tracks, in blocks. */
    trackLinkSpacing: 0.34,
    trimColor: '#e63946',
    lightColor: '#fff3c4',
    tailLightColor: '#ff2d2d',
  },
  /**
   * The weapons, on keys 1 to 5. All five have the same settings. Speeds are in
   * blocks per second, times in seconds, angles in degrees.
   */
  cannon: {
    shellSpeed: 80,
    /** Downward pull on the shell, in blocks per second squared. */
    shellGravity: 20,
    reload: 1,
    /** Blast size in blocks, and its strength at the centre; a block breaks if its hardness is no more than the strength left where it is. */
    radius: 3.5,
    power: 3,
    /** How far past the surface it hits a shell goes off, so the crater is dug in and not all in the air. */
    penetration: 0.6,
    /** A shell that has hit nothing after this long is removed. */
    maxFlightTime: 8,
    /** Shells fired by one pull of the trigger, and the time between them. */
    burst: 1,
    burstInterval: 0,
    /** How far a shell can stray from where the gun points. */
    spread: 0,
    /** Recoil, muzzle flash and camera shake when firing, as a multiple of the cannon's. */
    kick: 1,
    /** Puffs of smoke a shell leaves behind it per step of flight. */
    trail: 0,
    /** Fired high into the air to come down on the target, with the barrel raised to match. */
    lob: false,
    shellLength: 0.9,
    shellWidth: 0.22,
    shellColor: '#fff1a8',
  },
  /** Fast, and takes one block at a time. Too weak for concrete. */
  machineGun: {
    shellSpeed: 130,
    shellGravity: 12,
    reload: 0.09,
    radius: 1.15,
    power: 1.7,
    penetration: 0.3,
    maxFlightTime: 4,
    burst: 1,
    burstInterval: 0,
    spread: 0.9,
    kick: 0.12,
    trail: 0,
    lob: false,
    shellLength: 0.7,
    shellWidth: 0.1,
    shellColor: '#ffe680',
  },
  /** A slow bomb lobbed high, for a big crater. Strong enough to break metal. */
  mortar: {
    shellSpeed: 46,
    shellGravity: 30,
    reload: 2.5,
    radius: 5.5,
    power: 5.5,
    penetration: 0.8,
    maxFlightTime: 10,
    burst: 1,
    burstInterval: 0,
    spread: 0,
    kick: 0.8,
    trail: 1,
    lob: true,
    shellLength: 0.7,
    shellWidth: 0.42,
    shellColor: '#ffb347',
  },
  /** Six small rockets, one after another, that scatter around the target. */
  rockets: {
    shellSpeed: 60,
    shellGravity: 5,
    reload: 4,
    radius: 3.3,
    power: 3.6,
    penetration: 0.4,
    maxFlightTime: 8,
    burst: 6,
    burstInterval: 0.12,
    spread: 2,
    kick: 0.45,
    trail: 2,
    lob: false,
    shellLength: 1.2,
    shellWidth: 0.26,
    shellColor: '#ffd9b0',
  },
  /** One enormous blast, then a long wait. Breaks everything but bedrock. */
  megaBomb: {
    shellSpeed: 55,
    shellGravity: 22,
    reload: 8,
    radius: 10,
    power: 9,
    penetration: 1,
    maxFlightTime: 10,
    burst: 1,
    burstInterval: 0,
    spread: 0,
    kick: 1.8,
    trail: 0,
    lob: false,
    shellLength: 1.3,
    shellWidth: 0.6,
    shellColor: '#ff7a3c',
  },
  /** Driving into things hard enough to knock them down. */
  ram: {
    /** Slowest speed, in blocks per second, at which the tank breaks what it hits. */
    minSpeed: 9,
    /** Hardest block it can break. Brick is 1, concrete 2. The ground itself never breaks. */
    power: 1,
    /** Speed lost for each block broken, per unit of the block's hardness. */
    speedLoss: 0.25,
    /** How far ahead of the hull blocks are broken, in blocks. */
    reach: 0.35,
    /**
     * Camera shake from a ram, as a fraction of the largest. Ramming on and on, through a
     * row of walls, keeps the shake there: it does not add up.
     */
    shake: 0.3,
  },
  explosion: {
    /** Glass breaks out to this multiple of a blast's radius. */
    glassRadiusScale: 1.8,
    /** Seconds the fireball lasts, and its size as a multiple of the blast radius. */
    flashTime: 0.16,
    flashScale: 1.25,
    flashColor: '#ffd27a',
    /** Sparks of fire thrown out, their speed in blocks per second and life in seconds. */
    fireCount: 26,
    fireSpeed: 16,
    fireLife: 0.45,
    fireSize: 0.5,
    fireColor: '#ff9a2e',
    /** Smoke puffs, which rise and swell. */
    smokeCount: 18,
    smokeSpeed: 3.6,
    smokeRise: 2.6,
    smokeLife: 1.8,
    smokeSize: 0.6,
    smokeGrowth: 1.3,
    smokeColor: '#a39d93',
    /** Muzzle flash when the gun fires: sparks and one puff of smoke. */
    muzzleCount: 10,
    muzzleSpeed: 14,
    muzzleLife: 0.14,
    muzzleSize: 0.42,
    muzzleFlashSize: 1.5,
    muzzleFlashTime: 0.07,
    /** Sparks when a shot glances off metal: how many, their speed, life and size. */
    sparkCount: 14,
    sparkSpeed: 13,
    sparkLife: 0.5,
    sparkSize: 0.14,
    sparkColor: '#fff3c4',
    /** Splinters from each broken pane of glass, and the most from one blast. */
    shardsPerBlock: 3,
    maxShards: 60,
    shardSpeed: 9,
    shardLife: 1.1,
    shardSize: 0.16,
    /** Smoke that hangs over the crater of a blast at least `smolderMinRadius` across: seconds it lasts and puffs per second, for a cannon-sized blast. */
    smolderMinRadius: 2.5,
    smolderTime: 5,
    smolderRate: 8,
    /** Smoke behind a rocket: size of a puff and how long it lasts. */
    trailSize: 0.34,
    trailLife: 0.7,
  },
  /** Loose rubble thrown out by explosions. Rigid bodies in the physics engine. */
  debris: {
    /** Most pieces from one explosion, and most in the world at once (fixed when the page loads). */
    perExplosion: 40,
    maxBodies: 400,
    minSize: 0.26,
    maxSize: 0.5,
    /** Seconds before a piece disappears, and how long it takes to shrink away at the end. */
    minLife: 4,
    maxLife: 6,
    fadeTime: 0.5,
    /** Launch speed away from the blast, extra upward speed, and tumble in radians per second. */
    minSpeed: 4,
    maxSpeed: 15,
    lift: 6,
    spin: 12,
    restitution: 0.25,
    friction: 0.85,
    /** Pieces pile up on each other when on; off is cheaper. */
    collideWithEachOther: true,
    /** Gap between the ground and the underside of the tank's collision box, so rubble is driven over rather than ploughed. */
    tankClearance: 0.15,
  },
  /** Structures that are cut loose from the ground and fall. */
  collapse: {
    /**
     * Side, in blocks, of the box searched around each explosion for blocks left
     * hanging. Anything that reaches past the box counts as held up.
     */
    regionSize: 64,
    /** A loose group smaller than this many blocks becomes plain rubble. */
    minBlocks: 8,
    /** A loose group larger than `maxBlocks` is cut into parts `splitSize` blocks a side before it falls. */
    maxBlocks: 4000,
    splitSize: 16,
    /** Most falling pieces at once; when there are more, the oldest crumble. */
    maxPieces: 40,
    /**
     * What a blast leaves hanging is worked out on the step after it. With several blasts
     * waiting, a step stops starting new ones once it has spent this many milliseconds.
     */
    stepBudgetMs: 3,
    /** Seconds a piece lasts before it breaks up by itself: a whole piece into parts, a part into rubble. */
    life: 20,
    /**
     * A piece is crushed where it lands if its speed changes by more than this
     * in one step, in blocks per second. The crushed side breaks off as parts.
     */
    breakSpeed: 16,
    /** After a break, what is left cannot break again for this long. */
    breakGrace: 0.3,
    /** Side, in blocks, of the parts that break off. Parts lie where they fall, then go to rubble. */
    pieceSize: 6,
    /** Speed at which the parts of a breaking piece fly apart. */
    scatter: 2.5,
    /** What comes loose is pushed away from the blast and set tipping over: blocks and radians per second. */
    push: 1.5,
    topple: 0.7,
    /** Pieces within this multiple of a blast's radius are thrown by it, at up to `blastPush` blocks per second. */
    blastReach: 2.5,
    blastPush: 9,
    /** Blast set off where a breaking piece lands, and the most such blasts from one piece. Radius 0 turns it off. */
    punchRadius: 2.2,
    punchPower: 1.3,
    maxPunches: 3,
    /** Rubble thrown out when a piece crumbles: bits per block, and the most from one piece. */
    rubbleShare: 0.3,
    maxRubble: 12,
    /** Dust when a piece crumbles: puffs, their size in blocks, seconds they last and how much they swell. */
    dustPuffs: 4,
    dustSize: 0.7,
    dustLife: 1.2,
    dustGrowth: 1.4,
    /** The cloud thrown up where a piece lands hard: puffs, and how fast they roll outwards. */
    landingPuffs: 16,
    landingSpeed: 7,
    friction: 0.8,
    restitution: 0.05,
  },
  physics: {
    gravity: 30,
    /** Steps a block's collision box is kept after the last loose thing near it has gone. */
    colliderIdleSteps: 45,
  },
  shake: {
    /** Largest camera displacement in blocks, and seconds for the largest shake to die away. */
    max: 0.6,
    decay: 0.4,
    /**
     * An explosion of `fullRadius` shakes fully at the camera and not at all `range` blocks
     * away. Smaller ones shake less, bigger ones reach further. In an arcade round that
     * distance is `roundRange`: with every tank firing, only what goes off near by is felt.
     */
    range: 90,
    roundRange: 30,
    fullRadius: 3.5,
    /** Shake from firing the gun, as a fraction of the largest. */
    fire: 0.22,
    /** Wobbles per second. */
    frequency: 24,
  },
  audio: {
    /** 0 is silent, 1 is full. */
    volume: 0.6,
    /** Loudness of the engine against everything else, and its pitch in Hz standing still and at top speed. */
    engineVolume: 0.16,
    engineIdleHz: 38,
    engineTopHz: 92,
    /** Distance in blocks at which an explosion is half as loud. */
    halfDistance: 45,
    /** Blocks per second that sound travels; distant booms arrive late. 0 turns the delay off. */
    soundSpeed: 340,
  },
  /** How the turret is aimed. */
  controls: {
    /**
     * Off: the turret follows the mouse crosshair. On: no mouse needed; the turret stays
     * put on the hull, the arrow keys turn it and the camera sits behind the gun. T switches.
     */
    keyboardAim: false,
    /** Degrees per second the turret turns and the barrel rises while an arrow key is held. */
    keyAimTurnRate: 60,
    keyAimPitchRate: 25,
    /** How quickly the camera swings round behind the gun with keyboard aim. Higher is tighter. */
    keyAimCameraSharpness: 7,
    /**
     * Keyboard aim: the gun follows an enemy near its line by itself, and with none it
     * raises the barrel for the range to whatever it points at. L switches it.
     */
    aimAssist: true,
    /**
     * The gun picks up an enemy within this many degrees of its line and this many blocks,
     * and keeps one that goes out of view for `lockGrace` seconds. A tap of a turning key
     * moves on to the next enemy within `lockSwitchArc` degrees on that side.
     */
    lockCone: 18,
    lockRange: 90,
    lockGrace: 0.8,
    lockSwitchArc: 120,
    /**
     * With no enemy followed the barrel is set for what the gun points at: the first thing
     * in its line, looking down to reach level ground `assistRange` blocks out, between
     * `assistNearest` and `assistFarthest` blocks away.
     */
    assistRange: 40,
    assistNearest: 6,
    assistFarthest: 80,
    /**
     * Mouse aim: a shot that would be stopped more than this many blocks short of what the
     * crosshair is on is aimed through the crosshair at the thing in its way instead. Never
     * nearer than `aimNearest` blocks beyond the tank.
     */
    aimClearance: 1.5,
    aimNearest: 6,
  },
  /** Third-person camera that follows the tank. */
  chaseCamera: {
    /** Distance behind the tank, and the range the scroll wheel covers. */
    distance: 15,
    minDistance: 7,
    maxDistance: 34,
    /** Fraction of the distance added or removed per wheel notch. */
    zoomStep: 0.12,
    /** Height above the tank's underside that the camera orbits and looks past. */
    pivotHeight: 3.4,
    /** How far the view can tilt, in degrees: looking up, looking down, and at the start. */
    maxLookUp: 28,
    maxLookDown: 70,
    startLookDown: 14,
    /** Radians of rotation per pixel of mouse movement. */
    sensitivity: 0.0022,
    /** How quickly the camera catches up with the tank. Higher is tighter. */
    followSharpness: 14,
    /** How quickly the camera moves back out after an obstacle pushed it in. */
    distanceSharpness: 6,
    /** Gap kept between the camera and whatever is behind it. */
    collisionMargin: 0.5,
    /** Field of view and mouse-speed scale while right click is held. */
    aimFov: 32,
    aimSensitivityScale: 0.45,
    /** Extra field of view while boosting, and how quickly the field of view changes. */
    boostFov: 7,
    fovSharpness: 9,
    /**
     * How far ahead the crosshair looks for something to aim at. With nothing there, the
     * gun is laid on the line of sight `skyAimDistance` beyond the tank.
     */
    maxAimDistance: 400,
    skyAimDistance: 60,
  },
  fx: {
    maxParticles: 600,
    /** Pool for the bright, unlit particles of fire and muzzle flash. Fixed when the page loads. */
    maxGlowParticles: 300,
    /** Dust puffs per block travelled, per tread. */
    dustPerBlock: 1.8,
    dustSize: 0.24,
    /** Seconds a puff lasts. */
    dustLife: 0.7,
    /** Upward and sideways speed of a new puff, in blocks per second. */
    dustRise: 1.1,
    dustSpread: 0.8,
    /** Fraction of its speed a puff loses per second. */
    dustDrag: 1.5,
    /** How much a puff grows over its life, as a multiple of its size. */
    dustGrowth: 0.9,
    /** Dust takes the ground's colour, lightened towards this by the given fraction. */
    dustTint: '#e6dcc8',
    dustTintAmount: 0.55,
  },
  /** Free-fly debug camera (F). */
  flyCamera: {
    /** Blocks per second. */
    speed: 22,
    /** Speed multiplier while Shift is held. */
    fastMultiplier: 5,
    /** Radians of rotation per pixel of mouse movement. */
    sensitivity: 0.0022,
    /** How far away a block can be targeted, in blocks. */
    reach: 200,
  },
  /** The count of blocks destroyed, and the messages that pop up for feats. */
  score: {
    /** The first count that earns a message; later ones follow at 2.5, 5 and 10 times it, and so on. */
    firstMilestone: 100,
    /** A falling piece at least this many blocks tall is a tower; this many across and not tall, a bridge or roof. */
    towerHeight: 10,
    spanWidth: 12,
    /** Smaller falls than this many blocks earn no message. */
    minFall: 40,
    /** Seconds a message stays up, and the wait before another of the same kind may follow. */
    toastSeconds: 2.6,
    toastRepeat: 6,
  },
  /** The start screen and pause menu. */
  menu: {
    /**
     * The view behind the start screen: a camera circling the tank this far out and up, in
     * degrees per second, looking at a point `orbitLookUp` above it. The radius stays inside
     * `structures.spawnClearRadius`, where nothing can be in the way.
     */
    orbitRadius: 12.5,
    orbitHeight: 4.5,
    orbitLookUp: 4.5,
    orbitSpeed: 5,
    /** Limits of the settings sliders: mouse sensitivity in radians per pixel. */
    minSensitivity: 0.0006,
    maxSensitivity: 0.006,
  },
  /** Choosing a graphics quality for a machine that has not been given one. */
  quality: {
    /** Frame rate is measured over this many seconds, twice at most; below `minFps` the quality drops a level. */
    probeSeconds: 3,
    minFps: 45,
  },
  /**
   * Arcade mode: a timed fight between tanks in a ring around the middle of the map.
   * Most kills wins; blocks destroyed settle a tie.
   */
  arcade: {
    /**
     * Radius of the arena around the middle of the world, in blocks. In the village that
     * is the village itself, the hills around it and the near bank of the valley; in the
     * harbour, the yard, the piers and the water between them. Applies from the next round.
     */
    arenaRadius: 140,
    /**
     * Seconds a tank may spend outside the arena, or in the water, before it takes damage,
     * and the damage per second after that.
     */
    outsideGrace: 5,
    outsideDamage: 25,
    health: 100,
    /** Seconds before a destroyed tank comes back, and how long nothing can hurt it after that. */
    respawnSeconds: 3,
    shieldSeconds: 2.5,
    /** Seconds everyone waits at the start of a round. */
    countdownSeconds: 3,
    /** Damage to a tank at the centre of each weapon's blast. It falls away to nothing at the blast's edge. */
    damageCannon: 26,
    damageMachineGun: 3,
    damageMortar: 50,
    damageRockets: 14,
    damageMegaBomb: 150,
    /** A blast reaches tanks out to this multiple of its radius. */
    splashScale: 1.15,
    /** Height of what a shell can hit: the hull and the turret on it, in blocks. */
    hitHeight: 2.9,
    /** Tanks cannot drive closer to each other than this, middle to middle. */
    tankSpacing: 4.6,
    /** Crates on the ground at once, seconds before a taken one is replaced, and how close a tank must come to take one. */
    crates: 9,
    crateRespawn: 10,
    crateReach: 3.4,
    /** Shots in a crate of each kind. A rocket shot is a whole salvo. */
    ammoMortar: 4,
    ammoRockets: 2,
    ammoMegaBomb: 1,
    /** Of ten crates, how many hold each weapon. */
    shareMortar: 4,
    shareRockets: 4,
    shareMegaBomb: 2,
    /**
     * A tank destroyed by another leaves a heart where it stood: the health it gives
     * back to a tank that drives over it, and the seconds it lies there before it is gone.
     */
    repairHealth: 40,
    repairSeconds: 20,
    /** Tanks start, and come back, about this fraction of the way from the middle to the edge. */
    spawnRing: 0.55,
    /**
     * The respawn key puts a tank only on ground no more than this many blocks below the
     * middle of the arena: lower than that is the valley, which it gets out of only by the
     * road. No crate appears lower than that either.
     */
    unstickMaxDrop: 4,
    /** Seconds before the respawn key works again. */
    unstickCooldown: 5,
    /** Seconds a line stays in the list of who destroyed whom. */
    feedSeconds: 6,
    /** The blast a tank goes up in when it is destroyed. It hurts no one. */
    wreckRadius: 3,
    wreckPower: 2.2,
    /** How far the edge of the radar is from the player, in blocks. */
    radarRange: 150,
    wallColor: '#ff5a3c',
    /** Height of the wall of light around the arena, in blocks, and how see-through it is. */
    wallHeight: 58,
    wallOpacity: 0.5,
  },
  /** How the computer's tanks drive and fight. The three numbers in a row are for easy, normal and hard. */
  bots: {
    /** How far a shot may stray, as a fraction of the distance to the target. */
    aimErrorEasy: 0.11,
    aimErrorNormal: 0.065,
    aimErrorHard: 0.025,
    /** Seconds between picking a target and the first shot at it. */
    reactionEasy: 1.6,
    reactionNormal: 0.9,
    reactionHard: 0.35,
    /** Longest extra wait between shots, in seconds. */
    hesitationEasy: 2.2,
    hesitationNormal: 1,
    hesitationHard: 0.25,
    /** They close in when further from their target than `farRange`, back off inside `nearRange`, and circle in between. */
    nearRange: 16,
    farRange: 38,
    /** They do not shoot at anything further away than this. */
    maxRange: 85,
    /** The gun must be within this many degrees of its aim before they fire. */
    aimTolerance: 3,
    /** How far ahead they look for something in the way, in blocks. */
    lookAhead: 7,
    /**
     * They will not drive off a drop deeper than `maxDrop` blocks, nor down a slope that
     * falls more than `maxDescent` over the distance they look ahead: into the valley, say,
     * or a mega bomb's crater, which a tank cannot climb back out of. A road is not that steep.
     */
    maxDrop: 3,
    maxDescent: 5,
    /** A bot that has moved less than `stuckDistance` in `stuckSeconds` while trying to drive backs out. */
    stuckSeconds: 1.5,
    stuckDistance: 1.2,
    /** After backing out this many times in a row it is put back on open ground, as the respawn key does. */
    stuckLimit: 3,
    /**
     * A bot in a crater moves about without getting out. One that has been `trappedDepth`
     * blocks or more below the ground around it for `trappedSeconds`, wanting to drive,
     * without getting `trappedDistance` blocks from where it began is put back on open
     * ground too.
     */
    trappedSeconds: 6,
    trappedDistance: 12,
    trappedDepth: 1.5,
    /** A bot that has been in the water this long is put back on dry land, as the respawn key does. */
    soakedSeconds: 2,
    /** They go for a crate that is nearer than this when they have no special weapon. */
    crateRange: 45,
    /** Below this fraction of full health, they go for a heart that is nearer than `repairRange`. */
    repairBelow: 0.6,
    repairRange: 45,
    /** Seconds a bot keeps trying for a crate before deciding it cannot get there, and how long it then leaves crates alone. */
    cratePatience: 12,
    crateSulk: 15,
  },
  debug: {
    /** Updates per second of the text readout. */
    readoutRate: 8,
  },
};

export type Config = typeof config;

/** Dotted paths to every numeric value in the config, e.g. "render.fogNear". */
type NumericPaths<T, Prefix extends string = ''> = {
  [K in keyof T & string]: T[K] extends number
    ? `${Prefix}${K}`
    : T[K] extends object
      ? NumericPaths<T[K], `${Prefix}${K}.`>
      : never;
}[keyof T & string];

export type ConfigRange = readonly [min: number, max: number, step?: number];

/** The maps there are to play on: `config.world.map` is one of these. */
export const mapNames = ['village', 'harbour'] as const;
export type MapName = (typeof mapNames)[number];

/** Values that are one of a few words: what the debug panel offers for each, by dotted path. */
export const configOptions: Record<string, readonly string[]> = {
  'world.map': mapNames,
};

/** Graphics quality levels, lowest first. */
export const qualityLevels = ['low', 'medium', 'high'] as const;
export type Quality = (typeof qualityLevels)[number];

/**
 * What each graphics quality sets in `config.render`. Per-pixel work is what
 * costs on integrated graphics, so the levels differ mostly in resolution,
 * shadows and how far the view reaches. High is what `config.render` starts as.
 */
export const qualityPresets: Record<
  Quality,
  Pick<
    Config['render'],
    'maxPixelRatio' | 'shadows' | 'shadowMapSize' | 'shadowRange' | 'fogNear' | 'fogFar' | 'far'
  >
> = {
  low: {
    maxPixelRatio: 0.75,
    shadows: false,
    shadowMapSize: 1024,
    shadowRange: 50,
    fogNear: 90,
    fogFar: 260,
    far: 290,
  },
  medium: {
    maxPixelRatio: 1,
    shadows: true,
    shadowMapSize: 1024,
    shadowRange: 56,
    fogNear: 120,
    fogFar: 340,
    far: 375,
  },
  high: {
    maxPixelRatio: 1.5,
    shadows: true,
    shadowMapSize: 2048,
    shadowRange: 70,
    fogNear: 140,
    fogFar: 420,
    far: 460,
  },
};

/** The sections of the config that describe a weapon, in the order of their keys. */
export const weaponKeys = ['cannon', 'machineGun', 'mortar', 'rockets', 'megaBomb'] as const;
export type WeaponKey = (typeof weaponKeys)[number];
export type WeaponConfig = Config['cannon'];

/** The same sliders for each weapon. */
function weaponRanges<K extends WeaponKey>(key: K): Record<`${K}.${string}`, ConfigRange> {
  const ranges: Record<string, ConfigRange> = {
    shellSpeed: [10, 300, 5],
    shellGravity: [0, 80, 1],
    reload: [0.05, 20, 0.05],
    radius: [0.5, 16, 0.05],
    power: [0.5, 16, 0.1],
    penetration: [0, 3, 0.1],
    maxFlightTime: [1, 20, 0.5],
    burst: [1, 20, 1],
    burstInterval: [0, 1, 0.01],
    spread: [0, 15, 0.1],
    kick: [0, 4, 0.02],
    trail: [0, 4, 1],
    shellLength: [0.2, 3, 0.05],
    shellWidth: [0.05, 1.5, 0.01],
  };
  return Object.fromEntries(
    Object.entries(ranges).map(([name, range]) => [`${key}.${name}`, range]),
  ) as Record<`${K}.${string}`, ConfigRange>;
}

/** Slider limits for the debug panel. Values without an entry get a plain number field. */
export const configRanges: Partial<Record<NumericPaths<Config>, ConfigRange>> = {
  'sim.tickRate': [10, 240, 1],
  'sim.maxFrameTime': [0.05, 1, 0.01],
  'sim.timeScale': [0, 4, 0.05],
  'sim.slowMotion': [0.05, 1, 0.05],

  'render.fov': [30, 110, 1],
  'render.near': [0.01, 2, 0.01],
  'render.far': [100, 3000, 10],
  'render.maxPixelRatio': [0.5, 3, 0.25],
  'render.fogNear': [0, 1000, 5],
  'render.fogFar': [10, 2000, 5],
  'render.shadowMapSize': [512, 4096, 512],
  'render.shadowRange': [10, 200, 1],
  'render.glassOpacity': [0, 1, 0.01],
  'render.detail': [0, 1.5, 0.05],
  'render.waterOpacity': [0, 1, 0.01],

  'light.sunIntensity': [0, 8, 0.05],
  'light.sunAzimuth': [0, 360, 1],
  'light.sunElevation': [5, 89, 1],
  'light.hemiIntensity': [0, 4, 0.05],

  'mesh.maxWorkers': [1, 8, 1],
  'mesh.maxChunksPerFrame': [1, 64, 1],
  'mesh.maxInFlight': [1, 64, 1],
  'mesh.aoStrength': [0, 1, 0.01],
  'mesh.colorNoise': [0, 0.5, 0.01],

  'world.chunksX': [4, 32, 1],
  'world.chunksY': [2, 4, 1],
  'world.chunksZ': [4, 32, 1],

  'terrain.baseHeight': [4, 40, 1],
  'terrain.hillAmplitude': [0, 30, 0.5],
  'terrain.hillScale': [20, 400, 5],
  'terrain.detailAmplitude': [0, 10, 0.25],
  'terrain.detailScale': [5, 100, 1],
  'terrain.dirtDepth': [0, 10, 1],
  'terrain.sandLevel': [0, 40, 1],
  'terrain.villageHeight': [4, 40, 1],
  'terrain.villageRadius': [20, 200, 1],
  'terrain.villageBlend': [1, 150, 1],
  'terrain.valleyOffset': [40, 400, 1],
  'terrain.valleyMeander': [0, 100, 1],
  'terrain.valleyMeanderScale': [20, 600, 5],
  'terrain.valleyFloorHeight': [2, 30, 1],
  'terrain.valleyFloorWidth': [2, 80, 1],
  'terrain.valleyWallWidth': [1, 60, 1],

  'structures.edgeMargin': [2, 40, 1],
  'structures.spacing': [0, 20, 1],
  'structures.maxSiteRelief': [0, 12, 1],
  'structures.spawnClearRadius': [4, 40, 1],
  'structures.siteAttempts': [1, 500, 1],
  'structures.windowSill': [0, 4, 1],
  'structures.windowWidth': [1, 4, 1],
  'structures.windowHeight': [1, 4, 1],
  'structures.doorWidth': [1, 5, 1],
  'structures.doorHeight': [1, 5, 1],
  'structures.houses': [0, 60, 1],
  'structures.houseMinSize': [5, 15, 1],
  'structures.houseMaxSize': [5, 20, 1],
  'structures.houseMinWallHeight': [4, 10, 1],
  'structures.houseMaxWallHeight': [4, 12, 1],
  'structures.towers': [0, 30, 1],
  'structures.villageTowers': [0, 10, 1],
  'structures.towerMinSize': [5, 16, 1],
  'structures.towerMaxSize': [5, 20, 1],
  'structures.towerMinHeight': [8, 60, 1],
  'structures.towerMaxHeight': [8, 100, 1],
  'structures.towerFloorSpacing': [3, 10, 1],
  'structures.wallLength': [0, 400, 2],
  'structures.wallHeight': [2, 20, 1],
  'structures.wallThickness': [1, 6, 1],
  'structures.wallOffset': [0, 80, 1],
  'structures.bridgeWidth': [3, 15, 2],
  'structures.waterTowerLegHeight': [4, 30, 1],
  'structures.waterTowerTankRadius': [2, 8, 1],
  'structures.waterTowerTankHeight': [2, 15, 1],
  'structures.pyramids': [0, 10, 1],
  'structures.pyramidMinSize': [5, 61, 2],
  'structures.pyramidMaxSize': [5, 61, 2],
  'structures.pyramidMaxRelief': [0, 20, 1],
  'structures.trees': [0, 3000, 10],
  'structures.treeMinTrunk': [2, 10, 1],
  'structures.treeMaxTrunk': [2, 14, 1],
  'structures.treeLeafRadius': [1, 5, 0.1],
  'structures.treeLeafGaps': [0, 1, 0.05],

  'village.squareSize': [30, 80, 2],
  'village.roadWidth': [6, 14, 2],
  'village.laneWidth': [6, 12, 2],
  'village.roadWander': [0, 60, 1],
  'village.roadWanderScale': [20, 400, 5],
  'village.roadGrade': [1, 8, 0.5],
  'village.roadBank': [0, 24, 1],
  'village.laneRadius': [40, 140, 1],
  'village.laneWobble': [0, 0.3, 0.01],
  'village.setback': [1, 8, 1],
  'village.plotGap': [1, 12, 1],
  'village.alleys': [0, 1, 0.05],
  'village.outlying': [0, 1, 0.05],
  'village.barns': [0, 20, 1],
  'village.workshops': [0, 20, 1],
  'village.inns': [0, 6, 1],
  'village.farms': [0, 10, 1],
  'village.gateWidth': [5, 12, 1],
  'village.gateHeight': [4, 8, 1],
  'village.barnWidth': [11, 21, 1],
  'village.barnMinLength': [12, 40, 1],
  'village.barnMaxLength': [12, 40, 1],
  'village.barnWallHeight': [5, 12, 1],
  'village.barnThrough': [0, 1, 0.05],
  'village.farmWidth': [38, 60, 1],
  'village.farmDepth': [28, 50, 1],
  'village.yardWallHeight': [2, 8, 1],
  'village.churchTowerHeight': [14, 34, 1],
  'village.gardens': [0, 1, 0.05],
  'village.gardenDepth': [4, 16, 1],
  'village.gardenFence': [1, 5, 1],
  'village.fields': [0, 30, 1],
  'village.fieldMinSize': [12, 80, 1],
  'village.fieldMaxSize': [12, 80, 1],
  'village.hedgeHeight': [1, 6, 1],
  'village.fieldPerBale': [30, 1000, 10],
  'village.avenueSpacing': [6, 40, 1],
  'village.bigTrees': [0, 1, 0.02],
  'village.bushes': [0, 1, 0.02],
  'village.bigTreeMinTrunk': [4, 16, 1],
  'village.bigTreeMaxTrunk': [4, 20, 1],
  'village.bigTreeRadius': [3, 8, 0.5],

  'harbour.quayHeight': [8, 30, 1],
  'harbour.seaBedHeight': [2, 20, 1],
  'harbour.waterDrop': [0.2, 6, 0.1],
  'harbour.quayOffset': [30, 160, 1],
  'harbour.yardDepth': [30, 200, 1],
  'harbour.yardHalfWidth': [40, 230, 1],
  'harbour.apronWidth': [14, 40, 1],
  'harbour.lotWidth': [24, 90, 1],
  'harbour.lotDepth': [24, 90, 1],
  'harbour.laneWidth': [7, 24, 1],
  'harbour.hangars': [0, 12, 1],
  'harbour.tankFarms': [0, 6, 1],
  'harbour.offices': [0, 6, 1],
  'harbour.hangarWallHeight': [5, 16, 1],
  'harbour.hangarRoofRise': [0, 10, 1],
  'harbour.hangarDoorWidth': [6, 20, 1],
  'harbour.hangarDoorHeight': [3, 12, 1],
  'harbour.hangarBaySpacing': [3, 14, 1],
  'harbour.containerLength': [4, 14, 2],
  'harbour.containerSize': [3, 5, 1],
  'harbour.maxStack': [1, 5, 1],
  'harbour.containerGaps': [0, 1, 0.01],
  'harbour.aisleWidth': [6, 20, 1],
  'harbour.piers': [0, 6, 1],
  'harbour.pierLength': [10, 120, 1],
  'harbour.pierWidth': [10, 50, 1],
  'harbour.pierSpacing': [30, 160, 1],
  'harbour.pileSpacing': [3, 20, 1],
  'harbour.cranes': [0, 6, 1],
  'harbour.craneHeight': [12, 30, 1],
  'harbour.craneBoom': [6, 40, 1],
  'harbour.shipLength': [30, 100, 1],
  'harbour.shipBeam': [8, 24, 1],
  'harbour.hillHeight': [10, 40, 1],
  'harbour.hillAmplitude': [0, 20, 0.5],
  'harbour.hillScale': [20, 400, 5],
  'harbour.landBlend': [1, 150, 1],
  'harbour.bayDepth': [0, 120, 1],
  'harbour.beachWidth': [4, 80, 1],
  'harbour.wallHeight': [0, 10, 1],
  'harbour.gateWidth': [6, 30, 1],
  'harbour.trees': [0, 2000, 10],

  'tank.width': [2, 8, 0.5],
  'tank.height': [1, 4, 0.25],
  'tank.length': [3, 12, 0.5],
  'tank.topSpeed': [1, 40, 0.5],
  'tank.reverseSpeed': [1, 40, 0.5],
  'tank.acceleration': [1, 80, 1],
  'tank.brakeDeceleration': [1, 120, 1],
  'tank.coastDeceleration': [0, 80, 1],
  'tank.boostMultiplier': [1, 4, 0.05],
  'tank.turnRate': [10, 360, 5],
  'tank.turnAcceleration': [30, 3000, 30],
  'tank.slopeSlowdown': [0, 3, 0.05],
  'tank.maxStep': [0, 3, 0.25],
  'tank.collisionInset': [0, 1, 0.05],
  'tank.sampleSpacing': [0.3, 1.5, 0.05],
  'tank.maxTilt': [10, 80, 1],
  'tank.gravity': [1, 80, 1],
  'tank.bounce': [0, 1, 0.05],
  'tank.scrapeFriction': [0, 20, 0.5],
  'tank.turnNudge': [0, 0.5, 0.01],
  'tank.heightSmoothing': [1, 60, 1],
  'tank.tiltSmoothing': [1, 60, 1],
  'tank.turretTurnRate': [10, 720, 5],
  'tank.barrelPitchRate': [10, 360, 5],
  'tank.barrelMinPitch': [-30, 0, 1],
  'tank.barrelMaxPitch': [0, 85, 1],
  'tank.lobMinPitch': [30, 60, 1],
  'tank.lobMaxPitch': [45, 88, 1],
  'tank.respawnMinDistance': [0, 40, 1],
  'tank.respawnSearchRadius': [10, 200, 2],
  'tank.respawnRingRadius': [4, 40, 1],
  'tank.respawnMaxRise': [0, 30, 1],

  'tank.trackLinkSpacing': [0.15, 1, 0.01],
  'tank.recoilBarrel': [0, 1.5, 0.05],
  'tank.recoilHull': [0, 0.5, 0.01],
  'tank.recoilSpeed': [0, 10, 0.1],
  'tank.recoilRecovery': [1, 40, 0.5],

  ...weaponRanges('cannon'),
  ...weaponRanges('machineGun'),
  ...weaponRanges('mortar'),
  ...weaponRanges('rockets'),
  ...weaponRanges('megaBomb'),

  'ram.minSpeed': [1, 30, 0.5],
  'ram.power': [0, 5, 0.1],
  'ram.speedLoss': [0, 2, 0.05],
  'ram.reach': [0, 2, 0.05],
  'ram.shake': [0, 1, 0.01],

  'explosion.glassRadiusScale': [1, 4, 0.1],
  'explosion.flashTime': [0.02, 1, 0.01],
  'explosion.flashScale': [0.2, 3, 0.05],
  'explosion.fireCount': [0, 100, 1],
  'explosion.fireSpeed': [0, 60, 1],
  'explosion.fireLife': [0.05, 2, 0.05],
  'explosion.fireSize': [0.1, 2, 0.05],
  'explosion.smokeCount': [0, 60, 1],
  'explosion.smokeSpeed': [0, 20, 0.2],
  'explosion.smokeRise': [0, 10, 0.2],
  'explosion.smokeLife': [0.2, 8, 0.1],
  'explosion.smokeSize': [0.1, 4, 0.05],
  'explosion.smokeGrowth': [0, 6, 0.1],
  'explosion.muzzleCount': [0, 40, 1],
  'explosion.muzzleSpeed': [0, 60, 1],
  'explosion.muzzleLife': [0.02, 1, 0.01],
  'explosion.muzzleSize': [0.1, 2, 0.02],
  'explosion.muzzleFlashSize': [0, 5, 0.1],
  'explosion.muzzleFlashTime': [0.02, 0.5, 0.01],

  'explosion.sparkCount': [0, 60, 1],
  'explosion.sparkSpeed': [1, 40, 1],
  'explosion.sparkLife': [0.05, 2, 0.05],
  'explosion.sparkSize': [0.05, 0.6, 0.01],
  'explosion.shardsPerBlock': [0, 10, 1],
  'explosion.maxShards': [0, 200, 5],
  'explosion.shardSpeed': [1, 30, 1],
  'explosion.shardLife': [0.1, 4, 0.1],
  'explosion.shardSize': [0.05, 0.6, 0.01],
  'explosion.smolderMinRadius': [0.5, 12, 0.5],
  'explosion.smolderTime': [0, 20, 0.5],
  'explosion.smolderRate': [0, 30, 1],
  'explosion.trailSize': [0.05, 1.5, 0.01],
  'explosion.trailLife': [0.1, 3, 0.05],

  'debris.perExplosion': [0, 200, 1],
  'debris.maxBodies': [50, 2000, 50],
  'debris.minSize': [0.1, 1, 0.02],
  'debris.maxSize': [0.1, 1, 0.02],
  'debris.minLife': [0.5, 30, 0.5],
  'debris.maxLife': [0.5, 30, 0.5],
  'debris.fadeTime': [0.05, 3, 0.05],
  'debris.minSpeed': [0, 40, 0.5],
  'debris.maxSpeed': [0, 60, 0.5],
  'debris.lift': [0, 30, 0.5],
  'debris.spin': [0, 40, 1],
  'debris.restitution': [0, 1, 0.05],
  'debris.friction': [0, 2, 0.05],
  'debris.tankClearance': [0, 1, 0.05],

  'collapse.regionSize': [16, 128, 8],
  'collapse.minBlocks': [1, 64, 1],
  'collapse.maxBlocks': [200, 20000, 100],
  'collapse.splitSize': [4, 32, 1],
  'collapse.maxPieces': [4, 200, 1],
  'collapse.stepBudgetMs': [0, 16, 0.5],
  'collapse.life': [1, 60, 0.5],
  'collapse.breakSpeed': [2, 60, 0.5],
  'collapse.breakGrace': [0, 2, 0.05],
  'collapse.pieceSize': [2, 16, 1],
  'collapse.scatter': [0, 12, 0.5],
  'collapse.push': [0, 10, 0.1],
  'collapse.topple': [0, 4, 0.05],
  'collapse.blastReach': [1, 6, 0.1],
  'collapse.blastPush': [0, 40, 0.5],
  'collapse.punchRadius': [0, 6, 0.1],
  'collapse.punchPower': [0, 6, 0.1],
  'collapse.maxPunches': [0, 10, 1],
  'collapse.rubbleShare': [0, 1, 0.05],
  'collapse.maxRubble': [0, 60, 1],
  'collapse.dustPuffs': [0, 20, 1],
  'collapse.dustSize': [0.1, 3, 0.05],
  'collapse.dustLife': [0.1, 5, 0.1],
  'collapse.dustGrowth': [0, 4, 0.1],
  'collapse.landingPuffs': [0, 60, 1],
  'collapse.landingSpeed': [0, 20, 0.5],
  'collapse.friction': [0, 2, 0.05],
  'collapse.restitution': [0, 1, 0.05],

  'physics.gravity': [1, 80, 1],
  'physics.colliderIdleSteps': [10, 300, 5],

  'shake.max': [0, 3, 0.05],
  'shake.decay': [0.05, 2, 0.05],
  'shake.range': [10, 300, 5],
  'shake.roundRange': [0, 300, 5],
  'shake.fullRadius': [1, 10, 0.25],
  'shake.fire': [0, 1, 0.01],
  'shake.frequency': [5, 60, 1],

  'audio.volume': [0, 1, 0.01],
  'audio.engineVolume': [0, 1, 0.01],
  'audio.engineIdleHz': [15, 120, 1],
  'audio.engineTopHz': [30, 300, 1],
  'audio.halfDistance': [5, 200, 5],
  'audio.soundSpeed': [0, 1000, 10],

  'controls.keyAimTurnRate': [5, 240, 5],
  'controls.keyAimPitchRate': [5, 120, 1],
  'controls.keyAimCameraSharpness': [1, 30, 0.5],
  'controls.aimClearance': [0.25, 10, 0.25],
  'controls.aimNearest': [2, 30, 1],

  'chaseCamera.distance': [3, 60, 0.5],
  'chaseCamera.minDistance': [2, 30, 0.5],
  'chaseCamera.maxDistance': [10, 100, 1],
  'chaseCamera.zoomStep': [0.02, 0.5, 0.01],
  'chaseCamera.pivotHeight': [0, 10, 0.1],
  'chaseCamera.maxLookUp': [0, 89, 1],
  'chaseCamera.maxLookDown': [0, 89, 1],
  'chaseCamera.startLookDown': [-28, 70, 1],
  'chaseCamera.sensitivity': [0.0002, 0.01, 0.0001],
  'chaseCamera.followSharpness': [1, 60, 1],
  'chaseCamera.distanceSharpness': [1, 30, 0.5],
  'chaseCamera.collisionMargin': [0, 2, 0.05],
  'chaseCamera.aimFov': [10, 60, 1],
  'chaseCamera.aimSensitivityScale': [0.1, 1, 0.05],
  'chaseCamera.boostFov': [0, 30, 1],
  'chaseCamera.fovSharpness': [1, 30, 0.5],
  'chaseCamera.maxAimDistance': [50, 800, 10],
  'chaseCamera.skyAimDistance': [10, 300, 5],

  'fx.maxParticles': [50, 4000, 50],
  'fx.maxGlowParticles': [50, 2000, 50],
  'fx.dustPerBlock': [0, 6, 0.1],
  'fx.dustSize': [0.1, 2, 0.05],
  'fx.dustLife': [0.1, 4, 0.05],
  'fx.dustRise': [0, 6, 0.1],
  'fx.dustSpread': [0, 4, 0.1],
  'fx.dustDrag': [0, 10, 0.1],
  'fx.dustGrowth': [0, 4, 0.1],
  'fx.dustTintAmount': [0, 1, 0.05],

  'flyCamera.speed': [1, 100, 1],
  'flyCamera.fastMultiplier': [1, 20, 0.5],
  'flyCamera.sensitivity': [0.0002, 0.01, 0.0001],
  'flyCamera.reach': [5, 500, 5],

  'score.firstMilestone': [10, 1000, 10],
  'score.towerHeight': [4, 40, 1],
  'score.spanWidth': [4, 40, 1],
  'score.minFall': [1, 500, 1],
  'score.toastSeconds': [0.5, 10, 0.1],
  'score.toastRepeat': [0, 60, 1],

  'menu.orbitRadius': [5, 120, 0.5],
  'menu.orbitHeight': [1, 60, 0.5],
  'menu.orbitLookUp': [0, 20, 0.5],
  'menu.orbitSpeed': [0, 40, 0.5],

  'quality.probeSeconds': [1, 10, 0.5],
  'quality.minFps': [15, 60, 1],

  'debug.readoutRate': [1, 60, 1],
};
