// Overlay: the active pet drawn as a die-cut sticker on the floor of a transparent, click-through window.
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { appDataDir, join } from "@tauri-apps/api/path";
import { cursorPosition, getCurrentWindow, primaryMonitor } from "@tauri-apps/api/window";
import { drop, hop, isStill, nap, pose, step, wake, type Pet, type World } from "./behavior.ts";
import { snore, squeak } from "./sounds.ts";

type Pets = { pets: { id: string; flipped: boolean }[]; activeId: string | null };
type Settings = { size: number; speed: number; sounds: boolean; visible: boolean };

const OUTLINE = 2;
const FLOOR_GAP = 6; // room under the feet for the shadow
const DRAG_THRESHOLD = 4;
const HEART_MS = 1200;
const Z_EVERY_MS = 1600;
const SNORE_EVERY_MS = 6000;
const MAX_STEP_MS = 100; // longest time step, so a stalled frame can't teleport the pet
// Still (sitting, napping): no frames at all, just a clock check. Even a 10 fps redraw of a tiny sticker cost ~8% CPU.
const STILL_CHECK_MS = 250;
const NEAR = 150; // cursor this close to the pet is checked at 20 Hz, farther away at 4 Hz

const win = getCurrentWindow();
const canvas = document.querySelector("canvas")!;
const ctx = canvas.getContext("2d")!;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

let width = 0;
let height = 0;
let origin = { x: 0, y: 0 }; // window top-left in physical screen pixels
let scale = 1;
let speed = 40;
let sounds = false;
let lastSnore = 0;

let pet: Pet = { x: 0, dir: 1, mode: { kind: "sit", until: 0 }, since: 0 };
let photoFacing: 1 | -1 = 1; // -1 when the photo faces left
let facing: 1 | -1 = 1; // as drawn last frame, for hit-testing a mirrored sticker
let sticker: { canvas: HTMLCanvasElement; bitmap: ImageBitmap; alpha: Uint8ClampedArray; w: number; h: number } | null = null;
// While held, the pet follows the cursor instead of its behavior. x = centre, y = feet.
let drag: { x: number; y: number; dx: number; dy: number; startX: number; startY: number; moved: boolean; swing: number } | null = null;
let hearts: { x: number; y: number; vx: number; size: number; born: number }[] = [];
let lastZ = 0;
let drawnStill = ""; // the still pose already on the canvas; cleared to force a redraw
let ignoring = true;
let visible = true; // hidden (hotkey / menu bar): no drawing, no cursor polling

const floorY = () => height - FLOOR_GAP;
const world = (): World => ({ width, petWidth: sticker?.w ?? 0, speed });
const rand = Math.random;

/** Bake the cut-out plus its white outline once, at screen resolution; drawing it is then one drawImage. */
async function makeSticker(img: HTMLImageElement, petHeight: number) {
  const h = petHeight;
  const w = Math.round((img.width * petHeight) / img.height);
  const c = document.createElement("canvas");
  c.width = Math.ceil((w + OUTLINE * 2) * scale);
  c.height = Math.ceil((h + OUTLINE * 2) * scale);
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.scale(scale, scale);
  // Outline: stamp the silhouette in a ring around the pet, tint it white, then draw the pet on top.
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    g.drawImage(img, OUTLINE + Math.cos(a) * OUTLINE, OUTLINE + Math.sin(a) * OUTLINE, w, h);
  }
  g.globalCompositeOperation = "source-in";
  g.fillStyle = "#FFFFFF";
  g.fillRect(0, 0, w + OUTLINE * 2, h + OUTLINE * 2);
  g.globalCompositeOperation = "source-over";
  g.drawImage(img, OUTLINE, OUTLINE, w, h);
  // A bitmap stays on the GPU; drawing the CPU-side canvas itself re-uploaded it every frame.
  return { canvas: c, bitmap: await createImageBitmap(c), alpha: g.getImageData(0, 0, c.width, c.height).data, w: w + OUTLINE * 2, h: h + OUTLINE * 2 };
}

