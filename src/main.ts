// Overlay: the active pet drawn as a die-cut sticker on the floor of a transparent, click-through window.
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { appDataDir, join } from "@tauri-apps/api/path";
import { cursorPosition, getCurrentWindow, primaryMonitor } from "@tauri-apps/api/window";
import { drop, hop, isMoving, nap, pose, step, wake, type Pet, type World } from "./behavior.ts";
import { snore, squeak } from "./sounds.ts";

type Pets = { pets: { id: string; flipped: boolean }[]; activeId: string | null };
type Settings = { size: number; speed: number; sounds: boolean; visible: boolean };

const OUTLINE = 2;
const FLOOR_GAP = 6; // room under the feet for the shadow
const DRAG_THRESHOLD = 4;
const HEART_MS = 1200;
const Z_MS = 3000;
const Z_EVERY_MS = 1600;
const SNORE_EVERY_MS = 6000;
const IDLE_FRAME_MS = 100; // sitting/hidden only breathe: 10 fps is plenty and keeps CPU low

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
let sticker: { canvas: HTMLCanvasElement; alpha: Uint8ClampedArray; w: number; h: number } | null = null;
// While held, the pet follows the cursor instead of its behavior. x = centre, y = feet.
let drag: { x: number; y: number; dx: number; dy: number; startX: number; startY: number; moved: boolean; swing: number } | null = null;
let hearts: { x: number; y: number; vx: number; size: number; born: number }[] = [];
let zs: { x: number; y: number; born: number }[] = [];
let ignoring = true;
let visible = true; // hidden (hotkey / menu bar): no drawing, no cursor polling

const floorY = () => height - FLOOR_GAP;
const world = (): World => ({ width, petWidth: sticker?.w ?? 0, speed });
const rand = Math.random;

/** Bake the cut-out plus its white outline once, at screen resolution; drawing it is then one drawImage. */
function makeSticker(img: HTMLImageElement, petHeight: number) {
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
  return { canvas: c, alpha: g.getImageData(0, 0, c.width, c.height).data, w: w + OUTLINE * 2, h: h + OUTLINE * 2 };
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

function draw(now: number) {
  ctx.clearRect(0, 0, width, height);
  if (!sticker) return;
  const { x, y } = feet();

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

  const p = drag?.moved ? { lift: 0, rotate: drag.swing, scaleX: 1, scaleY: 1, flip: false } : pose(pet, now, reducedMotion.matches);
  facing = ((p.flip ? -pet.dir : pet.dir) * photoFacing) as 1 | -1;
  ctx.save();
  ctx.translate(x, y - p.lift);
  ctx.rotate(p.rotate);
  ctx.scale(p.scaleX * facing, p.scaleY);
  ctx.drawImage(sticker.canvas, -sticker.w / 2, -sticker.h, sticker.w, sticker.h);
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

  // Zzz drift up and to the side, growing as they fade.
  zs = zs.filter((z) => now - z.born < Z_MS);
  ctx.fillStyle = "#1F2A36";
  ctx.lineWidth = 3;
  ctx.lineJoin = "round";
  for (const z of zs) {
    const t = (now - z.born) / Z_MS;
    ctx.globalAlpha = t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85;
    ctx.font = `700 ${Math.round(12 + 8 * t)}px system-ui`;
    ctx.strokeText("z", z.x + 16 * t, z.y - 45 * t);
    ctx.fillText("z", z.x + 16 * t, z.y - 45 * t);
  }
  ctx.globalAlpha = 1;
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

let last = 0;
function tick(now: number) {
  if (!visible) return; // restarted by start() when shown again
  if (sticker && !drag) pet = step(pet, world(), now, Math.min(now - last, IDLE_FRAME_MS), rand);
  if (sticker && pet.mode.kind === "nap" && now - (zs[zs.length - 1]?.born ?? 0) > Z_EVERY_MS) {
    zs.push({ x: pet.x + facing * sticker.w * 0.25, y: floorY() - sticker.h * 0.85, born: now });
  }
  if (sounds && sticker && pet.mode.kind === "nap" && now - lastSnore > SNORE_EVERY_MS) {
    lastSnore = now;
    snore();
  }
  last = now;
  draw(now);
  if (isMoving(pet) || drag || hearts.length) requestAnimationFrame(tick);
  else setTimeout(() => requestAnimationFrame(tick), IDLE_FRAME_MS);
}

async function setIgnore(ignore: boolean) {
  if (ignore === ignoring) return;
  ignoring = ignore;
  await win.setIgnoreCursorEvents(ignore);
}

// Ignored windows get no mouse events, so poll the cursor to know when it's over the pet.
async function pollCursor() {
  if (!visible) return;
  if (!drag) {
    const c = await cursorPosition();
    await setIgnore(!overPet((c.x - origin.x) / scale, (c.y - origin.y) / scale));
  }
  setTimeout(pollCursor, 50);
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
    return;
  }
  photoFacing = pets.find((p) => p.id === activeId)?.flipped ? -1 : 1;
  const path = await join(await appDataDir(), "pets", activeId, "cutout.png");
  const img = new Image();
  img.crossOrigin = "anonymous"; // the asset protocol is another origin; without this the canvas is tainted and hit-testing can't read pixels
  img.src = convertFileSrc(path);
  await img.decode();
  sticker = makeSticker(img, settings.size);
}

async function init() {
  const monitor = await primaryMonitor();
  if (!monitor) throw new Error("No primary monitor");
  // Work area excludes the menu bar and Dock, so the window's bottom edge is the floor.
  const { position, size } = monitor.workArea;
  origin = { x: position.x, y: position.y };
  scale = monitor.scaleFactor;
  await win.setPosition(position);
  await win.setSize(size);

  width = size.width / scale;
  height = size.height / scale;
  canvas.width = size.width;
  canvas.height = size.height;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  ctx.scale(scale, scale);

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

  await win.setIgnoreCursorEvents(true);
  if (visible) {
    await win.show();
    start();
  }
}

/** Start drawing and cursor polling; both stop by themselves while hidden. */
function start() {
  last = performance.now();
  requestAnimationFrame(tick);
  pollCursor();
}

init();
