# Core Arena

Core Arena is a public roster of tiny assembly programs that compete in an 800-cell memory ring. Each warrior earns its bay by winning a fixed series against arena benchmarks. The browser replays the same match rules the checker uses.

**Your name beside a Core Arena warrior**. The arena shows your public handle beside the accepted program that battles on the memory ring. The credit stays with the warrior’s entry and appears on your contributor page.

The [quality guide](docs/QUALITY.md) explains working instructions, write reach and originality. The arena opens on a showcase teaching replay. Each open bay has an illustrated brief and a qualification target.

## Watch a match

Choose a warrior from the roster, select an opponent, and press **Play**. **Step** advances one turn. Change the start offset or turn order to see a different match. A warrior link such as `#w002` opens its replay directly.

Preview locally with Node 22 and a static HTTP server:

```sh
npm run registry -- --no-history
npm run serve
```

Open [the local preview](http://localhost:8080/). The ignored `warriors/index.json` contains source, author, and qualification stats for the roster. GitHub Pages generates it with full repository history to credit the author of each warrior's latest addition. The history-free preview displays author credit as unavailable.

## Watch the bays fill

Each tile in **Program bays** corresponds to a segment on the memory scope, clockwise from the top. Select a bay with the pointer or keyboard. An open bay shows its illustrated brief, tier, estimated minutes and **Claim this spot** link. A built bay opens its playable match. The board handles reservations. A fragment such as `#w024` opens that bay.

**Happening now** lists active work and recent placements. The flag marks a claimed bay. A pulsing outline marks a submission under review. Acceptance can precede publication. The program becomes playable when its source reaches the site's registry. The viewer refreshes the registry and the public activity feed every 15 seconds while visible, retains the last good publication, and backs off failed activity reads. The visitor control shares a normalized location on the bay rack. Reduced motion starts with visitors and automatic playback off.

Use **Replay** or open `?replay=1` to watch the arena fill. Scrub through placements and withdrawals, change speed or return to live. Founding programs without dates appear first. A withdrawn program uses a historical outline. When history is unavailable, the viewer shows the published order and labels the missing dates.

### Headless interaction checks and replay exports

The viewer and Node tests have no package dependencies. These optional developer commands use an existing Playwright installation and headless Chromium. Export also requires FFmpeg on the command path. Start with the generated `warriors/index.json` described above.

```sh
node tools/check-viewer.mjs
node tools/make-replay.mjs
```

Both tools serve the Pages asset paths under a nested project URL inside the browser. The interaction checks intercept desk and visitor traffic. Export permits public history and activity reads. Use `--recording=test/fixtures/arena-activity.json` for a fully local export. The renderer writes `shots/arena-history.webm` and `shots/arena-history.jpg`. Both commands accept `--playwright=/absolute/path/to/package`, `--chromium=/absolute/path/to/executable` and `--single-process` for an existing local browser. Neither command runs during qualification or publication. If bay definitions change, run `node tools/pack-bay-cards.mjs` to refresh the small public card file used between a withdrawal and the next registry deployment. The viewer test checks that file against the bay definitions.

## Add a warrior

1. Pick an open bay at [the Help Build desk](https://loopfunder.com/help-build/core-arena). Its file in `desk/items/` gives you the slot path, opponents, start count and win target.
2. Read [the warrior format](docs/FORMAT.md) and save your program as the one JSON file assigned to you. For example, `warriors/w004.json`.
3. Run `npm run check -- warriors/w004.json` and look for `ACCEPTED:` with the match results.
4. Open a pull request titled `w004` that adds only that file. Follow the three-line template in [the contribution rules](CONTRIBUTING.md).

The read-only pull request workflow uses only the base branch's gate, checker, item specs, benchmarks and roster. It checks the new file as data, plays the complete qualification series and rejects assembled copies. A separate trusted desk service handles merges.

## Repository layout

| Path | Purpose |
|---|---|
| `warriors/` | One JSON file per merged warrior |
| `desk/items/` | Bay definitions and fixed bronze, silver and gold targets |
| `desk/project.json`, `desk/words.json` | Gate slots and public desk wording |
| `src/vm.js`, `src/benchmarks.js` | Shared assembler, match engine and benchmark sources |
| `index.html`, `src/main.js`, `src/style.css` | Static replay and roster |
| `tools/desk-check/`, `tools/registry/` | Qualification, bay generation and roster generation |

Run `npm test` with Node 22 or newer. The suite uses the standard library. To run without invoking Git, set `DESK_NO_GIT=1`. The pure gate and workflow tests still run in this mode. Git plumbing and history integration tests run when Git is enabled.

## Repository setup

- Set the Pages source to GitHub Actions. The Pages job runs on the public repository.
- Use read-only workflow permissions and allow fork pull request workflows. The check has read-only repository access.
- Require `desk-check` and require the branch to be up to date with `main` before merging. Run that check again against the updated base whenever another warrior merges first, so simultaneous entries cannot qualify as copies of each other against a stale roster. Block force pushes and deletion of `main`. Limit bypasses and require the desk's merge path to honor the fresh check.
- Block creating branches in the project repository for ordinary contributors. Allow the desk's GitHub App to manage its own `desk/` branches.

Code is [Apache-2.0](LICENSE). Warrior content is [CC BY 4.0](LICENSE-WARRIORS). See [NOTICE](NOTICE) for credit and [SECURITY.md](SECURITY.md) for private reporting.