function drawHeart(x: number, y: number, size: number) {
  const s = size;
  ctx.beginPath();
  ctx.moveTo(x, y + s * 0.3);
  ctx.bezierCurveTo(x, y, x - s / 2, y, x - s / 2, y + s * 0.3);
  ctx.bezierCurveTo(x - s / 2, y + s * 0.6, x, y + s * 0.8, x, y + s);
  ctx.bezierCurveTo(x, y + s * 0.8, x + s / 2, y + s * 0.6, x + s / 2, y + s * 0.3);
  ctx.bezierCurveTo(x + s / 2, y, x, y, x, y + s * 0.3);
  ctx.fill();
  ctx.stroke();
}

function spawnHearts(now: number) {
  if (!sticker || reducedMotion.matches) return;
  const count = 3 + Math.floor(rand() * 3);
  for (let i = 0; i < count; i++) {
    hearts.push({
      x: pet.x + (rand() - 0.5) * sticker.w * 0.5,
      y: floorY() - sticker.h * 0.8,
      vx: (rand() - 0.5) * 30,
      size: 9 + rand() * 5,
      born: now + i * 60,
    });
  }
}

/** Where the pet's feet are: the cursor while held, else the floor. */
function feet() {
  return drag?.moved ? { x: drag.x, y: drag.y } : { x: pet.x, y: floorY() };
}

/**
 * Move the canvas to cover the pet at (x, top of its feet minus lift), from above its head down to the floor.
 * The canvas is only pet-sized: a full-screen canvas made every frame cost ~8% CPU while just sitting.
 * Drawing code keeps using screen coordinates through the canvas transform.
 */
function place(x: number, y: number) {
  if (!sticker) return;
  const r = Math.ceil(Math.max(sticker.w, sticker.h) * 1.3); // the sticker under any rotation and squash; hearts and Zzz fit too
  const top = Math.min(y - r, floorY() - sticker.h - 80);
  const h = Math.ceil((height - top) / 32) * 32; // grows in steps while lifted, so dragging doesn't resize every frame
  const left = Math.round(x) - r;
  const [cw, ch] = [Math.round(2 * r * scale), Math.round(h * scale)];
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
    canvas.style.width = `${2 * r}px`;
    canvas.style.height = `${h}px`;
  }
  canvas.style.transform = `translate(${left}px, ${height - h}px)`;
  ctx.setTransform(scale, 0, 0, scale, -left * scale, -(height - h) * scale);
}

function draw(now: number) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!sticker) return;
  const { x, y } = feet();
  const p = drag?.moved ? { lift: 0, rotate: drag.swing, scaleX: 1, scaleY: 1, flip: false } : pose(pet, now, reducedMotion.matches);
  place(x, y - p.lift);

  // Soft oval shadow on the floor, staying put while the pet is lifted.
  const rx = sticker.w * 0.4;
  ctx.save();
  ctx.translate(x, floorY());
  ctx.scale(1, 0.18);
  const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  shadow.addColorStop(0, "rgba(31, 42, 54, 0.28)");
  shadow.addColorStop(1, "rgba(31, 42, 54, 0)");
  ctx.fillStyle = shadow;
  ctx.fillRect(-rx, -rx, rx * 2, rx * 2);
  ctx.restore();

  facing = ((p.flip ? -pet.dir : pet.dir) * photoFacing) as 1 | -1;
  ctx.save();
  ctx.translate(x, y - p.lift);
  ctx.rotate(p.rotate);
  ctx.scale(p.scaleX * facing, p.scaleY);
  ctx.drawImage(sticker.bitmap, -sticker.w / 2, -sticker.h, sticker.w, sticker.h);
  ctx.restore();

  // Hearts float up and fade.
  hearts = hearts.filter((h) => now - h.born < HEART_MS);
  ctx.fillStyle = "#F28CA8";
  ctx.strokeStyle = "#FFFFFF";
  ctx.lineWidth = 1.5;
  for (const h of hearts) {
    const t = (now - h.born) / HEART_MS;
    if (t < 0) continue;
    ctx.globalAlpha = 1 - t * t;
    drawHeart(h.x + h.vx * t, h.y - 50 * t, h.size);
  }
  ctx.globalAlpha = 1;
}

