# Peekpaw — PRD (draft v1)

## One-liner
Turn a photo of your pet into a little creature that lives on your Mac screen — walks, peeks, naps — and vanishes with one hotkey.

## Why
- **For me:** a small, delightful companion while I work. Nudges breaks. Makes my desk feel like mine.
- **For recruiters:** native desktop app (Tauri + Rust), on-device image processing (Apple Vision), transparent overlay windows, procedural animation. Demo-able in 30 seconds.

## Users
Me first. Then anyone on macOS who has a pet (or a photo of anything) and likes desktop toys.

## User stories (v1)
1. **Add my pet:** I drop a photo in. The app checks there's an animal in it — if not, it tells me and asks for another photo. Within seconds I see my pet cut out of the background, as a sticker. I can name it.
2. **It lives on my screen:** the pet walks along the bottom of the screen, stops, sits, turns around, walks again.
3. **It peeks:** sometimes it hides off a screen edge and peeks back in.
4. **It naps:** when I'm idle (no mouse/keyboard for 2 min, configurable) it falls asleep (Zzz). When I return, it wakes up.
5. **I can play with it:** click → it hops with hearts (and a tiny squeak, if sounds are on). Drag → I pick it up; let go → it falls and bounces.
6. **It never gets in my way:** clicks anywhere except on the pet go straight through to my apps.
7. **I can hide it instantly:** `⌥⌘P` hides/shows. Menu bar icon also toggles it.
8. **It remembers:** my pets and settings survive restarts. Optional "launch at login".

## Scope v1
- macOS only (Apple Silicon, macOS 14+)
- One pet on screen at a time; can save several and switch
- Photo → "is there an animal?" check → cut-out, all via Apple Vision (on-device, free, no upload, no model download)
- Procedural animation on the cut-out: hop, squash/stretch, bob, flip direction, sleep pose
- Small sound effects (click squeak, nap snore), off by default
- Menu bar icon: show/hide, switch pet, settings, quit
- Settings window: add/remove/rename pets, size, speed, nap timeout, sounds on/off, hotkey on/off, launch at login
- Main display only

## Non-goals (v1)
- Sprite sheets / real leg animation (later, option B)
- Walking on top of other windows
- Multiple pets on screen at once
- Multi-monitor
- Windows / Linux
- Any server, account, network or AI
- Auto-hide during screen share / fullscreen (v2 candidate)

## Done means
- [ ] Fresh install → add a photo → pet on screen in under 30 s
- [ ] Runs all day without noticeable CPU/battery drain (idle < 2% CPU)
- [ ] Hotkey hides it instantly, from any app
- [ ] Clicks never get "eaten" by the invisible overlay
- [ ] Signed `.app`/`.dmg` I can run, plus a README with a demo GIF

## Decisions
- **Nap timeout:** 2 min default, configurable in settings.
- **Not-a-pet photos:** rejected with a friendly message. No manual cropping in v1.
- **Pet check:** Apple Vision's built-in image classifier (`VNClassifyImageRequest`) — free, on-device, already on every Mac. Accept if any animal label (dog, cat, bird, rabbit, …) scores above a threshold. If it proves too dumb, upgrade to open-source **MobileCLIP** (Apple, zero-shot "a photo of a pet") — not before.
- **Sounds:** yes, off by default.
