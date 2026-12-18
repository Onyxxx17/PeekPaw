# Peekpaw — DESIGN (draft v1)

How it looks, how the pet behaves, and how the parts fit. Scope and "why" live in `PRD.md`.

## 1. Look

The pet is the product. The overlay has no chrome at all: just the pet, plus a few hearts or a "Zzz" now and then. The visual identity lives in three small places: the sticker treatment, the settings window and the menu bar icon.

**The one bold idea: the pet is a die-cut sticker.** The cut-out gets a 2 px white outline that follows its shape and a soft oval shadow on the "floor" under it. The outline hides the rough edges of the Vision mask, and it makes the sticker look intentional rather than like a bad crop. Everything else stays quiet.

**Settings is a sticker sheet.** Saved pets sit on a pale backing paper with a faint grid, like the liner a real sticker peels off. Adding a pet is an empty dashed "cut line" on that sheet.

### Tokens

| Name | Light | Dark | Use |
|---|---|---|---|
| `liner` | `#E9EEF2` | `#1B232B` | Window background (backing paper) |
| `grid` | `#C9D4DE` | `#2C3742` | Backing-paper grid, dashed cut line, dividers |
| `ink` | `#1F2A36` | `#E6EDF3` | Text, icons |
| `tag` | `#F2B33D` | `#F2B33D` | Primary action, selected pet ring (brass collar tag) |
| `blush` | `#F28CA8` | `#F28CA8` | Hearts, destructive hover |
| `sticker` | `#FFFFFF` | `#FFFFFF` | Sticker outline (same in both themes) |

Light/dark follows the macOS appearance.

### Type
- **Fredoka** (bundled, no network) for pet names and the window title only. Rounded, friendly, reads as "toy".
- **System UI (SF Pro)** for every control and label, so the window still feels like a Mac app.
- Scale: 13 px body, 15 px pet names, 22 px window title. Sentence case everywhere.

### Settings window (560 × 520, not resizable)

```
┌──────────────────────────────────────────────────────┐
│  Peekpaw                                             │
│ ┌──────────────────────────────────────────────────┐ │
│ │ · · · · · · · · · · · · · · · · · · · · · · · ·  │ │  ← backing paper + grid
│ │  ╭─────╮   ╭─────╮   ┌ ─ ─ ─ ┐                   │ │
│ │  │ 🐶  │   │ 🐱  │     Drop a                    │ │  ← stickers, active one
│ │  ╰─────╯   ╰─────╯   │ photo │                   │ │    has a `tag` ring
│ │   Mochi     Tofu      └ ─ ─ ─ ┘                  │ │
│ └──────────────────────────────────────────────────┘ │
│  Size          ○───●────────   Speed  ○──●──────     │
│  Nap after     [2 min ▾]                             │
│  Sounds        [ off ]      Hotkey ⌥⌘P  [ on ]       │
│  Launch at login [ off ]                             │
└──────────────────────────────────────────────────────┘
```

- Left aligned. The sticker sheet takes the top half; plain native-style controls below.
- Click a sticker → it becomes the active pet. Double-click the name → rename. Right-click → Rename / Flip / Remove. Flip mirrors the pet when it walks backwards.
- Dropping a photo on the dashed tile (or clicking it to pick a file) starts the add flow. While Vision works, the tile shows the photo dimmed with a slow scissor-cut dash animation around it; then the sticker "peels" into place. This is the one orchestrated motion moment in the window.
- Every change saves immediately. No Save button.

### Copy

| Moment | Text |
|---|---|
| Empty sheet | "Drop a photo of your pet here." |
| Working | "Cutting out your pet…" |
| Not an animal | "No animal found in this photo. Try one where your pet is clearly in view." |
| Cut-out failed | "Couldn't separate your pet from the background. Try a photo with a plainer background." |
| Remove confirm | "Remove Mochi? This deletes the sticker." → **Remove** / Cancel |

### Menu bar
Monochrome template icon (paw print). Menu:
```
Hide Mochi            ⌥⌘P   (or "Show Mochi")
Pets                   ▸     ✓ Mochi / Tofu
Settings…             ⌘,
Quit Peekpaw          ⌘Q
```
Right-clicking the pet opens the same menu at the cursor. On a notched MacBook with a crowded menu bar, macOS hides new menu bar icons, so this is the way in that always works.

No Dock icon (`ActivationPolicy::Accessory`).

## 2. Behavior

One state machine, run in the overlay's frontend. Times are ranges; the pet picks a random value each time.

