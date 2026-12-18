import assert from "node:assert/strict";
import { test } from "node:test";
import { drop, hop, HOP_MS, isStill, nap, next, step, wake, WAKE_MS, type Pet, type World } from "./behavior.ts";

const world: World = { width: 1000, petWidth: 100, speed: 40 };
const fixed = (v: number) => () => v;
const pet = (mode: Pet["mode"], x = 500, dir: 1 | -1 = 1): Pet => ({ x, dir, mode, since: 0 });

/** Run `step` at 60 fps until `done` or the time limit. */
function run(p: Pet, rand: () => number, done: (p: Pet) => boolean, limitMs = 120_000) {
  for (let now = 0; now < limitMs; now += 16) {
    p = step(p, world, now, 16, rand);
    if (done(p)) return p;
  }
  throw new Error(`gave up in mode ${JSON.stringify(p.mode)} at x=${p.x}`);
}

test("walk ends in sit", () => {
  assert.equal(next(pet({ kind: "walk", until: 0 }), world, 0, fixed(0.5)).mode.kind, "sit");
});

test("sit leads to peek, turn or walk depending on the roll", () => {
  const after = (r: number) => next(pet({ kind: "sit", until: 0 }), world, 0, fixed(r)).mode.kind;
  assert.equal(after(0.1), "peek");
  assert.equal(after(0.3), "turn");
  assert.equal(after(0.9), "walk");
});

test("turn flips direction then walks", () => {
  const p = next(pet({ kind: "turn", until: 0 }, 500, 1), world, 0, fixed(0.5));
  assert.equal(p.dir, -1);
  assert.equal(p.mode.kind, "walk");
});

test("walking moves at the set speed", () => {
  const p = step(pet({ kind: "walk", until: Infinity }, 500, 1), world, 1000, 1000, fixed(0.5));
  assert.equal(p.x, 540);
});

test("walking into the right edge peeks: out, hide, half back in, look, walk in", () => {
  let p = pet({ kind: "walk", until: Infinity }, 900, 1);
  const phases: string[] = [];
  p = run(p, fixed(0.5), (q) => {
    const label = q.mode.kind === "peek" ? `peek:${q.mode.phase}` : q.mode.kind;
    if (phases.at(-1) !== label) phases.push(label);
    return q.mode.kind === "walk" && phases.length > 1;
  });
  assert.deepEqual(phases, ["walk", "peek:out", "peek:hide", "peek:in", "peek:look", "walk"]);
  assert.equal(p.dir, -1, "walks back in, away from the edge");
});

test("hidden fully off screen, then half visible", () => {
  let p = pet({ kind: "peek", phase: "out", side: -1, until: Infinity }, 100, -1);
  p = run(p, fixed(0.5), (q) => q.mode.kind === "peek" && q.mode.phase === "hide");
  assert.equal(p.x, -50);
  p = run(p, fixed(0.5), (q) => q.mode.kind === "peek" && q.mode.phase === "look");
  assert.equal(p.x, 0);
});

test("after a peek it walks inward without peeking again straight away", () => {
  const p = step(pet({ kind: "walk", until: Infinity }, 0, 1), world, 0, 16, fixed(0.5));
  assert.equal(p.mode.kind, "walk");
});

test("stays on screen over a long random run, except while peeking", () => {
  let seed = 1;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  let p = pet({ kind: "walk", until: 5000 }, 500, 1);
  for (let now = 0; now < 30 * 60_000; now += 16) {
    p = step(p, world, now, 16, rand);
    if (p.mode.kind !== "peek") assert.ok(p.x >= 0 && p.x <= world.width, `x=${p.x} in ${p.mode.kind}`);
  }
});

test("a hop resumes the walk it interrupted, with the same time left", () => {
  const walking = pet({ kind: "walk", until: 3000 });
  let p = hop(walking, 1000);
  assert.equal(p.mode.kind, "hop");
  p = step(p, world, 1000 + HOP_MS, 16, fixed(0.5));
  assert.deepEqual(p.mode, { kind: "walk", until: 3000 + HOP_MS });
  assert.equal(p.x, 500, "does not travel while hopping");
});

/** Drop from `h`; return how many times it bounced, the peak of the first bounce, and where it ended. */
function dropStats(h: number) {
  let p = drop(pet({ kind: "walk", until: Infinity }), 300, h, 0, fixed(0.5));
  let bounces = 0;
  let firstPeak = 0;
  let lastImpact = -Infinity;
  for (let now = 0; p.mode.kind === "fall"; now += 16) {
    p = step(p, world, now, 16, fixed(0.5));
    if (p.mode.kind !== "fall") break;
    assert.ok(p.mode.h >= 0, "never below the floor");
    if (p.mode.impactAt !== lastImpact) {
      lastImpact = p.mode.impactAt;
      bounces++;
    }
    if (bounces === 1) firstPeak = Math.max(firstPeak, p.mode.h);
  }
  return { bounces, firstPeak, end: p };
}

test("a drop falls, bounces, then sits on the floor where it was dropped", () => {
  const { end } = dropStats(400);
  assert.equal(end.mode.kind, "sit");
  assert.equal(end.x, 300);
});

test("higher drops bounce higher and more often", () => {
  const low = dropStats(60);
  const high = dropStats(600);
  assert.ok(high.bounces > low.bounces, `bounces: low ${low.bounces}, high ${high.bounces}`);
  assert.ok(high.firstPeak > low.firstPeak * 5, `first bounce: low ${low.firstPeak}, high ${high.firstPeak}`);
});

test("a drop right at the floor just sits", () => {
  assert.equal(drop(pet({ kind: "walk", until: Infinity }), 300, 1, 0, fixed(0.5)).mode.kind, "sit");
});

test("a nap lasts until wake, then it stretches and sits", () => {
  let p = nap(pet({ kind: "walk", until: 1000 }), world, 0);
  for (let now = 0; now < 10 * 60_000; now += 1000) p = step(p, world, now, 1000, fixed(0.5));
  assert.equal(p.mode.kind, "nap");
  assert.equal(p.x, 500, "doesn't move while napping");
  p = wake(p, 600_000);
  assert.equal(p.mode.kind, "wake");
  p = step(p, world, 600_000 + WAKE_MS, 16, fixed(0.5));
  assert.equal(p.mode.kind, "sit");
});

test("a pet hidden mid-peek naps back on screen", () => {
  const p = nap(pet({ kind: "peek", phase: "hide", side: -1, until: 5000 }, -50, 1), world, 0);
  assert.equal(p.x, 50);
});

test("wake does nothing to a pet that isn't napping", () => {
  const walking = pet({ kind: "walk", until: 1000 });
  assert.equal(wake(walking, 0), walking);
});

test("only poses with nothing to animate count as still (the overlay stops drawing for them)", () => {
  assert.ok(isStill(pet({ kind: "sit", until: 1000 })));
  assert.ok(isStill(nap(pet({ kind: "sit", until: 1000 }), world, 0)));
  assert.ok(!isStill(pet({ kind: "walk", until: 1000 })));
  assert.ok(!isStill(wake(nap(pet({ kind: "sit", until: 1000 }), world, 0), 0)));
  assert.ok(!isStill(pet({ kind: "peek", phase: "out", side: 1, until: 1000 })));
});
