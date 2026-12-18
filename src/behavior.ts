// The pet's behavior: what it does next and where it is. Pure, so it's testable without a screen.
// Times are ms, distances are logical px. `dir` 1 = facing/moving right, -1 = left.

export type Dir = 1 | -1;

export type Mode =
  | { kind: "walk"; until: number }
  | { kind: "sit"; until: number }
  | { kind: "turn"; until: number }
  // Clicked: squash, jump, land, then carry on with what it was doing.
  | { kind: "hop"; until: number; prev: Mode }
  // Dropped: `h` px above the floor, `vy` px/s upwards; bounces until the impact is too soft.
  | { kind: "nap"; until: number }
  // Back from a nap: a slow stretch, then sit.
  | { kind: "wake"; until: number }
  | { kind: "fall"; h: number; vy: number; impactAt: number; impactSpeed: number; until: number }
  // Peek: walk off the `side` edge, stay hidden, come back until half visible, look around, then walk in.
  | { kind: "peek"; phase: "out" | "hide" | "in" | "look"; side: Dir; until: number };

export type Pet = { x: number; dir: Dir; mode: Mode; since: number };

/** Screen width, pet sticker width, and walking speed in px/s. */
export type World = { width: number; petWidth: number; speed: number };

export const TURN_MS = 250;
export const HOP_MS = 450;
export const WAKE_MS = 900;
const HOP_HEIGHT = 30;
const GRAVITY = 2400; // px/s²
const BOUNCE = 0.5; // share of speed kept on impact: each bounce reaches a quarter of the last height
const MIN_BOUNCE_SPEED = 150; // px/s; softer impacts just land
const IMPACT_MS = 120;

const between = (rand: () => number, min: number, max: number) => min + rand() * (max - min);
const nearestSide = (pet: Pet, world: World): Dir => (pet.x < world.width / 2 ? -1 : 1);

function enter(pet: Pet, mode: Mode, now: number): Pet {
  return { ...pet, mode, since: now };
}

function startWalk(pet: Pet, now: number, rand: () => number): Pet {
  return enter(pet, { kind: "walk", until: now + between(rand, 6000, 16000) }, now);
}

function startPeek(pet: Pet, side: Dir, now: number): Pet {
  return enter({ ...pet, dir: side }, { kind: "peek", phase: "out", side, until: Infinity }, now);
}

/** Clicked: hop, then resume the current mode. */
export function hop(pet: Pet, now: number): Pet {
  const prev = pet.mode.kind === "hop" ? pet.mode.prev : pet.mode;
  return enter(pet, { kind: "hop", until: now + HOP_MS, prev }, now);
}

/** Let go `h` px above the floor at `x`. */
export function drop(pet: Pet, x: number, h: number, now: number, rand: () => number): Pet {
  pet = { ...pet, x };
  if (h < 2) return enter(pet, { kind: "sit", until: now + between(rand, 2000, 5000) }, now);
  return enter(pet, { kind: "fall", h, vy: 0, impactAt: -Infinity, impactSpeed: 0, until: Infinity }, now);
}

/** The user went idle: settle down on screen (a hidden or falling pet naps where it would land). */
export function nap(pet: Pet, world: World, now: number): Pet {
  const half = world.petWidth / 2;
  const x = Math.min(Math.max(pet.x, half), world.width - half);
  return enter({ ...pet, x }, { kind: "nap", until: Infinity }, now);
}

/** The user is back. */
export function wake(pet: Pet, now: number): Pet {
  return pet.mode.kind === "nap" ? enter(pet, { kind: "wake", until: now + WAKE_MS }, now) : pet;
}

/** What comes after a mode that has run its course. */
export function next(pet: Pet, world: World, now: number, rand: () => number): Pet {
  const m = pet.mode;
  switch (m.kind) {
    case "walk":
      return enter(pet, { kind: "sit", until: now + between(rand, 2000, 5000) }, now);
    case "sit": {
      const r = rand();
      if (r < 1 / 6) return startPeek(pet, nearestSide(pet, world), now);
      if (r < 1 / 6 + 0.25) return enter(pet, { kind: "turn", until: now + TURN_MS }, now);
      return startWalk(pet, now, rand);
    }
    case "turn":
      return startWalk({ ...pet, dir: (-pet.dir) as Dir }, now, rand);
    case "hop":
      // Resume what it was doing, with the same time left.
      return { ...pet, mode: { ...m.prev, until: m.prev.until + HOP_MS } as Mode, since: now };
    case "nap":
      return pet; // only `wake` ends a nap
    case "wake":
    case "fall":
      return enter(pet, { kind: "sit", until: now + between(rand, 2000, 5000) }, now);
    case "peek":
      switch (m.phase) {
        case "out": // fully hidden: turn to face back in while out of sight
          return enter({ ...pet, dir: (-m.side) as Dir }, { ...m, phase: "hide", until: now + between(rand, 2000, 4000) }, now);
        case "hide":
          return enter(pet, { ...m, phase: "in", until: Infinity }, now);
        case "in":
          return enter(pet, { ...m, phase: "look", until: now + between(rand, 1000, 2000) }, now);
        case "look":
          return startWalk(pet, now, rand);
      }
  }
}