/** A "z" that drifts up and fades by CSS animation (styles.css), so napping needs no frames. */
function spawnZ(x: number, y: number) {
  const z = document.createElement("span");
  z.className = "z";
  z.textContent = "z";
  z.style.left = `${x}px`;
  z.style.top = `${y}px`;
  z.addEventListener("animationend", () => z.remove());
  document.body.append(z);
}

/** True over a visible pixel of the sticker, so transparent corners never eat clicks. Ignores the small bob and rock. */
function overPet(x: number, y: number) {
  if (!sticker) return false;
  const f = feet();
  if (!drag && pet.mode.kind === "fall") f.y -= pet.mode.h;
  let lx = x - (f.x - sticker.w / 2);
  const ly = y - (f.y - sticker.h);
  if (lx < 0 || ly < 0 || lx >= sticker.w || ly >= sticker.h) return false;
  if (facing < 0) lx = sticker.w - 1 - lx;
  const px = Math.floor(lx * scale);
  const py = Math.floor(ly * scale);
  return sticker.alpha[(py * sticker.canvas.width + px) * 4 + 3] > 32;
}

/** Roughly within reach of the pet, including where it is mid-fall. */
function nearPet(x: number, y: number) {
  if (!sticker) return false;
  const lift = pet.mode.kind === "fall" ? pet.mode.h : 0;
  return Math.abs(x - pet.x) < sticker.w / 2 + NEAR && y > floorY() - lift - sticker.h - NEAR;
}

let last = 0;
function tick(now: number) {
  if (!visible) return; // restarted by start() when shown again
  if (sticker && !drag) pet = step(pet, world(), now, Math.min(now - last, MAX_STEP_MS), rand);
  if (sticker && pet.mode.kind === "nap" && now - lastZ > Z_EVERY_MS) {
    lastZ = now;
    spawnZ(pet.x + facing * sticker.w * 0.25, floorY() - sticker.h * 0.85 - 14);
  }
  if (sounds && sticker && pet.mode.kind === "nap" && now - lastSnore > SNORE_EVERY_MS) {
    lastSnore = now;
    snore();
  }
  last = now;
  const still = isStill(pet) && !drag && !hearts.length;
  const key = still ? JSON.stringify(pet) : "";
  if (!still || key !== drawnStill) draw(now);
  drawnStill = key;
  const breath = still && !reducedMotion.matches ? (pet.mode.kind === "nap" ? "breathe-deep" : "breathe") : "";
  if (canvas.className !== breath) canvas.className = breath; // even an unchanged assignment costs a style update
  if (still) setTimeout(() => tick(performance.now()), STILL_CHECK_MS);
  else requestAnimationFrame(tick);
}

async function setIgnore(ignore: boolean) {
  if (ignore === ignoring) return;
  ignoring = ignore;
  await win.setIgnoreCursorEvents(ignore);
}

// Ignored windows get no mouse events, so poll the cursor to know when it's over the pet.
async function pollCursor() {
  if (!visible) return;
  let near = true;
  if (!drag) {
    const c = await cursorPosition();
    const x = (c.x - origin.x) / scale;
    const y = (c.y - origin.y) / scale;
    await setIgnore(!overPet(x, y));
    near = nearPet(x, y);
  }
  setTimeout(pollCursor, near ? 50 : 250);
}

canvas.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || !overPet(e.clientX, e.clientY)) return;
  canvas.setPointerCapture(e.pointerId);
  const f = feet();
  drag = { ...f, dx: f.x - e.clientX, dy: f.y - e.clientY, startX: e.clientX, startY: e.clientY, moved: false, swing: 0 };
});

canvas.addEventListener("pointermove", (e) => {
  if (!drag) return;
  if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > DRAG_THRESHOLD) drag.moved = true;
  // Swing: lean against the direction of travel, eased so it settles when the cursor stops.
  const target = Math.max(-0.35, Math.min(0.35, -(e.clientX + drag.dx - drag.x) * 0.03));
  drag.swing += (target - drag.swing) * 0.3;
  drag.x = e.clientX + drag.dx;
  drag.y = e.clientY + drag.dy;
});

