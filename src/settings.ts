// Settings window: the sticker sheet of saved pets, adding a pet from a photo, and the controls.
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Menu } from "@tauri-apps/api/menu";
import { appDataDir } from "@tauri-apps/api/path";
import { getCurrentWebview } from "@tauri-apps/api/webview";

type Pet = { id: string; name: string; createdAt: number; flipped: boolean };
type Pets = { pets: Pet[]; activeId: string | null };
type Settings = {
  size: number;
  speed: number;
  napSeconds: number;
  sounds: boolean;
  hotkey: boolean;
  launchAtLogin: boolean;
  visible: boolean;
};

// Keys are the Vision sidecar's rejection reasons (DESIGN.md §3).
const MESSAGES: Record<string, string> = {
  no_animal: "No animal found in this photo. Try one where your pet is clearly in view.",
  no_subject: "Couldn't separate your pet from the background. Try a photo with a plainer background.",
  unreadable: "Couldn't open this file. Try a JPEG, PNG or HEIC photo.",
};
const FALLBACK_MESSAGE = "Couldn't add this photo. Try another one.";

const list = document.querySelector<HTMLUListElement>("#stickers")!;
const message = document.querySelector<HTMLParagraphElement>("#message")!;
const form = document.querySelector<HTMLFormElement>("#controls")!;
const confirmDialog = document.querySelector<HTMLDialogElement>("#confirm-remove")!;

let dataDir = "";
let settings: Settings;
let busy = false; // a photo is being cut out
let dragOver = false;
let justAdded: string | null = null; // gets the peel animation once
let renaming: string | null = null;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string)[]) {
  const node: HTMLElementTagNameMap[K] = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

/** A small, stable tilt per pet, like stickers stuck on by hand. */
function tilt(id: string) {
  let n = 0;
  for (const c of id) n = (n * 31 + c.charCodeAt(0)) % 997;
  return (n % 7) - 3;
}

async function render() {
  const { pets, activeId } = await invoke<Pets>("list_pets");
  list.replaceChildren(...pets.map((pet) => stickerItem(pet, pet.id === activeId)), addTile());
  justAdded = null;
  const input = list.querySelector<HTMLInputElement>(".rename");
  input?.focus();
  input?.select();
}

function stickerItem(pet: Pet, active: boolean) {
  const img = h("img", { src: convertFileSrc(`${dataDir}/pets/${pet.id}/cutout.png`), alt: "", draggable: false });
  const classes = `sticker${pet.flipped ? " flipped" : ""}${pet.id === justAdded ? " peel" : ""}`;
  const li = h("li");
  li.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    petMenu(pet);
  });

  if (renaming === pet.id) {
    // A plain box while renaming: an input can't live inside a button.
    const input = h("input", { className: "rename", value: pet.name, maxLength: 40, ariaLabel: "Pet name" });
    let done = false;
    const finish = async (save: boolean) => {
      if (done) return;
      done = true;
      renaming = null;
      const name = input.value.trim();
      if (save && name && name !== pet.name) await invoke("rename_pet", { id: pet.id, name });
      render();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") finish(true);
      if (e.key === "Escape") finish(false);
    });
    input.addEventListener("blur", () => finish(true));
    const box = h("div", { className: classes }, img, input);
    box.style.setProperty("--tilt", `${tilt(pet.id)}deg`);
    li.append(box);
    return li;
  }

  const name = h("span", { className: "name", title: "Double-click to rename" }, pet.name);
  name.addEventListener("dblclick", () => startRename(pet.id));
  const button = h("button", { type: "button", className: classes, ariaPressed: String(active), ariaLabel: `${pet.name}${active ? ", on screen" : ""}` }, img, name);
  button.style.setProperty("--tilt", `${tilt(pet.id)}deg`);
  button.addEventListener("click", () => {
    if (!active) invoke("set_active_pet", { id: pet.id });
  });
  const more = h("button", { type: "button", className: "more", ariaLabel: `More for ${pet.name}`, title: "Rename, flip or remove" }, "⋯");
  more.addEventListener("click", () => petMenu(pet));
  li.append(button, more);
  return li;
}

