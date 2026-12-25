<p align="center">
  <img src="src-tauri/icons/icon.png" width="112" alt="exiletools">
</p>

<h1 align="center">exiletools</h1>

<p align="center">Desktop companion for <b>Path of Exile 2</b> without accounts, ads, or telemetry.</p>

## Features

**Price check:**
Copy an item in game, press `Ctrl+D`, and the trade listings appear in an overlay over the game.
Every listing can be compared against your build.

**Build planner:**
Import from PoB and edit passive tree, gear, skills, config, and every stat.
Calculated by Path of Building itself.

**Waystones:**
Paste a waystone and get a danger score with customizable weights per modifier.

**Crafting:**
Pick a base and the target mods and check the statistics of hitting any against chaos orbs.

**Economy/Flips:**
Hourly prices from GGG's currency exchange with charts and potential flip opportunities.

**Session log.**
Reads the client log with zones, deaths, levels, and passives.
Groups them into a run with optional sounds for deaths and levelups.

## Install

Downloads are on the [releases page](https://github.com/crimesh/exiletools/releases).

## Develop

Requires Rust and Node:

```sh
pnpm install
pnpm dev
# or
pnpm build
```

`pnpm build:web` builds a browser version instead: the same UI without the desktop-only screens, with
Path of Building compiled to WebAssembly (needs `emcc`). `pnpm web:dev` serves it plus its price
API locally, `pnpm web:deploy` deploys both to Cloudflare on one origin.

## Licence

This project is licensed under the MIT license.
See `LICENSE` for more information.

The vendored Path of Building is licensed under the MIT license.

Path of Exile and Path of Exile 2 are trademarks of Grinding Gear Games.

**This product isn't affiliated with or endorsed by Grinding Gear Games in any way.**
