<div align="center">
    <img src="https://avatars.githubusercontent.com/u/359042996" height="200px">
    <h1>NemesisModsCore</h1>
    <p>Core shared components for nemesismods.com.</p>
</div>



| Item | Function |
|---|---|
| `workspace/` | `@nemesismods/workspace` manages the character, arena and add-on lists, linked GameCube disc, and recomp port folder that ImperfectLab, Lab Builder and Arena Lab share in the browser (IndexedDB, plus a `BroadcastChannel` to tell other tabs), and reads arena and add-on packages |
| `site/` | Cloudflare Worker at `/`, and the router that sends `/home/`, `/lab/`, `/builder/` and `/arena/` to each one's Worker |

The tools themselves are stored in separate repos in the [NemesisMods org](https://github.com/NemesisMods).

## Dev Commands

```sh
npm install
npm run lint && npm test && npm run build
```

### Run All

```sh
cd site && npm run dev:suite
```

This assumes you have the other tools beside this repo (`../ImperfectLab` relative to `NemesisModTools`, and `../LabBuilder`, `../ArenaLab`, `../NemesisMods-Home`), or set `LAB_DIR`, `BUILDER_DIR`, `ARENA_DIR` or `HOME_DIR` to override. Runs at http://localhost:5180.

The shell, Lab Builder and Arena Lab follow the theme picked in ImperfectLab (View > Theme): each has a `public/theme-init.js` that reads ImperfectLab's saved choice.


## Workspace

Any changes to what is stored **must** bump `SCHEMA_VERSION`. A tool built against an older version then asks for a reload instead of misreading the data.

### Packages

`readArena`, `readAddon` and `readPackage` check an unzipped package and return it, or the list of problems. Callers unzip; pass `isStock` to refuse files that would replace the game disc.

Both formats are a zip of `manifest.json` plus files at their `mods\` paths. The manifest has `format`, `version: 1`, a head object, and `files: [{path, size, sha256}]` listing every other member.

- **`.imperfectarena`**: head `arena` with `internal_name`, `display_name`, `author`, `description`, `requires_turlin` and optional `addons` (ids it needs). Files go directly in `Bundles/`, `Levels/`, `Stages/`, `Misc/` or `Cutscenes/`. There's exactly one `Stages/<internal_name>.stage`; its `LOADSCREEN` is the internal name, and its `PREVIEW`, `LOADPIC` and `THUMB` are in the package. Every cutscene is named on an `INTRO`, `EXTRO` or `FAIL` line.
- **`.imperfectaddon`**: head `addon` with `id` (lowercase), `display_name`, `author`, `description` and `requires_turlin`. Files are `turlin_*` at the top, `characters/zz_*.nsa`, or under `addons/<id>/`. Optional `joins` make files from the player's own disc: `{kind: "global_xpr", file}` adds pictures to `Bundles/global.xpr`; `{kind: "cut_patch", file}` applies `{name: {file, stock, result, hunks: [[offset, removed, hex]]}}` to cutscenes, checked by sha256.

Publish:

```sh
cd workspace && npm publish --access public
```

## Deploy

Deploy one Cloudflare Worker per tool, in the same Cloudflare account as this project's Worker.<br />
This project's Worker reaches them through service bindings, so they need no public address. Set each `service` in `site/wrangler.toml` to the tool's Worker name, deploy the tools first, then `cd site && npm run deploy`.