function addTile() {
  const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  for (const [k, v] of Object.entries({ x: "1", y: "1", width: "calc(100% - 2px)", height: "calc(100% - 2px)", rx: "12" })) rect.setAttribute(k, v);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.append(rect);

  const text = busy
    ? h("span", {}, h("strong", {}, "Cutting out your pet…"))
    : h("span", {}, h("strong", {}, "Drop a photo of your pet here."), "or click to choose one");
  const input = h("input", { type: "file", accept: "image/*", disabled: busy, ariaLabel: "Choose a photo of your pet" });
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    if (file) addPet(async () => invoke<Pet>("add_pet_bytes", new Uint8Array(await file.arrayBuffer())));
  });
  const label = h("label", { className: `add${busy ? " busy" : ""}${dragOver ? " over" : ""}` }, svg, text, input);
  return h("li", {}, label);
}

async function addPet(run: () => Promise<Pet>) {
  if (busy) return;
  busy = true;
  message.textContent = "";
  await render();
  try {
    const pet = await run();
    justAdded = pet.id;
    renaming = pet.id; // it's called "New pet": invite a real name straight away
  } catch (reason) {
    message.textContent = MESSAGES[String(reason)] ?? FALLBACK_MESSAGE;
  } finally {
    busy = false;
    await render();
  }
}

function startRename(id: string) {
  renaming = id;
  render();
}

async function petMenu(pet: Pet) {
  const menu = await Menu.new({
    items: [
      { text: "Rename", action: () => startRename(pet.id) },
      { text: "Flip", checked: pet.flipped, action: () => invoke("set_pet_flipped", { id: pet.id, flipped: !pet.flipped }) },
      { item: "Separator" },
      { text: "Remove…", action: () => confirmRemove(pet) },
    ],
  });
  await menu.popup();
}

function confirmRemove(pet: Pet) {
  document.querySelector("#confirm-title")!.textContent = `Remove ${pet.name}?`;
  confirmDialog.returnValue = "";
  confirmDialog.showModal();
  confirmDialog.addEventListener(
    "close",
    () => {
      if (confirmDialog.returnValue === "remove") invoke("remove_pet", { id: pet.id });
    },
    { once: true },
  );
}

function fillControls() {
  const f = form.elements as unknown as Record<string, HTMLInputElement>;
  f.size.value = String(settings.size);
  f.speed.value = String(settings.speed);
  f.napSeconds.value = String(settings.napSeconds);
  f.sounds.checked = settings.sounds;
  f.hotkey.checked = settings.hotkey;
  f.launchAtLogin.checked = settings.launchAtLogin;
  document.querySelector("#size-value")!.textContent = `${settings.size} px`;
}

// Every change applies at once: the pet on screen updates live, no Save button.
form.addEventListener("input", () => {
  const f = form.elements as unknown as Record<string, HTMLInputElement>;
  settings = {
    ...settings,
    size: Number(f.size.value),
    speed: Number(f.speed.value),
    napSeconds: Number(f.napSeconds.value),
    sounds: f.sounds.checked,
    hotkey: f.hotkey.checked,
    launchAtLogin: f.launchAtLogin.checked,
  };
  document.querySelector("#size-value")!.textContent = `${settings.size} px`;
  invoke("set_settings", { settings }).catch(async () => {
    // e.g. the login item couldn't be added: show what actually stuck
    settings = await invoke<Settings>("get_settings");
    fillControls();
  });
});

async function init() {
  dataDir = await appDataDir();
  settings = await invoke<Settings>("get_settings");
  fillControls();
  await render();

  // Pets can also change from the menu bar (switching pets) while this window is open.
  await listen("pets-changed", () => {
    if (!renaming && !busy) render();
  });

  await getCurrentWebview().onDragDropEvent(({ payload }) => {
    const over = payload.type === "enter" || payload.type === "over";
    if (over !== dragOver) {
      dragOver = over;
      list.querySelector(".add")?.classList.toggle("over", over);
    }
    if (payload.type === "drop" && payload.paths[0]) {
      const path = payload.paths[0];
      addPet(() => invoke<Pet>("add_pet", { path }));
    }
  });
}

init();