canvas.addEventListener("pointerup", () => {
  if (!drag) return;
  const now = performance.now();
  if (drag.moved && sticker) {
    const half = sticker.w / 2;
    pet = drop(pet, Math.min(Math.max(drag.x, half), width - half), Math.max(0, floorY() - drag.y), now, rand);
  } else if (pet.mode.kind !== "fall") {
    pet = hop(pet, now);
    spawnHearts(now);
    if (sounds) squeak();
  }
  drag = null;
});

canvas.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  if (overPet(e.clientX, e.clientY)) invoke("show_pet_menu");
});

async function loadSettingsAndSticker(): Promise<void> {
  const [{ pets, activeId }, settings] = await Promise.all([invoke<Pets>("list_pets"), invoke<Settings>("get_settings")]);
  speed = settings.speed;
  sounds = settings.sounds;
  visible = settings.visible;
  if (!activeId) {
    sticker = null; // no pets yet (or the last one was removed): nothing on screen
    drawnStill = "";
    return;
  }
  photoFacing = pets.find((p) => p.id === activeId)?.flipped ? -1 : 1;
  const path = await join(await appDataDir(), "pets", activeId, "cutout.png");
  const img = new Image();
  img.crossOrigin = "anonymous"; // the asset protocol is another origin; without this the canvas is tainted and hit-testing can't read pixels
  img.src = convertFileSrc(path);
  await img.decode();
  sticker = await makeSticker(img, settings.size);
  drawnStill = "";
}

/** Cover the main display's work area. Rerun when the Dock moves or hides, or the resolution changes. */
async function layout() {
  const monitor = await primaryMonitor();
  if (!monitor) return; // e.g. mid display change: keep the old layout and retry next time
  // Work area excludes the menu bar and Dock, so the window's bottom edge is the floor.
  const { position, size } = monitor.workArea;
  if (position.x === origin.x && position.y === origin.y && size.width / monitor.scaleFactor === width && size.height / monitor.scaleFactor === height && monitor.scaleFactor === scale) return;
  const resized = scale !== monitor.scaleFactor;
  origin = { x: position.x, y: position.y };
  scale = monitor.scaleFactor;
  await win.setPosition(position);
  await win.setSize(size);
  width = size.width / scale;
  height = size.height / scale;
  if (sticker) {
    const half = sticker.w / 2;
    pet = { ...pet, x: Math.min(Math.max(pet.x, half), width - half) }; // still on screen if it got narrower
  }
  if (resized && sticker) await loadSettingsAndSticker(); // the sticker is baked at screen resolution
  drawnStill = "";
}

async function init() {
  await layout();
  if (!width) throw new Error("No primary monitor");

  await loadSettingsAndSticker();
  const now = performance.now();
  pet = { x: width / 2, dir: 1, mode: { kind: "sit", until: now + 1500 }, since: now };

  await listen<boolean>("visibility-changed", ({ payload }) => {
    const wasVisible = visible;
    visible = payload;
    if (visible && !wasVisible) start();
  });
  // Pet switched, renamed, flipped or removed; or size/speed changed in settings.
  await listen("pets-changed", () => loadSettingsAndSticker());
  await listen("settings-changed", () => loadSettingsAndSticker());

  await listen<boolean>("idle-changed", ({ payload: idle }) => {
    const now = performance.now();
    pet = idle ? nap(pet, world(), now) : wake(pet, now);
  });
  if (await invoke<boolean>("is_napping")) pet = nap(pet, world(), performance.now());

  // shortcut: polls the work area every 3 s; a native NSApplicationDidChangeScreenParametersNotification listener would be instant.
  setInterval(() => visible && layout(), 3000);

  await win.setIgnoreCursorEvents(true);
  if (visible) {
    await win.show();
    start();
  }
}

/** Start drawing and cursor polling; both stop by themselves while hidden. */
function start() {
  drawnStill = "";
  last = performance.now();
  requestAnimationFrame(tick);
  pollCursor();
}

init();
