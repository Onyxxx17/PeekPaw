import assert from "node:assert/strict";
import { test } from "node:test";
import { next, step, type Pet, type World } from "./behavior.ts";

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
