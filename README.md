<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Busbande

[Play Busbande](https://games.gehri.xyz/busbande/) · [All games](https://games.gehri.xyz/)

Busbande is an installable puzzle game for phones. Clear the parking lot and get every passenger onto the right bus. The game runs in English and German. Puzzles, hints and saves stay on the device.

| Opening round | More advanced puzzle |
| --- | --- |
| ![Passenger queue and parking lot](docs/spiel.png) | ![Gates, paired buses, traffic lights and keys](docs/mechaniken.png) |

## Play and install

The queue starts at the stop sign on the left. Tap the count for the full queue. Send a bus along its arrow to an open bay. Only the first person in line may board. If two buses match, the one that arrived first has priority. Full buses leave automatically.

Short and long buses have three and six seats. A marked bus opens a barrier. A key unlocks a bus. A chain links two buses that need two bays. Question marks conceal colors until the passenger reaches the front. Traffic lights toggle after each legal move.

The settings button opens the language, symbols, sound, volume and movement controls. A language change keeps the current board and works offline. The question mark opens the rules. Restart repeats the current puzzle. After two losses, hints are free. Skipping does not change the score or difficulty. **All games** opens the game shelf below the controls.

Open [the game](https://games.gehri.xyz/busbande/) or scan this QR code. On iPhone, use Safari’s **Share → Add to Home Screen → Open as Web App**. On Android, use Chrome’s **Add to Home screen**. Launch the installed app and check offline readiness in settings before disconnecting. Safari and the installed app may have separate saves.

![QR code for Busbande](docs/iphone.png)

## Run locally

The [container image](https://github.com/mpwg/busbande/pkgs/container/busbande) supports Linux AMD64 and ARM64. Use a release tag, `latest` for the latest main build, or `sha-<commit>` for a specific main build.

```sh
docker run --rm -p 127.0.0.1:8080:8080 ghcr.io/mpwg/busbande:latest
```

Open [localhost:8080](http://localhost:8080/). The standalone container serves the app at `/` and keeps its original root installation ID. Serve it over HTTPS for access from other devices.

### Build from source

Install Bun 1.5.0, rustup and a system linker. Rustup reads the toolchain and Wasm target from `rust-toolchain.toml`. The first build installs the matching wasm-bindgen CLI under `target/tools/`.

```sh
bun install --frozen-lockfile
bun run build
bun run start
```

The local server serves `dist/` at [127.0.0.1:4173](http://127.0.0.1:4173/). Each build replaces the generated directory. For a trusted HTTPS test host, set `BUSBANDE_HOST`, `TLS_CERT_FILE` and `TLS_KEY_FILE`. Keep private keys outside `dist/`.

### Verify

The HTTPS tests use OpenSSL. Run the longer generator stress test separately.

```sh
bun --bun playwright install chromium webkit
bun run check
bun run test
cargo test --release --locked -p puzzles --test series -- --ignored --nocapture
```

Chromium and WebKit automation simulate phone viewports. The [earlier test report](docs/pruefbericht.md) documents baseline measurements and the physical device checklist. Fixtures are injected from the test harness only.

## Architecture

| Location | Responsibility |
| --- | --- |
| `crates/rules` | Moves, blocking, boarding, events and observable state |
| `crates/puzzles` | Generation, fairness checks, hints and recent puzzle history |
| `crates/worker`, `web/tasks.ts` | Generation and validation in a dedicated Web Worker |
| `crates/web` | Session, score, settings and replay-based save validation |
| `crates/render` | wgpu renderer with WGSL, WebGPU and WebGL 2 fallback |
| `web/board.ts`, `web/main.ts`, `web/i18n.ts` | Layout, controls, animation, localized text and accessible names |
| `web/storage.ts`, `web/sw.ts` | IndexedDB, offline integrity, client coordination and updates |
| `scripts/` | Wasm builds, atlas, icons, release checks, hosting and publication |

**Fairness.** When several hidden queues look identical, a hint must allow a safe continuation for every possibility. Strategies may branch once the visible outcomes differ. Puzzles that exceed the validation budget are discarded. Fallback puzzles also pass validation.

**Difficulty.** There are nine tiers. Tutorials and simpler fallback puzzles are unranked. Four or five first-attempt wins in a group of five ranked puzzles increase the tier. Zero or one lowers it. Restarting after a move ends the first attempt. Each win counts once.

**Local data.** IndexedDB stores the initial puzzle, moves, state, profile, hints and settings in a transaction. The revision prevents a stale tab from overwriting a later save. The previous snapshot is available for explicit recovery. Language and volume use separate Busbande keys. Clearing site data removes local progress. There is no external backup.

## Releases and updates

Follow SemVer and update `package.json` in each commit. Keep save format 1 and rule version 1 readable across compatible upgrades. Test migrations before changing persistence. Tag the verified commit with an annotated `vMAJOR.MINOR.PATCH` tag. Pushing that tag publishes the website and container. Development builds show `-dev`. Tagged builds link the displayed commit and source directly to GitHub.

The [release workflow](.github/workflows/cloudflare.yml) checks the source revision, builds and tests the game, retains the previous assets by checksum, archives the tested package and uploads only the Busbande assets through the Cloudflare API. Only the deployment step receives `CLOUDFLARE_API_TOKEN` from secrets and `CLOUDFLARE_ACCOUNT_ID` from repository variables. The Worker, custom domain and routing for other games must remain intact.

The public app lives at `/busbande/`. Keep the entry document and service worker together with `no-cache, no-transform`. Serve the content-addressed `v-…/` directories with immutable caching. Serve Wasm as `application/wasm` and the manifest as `application/manifest+json`. The workflow compares published bytes and response headers with the artifact.

The service worker checks release digests before activating a build. Windows coordinate safe transitions while older clients retain their own assets. The game checks again on reconnection, return to the foreground and during long sessions. A failed save defers switching. Before a rollback, verify that the previous Worker version can read the stored state.

After testing the public game, the Browser Games skill registers the validated artifact in the [shelf catalog](https://github.com/mpwg/games-index). Localized card descriptions live in `web/game.webmanifest`. Verify both languages, the game icon and the link back to the shelf.

## License

Busbande is licensed under [AGPL-3.0-or-later](LICENSE.md). The settings dialog links to the source used by the running build. Lilita One and Nunito are served locally with their original license texts.