```
          ┌────────── click ──────────┐
          ▼                           │
 ┌──────┐ 6–16s ┌──────┐ 2–5 s ┌──────┴┐
 │ walk ├──────►│ sit  ├──────►│ walk  │   (may turn around first)
 └──┬───┘       └──┬───┘       └───────┘
    │ reaches edge │ 1 in 6
    ▼              ▼
 ┌──────┐       ┌──────┐
 │ peek │       │ peek │  slide off edge, wait 2–4 s, peek in, come back
 └──────┘       └──────┘

 any ── idle ≥ nap timeout ──► nap ── input ──► wake (stretch) ──► sit
 any ── mouse down on pet ───► held ── release ──► fall ──► bounce ──► sit
 any ── click (no drag) ─────► hop + hearts ──► previous state
```

| State | Motion (all procedural, on one image) |
|---|---|
| walk | x moves at `speed`; small vertical bob (sin, ~2 Hz) and ±3° rock; image flipped to face direction |
| sit | still, slow breathing: scaleY 1.00↔1.02 over 3 s (CSS) |
| turn | quick squash (scaleX 0.85) then flip |
| peek | walk off the left or right edge, pause hidden, slide back in until half visible, pause 1–2 s, then walk in |
| nap | settles lower (scaleY 0.92), slower breathing, "Zzz" drifts up; snore every ~6 s if sounds on |
| held | follows cursor, slight swing (rotation from horizontal cursor velocity) |
| fall | gravity to floor; each bounce keeps half the speed (a quarter of the height), so high drops bounce 2–3 times and low ones once; squash on impact grows with impact speed |
| hop | squash → stretch up ~30 px → squash on land; 3–5 hearts float up and fade; squeak if sounds on |

- **Floor** = top of the Dock if it's at the bottom, else the bottom of the visible screen area (`NSScreen.visibleFrame`).
- Walks last 6–16 s, so the pet wanders across most of the screen; after sitting it turns back 1 time in 4.
- Drag vs click: movement under 4 px between mouse down and up counts as a click.
- `prefers-reduced-motion`: no bob or rock, hop without hearts, peeks still happen. Off by default otherwise.

## 3. Architecture

```
┌──────────────── Tauri app (one process) ────────────────┐
│ Rust core                                               │
│  • overlay + settings windows, tray menu                │
│  • global hotkey (tauri-plugin-global-shortcut)         │
│  • idle poll every 5 s (CGEventSourceSecondsSinceLast…) │
│  • pets + settings on disk                              │
│  • launch at login (tauri-plugin-autostart, LaunchAgent)│
│        │ spawns                                         │
│        ▼                                                │
│  peekpaw-vision (Swift sidecar CLI)                     │
│   in: photo path, out dir                               │
│   out: JSON on stdout + cutout.png                      │
├──────────── commands ▲ │ events ────────────────────────┤
│ Frontend (TypeScript + Canvas, Vite, no framework)      │
│  overlay/   state machine + renderer + Web Audio sounds │
│  settings/  sticker sheet + controls                    │
└─────────────────────────────────────────────────────────┘
```

Sounds are synthesized with Web Audio (`src/sounds.ts`), so there are no audio files to ship or license. Launch at login uses a LaunchAgent plist rather than the AppleScript login item, which would ask for Automation permission.

### Why a Swift sidecar for Vision
Vision is easiest from Swift. A ~60-line CLI that Tauri bundles as a sidecar is simpler to write and test than Objective-C bindings from Rust, and it can be run by hand: `peekpaw-vision photo.jpg out/`.

It runs two requests:
1. `VNClassifyImageRequest`: accept if the `animal` label scores ≥ 0.1. Tuned in Step 3 on 22 web photos: every non-pet scored 0, every real pet 0.11 or more. `animal` is Vision's umbrella label above dog, cat, bird, rabbit, …
2. `VNGenerateForegroundInstanceMaskRequest` (macOS 14+): mask the largest instance, crop to its bounds, save a PNG with alpha, longest side 512 px.

3. `VNDetectAnimalBodyPoseRequest` (cats and dogs only): if the nose is left of the body's centre, the photo faces left and the pet is saved `flipped`, so walking right never looks backwards. Other animals get `facing: null`; the settings window has a Flip toggle for those and for wrong guesses.

