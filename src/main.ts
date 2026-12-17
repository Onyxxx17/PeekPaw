// Overlay: the active pet drawn as a die-cut sticker on the floor of a transparent, click-through window.
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { appDataDir, join } from "@tauri-apps/api/path";
import { cursorPosition, getCurrentWindow, primaryMonitor } from "@tauri-apps/api/window";

type Pet = { id: string; name: string; createdAt: number };
type Pets = { pets: Pet[]; activeId: string | null };
type Settings = { size: number };

const OUTLINE = 2;
const FLOOR_GAP = 6; // room under the feet for the shadow
const DRAG_THRESHOLD = 4;

const win = getCurrentWindow();
const canvas = document.querySelector("canvas")!;
const ctx = canvas.getContext("2d")!;

let width = 0;
let height = 0;
let origin = { x: 0, y: 0 }; // window top-left in physical screen pixels
let scale = 1;

// x = centre, y = feet
const pet = { x: 0, y: 0 };
let sticker: { canvas: HTMLCanvasElement; alpha: Uint8ClampedArray; w: number; h: number } | null = null;
let drag: { dx: number; dy: number; startX: number; startY: number; moved: boolean } | null = null;
let ignoring = true;

function floorY() {
  return height - FLOOR_GAP;
}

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

function draw() {
  ctx.clearRect(0, 0, width, height);
  if (!sticker) return;
  // Soft oval shadow on the floor, staying put while the pet is lifted.
  const rx = sticker.w * 0.4;
  ctx.save();
  ctx.translate(pet.x, floorY());
  ctx.scale(1, 0.18);
  const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  shadow.addColorStop(0, "rgba(31, 42, 54, 0.28)");
  shadow.addColorStop(1, "rgba(31, 42, 54, 0)");
  ctx.fillStyle = shadow;
  ctx.fillRect(-rx, -rx, rx * 2, rx * 2);
  ctx.restore();
  ctx.drawImage(sticker.canvas, pet.x - sticker.w / 2, pet.y - sticker.h, sticker.w, sticker.h);
}

/** True over a visible pixel of the sticker, so transparent corners never eat clicks. */
function overPet(x: number, y: number) {
  if (!sticker) return false;
  const lx = x - (pet.x - sticker.w / 2);
  const ly = y - (pet.y - sticker.h);
  if (lx < 0 || ly < 0 || lx >= sticker.w || ly >= sticker.h) return false;
  const px = Math.floor(lx * scale);
  const py = Math.floor(ly * scale);
  return sticker.alpha[(py * sticker.canvas.width + px) * 4 + 3] > 32;
}

async function setIgnore(ignore: boolean) {
  if (ignore === ignoring) return;
  ignoring = ignore;
  await win.setIgnoreCursorEvents(ignore);
}

// Ignored windows get no mouse events, so poll the cursor to know when it's over the pet.
async function pollCursor() {
  if (!drag) {
    const c = await cursorPosition();
    await setIgnore(!overPet((c.x - origin.x) / scale, (c.y - origin.y) / scale));
  }
  setTimeout(pollCursor, 50);
}

canvas.addEventListener("pointerdown", (e) => {
  if (!overPet(e.clientX, e.clientY)) return;
  canvas.setPointerCapture(e.pointerId);
  drag = { dx: pet.x - e.clientX, dy: pet.y - e.clientY, startX: e.clientX, startY: e.clientY, moved: false };
});

canvas.addEventListener("pointermove", (e) => {
  if (!drag) return;
  if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > DRAG_THRESHOLD) drag.moved = true;
  if (!drag.moved) return;
  pet.x = e.clientX + drag.dx;
  pet.y = e.clientY + drag.dy;
  draw();
});

canvas.addEventListener("pointerup", () => {
  if (!drag) return;
  pet.y = floorY(); // shortcut: snaps to floor, real fall + bounce comes in step 7
  drag = null;
  draw();
});

async function loadSticker(): Promise<void> {
  const [{ activeId }, settings] = await Promise.all([invoke<Pets>("list_pets"), invoke<Settings>("get_settings")]);
  if (!activeId) return; // no pets yet: nothing on screen until one is added in settings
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

  await loadSticker();
  pet.x = width / 2;
  pet.y = floorY();
  draw();

  await win.setIgnoreCursorEvents(true);
  await win.show();
  pollCursor();
}

init();
