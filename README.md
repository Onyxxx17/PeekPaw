# Peekpaw

A photo of your pet becomes a little sticker that lives on your Mac screen. It walks along the bottom, peeks in from the edges, naps when you're away, and hops when you click it.

![Peekpaw walking, peeking and napping](docs/demo.gif)

- **On-device:** Apple Vision checks the photo has an animal in it and cuts it out. Nothing is uploaded.
- **Out of the way:** clicks go straight through to your apps, except on the pet. `⌥⌘P` hides it.
- **Light:** under 2% CPU while idle.

Apple Silicon, macOS 14 or later.

## Install

1. Open `Peekpaw_0.1.0_aarch64.dmg` and drag Peekpaw into Applications.
2. The first time, right-click Peekpaw → **Open** → **Open**. The app isn't notarized, so macOS asks once.
3. Settings opens. Drop in a photo of your pet.

Peekpaw lives in the menu bar (the paw icon), with no Dock icon. Right-click the pet for its menu.

## Build

Needs Rust, pnpm and Xcode's command line tools.

```sh
pnpm install
pnpm tauri dev      # run
pnpm test           # behavior and storage tests
pnpm tauri build    # signed .app and .dmg in src-tauri/target/release/bundle
```

The build signs ad hoc (`signingIdentity: "-"` in `src-tauri/tauri.conf.json`). To ship to others without the right-click step, set your Developer ID there and add the notarization variables Tauri reads (`APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`).

## How it works

Tauri 2 (Rust) runs a transparent, click-through overlay along the bottom of the screen. The pet is drawn on a canvas in TypeScript, and a small Swift sidecar (`vision/main.swift`) does the Vision cut-out. See [DESIGN.md](DESIGN.md) for the behavior states and architecture.