Output: `{"ok":true,"animal":0.9,"facing":"left","labels":[["dog",0.9]]}` or `{"ok":false,"reason":"no_animal"|"no_subject"|"unreadable"|"error",...}`. The sticker outline and shadow are drawn at render time, not baked in, so size changes stay crisp.

### Overlay window
- One borderless, transparent, always-on-top window covering the main display's work area (menu bar and Dock excluded, so its bottom edge is the floor), visible on every Space including full-screen apps'.
- It is a non-activating `NSPanel` (`tauri-nspanel`, floating level, can-join-all-Spaces + full-screen-auxiliary): plain windows never show on other apps' full-screen Spaces, and a non-activating panel takes clicks without bringing Peekpaw to the front. The panel must be allowed to become key: Step 2's panel wasn't, and its webview stopped getting clicks.
- **Click-through:** the window ignores the mouse by default (`setIgnoreCursorEvents(true)`). The overlay polls the cursor position every 50 ms within 150 px of the pet (every 250 ms farther away); when it is over a non-transparent pixel of the pet, it turns mouse events on, and when it leaves, it turns them off. It only calls Tauri when the state flips.
- **CPU budget:** `requestAnimationFrame` only while something animates (walk, turn, peek in/out, held, fall, hop, wake, hearts). Still poses (sit, nap, peek hide/look) are drawn once; their breathing is a CSS `scale` animation on the canvas and Zzz are CSS-animated elements, both run by the compositor. The loop then only checks the clock every 250 ms. Step 12 measured that even a 10 fps redraw of the small sticker cost ~8% CPU across the app and WebKit processes. Hidden: the loop stops completely.
- The canvas is pet-sized and follows the pet (CSS transform), from above its head down to the floor; drawing code uses screen coordinates through the canvas transform.
- **Screen changes:** the overlay re-reads the work area every 3 s and re-lays out when the Dock moves or hides or the resolution changes (re-baking the sticker if the scale factor changed).
- **First launch:** with no pets, Settings opens on launch, since nothing is on screen yet and the menu bar icon may be hidden behind the notch.

### Commands (frontend → Rust)
| Command | Does |
|---|---|
| `add_pet(path) → Pet \| Error` | runs sidecar, stores result, makes it active (dropped files) |
| `add_pet_bytes(raw body) → Pet \| Error` | same, for a photo picked with the file chooser, which gives bytes, not a path |
| `list_pets() → Pet[]` | |
| `rename_pet(id, name)` / `set_pet_flipped(id, flipped)` / `remove_pet(id)` | |
| `show_pet_menu()` | pops the pet menu at the cursor (right-click on the pet) |
| `set_active_pet(id)` | |
| `get_settings() / set_settings(settings)` | set replaces the whole object; the frontend holds the full settings |

### Events (Rust → frontend)
`idle-changed(bool)` (plus `is_napping()` for an overlay that loads mid-nap), `visibility-changed(bool)`, `pets-changed` (add, switch, rename, flip, remove; listeners re-read with `list_pets`), `settings-changed` (re-read with `get_settings`). `set_settings` never changes `visible`, which belongs to the hotkey and menu.

No dialog plugin: it needs a newer Rust than the project's 1.92. Drops give paths, the file chooser gives bytes, and the remove confirmation is an in-page `<dialog>`.

### Storage
App data dir (`~/Library/Application Support/com.peekpaw.app/`):
```
pets.json        [{ "id", "name", "createdAt", "flipped" }], plus activeId
settings.json    { size, speed, napSeconds, sounds, hotkey, launchAtLogin, visible }
pets/<id>/cutout.png
```
The original photo is not kept. Writes go to a temp file then rename, so a crash can't corrupt the file.

Defaults: size 120 px tall (slider 60–240 px; about twice a Dock icon, tune once we see it on screen), speed 40 px/s, nap 2 min, sounds off, hotkey on, launch at login off.

## 4. Risks to check early (spike before building on them)
1. **Click-through polling** — checked in Step 2: `cursorPosition()` + `setIgnoreCursorEvents` toggling works and never eats a click. ✅ Fallback if it regresses: a pet-sized window that moves instead of a full-screen overlay.
2. **Focus stealing** — checked in Step 2: clicking the pet keeps focus in the user's app. ✅
3. **Sidecar signing** — the Swift binary must be signed with the app for the `.dmg` to run on another Mac.
4. **Classifier quality** — checked in Step 3 on web photos ✅. Known misses: a dog skeleton passes; stuffed toys and animal sculptures are rejected. Re-run `scripts/vision-check.sh` with the user's own photos.