/** Advance `dt` ms: move, and switch mode when the current one ends. */
export function step(pet: Pet, world: World, now: number, dt: number, rand: () => number): Pet {
  const m = pet.mode;
  const half = world.petWidth / 2;
  const moving = m.kind === "walk" || (m.kind === "peek" && (m.phase === "out" || m.phase === "in"));
  let x = moving ? pet.x + (pet.dir * world.speed * dt) / 1000 : pet.x;

  if (m.kind === "fall") {
    let vy = m.vy - (GRAVITY * dt) / 1000;
    let h = m.h + (vy * dt) / 1000;
    let { impactAt, impactSpeed } = m;
    if (h <= 0) {
      h = 0;
      if (-vy * BOUNCE < MIN_BOUNCE_SPEED) return next({ ...pet, mode: { ...m, h: 0, vy: 0 } }, world, now, rand);
      impactSpeed = -vy;
      vy = -vy * BOUNCE;
      impactAt = now;
    }
    return { ...pet, mode: { ...m, h, vy, impactAt, impactSpeed } };
  }

  if (m.kind === "walk") {
    // Walking into an edge turns into a peek off that edge. Walking away from one (after a peek) is fine.
    if ((x <= half && pet.dir < 0) || (x >= world.width - half && pet.dir > 0)) return startPeek({ ...pet, x: Math.min(Math.max(x, half), world.width - half) }, pet.dir, now);
  } else if (m.kind === "peek" && m.phase === "out") {
    const hidden = m.side < 0 ? -half : world.width + half;
    if ((x - hidden) * m.side >= 0) return next({ ...pet, x: hidden }, world, now, rand);
  } else if (m.kind === "peek" && m.phase === "in") {
    const halfVisible = m.side < 0 ? 0 : world.width; // centre on the edge
    if ((x - halfVisible) * m.side <= 0) return next({ ...pet, x: halfVisible }, world, now, rand);
  }

  pet = { ...pet, x };
  return now >= m.until ? next(pet, world, now, rand) : pet;
}

/** Modes that need every frame; the rest (sitting, hidden, looking) only breathe, so a slow redraw is enough. */
export function isMoving(pet: Pet) {
  const m = pet.mode;
  return (
    m.kind === "walk" || m.kind === "turn" || m.kind === "hop" || m.kind === "fall" ||
    (m.kind === "peek" && (m.phase === "out" || m.phase === "in"))
  );
}

/** Procedural pose for drawing: vertical lift, rotation (rad), scale around the feet, and whether to mirror `dir`. */
/** Nothing to animate frame by frame: the overlay draws once and breathes with CSS. */
export function isStill(pet: Pet) {
  const m = pet.mode;
  return m.kind === "sit" || m.kind === "nap" || (m.kind === "peek" && (m.phase === "hide" || m.phase === "look"));
}

/** Breathing for still poses is a CSS animation in the overlay, so these poses don't change over time. */
export function pose(pet: Pet, now: number, reducedMotion: boolean) {
  const t = (now - pet.since) / 1000;
  const m = pet.mode;
  if (m.kind === "hop") {
    // 0–15% squash, 15–85% in the air (stretched), 85–100% land squash.
    const p = Math.min(t * 1000, HOP_MS) / HOP_MS;
    if (p < 0.15 || p > 0.85) return { lift: 0, rotate: 0, scaleX: 1.08, scaleY: 0.88, flip: false };
    const air = (p - 0.15) / 0.7;
    return { lift: 4 * air * (1 - air) * HOP_HEIGHT, rotate: 0, scaleX: 0.96, scaleY: 1.06, flip: false };
  }
  if (m.kind === "nap") {
    // Settled lower.
    return { lift: 0, rotate: 0, scaleX: 1.04, scaleY: 0.92, flip: false };
  }
  if (m.kind === "wake") {
    // Stretch tall, then ease back to normal.
    const p = Math.min(t * 1000, WAKE_MS) / WAKE_MS;
    const s = Math.sin(p * Math.PI);
    return { lift: 0, rotate: 0, scaleX: 1 - 0.05 * s, scaleY: 0.92 + 0.08 * p + 0.08 * s, flip: false };
  }
  if (m.kind === "fall") {
    // Harder landings squash more: up to 30% at ~2000 px/s (a drop from most of the screen).
    const squash = now - m.impactAt < IMPACT_MS ? Math.min(0.3, m.impactSpeed / 6500) : 0;
    return { lift: m.h, rotate: 0, scaleX: 1 + squash * 0.7, scaleY: 1 - squash, flip: false };
  }
  if (isMoving(pet) && m.kind !== "turn") {
    if (reducedMotion) return { lift: 0, rotate: 0, scaleX: 1, scaleY: 1, flip: false };
    const phase = t * 2 * Math.PI * 2; // 2 Hz
    return { lift: Math.abs(Math.sin(phase)) * 3, rotate: Math.sin(phase) * (3 * Math.PI) / 180, scaleX: 1, scaleY: 1, flip: false };
  }
  if (m.kind === "turn") {
    // Squash in, flip at the midpoint (dir already flipped on exit), squash out.
    const p = Math.min(t * 1000, TURN_MS) / TURN_MS;
    return { lift: 0, rotate: 0, scaleX: 1 - 0.15 * Math.sin(p * Math.PI), scaleY: 1, flip: p > 0.5 };
  }
  return { lift: 0, rotate: 0, scaleX: 1, scaleY: 1, flip: false };
}
