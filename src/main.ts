// Step 2 spike: a placeholder circle on the floor of a transparent, click-through overlay.
import { cursorPosition, getCurrentWindow, primaryMonitor } from "@tauri-apps/api/window";

const R = 50;
const DRAG_THRESHOLD = 4;

const win = getCurrentWindow();
const canvas = document.querySelector("canvas")!;
const ctx = canvas.getContext("2d")!;

let width = 0;
let height = 0;
let origin = { x: 0, y: 0 }; // window top-left in physical screen pixels
let scale = 1;

const pet = { x: 0, y: 0, clicks: 0 };
let drag: { dx: number; dy: number; startX: number; startY: number; moved: boolean } | null = null;
let ignoring = true;

function floorY() {
  return height - R;
}

function draw() {
  ctx.clearRect(0, 0, width, height);
  ctx.beginPath();
  ctx.arc(pet.x, pet.y, R, 0, Math.PI * 2);
  ctx.fillStyle = pet.clicks % 2 ? "#F28CA8" : "#F2B33D";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#FFFFFF";
  ctx.stroke();
}

function overPet(x: number, y: number) {
  return Math.hypot(x - pet.x, y - pet.y) <= R;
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
  if (drag.moved) pet.y = floorY(); // shortcut: snaps to floor, real fall + bounce comes in step 7
  else pet.clicks++;
  drag = null;
  draw();
});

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

  pet.x = width / 2;
  pet.y = floorY();
  draw();

  await win.setIgnoreCursorEvents(true);
  await win.show();
  pollCursor();
}

init();
