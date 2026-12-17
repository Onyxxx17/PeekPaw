# Peekpaw

macOS desktop pet: a photo of the user's pet becomes a sticker that walks, peeks and naps on screen. Tauri 2 (Rust) + vanilla TypeScript/Canvas, plus a Swift sidecar for Apple Vision.

## Docs
- `PRD.md`: scope and non-goals. Read before adding anything not in `PLAN.md`.
- `DESIGN.md`: look, behavior states, architecture, commands/events, storage. Read before touching UI, animation, or the Rust ↔ frontend boundary.
- `PLAN.md`: the numbered steps. Read at the start of every session to find the current step (`git log` shows which steps are done).

## Workflow
- Work on one `PLAN.md` step at a time. Finish it, run the app, and give the user the step's **Check** to try themselves.
- Commit only after the user confirms the Check passes: one commit per step, message in plain imperative ("Add overlay click-through").
- Commit messages and PRs carry the user's authorship only.
- When a step reveals the design is wrong, update `DESIGN.md` in the same commit and tell the user.
- UI work (settings window, menu bar) uses the frontend-design skill and the tokens in `DESIGN.md` §1.

## Gotchas
- The app runs as `ActivationPolicy::Accessory`: no Dock icon, no ⌘Tab entry. Windows that need focus (settings) must be activated explicitly.
- CPU budget is idle < 2%. Keep the render loop off while the pet is still or hidden (`DESIGN.md` §3).
