# Peekpaw — PLAN (v1)

One step at a time. Each step ends with a working app, a check you can see yourself, and one commit. Risky parts come first (see `DESIGN.md` §4), so if one fails we change the design before building on it.

## Setup (once)
Already on this Mac: Rust, Node, pnpm, Swift, Xcode. Tauri's CLI is a project dev dependency, so nothing to install globally.

## Steps

### 1. Scaffold
Tauri 2 + Vite + vanilla TypeScript. No Dock icon (`Accessory`).
**Check:** `pnpm tauri dev` opens an empty window, and the app has no Dock icon.

### 2. Spike: overlay and click-through (risks 1, 2)
Transparent, borderless, always-on-top window over the main display. It draws a placeholder circle on the floor, and cursor polling toggles `setIgnoreCursorEvents`.
**Check:** clicks anywhere except the circle reach the app underneath; dragging the circle works; clicking it doesn't take focus from the app you're typing in. If focus is stolen, add `tauri-nspanel` now. If click-through is flaky, switch to the moving pet-sized window fallback.

### 3. Spike: Vision sidecar (risks 3, 4)
`vision/` Swift CLI `peekpaw-vision <photo> <outdir>` → JSON + `cutout.png`. Plus a script that runs it over `testdata/photos/` and prints accept/reject per photo.
**Check:** your 10–20 pet photos are accepted with clean cut-outs, and the 3–5 non-pet photos are rejected. Tune the 0.3 threshold here.

### 4. Pets and settings storage
Rust: `add_pet` (runs the sidecar), `list_pets`, `rename_pet`, `remove_pet`, `set_active_pet`, `get_settings`, `set_settings`. JSON writes go to a temp file, then rename. Unit tests for load/save and defaults.
**Check:** `cargo test` passes; `cargo run --example add_pet -- <photo>` creates `pets/<id>/cutout.png` (the settings window that adds pets comes in step 10).

### 5. Sticker on screen
The overlay draws the active pet with a 2 px white outline and an oval shadow, standing on the floor (above the Dock).
**Check:** your pet stands on the floor and looks like a sticker, in both light and dark mode.

### 6. Walk, sit, turn, peek
State machine plus procedural motion from `DESIGN.md` §2. The transition logic is a pure function with unit tests.
**Check:** watch for 2 minutes. It walks, sits, turns, and peeks from both edges.

### 7. Click and drag
Hop with hearts, then held, fall and bounce. Under 4 px of movement counts as a click.
**Check:** click → hop with hearts; drag and drop from mid-screen → it falls and bounces.

### 8. Nap
Rust polls idle every 5 s and emits `idle-changed`. Nap pose, Zzz, wake-up stretch.
**Check:** with the nap timeout temporarily at 10 s, leave the mouse alone → it naps; move the mouse → it wakes.

### 9. Hotkey and menu bar
`⌥⌘P`, a tray menu (show/hide, pets, settings, quit) and the same menu on right-clicking the pet, and visibility that survives a restart. The render loop stops while hidden.
**Check:** `⌥⌘P` hides and shows it from any app, including fullscreen; quit and relaunch keeps the hidden/shown state.

### 10. Settings window
Sticker sheet, add flow with "Cutting out your pet…" and the error messages, rename/flip/remove, and all the controls. Built with the frontend-design skill.
**Check:** add, rename, switch and remove pets; each control changes the pet live; a non-pet photo shows the friendly error.

### 11. Sounds and launch at login
Squeak and snore (off by default), `tauri-plugin-autostart`.
**Check:** sounds play only when on; after a logout/login the pet comes back when the setting is on.

### 12. Polish pass
Reduced motion, a CPU check (idle < 2% in Activity Monitor while sitting and napping), and edge cases: no pets yet, Dock on the left/right or auto-hidden, screen resolution change.
**Check:** all PRD "Done means" boxes except packaging.

### 13. Package and README
Build a signed `.app` and `.dmg` with the sidecar signed inside. README with a demo GIF.
**Check:** fresh install from the `.dmg` → photo → pet on screen in under 30 s.
