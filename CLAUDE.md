# Zephyr Cartography — Contributor & Agent Protocol

`zephyr-cartography` is an **AGPL** Foundry VTT v14 module: a **standalone
scene authoring tool**. It paints terrain, draws roads and rivers, builds
structures (rooms, walls, doors, lights), and places **structure-aware stamps**,
all as **native Foundry documents**. It is the open-source take on the best of
**FA-Nexus**, **MapForge**, **Dungeondraft**, and **Inkarnate**.

Art (stamps, terrain textures) is **not** in this repo. It ships in separate
**asset-pack modules**, starting with
[`zephyr-cartography-assets`](https://github.com/JamesonRGrieve/zephyr-cartography-assets).
This module owns the engine and the **pack schema** every pack must conform to.

This file is authoritative for this repo. It stacks on the SOP standards (Zephyrex SOP →
*Agent Operating Standards*, over MCP); where this file is more specific, it
wins. **This is a standalone tool:** the checkout
happens to sit inside the `dh-campaign` directory, but that campaign vault and its
`CLAUDE.md` do **not** govern this repo, and nothing here may depend on it.

---

## ⛔ Repo rules — non-negotiable

The SOP TOP RULES (Zephyrex SOP → *Agent Operating Standards*) apply first; these add the repo's own bar.

1. **Full gates, no shortcuts. Fresh code goes to ZERO — never baseline a
   problem in new code.** Every lint warning, type error, and coverage gap in
   code we write is fixed at the source, not recorded as an accepted floor. The
   ratchets exist to lock a *clean* state in as a hard gate, not to warehouse
   debt. If a rule legitimately does not apply (a genuine framework/parse
   boundary), use a **documented, point-of-use** exception — never a blanket
   disable, file override, or baseline.
2. **Match foundry-system's quality bar exactly.** Its patterns are the
   reference: graduate-at-zero ratchets, `require-await`/`promise-function-async`
   idioms, point-of-use `eslint-disable … -- <rationale>` for real boundaries.
3. **Architecture / dependency / asset-sourcing decisions are the operator's**
   (SOP TOP RULE 4).
4. **AGPL-3.0-or-later. SPDX header on every source file:**
   `// SPDX-License-Identifier: AGPL-3.0-or-later`. Every dependency must be
   licence-compatible. Art lives in asset packs under their own licences.
5. **Commit + push after each feature lands green** (the operator's standing
   cadence for this repo). Commit form and hooks: SOP → *Git and Commits*.
6. **Never invent assets/licences/facts.** Verify a licence before bundling;
   verify a Foundry API (document fields, region behaviour types) against
   fvtt-types before building on it. An empty query result is suspect, not proof.

---

## Code-quality bar — the full gate

One script, `scripts/gate.sh`, is the whole gate, as parallel as the box
allows (operator, 2026-10-02): every check, ratchet, the unit tests,
Storybook and the build at once, then the e2e suite and its ratchet alone,
wherever a Foundry release is present (as foundry-system's hook runs it).
The e2e runner fans the suite out over isolated Foundry worlds, as many as
the RAM and cores free when it starts allow (`scripts/run-e2e.mjs`; one for a
filtered run; `E2E_WORKERS` overrides). `pnpm gate` (CI) and
`.husky/pre-commit` (after lint-staged) both run it, and it must be green
before a commit: commits never skip the e2e suite (operator, 2026-10-02,
reversing the 2026-09-25 exclusion). Every ratchet
is a **one-way valve**: a metric may improve, never regress, and a rule that
reaches zero **graduates to a hard error** (and, for ESLint, flips
`warn`→`error` in `.eslintrc.json`). Baselines are committed alongside the change
that moves them.

Gate members (all wired into `gate`, CI and pre-commit):

- **prettier** `--check` (zero diff), **stylelint**, **biome** (`biome:ratchet`, 0 diagnostics)
- **tsc** `--noEmit` (main + `tsconfig.test.json`), **strict:ratchet**, **test:typecheck:ratchet**
- **vitest** with v8 coverage (`pnpm test:coverage`): the full suite, green.
  **coverage:ratchet** holds lines, statements, functions and branches over
  the pure core at or above `.coverage-baseline`; a metric at 100% locks
  there. The Foundry boundary is covered by the e2e suite instead.
- **symmetry** (hard): every `src/ui/*-view.ts` has stories and a story test;
  every core module has a co-located test (or a reasoned entry in
  `.coverage-opt-out.json`); every production module is imported by another
  (tests and stories do not count, so nothing ships unreachable).
- **type-coverage** `--strict` — **locked at 100%** (`type-coverage:ratchet`); fix `any`/casts at the source (prefer a type guard over `as`), never lower the floor to pass
- **lint:ratchet** — 0 warnings; ~94 rules graduated to hard error
- **ts:ratchet** — `any` / `as any` / `@ts-expect-error` / `@ts-ignore` counts at 0
- **knip:ratchet** — no unused files/exports/deps (13 strict categories at 0)
- **deps:ratchet** — dependency-cruiser layering (see Architecture)
- **lockfile:validate** — lockfile resolves only to trusted hosts
- **build** (Vite lib) + **size-limit** (JS bundle only)
- **test:e2e** + **e2e:ratchet** (Tier B): the built module in a **real
  Foundry v14 server** (see "E2E suite" below). No test may fail; the passed
  count and the source coverage the suite reaches (`.e2e-baseline`) may not
  fall. Skipped with a banner where no Foundry release is available (CI).
  The pre-commit hook's last phase, after the build.
- **test:storybook**: Storybook builds, and Playwright renders **every
  story** in its `index.json` in a real browser. Each must mount with no page
  or console errors or failed loads, and match its committed screenshot
  (`tests/storybook/stories.spec.ts-snapshots/`, taken with the system
  Chromium). CI uses Playwright's bundled Chromium and ignores snapshots.
  Refresh baselines deliberately with `pnpm test:storybook --update-snapshots`,
  then look at every changed PNG before committing it.

## E2E suite (Tier B)

`pnpm test:e2e` runs `tests/e2e/*.spec.ts` with Playwright against a real
Foundry v14 server.
- **Server.** Each worker gets its own server, data directory and world on
  port `FOUNDRY_TEST_PORT + slot` (base 30101). `scripts/e2e-world.mjs`
  provisions each one from `tests/e2e/fixtures/`:
  - a rules-free game system;
  - the seed world;
  - a stamp pack with one stamp per behaviour;
  - this module's `module.json` and current `dist/`.
- **Release.** It comes from `FOUNDRY_RELEASE_DIR` (default `.foundry-release`,
  gitignored; a symlink to a licensed release is fine).
  `scripts/foundry-hostname-shim.cjs` makes the local server match the
  licence's hostname. This is a throwaway local instance, never the live
  server.
- **Optional integrations.** Modules in `FOUNDRY_TEST_MODULES` (default
  `.foundry-test-modules`, gitignored) are installed and activated too:
  Item Piles with socketlib and lib-wrapper. The fixture configures Item
  Piles for the e2e system (its Actor type), as a GM would. Specs for an
  integration skip, with a reason, when its module is absent.
- **Specs.** They use the `world` fixture (`tests/e2e/lib/foundry.ts`): joined
  as the Gamemaster, module and pack active, a fresh gridded scene. They drive
  the module through its **public API**
  (`game.modules.get('zephyr-cartography').api`: `controller()`,
  `buildSpec()`, `generateFloorPlan()`). They assert on the native documents
  Foundry holds.
  - Any page or console error fails the test.
  - Canvas screenshots (`frameScene`, which hides the UI; pass `'walls'` to
    show wall lines) are compared with `toHaveScreenshot`. They are pinned to
    the system Chromium with software GL. Refresh them with
    `pnpm test:e2e --update-snapshots=all`, then look at every changed PNG.
- **Coverage.** The fixture records the module's JS coverage per test.
  `scripts/e2e-coverage.mjs` maps it onto `src/` through the source maps
  (`.e2e-coverage/`), and that covers the Foundry boundary unit tests cannot
  reach.
- **Every roadmap feature lands with an e2e spec** that proves it in Foundry.

## UI views and Storybook

Every DOM view lives in `src/ui/` as a pure function from a view model to
elements. It dispatches actions to a pure reducer, and its view model sits in
the pure core (e.g. `stamps/browser.ts`). The view is built from nodes and
text, never from markup strings. Controls are labelled native elements, and
focus survives a re-render. Views never import `canvas/` or `foundry/`; a thin
ApplicationV2 host in `foundry/` mounts them.

- Each view has a co-located `*.stories.ts` (Storybook 10, `@storybook/html-vite`,
  a11y addon with `test: 'error'`). Stories run the real reducer, so they stay
  interactive. They use `stamps/fixtures.ts` (inline-SVG demo packs), never
  pack assets.
- Foundry's CSS is not redistributable. `.storybook/chrome.css` stands in for
  the window chrome, and stories wrap views in `.zephyr-cartography` so the
  `tw-` utilities apply.
- A co-located `*-view.test.ts` mounts every story under vitest, so stories
  cannot rot, and `pnpm test:storybook` renders and screenshots every story
  in a real browser (see the gate). `pnpm storybook` runs the dev server.
- Tailwind's preflight is off: it is a global element reset and would restyle
  Foundry's own chrome.

CI (`.github/workflows/ci.yml`) runs `pnpm gate` then `git diff --exit-code` — a
ratchet that had to mutate a baseline means the gate was not run locally, and
fails the build. Ratchet run-report JSONs are gitignored; the `.*-baseline`
files are the committed source of truth.

**Package manager: `/home/jameson/.local/bin/pnpm`** (corepack pnpm is broken on
this box; use the absolute path — `~` may resolve to an ai-switcher session HOME).

---

## Architecture — hexagonal, pure core + thin boundary

Layering (inner → outer; enforced by dependency-cruiser):
`geometry` (pure math) ← `tools` (feature models, pack schema) ← `canvas`
(controller, renderer) ← `foundry` (document/PIXI boundary) ← entry.

- **Pure, unit-tested core** — `src/geometry/`, `src/tools/`, `src/canvas/`.
  No PIXI/Foundry imports. Every non-trivial pure unit has a test; this core
  carries the 100% type-coverage. Rendering and persistence are injected as
  interfaces (`DrawSurface`, `SceneStore`, `WallEmitter`, `LightEmitter`) so the
  whole flow is tested with fakes.
- **Thin Foundry/PIXI boundary** — `src/foundry/*` and the entry
  `src/zephyr-cartography.ts`. The *only* code that touches Foundry globals.
  Kept minimal and **not unit-tested** by design. Bridge over-strict library
  types here with point-of-use documented exceptions:
  - `unknown` at a real parse/framework boundary → `// eslint-disable-next-line no-restricted-syntax -- boundary: …`.
  - `FoundryScene` mirrors `Scene`'s **methods** (not function properties) so the
    live document is structurally assignable — a scoped `method-signature-style`
    exception, documented in `foundry/boundary.ts`.
  - The one `scene as FoundryScene` bridge in the entry carries a documented
    `no-unnecessary-type-assertion` disable and `type-coverage:ignore-line`.
- **Single sources:** the module id lives only in `src/module-id.ts` (flag
  scope, settings namespace, served path). Every localisation key lives only in
  `src/i18n.ts`; `i18n.test.ts` asserts it matches `src/static/lang/en.json`
  exactly (no missing, no unused keys). `src/static/` is copied into `dist/`.
- **Persistence:** a scene's features live in a JSON file of their own,
  `worlds/<world>/zephyr-cartography/features-<scene id>.json`, and the scene
  carries only a marker (`zephyr-cartography.featuresFile`: the file's path
  and revision; operator decision, 2026-11-16, wh40k#739: in the scene flag,
  every client downloaded every scene's features with the world, 12 MB over
  84 scenes).
  - **Reading.** A client fetches the viewed scene's file on `canvasReady`
    before the draw layer is built (`prefetchFeatures`), and holds it, so
    `SceneStore.load` stays synchronous. The last scene's layer is torn down
    at once, so nothing edits it meanwhile. A fetch replaces what a client
    holds only with a newer revision: its own save is held before its marker
    lands, so a redraw in between never brings back older features.
  - **Saving.** The active GM (any user who may upload files) writes the
    file, then moves the marker, which every other client's `updateScene`
    hook follows by fetching the file. The file is always named for the
    scene itself, so a duplicated scene reads its original's file but saves
    its own.
  - **Unreadable files.** A file that cannot be read is never saved over: the
    scene shows what its flag still holds, and saving throws (the
    transaction rolls back) with a notification.
  - **Before files.** A scene saved before files keeps its features in the
    `features` flag. It is read from there until it is next saved, or until
    the active GM migrates it: at `ready`, and through the API's
    `migrateFeatures` (for scenes imported since).
  - **Parsing.** It is **defensive and total**: parsers validate shape and drop
    malformed entries, and never throw. New fields are optional with
    defaults.

---

## Generated native documents — the lifecycle rule

Walls, doors, lights, tiles, regions and scenes are **native Foundry documents**.
The plugin never keeps a parallel model of them; Foundry owns vision, movement,
door controls, lighting and navigation. **Every feature that generates documents
tracks their ids in its own scene-flag record**, so create / update / delete are
idempotent. Editing or removing a feature re-syncs *its* documents and never
orphans them or touches hand-placed ones. **Linking to an existing scene**
(hand-built or created by another tool) only **adds** the plugin's own documents
plus a link flag. It never rewrites content the plugin did not create.

---

## Map scale — one universal standard per class (operator, binding)

"ALL BATTLE MAPS MUST BE 1m PER SQUARE. WE MUST HAVE A STANDARD PER MAP SIZE
AND IT MUST BE UNIVERSAL" (operator, 2026-12-01, choosing the art downscaled
over a 1.5 m grid). Every scene the engine composes, and every scene imported
into a world, is at its class's standard:

| Class (intent `scale`) | One square |
|---|---|
| `battlemap` | 1 m |
| `city` (town) | 5 m |
| `regional` | 1 km |
| `planet` | 100 km |
| `system` | 0.1 AU |

Art keeps its own scale: a pack says how big its reference square is in the
real world (the generated art: 5 ft at 100 px), and the scene's grid is laid
over the art at the standard (so 5 ft art is 66 px per 1 m square). Chart art
(a stamp of scale `city`, `regional`, `planet` or `system`) is drawn to the
piece it stands for, so its reference square is its own map's square, whatever
the pack says (operator, 2026-12-08, "Own town reference": a town's house on
the 5 m square, a region's town on the 1 km square; `geometry/units.ts`
`CHART_SQUARE`). Light and
sound radii are written in true scene units. Nothing may ship a scene off its
standard.

## Composed map quality — the operator's requirements (binding)

The composer's output is judged against the operator's reference maps (the
Gemini renders beside each prompt in the campaign's `map-prompts/` and
`Locations/**/*.map.*`). These requirements stand for all composing work
(operator, 2026-09-28):

- **High-quality maps, judged hyper-critically.** Never present a composed
  map, or call a composing change done, until its layout is as good as or
  better than the reference's, looked at as players see it (review renders
  without the grid or wall-control lines). Describe what was built; the
  operator is the judge of looks.
- **Layout and design are the engine's job; art is not an excuse.** Stamps
  can be improved later with images; the layout algorithm and the design
  cannot. A piece no stamp draws stands as a labelled box its size (a
  placeholder), and every placeholder is handed to the stamp agent to be
  prompted, with its fitted size and the intent it serves.
- **Test against every map prompt**, not one: every prompt in the campaign's
  `map-prompts/` has an intent in `map-prompts/intents/`, composed and
  rendered (`showcase.spec.ts` "review render") and compared with its
  reference, the roadside inn preset included. Only once every map passes
  does the full test suite run. Ship and vehicle interiors (a voidship, the
  secret-order hell shuttle, an armoured transport's cab and troop bay, drawn a third
  over true size so each trooper has a square) and fantasy layouts (castles
  with `curtains`, forest clearings, dungeons with `secretTo` doors and hewn
  caves) are held to the same bar: their briefs live in the campaign's
  `map-prompts/briefs/`, rendered and reviewed like the prompts. An unmarked
  front door opens into the first room reaching the side the building faces
  (a vehicle's rear ramp into its troop bay, never the cab listed first).
- **Use Foundry, never imitate it.** Shade comes from Foundry's lighting
  engine (native lights, cut by native walls, darkness), never from painted
  shadow bands; doors, walls and levels are native documents. The one
  exception is a piece's **drop shadow** (operator, 2026-10-05, choosing
  drawn shadows over a native sun light: "Option A looks like ass. So
  option B it is"): Foundry's 2D lighting has no height, so a light cut by
  walls throws endless fanning shadows and none from trees; a standing
  piece instead casts its own silhouette, falling away from the scene's sun
  (see Priority 6, Drop shadows).
- **Rough-hewn passages.** Tunnels, caves and dug passages are organic,
  ragged outlines (`hewn`), never rectangles.
- **Doors are drawn in their walls** in art that has closed and open states
  (and locked where it matters), switched with the native door's state;
  never only a door-control icon. Without such art the doorway still shows
  its door, closed across the gap or swung open.
  A doorway is drawn as what it is: a hinged door swings, a sliding panel
  or shutter (`doorAnimation`) leaves a bare doorway when open, and a way
  with no door at all (a street running on off the map, a collapsed
  frontage, a breach: `gap`, `frontDoorGap`) is an **opening**, with no
  door, no leaf and no wall. A door between two rooms breaks both rooms'
  walls; it is drawn once. A building with no way in at ground level (a
  guest floor reached by its stair) has no front door (`frontDoor: false`).
- **Walls read as walls**: thick bands in a wall material, broken at every
  doorway.
- **Nothing is dropped silently.** A named piece with no room where it was
  asked is reported (`no-room`), never left off quietly.
- **Signs can be read.** Words on the map that players should read (a
  shop sign, a plaque, a notice) are a named fixture's `reads`: a native
  Note players read on hover, with no icon over the art.
- **Art must match the shape asked.** Art that fills under half a named
  piece's footprint, or art drawn with depth asked to face sideways, would
  misdraw the plan. A long piece of a modular role (shelving, benches,
  lockers, a bank of consoles) is drawn as a run of its art side by side;
  otherwise its labelled box stands in until art of its shape exists.
- **Frame to the prompt.** Where the prompt has ways leading on off the map,
  the map ends at the building so they do; otherwise the surround beyond
  the walls is solid black (`backdrop`).
- **Cities are dense and irregular** (`districts`): blocks with setbacks,
  yards and courtyards, streets and alleys, walled so no token walks into a
  building; never a ruled grid of identical lots.
- **The prompt governs where a reference ignored it** (ships drawn into an
  empty berth, a tunnel maze for a straight street): follow the prompt.
- **Walls follow the object's shape** (operator, 2026-10-02). A stamp's
  occlusion walls trace its art's outline (`alpha`), never a box round its
  footprint, so a token stands as close to a curved hull, a round well or a
  tree's trunk as the picture shows. Tall pieces block with terrain walls
  (sight and light limited), so the piece itself is seen and only what lies
  beyond it is hidden.
- **Nothing traps a token.** A vehicle's or building's walls leave its way
  in open: a lowered ramp, a hatch or a door drawn on the art is a gap in
  its walls, never walled shut, so a token coming down a ramp can always
  walk off it.
- **Ways in lead in.** A vehicle's ramps and hatches, and a building's
  doors, are scene changes into its interior map (a native teleport region
  over each, as submaps make), on the floor the interior boards on (the
  shuttle's side ramps land on its boarding deck); the interior's own ramps
  and doors lead back out to where it stands.
- **Maps are linked into a world.** Where a map's road, river or path runs
  off its edge (its egress), a teleport region over that edge leads to the
  regional map, landing at the place it stands for; each place on a
  regional map (a town, a tavern, a landing site, a barrow) is a teleport
  into that place's own map; on a town or city map, each building with a
  map of its own (the inn, the church, the wizard's tower) is a teleport
  into that building's map at its door; a system chart's worlds lead into
  their regional maps. Every link leads back the same way. Links name
  scenes by intent key, resolved when the scenes are built or imported, so
  a set of maps arrives already joined.
- **Every building in a town has a door** (operator, 2026-10-02): a real
  door in its wall (a native door the GM can lock), and its way to the
  building's own map just inside it, so a token gets in only through a
  door left unlocked. A building with no map of its own yet keeps the way,
  leading nowhere until the GM links it.
- **Day and night out of doors; indoors only through windows and doors**
  (operator, 2026-10-02). A map out of doors (a battlemap with ground) is
  lit by the day: Foundry's global light, shining only while the scene's
  darkness is a day's (`globalLightDarkness` up to `DAYLIGHT_MAX_DARKNESS`,
  0.6, the companion game system's own threshold), so whatever drives the
  darkness (that system's clock, binding the scene to a celestial body)
  brings day and night. Under a roof the day never shines but through the
  openings: every roofed room has an Adjust Darkness Level region overriding
  the global light to full, which **ships disabled** (operator, 2026-12-15,
  "Make it standard", after a tavern's rooms showed black to players in
  play), so the scene's light reaches every room and the GM switches a
  room's darkness on where it should be dark. Its outer walls carry windows
  (Foundry window walls, one square wide, evenly spaced clear of corners and
  doorways; a building's `windows: false` for none; never in a cellar), and
  a daylight light stands just outside each window and outer door, shining
  in, cut by walls (a shut door keeps it out) and lit only by day
  (`tools/daylight.ts`). Lamps and hearths light the rest. A room's
  `windows` and `daylight` are perimeter segments, in the scene spec too.

---

## Feature scope and status

**Scene controls [done]:** a tool that makes a native document type sits in
that type's own control group, after Foundry's tools
(`canvas/tool-placement.ts`).
- **Walls:** room, door and materials. **Tiles:** stamp. **Lighting:**
  link. **Regions:** zone and effects, with edit and erase. **Notes:** pin,
  with edit and erase. **Drawings:** label, with edit and erase. Edit and
  erase appear in the Walls and Tiles groups too, so what a group draws can
  be reshaped there.
- **The module's own group** keeps what has no native home: roads, rivers,
  the paint tool, edit, erase, undo/redo, levels and the generator.
- **Tool panels.** A tool with choices opens its panel when picked, and the
  panel's choices are what the tool draws next. The **paint tool** is one
  tool for every terrain texture: its panel is a swatch grid of the biomes
  (each shown in the active set's texture, or its flat colour) and a brush
  size.
  - It is a **round brush**: its outline, the brush's size, follows the
    pointer on the map (drawn above everything the layer draws, a
    screen-constant light ring inside a dark one).
  - A press paints at once: a click leaves a round dab (a one-point
    stroke), and a drag paints on along the pointer, drawn in its real
    texture as it goes. Release commits the stroke (one undo step), also
    when released off the layer.
  - Polygon areas (`region`) are built from the scene spec and the
    generator, not by the paint tool.
  - **Texture.** Painted ground (strokes and regions) has a biome, which
    says what the ground is (its terrain region, colour and cost), and a
    `texture`: any role of the active set (a pack's `floor.*` variant,
    another biome's), or null for the biome's own. A role the active set
    lacks draws as the biome's own. The paint panel's Texture section
    (titled with the texture in use) picks it from every texture the set
    has, and picks the texture set itself (the world `textureSet`
    setting) when the packs offer more than one. Blending lays the chosen
    texture into the splat map too, since channel roles are any texture.
    The scene spec's regions and strokes take `texture`.
- **Roads and rivers.** Their panel sets the next path's width. Water,
  lava, poison and acid are all the **river tool**: the panel picks the
  liquid (which resets the shade and bed to that liquid's own), its shade,
  and the texture of the **bed** laid beneath it, wider than the river and
  feathered (or none). A river is drawn in the first of its liquid's
  texture roles the active set has (`water`, `floor.shallow-water`, …),
  tinted by the shade, and the scene spec's paths take `liquid`, `shade`
  and `bed`. Its bed lies as **banks** either side of the water, never
  parallel to it (operator, 2026-10-03): wider on the outside of a bend
  and narrower on its inside (the bend's turn averaged round it), wavering
  a little along the run, the two sides out of step (`geometry/ribbon.ts`
  `Banks`). A ribbon's rails never fold back on a bend tighter than it is
  wide: a rail point that would step back against the path holds where the
  rail last reached, so no bank shows a notch. A spec path's `halfWidths`
  (one per point) broaden and narrow it, and a road's `texture` is its own
  surface role (a chart's pale `floor.chart-track`), falling back to the
  set's `road`.
- **No flat fills.** Anything the active set has no texture for (a biome,
  a material, a bed, a liquid) is drawn in a seamless procedural pattern
  (`tools/procedural.ts`: ripples for liquids, grain for the rest) tinted in
  its colour.
- **Texture tiling.** Every textured fill, painted ground and splat blends
  alike, tiles from the **scene's origin**, never its own corner, so
  overlapping fills of one texture meet without a seam. A tile keeps the
  image's own proportions, its shorter side `TEXTURE_TILE_SQUARES` (2) grid
  squares whatever the image's own size (`tileSize`; its own size on a
  gridless scene), which keeps full-detail photos sharp and never squashes a
  tall plank texture square. Terrain textures are mipmapped and wrap, and
  are resampled to power-of-two sides as they load (`powerOfTwoTexture`):
  PIXI 7 tiles any other size in a shader that wraps its low-precision
  coordinates by hand, which drew thin dark seams across large fills.
  They load asynchronously; the module API's `terrainImagesLoading()`
  counts those still on their way (the review renders wait for none). A feathered fill blurs only its
  **mask's** edge (rendered to a texture); blurring the fill would smear the
  texture itself. The splat shader runs in high precision: medium precision
  rounds large scene coordinates to whole texels.
- **Names.** Tools in a native group are named `zephyr-<tool>`, so they
  never clash with Foundry's own (Walls has `doors`).
- **Inert native layers.** The tools set none of `interaction`, `creation`
  or `control`, so the native layer creates and selects nothing while one
  is active.
- **Redraws.** A canvas redraw re-activates the native layer with its tool
  still selected, and the draw layer picks the tool straight back up.
- **Two layers.** The painted map (terrain, paths, room floors, splat
  blends) draws in Foundry's **primary group** (`foundry/terrain-layer.ts`),
  as a map background does: at the viewed level's floor, between the level's
  images (sort layer SCENE, 0) and its tiles (TILES, 500). So stamps, drawings
  and tokens stand on it, and lighting and fog of war fall over it. Drawn on
  the stage above everything, it buried every stamp (once land was opaque)
  and showed through the fog. The module's own **draw layer** stays on the
  stage, above it all: it takes the pointer and shows the brush outline, link
  lines and nothing else. `tests/e2e/canvas.spec.ts` checks a stamp's tile
  sorts above the terrain.
- **Pointer.** While a tool is active, the draw layer has a hit area over the
  whole scene. Without it, a bare container is hit only through what it has
  drawn, so clicks on empty canvas would never reach it. While idle it takes
  no events.
- **Left presses.** A tool's left press stops at the draw layer: reaching
  the stage, Foundry would also run its own gestures on it, such as the
  Shift long-press ping that pulls every view. The right button still pans.
- `tests/e2e/pointer.spec.ts` drives every tool with the real mouse from its
  group.

**Pen paths [done]:** roads and rivers are drawn with a Bezier pen
(`tools/pen.ts`, a pure session the controller holds): a click drops an
auto-smooth anchor, a press dragged out pulls its symmetric handles, Alt-click
a corner; the whole path previews at its width out to the pointer, with its
anchors and handles drawn as guides on the draw layer. Backspace/Delete takes
the last anchor back, Enter, a double-click, a click on the last anchor or a
right-click finishes, Esc cancels (keys taken in the capture phase, before
Foundry's own, only when they act on a path). A path stores `handles` parallel
to `points` and `halfWidths` (an out-handle offset, mirrored behind; null:
auto, the Catmull-Rom tangent), so a path saved before handles, all auto,
parses and renders exactly as it did (`bezierSpline` IS `catmullRom` then).
The edit tool picks a road or river and shows its anchors and the shaped (and
picked) anchors' handles: drag a handle to bend it, click the path to insert
an anchor (on the curve, at the width there), Delete/Alt-click to remove one.

**Terrain & paths [done]:** click + freehand paths (Catmull-Rom, RDP), variable
width ribbons ending square at full width (roads and rivers alike), 13-biome
regions, freehand brush strokes shaped as a round brush leaves them (the
swath rounded off at both ends, a single point a round dab; their terrain
region matches), feathered edges, scene-anchored tiled textures from
selectable packs, control-point editing, eraser,
undo/redo, z-order, wall emission along paths.

**Structures [done]:** grid-snapped rooms with floors; perimeter walls as native
`WallDocument`s; wall re-sync on edit; doors (`WallDocument.door`) via a door
tool; an auto `AmbientLightDocument` per room at its centroid.

**Stamp engine [done]:**
- **Pack schema** (versioned, owned here — see below) that every asset pack's
  stamp catalog must validate against. Pack modules are discovered by flag.
- **Placement** as native `TileDocument`s from the browser (click, drag or
  double-click). A placed stamp records its image, footprint and behaviour at
  placement. Variants cycle in place from the Tile HUD (a grid of thumbnails,
  three to a row, beside its right column as Foundry's palettes stand, kept
  one size on screen whatever the canvas zoom), and GM edits to the tile
  (move, resize, rotate, delete) flow back into the feature.
- **Occlusion walls:** `bounds` wraps the rotated footprint; `alpha` traces the
  image once per variant (marching squares), falling back to bounds.
- **Light emitters:** `light` emits a native AmbientLight that follows the
  variant (`light: null` = unlit), the stamp's position and its rotation.
- **Doors:** a door stamp emits its door wall along its long axis in the
  variant's state and cuts collinear room walls; placing it snaps it onto the
  nearest room wall. A door opened in play switches the stamp's variant.
  A placement (scene spec `door`, an intent fixture's `door`) can make its
  door secret or start it in another state than its picture's (operator,
  2026-11-30: a vault's secret way, a shut slab locked). A secret door's
  tile is hidden from players, so its art never gives it away.
- **Other modules' flags** (`flags`, scene spec and intent fixture): flags
  by scope, written onto every document the piece emits (tile, walls,
  light, regions) beside the module's own, never its own scope. The engine
  carries them and never reads them: the game system's door locks and
  tests, a terminal's menu (`tools/foreign-flags.ts`).
  `tests/e2e/door-flags.spec.ts` proves both in Foundry.
- **Traps by placement** (`trap`, scene spec and intent fixture): any piece
  armed as a trap whatever its pack says, its tile hidden and a region
  whispering the GMs a card the first time a token moves in (`trapNote`, its
  text; operator 2026-12-01: "A GM only card should pop up in chat", never a pause), kept armed through
  variant changes (operator, 2026-11-30: traps where no art is a trap; an
  encounter's trigger is one too).
- **Terrain texture sets** come from packs (world `textureSet` setting).
- **Containers:** with Item Piles active (optional, `recommends`), a
  `container` stamp is backed by an Item Piles `container` pile over its
  footprint. The pile is kept when emptied, follows the stamp, and is deleted
  with it. The Item Piles API was verified against its v3.3 source.
- Stair and ladder `transition` stamps belong to Levels.

**Levels [done]:** native Foundry, no Levels module.
- **Model.** A scene's floors are elevation bands (`tools/levels.ts`). Every
  feature has a `level` (null shows on every level). Its documents take that
  level's floor elevation and level id.
- **Editing.** The GM edits one level at a time from the levels panel (pick,
  add above or below, rename, set band, remove when empty). Only that level's
  features, plus level-less ones, are drawn and pickable.
- **Stairs.** `transition` stamps (stairs, ladder, lift, hatch; up, down or
  both) generate one native `changeLevel` region over the stamp. It sits on
  the stamp's level and each adjacent level it reaches, spanning their bands.
  A token entering it is offered the other levels and keeps its height above
  the floor.
- **Native.** Levels *are* the scene's native Level documents. Walls, tiles,
  lights and regions get `levels`, so vision is per floor. Submap teleports
  use `destinations`, `placement: relative` and always ask before they go
  (`choice`; operator 2026-11-18: walking onto a link never forces a token
  through).
- **Seen levels.** A level shows the levels below it that its native Level
  sees (`visibility.levels`): viewing an upper storey, the yard, road and
  trees round it show beneath its floor, never a grey void. Foundry draws a
  placeable only on its own levels, so a stamp's tile also belongs to every
  level that sees its own (`seenFrom`), and which levels each sees is part
  of the planning signature, so changing it re-syncs them. The painted map
  of a seen level draws on a terrain layer of its own at that level's floor
  (`LevelRoutedRenderer`), beneath its tiles as Foundry sorts the canvas;
  it is seen, never picked or edited. Composed maps give each upper storey
  the storeys below it down to the ground. A stamp a storey above covers
  (`covered`: every piece a composed storey with another over it holds,
  and the way down a flight shows in that storey's floor, such as a cellar's
  trapdoor) stays on its own level only, so a ground floor's shutters and doors,
  standing astride its walls, never show past the edge of the roof above. Proven in
  `tests/e2e/levels.spec.ts`.

**Submaps [done]:** an enterable stamp (a building, a residence block) gets an "Interior"
button on its Tile HUD. The GM either creates a new interior scene (gridded like
the current one) or **links an existing one**, imported scenes included.

- **Regions.** The link fixes both region ids up front, so each teleport can
  name the other across scenes. The entrance sits over the stamp; the exit is
  one square at the interior's centre, for the GM to move.
- **Lifecycle.** The entrance follows the stamp (moves keep its id). The exit
  is deleted with the stamp or on unlink; the interior scene itself is always
  kept.
- **Levels.** An exit in a multi-level interior sits on that scene's initial
  Level, as teleports require.

**Undo/redo [done]** carries the scene with it. Features an undo or redo drops
are discarded (documents, container pile, interior exit). Features it brings
back are revived: documents recreated, a fresh pile, and the exit rebuilt under
its fixed id. Changed features re-sync from their live documents.

**Shared walls [done]:** rooms on the same floor never double a shared edge.
The earlier room (in feature order) owns the shared stretch and the later room
cuts it out. The stretch is a door if either room marks it. When a room is
added, moved or removed, only the neighbours whose planned walls change are
re-synced.

**Room doors [done]:** each room door has a Foundry type (door, secret) and
state (closed, open, locked). A bare segment index, the original format,
parses as a closed door.
- The door tool turns a wall into a door, and clicking an existing door opens
  the door panel to set type and state or remove it.
- A door changed in play is recorded on its room without recreating walls, so
  later re-syncs keep it as left. Each room wall doc carries its perimeter
  `segment` for that mapping.

**Per-point path width [done]:** in edit mode, Shift-dragging a road or river
control point sets that point's half-width to its distance from the pointer.
It previews live and is clamped to a visible minimum.

**Terrain as Scene Regions [done]:** an opt-in world setting (`terrainRegions`,
off by default). Each biome region and brush stroke gets a Scene Region over
exactly what is painted, named after its biome and on its level's band. They
carry no behaviours: GMs and systems attach their own (difficult terrain,
weather and so on). Toggling it, or loading a scene last edited under the
other setting, re-syncs only terrain that disagrees. Only the active GM writes.

**Room nesting [done]:** a room inside another room on the same level (a closet
in a hall) always draws above the room containing it and is picked first,
whatever the drawing order. Nesting is derived from geometry on every draw
(`tools/nesting.ts`), never stored, so edits cannot leave it stale.

**Room materials [done]:** a room's floor is a biome or a pack `floor.<name>`
texture role; its walls are either not drawn or a textured band along the
perimeter in a `wall.<name>` role (`tools/materials.ts`). The materials tool
sets both on a clicked room, and they are the defaults for new rooms. The
choices are whatever the active texture set provides. A role the set lacks
draws as flat colour. Materials are visual only: the native walls and doors
are the same whatever the wall material.

**Generative map builder [done]:** real maps are built *declaratively* with
this module's own tools, not by generating images.
- **Scene spec.** A map as data (`generate/spec.ts`, published as
  `schema/scene-spec.v1.schema.json`, same rules as the pack schema). It holds
  terrain regions and strokes, paths, rooms with doors and materials, stamps
  with interiors, and levels. Coordinates are in grid squares or scene px.
- **Realising.** `canvas/realize.ts` builds a spec through the controller's
  public API, exactly as the GM's tools would, so the result is ordinary,
  editable features. The whole spec is one undo step (`controller.batch`).
  Anything it cannot build (a missing stamp, an interior it cannot link) is
  reported, not thrown.
- **Floor-plan generator.** `generate/floor-plan.ts` is seeded and
  repeatable. It partitions a footprint into rooms wall to wall and crosses
  every split with a one-square door, so every room is reachable, plus an
  optional entrance.
- **Map builder window.** It generates a plan (seed, size, room sizes,
  entrance; rooms take the materials tool's current materials), or builds any
  pasted spec. A generated plan's spec lands in the spec box for editing. The
  spec's origin is the scene's top-left corner.
- **[done] Universal VTT export.** The module API's `exportUvtt` gives
  the viewed level as a `.dd2vtt` (format 0.3), the interchange file most
  VTTs import (`generate/uvtt.ts`, pure; `foundry/uvtt-export.ts`, the
  boundary). Positions are in squares from the map's corner.
  - Walls that block sight are joined into `line_of_sight` lines; walls that
    block no sight are left out, since the format makes every wall block.
  - Doors are portals. A secret door stays plain wall.
  - Lights that shine are kept; hidden and unlit ones are not.
  - The image is the caller's (a render, at its own px per square), else
    the level's own background, read where Foundry serves it.
  - `tests/e2e/export.spec.ts` proves it on a real scene.
- **Declarative-first rule (still binding):** every tool's effect must be
  expressible as data and applied through the pure controller API. No
  behaviour may exist only in pointer/UI handlers. A new feature needs a
  scene-spec entry and a realiser test before it is done.

---

## Foundry v14 coverage — the roadmap

The goal is **full use of Foundry v14's scene features**.
- **Sources.** The list comes from comparing what the plugin generates with
  the v14 document schemas and region behaviours in the 14.359 source
  (`common/documents/*.mjs`, `common/constants.mjs`,
  `client/data/region-behaviors/`), and from the v14 release notes, 14.349 to
  14.368 (read 2026-09-23).
- **Checking.** The live server and the local reference source
  (`pull-foundry.sh`) are both 14.368, the latest stable (2026-09-24).
  Verify every feature against that source before building on it.
- **Closing a gap** means exposing the option everywhere it applies:
  - the engine's plan and document specs, and the Foundry translation;
  - the stamp pack schema (additive v1 fields);
  - the scene spec;
  - the UI.
  Release numbers in brackets say where a feature arrived.

Work down the priorities in order.

### Priority 0: v14 semantics the engine must respect [fixed]
- **Tile anchor.** A v14 tile's `(x, y)` is its *anchor* point, and it
  rotates about the anchor (`TileDocument#shape` is a `RectangleShapeData`,
  14.349). The core's frames are an unrotated top-left, so `tileCreateData`
  sends the centre with an explicit 0.5 anchor, and `tileFrame` converts a
  tile back through whatever anchor it has.
- **Level deletion (14.361).** Deleting a Level deletes every placeable that
  exists only on it. `reloadLevels` drops the features of a missing level,
  and removes them from the undo history too, so nothing is revived onto a
  level that is gone. Only the active GM does this; other clients re-read.

### Priority 1: engine foundations
These make everything after them cheaper and safer, so they come first.
- **[done] Atomic writes with `foundry.documents.modifyBatch(operations)`**
  [14.349; broadcasts to every client since 14.353]. It applies many create,
  update and delete operations as one database transaction.
  - Every edit is one controller transaction: with its dependent re-syncs,
    and likewise an undo, a redo, a batch and a built spec.
    `canvas/staged-changes.ts` stages its document changes, and the
    `DocumentSink` (`newId`, `write`) writes them as a single `modifyBatch`.
  - Operations cannot use each other's results, so every document gets its
    id up front and is created with `keepId`.
  - Removing a document created earlier in the same transaction cancels the
    create. A re-sync that plans as many tiles, or walls, as the feature
    has updates them in place, keeping their ids: a door or switch a player
    just used is never deleted from under them. A revived feature forgets
    its deleted ids first, so its documents are recreated.
  - Foundry's dry run drops updates that change nothing, and a batch left
    with nothing to write also resolves to no results; that is not a
    rejection.
  - Foundry rejects a batch that deletes and recreates one id. So a written
    region replaced under its own fixed id (a submap entrance following its
    stamp) is an update that leaves its behaviours alone.
  - Foundry reports a rejected batch only as an empty result, so
    `scene-bridge.modifyBatch` throws on it. Then the transaction rolls the
    features, the store and the undo history back to where it began.
    Side effects outside the scene's documents are not rolled back: another
    scene's exit, a pile or a level.
- **[done] Name every generated document** after its feature, for
  Foundry's Placeables sidebar tab and palette [14.354, 14.355]. Tiles take
  the stamp's pack name, which the stamp keeps. Lights are "<stamp> light" or
  "Room light". Regions describe what they connect or cover
  (`foundry/document-names.ts`). v14 walls have no name.
- **[done] Generated regions are `locked`** with visibility `LAYER`, since a
  feature owns their geometry. An interior exit stays unlocked for the GM to
  place. (From 14.356 the default visibility for non-template regions is
  only on the Region layer when unlocked, which would hide a locked region.)
- **[done] Level bands from the grid.** A new level is 4 grid squares
  tall, as Foundry makes them [14.368] (`levelHeightFor`). The entry sets
  the controller's `levelHeight` from the scene's grid distance, and a
  native Level with an open top is closed at that height.
  `DEFAULT_LEVEL_HEIGHT` is only the fallback for a scene with no grid.
- **[done] Emitter elevation.** Lights and sounds are no longer unbounded
  vertically; they reach by elevation and level [14.353, 14.355]. A stamp's
  light and sound sit on its level, at that level's floor plus the stamp's
  own elevation, and `tests/e2e/emitters.spec.ts` proves it in Foundry. Any
  new emitter (particles) follows the same rule and gets the same proof.
  A fresh v14 scene already has a default Level; nothing may assume level
  bands start at 0.
- **[done] Level-aware helpers for the UI** [14.364].
  - `TokenDocument#locatedInLevel`: a zone offers to move with the tokens
    Foundry locates on its own level (all of them for a zone on every level),
    and keeps the one it follows listed wherever that token has gone.
  - `PlaceableObject#isFilteredOut` reflects only the Placeables sidebar's
    filter over Foundry's own placeables. The plugin's features are drawn on
    its own layer, not as placeables, so nothing here uses it.

### Priority 2: native levels
- **[done] Stairs → `changeLevel`.** A transition stamp makes one region
  spanning the levels it joins, with a `changeLevel` behaviour: Foundry asks
  the token which level to take. Teleport stays for submaps, which cross
  scenes. `RegionDoc.behaviour` is a `teleport` / `changeLevel` union, and
  Priority 5 extends it. `tests/e2e/levels.spec.ts` proves it in Foundry.
  - **[done] Movement actions** [14.361]. A transition's `movement` (pack
    schema) lists the movement actions that take it, and becomes the
    behaviour's `movementActions`. Omitted or empty means any action, as
    Foundry reads an empty set, so stairs stay walkable by all while a
    ladder can say `climb`. A building's floor stairs take any.
    `tests/e2e/levels.spec.ts` reads the live behaviour back.
- **[done] Floors → `defineSurface`** [14.353]. It gives a region a surface
  at its bottom, top or both that restricts light, movement, sight and sound
  and causes occlusion or exposure.
  - A room on a level with another below gets a floor: a flat region over
    the room at its level's base, on both levels (`RegionDoc.spans`), whose
    surface restricts everything and occludes. So the level below cannot be
    seen, heard, lit or walked through.
  - Foundry refreshes its surfaces when one comes into view, meaning a level
    it is on is viewed, so the e2e check in `tests/e2e/levels.spec.ts` views
    each level before `Scene#getSurfaces`.
  - **[done] Roof stamps and reveal.** A stamp's `surface` becomes a Define
    Surface region over its footprint, from its base up its physical height
    (its level's band when the height or the grid is unknown), at the
    bottom, top or both. `reveal` is Foundry's **Reveal Elevated Surface**
    [14.355] (`exposure` in the behaviour's data): roofs and balconies stay
    hidden from observers almost directly below.
  - **[done] Room ceilings.** A room on a level with another above gets a
    ceiling: the floor's mirror, a flat region at its level's top on both
    levels, whose `top` surface restricts everything and occludes. A room's
    `ceiling` (a room material: the materials panel, the scene spec and the
    floor-plan generator) is on by default. Turning it off leaves an open
    courtyard. `tests/e2e/levels.spec.ts` proves it with `Scene#getSurfaces`.
  - It pairs with the tile **SURFACE** occlusion mode (Priority 4).
- **[done] Per-level images.** A `Level` carries its `art`: the native
  Level's `background`, `foreground` and `fog` image paths. The levels panel
  sets each by typing a path or with Foundry's file picker, and a scene spec
  level entry sets them too. Images and look never re-sync features:
  `planningLevels` leaves them out, keeping only which levels each sees
  (see Seen levels).
  - **[done] The rest of the Level's look.** `LevelArt` holds everything
    the native Level draws with: the background colour, the background and
    foreground tints and alpha thresholds, the images' placement
    (`textures`: anchor, offset, fit, scale, rotation) and the other levels
    seen from it (`visibility.levels`).
    - Each row of the levels panel has a Look section, closed until
      opened, that sets them. Typed values are checked first
      (`editLevelArt`).
    - A scene spec level takes them too, defaulting to Foundry's own
      values, with `visibleLevels` naming other levels by key.
    - The fog is an image alone: 14.359 gave it a tint, and 14.364's Level
      schema dropped it, so the engine no longer offers one.
- **[done] Level preloading** [14.364]. Each row of the levels panel has
  Foundry's own Preload, which loads that level's art on every connected
  client (`Scenes#preload` with the level and `broadcast`, as the scene
  navigation's Preload does) before the party climbs to it.
  `tests/e2e/levels.spec.ts` sees the call reach Foundry.
- **Buildings: interior scene or upper levels.** A building can open into a
  separate interior scene (submaps) or have its floors as Levels of the same
  scene. That is the GM's choice per building (operator decision,
  2026-09-23): the Interior panel offers both, "Interior scene" and "Floors
  in this scene". The floors option adds Levels above the building's own and
  a stair region over its footprint joining them, all in one scene.
  - **[done]** A stamp's `floors` lists its floor Levels. `addBuildingFloors`
    stacks one Level per name above the scene's top; a building on every
    level then stands on the lowest. The plan adds one `changeLevel` region
    over the footprint joining its level to every floor still on the scene.
    Removing the stairs keeps the Levels, for the GM to delete when empty.
    The scene spec's stamps take `floors` (their names). Proven in
    `tests/e2e/levels.spec.ts`.
- **Tests and validation** use `Scene#getSurfaces` and
  `Scene#testSurfaceCollision` [14.355, 14.356] to check floors and walls.
- **Region constraints stay current without the engine** (checked in 14.368).
  A restricted region is clipped to the walls and sources on its level, and
  Foundry recomputes that itself (`Level#updateRegionShapeConstraints`,
  14.365) whenever a wall, light or token on the level changes, walls
  written in the engine's batches included, and on scene updates. A level's
  band is not an input, so the engine never calls it.

### Priority 3: full wall and door options
- **[done] Senses, one-way walls and thresholds.**
  - Stamp occlusion walls take the whole `EDGE_SENSE_TYPES` range per sense
    (NONE, LIMITED, NORMAL, PROXIMITY, DISTANCE), movement on or off, `dir`,
    and `threshold` (light, sight and sound distances, and `attenuation`).
  - **Rooms** take a wall kind: Foundry's own Walls palette presets (solid,
    terrain, invisible, ethereal, window), mirrored exactly in
    `tools/wall-presets.ts`. It is set in the materials panel, named with
    Foundry's own strings, and in the scene spec (`wallKind`), and the
    floor-plan generator passes it on. A room's doors still block everything
    while shut.
  - **[done] Path walls** take a kind too, or none: a road or river's
    `walls` is a wall preset or null (a persisted `true`, the original
    format, is solid). The road and river panel picks it, with Foundry's
    names, and the scene spec's paths take a kind or a boolean.
- **[done] Door sounds and animation.** A door wall carries a `look`: a
  `CONFIG.Wall.doorSounds` key and an animation, each null for Foundry's
  default. These become the Wall's `doorSound` and `animation`.
  - Door stamps declare theirs in the pack schema, with the animation's
    type, direction, double, duration, flip, strength and leaf texture.
  - Room doors pick a sound and an animation type in the door panel, from
    Foundry's own lists, and the scene spec's room doors take both.
  - **[done]** A door stamp's animation takes a `texture`: the door leaf
    image Foundry animates, served from its pack. Door types and states are
    complete. Room doors keep Foundry's default leaf.
- **[done] No blank walls.** Foundry groups walls that block nothing as
  "Blank Walls" [14.361]. The engine never emits one. A stamp whose walls
  would block nothing gets none, and every room wall kind blocks something.

### Priority 4: tiles and lights
- **[done] Stamp tiles** take their pack's `tile`:
  - `alpha` and `hidden`;
  - `occlusion`: `modes` is a set of `CONST.OCCLUSION_MODES` [14.355]: FADE
    1, SURFACE 2, RADIAL 4, VISION 8. With `alpha`, it makes roofs and
    canopies give way to tokens beneath them;
  - `texture.alphaThreshold` [14.359];
  - `restrictions` (`light`, `weather`);
  - `video` (`loop`, `autoplay`, `volume`).
  Anything the pack leaves out stays undefined and takes Foundry's default.
- **[done] Lights** take:
  - `walls` and `vision`;
  - in `config`: `negative` (darkness sources), `priority`, `coloration`,
    `attenuation`, `luminosity`, `saturation`, `contrast` and `shadows`.
  - `coloration` maps to `AdaptiveLightingShader.SHADER_TECHNIQUES` ids. Those
    run 0–10, then 100 (Natural Attenuation) and 101 (Adaptive Attenuation)
    [14.349], so they are not an index into the list.
  - These come on top of dim, bright, colour, alpha, angle, rotation and
    animation.
  - **[done]** `hidden` (placed hidden from players) and the `darkness`
    range the light is active in (`config.darkness`, 0–1, min ≤ max; a lamp
    that lights only at night). Both are optional pack fields.
- **[done] Light switches that players click.** A switch is a stamp the engine
  treats as a door: its variants are its on and off states, and it has a
  native door wall that blocks nothing (every sense `none`, movement off).
  - **In play.** Players use Foundry's own door control. v14 lets a player
    change a door's state (`wall.mjs`), and it handles the `WALL_DOORS`
    permission, the pause, sound and visibility. The existing door-state
    hook runs on the active GM. It turns the switch to its matching variant
    and toggles every linked target in one atomic write. No socket.
  - **Targets.** A switch lists what it controls:
    - lamp stamps, switched to their lit or unlit variant, so the art,
      particles and sound follow;
    - a room's generated light;
    - plain AmbientLights, through their native `hidden` field.
  - **Linking.** The link tool, with the Lighting tools, picks a switch,
    then clicks targets to add or remove them, and draws link lines while
    it is active. Removing a target drops it from its switches, and undo
    and redo follow the usual rules. `tests/e2e/switches.spec.ts` and
    `pointer.spec.ts` prove it in Foundry.
  - **[done] Scene-spec links.** Any spec feature can have a `key`. A
    switch stamp's `controls` names lamps and rooms by key, and its
    `lights` names AmbientLights already on the scene by id. The parser
    rejects duplicate keys and keys that name nothing. Links are made once
    everything is built, so a switch may come before what it controls. A
    target that cannot be linked is reported as a `switch` problem.
  - **[done] Switch icon.** A switch's wall carries the module's
    `lightSwitch` flag. At `setup`, the module subclasses whatever
    `CONFIG.Canvas.doorControlClass` is configured, so another module's
    override still applies to other doors. A flagged wall's control shows
    Foundry's own `CONFIG.controlIcons.light` while on (door open) and
    `lightOff` while off. A switch placed before this gains the flag when
    its walls next re-sync.

### Priority 5: regions
- **Shapes beyond polygons** [14.349, 14.352, 14.356]:
  - rectangle, circle, ellipse, cone, ring, line, emanation and token;
  - **grid** (`GridShapeData`): an arbitrary set of grid cells.
  Shapes other than polygons can be grid-based.
  - **[done] Rectangles.** Any generated region whose outline is a
    rectangle becomes Foundry's own rectangle shape, centre-anchored and
    turned by its rotation (`geometry/rectangle.ts`, `regionShape`). That
    covers rooms, a door's split points and all, and every stamp footprint
    region, rotated ones included. So the GM edits it as a rectangle.
    Anything else stays a polygon.
  - **[done] Zones.** A `zone` feature (`tools/zone.ts`) is a Scene Region
    in one of Foundry's own shapes, placed at a point: circle, ellipse,
    ring, cone (round, flat or semicircle), line or rectangle.
    - It has a rotation, `gridBased`, a name and sizes in px. A cone or
      line starts at the point; the rest are centred on it.
    - It is an area, so it takes a movement cost, effects and a display,
      and its region is always there.
    - Sizes Foundry refuses are rejected: a ring's band reaching past its
      centre, or a cone wider than its curvature allows (90° flat, 180°
      semicircle).
    - It is picked by its exact shape, moved by its point with edit, and
      erased like any feature.
    - The **zone tool** sits with Foundry's Regions tools, beside effects,
      edit and erase. Its panel is named in Foundry's shape and Region sheet
      strings, and picking another shape keeps about the same size.
    - The scene spec takes `zone` entries sized in its units, and rejects a
      shape Foundry would refuse.
    - Proven in `tests/e2e/pointer.spec.ts`.
  - **Ways to other maps** (a zone's `link`, `ZoneLink`): the zone's
    region has a fixed id (`region`) and teleports a token that enters it
    to one of `targets` (a region in a scene, by id), landing as its
    travel says (the spec's `placement`, the centre by default). No
    targets is a way still to be linked, which takes no one anywhere. The
    fixed id lets the other map's way name it before either exists, as a
    submap link fixes both its regions. The scene spec's zones take
    `link` (Foundry ids: sixteen letters and digits).
  - **[done] Grid spaces.** A zone's `cells` shape is Foundry's
    `GridShapeData`: whole spaces of a square grid, by row and column.
    - The spaces are relative to the cell the zone's point is in, so the
      zone moves by whole cells. The shape records the cell size it was
      made on, which keeps hit testing and the absolute offsets pure.
    - The zone panel offers it only on a square grid, as a block of rows by
      columns.
    - The scene spec lists any spaces and takes the scene's cell size
      whatever its units, and it rejects a space named twice.
    - `tests/e2e/structures.spec.ts` checks the offsets and Foundry's own
      region geometry.
    - This is how ground difficult square by square is drawn. Smoothed
      painted terrain has no cell outline to give.
  - **[done] Emanations.** A zone's `emanation` shape is a radius round its
    attached token's own footprint: Foundry's `EmanationShapeData` on a
    `TokenShapeData` base, as `createTokenEmanation` makes.
    - The footprint is read off the live token when the region is written
      (`RegionContext.tokenOf`). Foundry refits the shape as the token
      moves, and the zone follows the footprint's centre.
    - Without a token it is a circle at the zone's point.
    - `tests/e2e/structures.spec.ts` moves the token and checks Foundry's
      own geometry.
    - The bare token shape is the footprint alone, which an emanation of
      the smallest radius already covers. It is not a separate kind.
- **Region fields**:
  - **[done]** `color`: every generated region is coloured by what it is
    (`tools/region-colours.ts`), terrain in its biome's colour, instead of
    Foundry's random pick;
  - **[done, corrected] Impassable stamps.** A region's `restriction`
    does not bar tokens. It clips the region's own shapes to walls of its
    type, cast from each shape's origin like a light (14.359
    `_computeShapeConstraints`). So a stamp whose `physical` says
    `blocksMovement` gets movement-only walls round its footprint instead
    (Foundry's Invisible Wall), unless its occlusion walls already bar
    movement. `tests/e2e/stamps.spec.ts` runs Foundry's own move collision
    test through it.
  - **[done] Area region display.** An area's `display` sets its region's
    `visibility` (Foundry's LAYER, GAMEMASTER, OBSERVER or ALWAYS; never
    LAYER_UNLOCKED, which hides a locked region), `highlightMode` (true
    shapes or covered grid spaces), `displayMeasurements`, and
    `restriction`: the region shaped by walls of one type (light, darkness,
    sight, sound or move) with a `priority`, so an effect stops at walls.
    - **[done] `ownership`.** `observed` makes every player an observer of
      the region (default ownership OBSERVER), which is what Foundry's
      "Always for Observers" visibility tests. A generated region is
      recreated on re-sync, so ownership lives on the feature, not the
      document.
    - Foundry restricts only a region on exactly one level and refuses the
      create otherwise, so a restriction is sent only then.
    - An area with a display other than the default gets its region.
    - The effects panel's Region section sets it, in Foundry's Region sheet
      strings. The scene spec's regions, strokes and rooms take `display`.
      `tests/e2e/structures.spec.ts` checks the real Region.
  - **[done] `hidden`** [14.360]: the region is the GM's alone and its
    behaviours do nothing until it is shown, for a trap or an ambush the GM
    springs. An area's display carries it (default off). The effects panel's
    Region section and the scene spec's `display` set it; Foundry has no
    field label for it, so the panel uses the module's own.
    `tests/e2e/structures.spec.ts` reads the real Region back;
  - **[done] `attachment.token`**: a region that moves with a token
    [14.353, renamed 14.356]. A zone's `attachedTo` names a token on the
    scene, and its region is created attached to it.
    - Foundry moves the region with the token. An `updateRegion` hook on the
      active GM records where the zone now is, without recreating the region
      (`followZone`).
    - A zone whose token has gone is created unattached, since Foundry would
      refuse the whole batch.
    - `tests/e2e/structures.spec.ts` moves the token and checks both.
- **Region behaviours** on terrain regions and rooms. Generated today:
  `teleportToken` (submaps), `changeLevel` (stairs), `defineSurface` (room
  floors, roof stamps) and **[done] `modifyMovementCost`**: a stamp's
  `terrain` becomes a "<stamp> terrain" region over its footprint on its
  level, with the pack's cost per movement action (actions left out keep
  Foundry's 1). The roadmap's earlier name for it, `increaseMovementCost`,
  is not the v14 type key. Still to add:
  - **[done] difficult painted ground:** the paint panel and the scene spec
    give a painted area or stroke a movement cost (0–5, 1 ordinary). Ground
    that is not ordinary always gets its terrain region, with a Modify
    Movement Cost for walking, whether or not terrain is mirrored;
  - **[done] area effects and difficult rooms.** Painted areas, strokes and
    rooms are *areas* (`tools/areas.ts`). Each has a movement cost and
    `effects` (`tools/area-effects.ts`), which mirror the 14.359 behaviour
    schemas:
    - `adjustDarknessLevel`, `suppressWeather` and `applyActiveEffect`;
    - `displayScrollingText` (its narrower event set);
    - `pauseGame`, `executeMacro` and `executeScript`;
    - `trigger`, the module's own (`zephyr-cartography.trapAlert`, `kind:
      trigger`): the first token to move in stops, the game pauses, and the
      GMs get a card with what to read aloud apart from what happens
      (operator, 2026-12-21). On a line zone it is a tripwire.

    An area with a cost or effects always gets its Scene Region. A room's is
    labelled "Room" and sits over its floor. The effects come after any
    Modify Movement Cost.

    The **effects tool** sits with Foundry's Regions tools. Clicking an area
    opens its panel: the cost, each behaviour with the fields Foundry's own
    sheet gives it (named in Foundry's strings), and a picker to add
    another. The scene spec's regions, strokes and rooms take `effects`,
    rooms take `movementCost` too, and fields left out take Foundry's
    defaults. Proven in `tests/e2e/pointer.spec.ts`.
  - **[done] `toggleBehavior`**, and behaviours that start disabled.
    - A toggle enables or disables other behaviours of its own area, named
      by their place in the area's effects.
    - Each area behaviour's id is chosen up front from its region's id and
      its place (`effectBehaviourId`), so the toggle holds real absolute
      UUIDs. An area's behaviours are always recreated together, so these
      never dangle.
    - Removing an effect renumbers the toggles. So does parsing past a
      malformed one.
    - Any effect can start `disabled`, for a toggle to switch it on.
    - The panel lists each behaviour as "N. Kind", with a Disabled box and,
      on a toggle, an enable, disable or leave choice for each other
      behaviour. The scene spec takes both and rejects a toggle naming
      itself, a missing behaviour, or one twice.
    - `tests/e2e/structures.spec.ts` walks a token into a room and sees its
      darkness switch on.
- **[done] Teleport options for submap entrances** [14.349, 14.353]. A
  link carries its `travel`, used both ways:
  - where the token lands: relative, centre or anywhere (14.359's
    `placement`: relative, center, random);
  - a custom prompt, with `{scene}`, `{token}` and `{region}` placeholders
    [fixed in 14.365], for revealed and unrevealed destinations alike;
  - a **scene transition** from `CONFIG.Canvas.sceneTransitions`, or none,
    and its length.
  Once linked, the submap panel sets them. The entrance is redrawn in place,
  and a region redrawn in place now updates its live behaviours' settings.
  The exit, which the GM may have moved, is updated in the interior, not
  recreated.
  - **[done] Snap and Revealed** (14.368 `snap`, `revealed`): whether the
    token snaps to the grid where it lands (Foundry's default, on) and
    whether players see where the way leads (off). The Travel section sets
    both, in Foundry's own field labels.
  - `avoidOccupied` is not a Teleport Token option in 14.368. The behaviour
    teleports through `RegionDocument#teleportTokens` with its default, which
    already avoids occupied grid spaces, so there is nothing to expose.
- **[done] Spawn regions.** Any area (painted ground, a room or a zone) can
  carry a `spawn` (`tools/spawn.ts`), for encounters and reinforcements.
  - It lists actors by UUID, each with a count (1–50), and how Foundry
    places them: anywhere inside or at the centre, snapped or not, and
    avoiding occupied spaces or not.
  - An area with a spawn always has its region. `areaRegionId` names that
    region among the others a room plans.
  - The effects panel's Spawn section lists the actors a line each ("3
    Actor.abc"), reverting a malformed line, and has a Spawn now button.
  - The module API has `spawn(featureId)`. Both run Foundry's own
    `RegionDocument#spawnTokens` (`foundry/spawner.ts`). A region on
    several levels, or on every level, spawns on the viewed level. UUIDs
    that name no Actor are reported, and Foundry's own errors (no room
    left) are shown.
  - The scene spec's areas take `spawn`. Proven in
    `tests/e2e/structures.spec.ts`.
- **[done] Hazard presets.** Measured templates are gone [14.352], and areas
  of effect are regions now. A preset (`tools/zone-presets.ts`) is a zone
  the GM set up once and saved under a name: its shape, grid measuring and
  every area setting (cost, behaviours, display, spawn).
  - The GM makes them, so the module ships no game rules of its own. They
    are the world's, kept as JSON in the `zonePresets` world setting and
    parsed defensively.
  - The zone panel's Hazard presets section applies one to the zone (one
    re-sync, `applyZonePreset`; a zone without a name takes the preset's),
    forgets one, or saves the zone as one, replacing a preset of the same
    name.
  - Proven in `tests/e2e/pointer.spec.ts`.

### Priority 6: sounds, particles and effects
- **[done] Ambient sounds**, as stamp emitters (a generator's hum, a
  fountain): a stamp's `sound` is a native AmbientSound on its level at its
  floor plus its own elevation (Priority 1), proven in
  `tests/e2e/emitters.spec.ts`.
- **[done] Particle emitters.** Each emitter a stamp's variant declares
  (smoke, embers, sparks, dripping water) runs as v14's native
  `ParticleGenerator` [14.355] in effect mode, keeping its count alive
  (`manual: false`; effect mode otherwise spawns only on request).
  - `tools/particles.ts` plans them in scene terms: the spawn point or
    footprint box, speed in px per second, the stamp's rotation added to the
    angle, and elevation as the stamp's floor plus its own height.
  - Particles are per client, not documents, so `foundry/particles.ts` wraps
    the feature renderer: a drawn stamp starts its emitters, a changed one
    restarts them, a removed one stops them hard. Only emitters on the
    viewed level run; viewing another level redraws the canvas.
  - `tests/e2e/stamps.spec.ts` proves them in Foundry. The VFX module
    [14.356] is not used.
- **[done] Drop shadows** (operator, 2026-10-05). Every standing stamp casts
  a silhouette of its own picture, darkened, blurred and offset straight
  away from the scene's sun, beneath the tiles in Foundry's primary group
  (sort layer 499, at the tile's elevation), so lighting and fog fall over
  it (`foundry/shadow-layer.ts`). One container per elevation is blurred
  and faded once: overlapping shadows never darken twice, and a town of
  hundreds of trees is one blur. Per client; nothing is written.
  - **How tall a piece stands** (`compose/shadow-cast.ts`): a share of its
    footprint's shorter side by role and tags (a tree or a building about
    0.9, a shelf 0.6, a table 0.3, clutter 0.1; a chart's buildings,
    fittings tagged as buildings, as tall as trees); what lies on the
    ground casts none (rugs, decals, stairs, bridges, doors, holes, fields,
    water, conduits). A pack's `shadow` (0–2, null: flat) wins. It is part
    of the placed behaviour and rides to the tile as its `shadow` flag.
  - **The sun** (`tools/sun.ts`): a compass azimuth and an elevation in
    degrees, the scene's `sun` flag. A shadow is as long as the piece
    stands (0.28 of its standing share, so the silhouette never parts from
    the piece) over the tangent of the elevation, never more than twice
    that,
    fades in through 6° of twilight, and is gone while the sun is down.
    Unset, the cartographer's sun stands high in the north-west (315°,
    45°). The module API's `setSun(sun, sceneId?)` stands it (null clears
    it); a game system's calendar drives it from latitude, season and
    hour. The world setting `dropShadows` turns them off.
  - Proven in `tests/e2e/shadows.spec.ts` (the shadow beneath the tiles,
    following the sun, gone at night and with the setting off).
- **Canvas shake** (`CanvasShakeEffect` [14.355]) is for scripted moments
  such as explosions, not authored scene content. It is last: a region
  behaviour or macro could trigger it if a use appears.

### Priority 7: other documents, scene settings and assets
- **[done] Notes: map pins.** A `pin` feature (`tools/pin.ts`) is one
  point realised as a native Note on its level. It has text, the journal
  entry and page it opens (by id), an icon (null for Foundry's) and `global`.
  - Notes are a generated document kind like the rest (`GeneratedDocs.notes`),
    so moving, undoing and erasing follow the lifecycle rule.
  - The **pin tool** sits with Foundry's Notes tools, beside edit and erase.
    Clicking places a pin, or opens the one clicked, in a panel named with
    Foundry's Note sheet strings. The panel offers the world's journal
    entries and their pages, and an icon path or Foundry's file picker.
  - The scene spec takes `pin` entries.
  - Foundry stamps a Note's `author` [14.353] with the user who creates it.
  - Proven in `tests/e2e/pointer.spec.ts`.
  - **[done] Readable pins: words players read on hover** (a sign, a
    plaque, graffiti). A pin can be `readable`, and any pin can size its
    hover spot (`size`, Foundry's `iconSize`, never under its 32 px least).
    - Foundry already shows a Note's text on hover, and the Map Note toggle
      that shows Notes to players is on by default. A Note with no journal
      is shown to players only when its author is none or a player
      (`Note#isVisible`, 14.368), so a readable Note is created with no
      author; a GM may write that, the server keeps it.
    - It carries the module's `readable` flag. At `setup`, the module
      subclasses whatever `CONFIG.Note.objectClass` is configured, so another
      module's override still applies to other Notes: a flagged Note draws
      no icon, background or border, so the art beneath is what shows,
      except to the GM on the Notes layer, who finds and edits it there.
    - **A stamp can read too** (`reads`): its own readable Note at its
      centre, its hover spot as wide as the footprint is long (a thin sign's
      depth would leave a spot too small to find). It is one
      of the stamp's generated documents, so it moves, undoes and erases
      with it. The scene spec's stamps take `reads`, and a composed named
      fixture's `reads` lands on its art (a run's middle module) or, where
      no art draws it, as a readable pin over its labelled box.
    - The pin panel sets both (Foundry's Icon Size label, the module's own
      for readable). A sign placed by hand is read through a readable pin
      over it. Proven in `tests/e2e/structures.spec.ts`, as the GM (the
      suite has no player user to prove the player's view).
    - **[done] Hidden until revealed** (a building's name the party has not
      learnt; operator 2026-10-04). A pin's `hidden`, or a stamp's
      `readsHidden` (scene spec; a named piece's in the intent), flags its
      Note `hidden` under the module's id. Foundry's Note has no hidden
      field, so the module's Note class answers `isVisible` false to every
      player while the flag stands; the GM always sees it. The GM reveals it
      with a "Hidden from players" box the module adds to Foundry's own Note
      sheet (`renderNoteConfig`), submitted with the sheet as the flag. Every
      client redraws a Note whose flag changed, and the active GM records it
      on the pin or stamp (`followNoteHidden`), so a re-sync keeps it as
      left. Proven in `tests/e2e/structures.spec.ts`.
    - **GM notes mode** (operator 2026-12-01: GM notes "hiding the stuff
      underneath, I cant click the dead corpse crawler under the note").
      Notes are drawn above tokens, so a hidden Note's hover spot took the
      click meant for the token beneath. A hidden Note now shows even to the
      GM only in GM notes mode (`noteShown`), a per-client state the API's
      `setGmNotesMode(on)` sets: on, the GM's hidden Notes are drawn and the
      Notes layer is activated, so the cursor reaches only them; off, they
      are gone. A game system's toolbar tool turns it on when picked and off
      when left (the wh40k-rpg system's WH40K group).
    - **Global pins are authorless too**, so a pin shown to everyone with
      no journal (a town quarter's name) is seen by players, not only the
      GM. An intent label with `pin: true` is such a pin at its point,
      read on hover instead of written over the art (operator 2026-11-03:
      "They should be hover pins in foundry not text on the map").
- **[done] Drawings: map labels.** A `label` feature (`tools/label.ts`) is
  text on the map, realised as a native text Drawing on its level: a
  rectangle with no fill and no line, centred on the label's point and
  turned about it.
  - It has text, font size (8–256), colour, font (from
    `CONFIG.fontDefinitions`, or Foundry's default), rotation and `hidden`.
  - Foundry wraps a drawing's text to its box, so the box is sized
    generously from the longest line.
  - A label with no text has no Drawing yet, since Foundry refuses one with
    nothing to show.
  - The **label tool** sits with Foundry's Drawings tools, beside edit and
    erase, with a panel named with Foundry's Drawing sheet strings.
  - The scene spec takes `label` entries.
  - **[done] Drawn shapes.** A `shape` feature (`tools/shape.ts`) is a
    rectangle or ellipse (its centre, size and rotation) or a polygon or
    line (its vertices), realised as a native Drawing.
    - It has a stroke (colour, whole-px width, alpha), an optional solid
      fill and `hidden`. A polygon closes on its first point again, a line
      stays open, and a box is whole-pixel sized.
    - It is picked by its exact outline (a line within half its width). A
      polygon's or line's vertices move with edit, a box moves whole, and
      erase removes it.
    - Foundry's own Drawings tools already draw shapes by hand, so there is
      no second tool. The scene spec takes `shape` entries, sized in its
      units with strokes in px, and reports a shape missing what its kind
      needs.
    - `tests/e2e/structures.spec.ts` checks the native Drawings and
      screenshots them.
    - **Walls along a shape** (`walls`: sight, light, movement): a polygon
      walled round, a line along its run. A walled shape with no stroke and
      no fill is its walls alone, with no Drawing. This is how a wood's
      edge is walled (see Woods below).
- **[done] Scene settings.** A scene spec's `scene` block sets the scene's
  own settings, only those given (`tools/scene-settings.ts`):
  - darkness, its lock, global light and token vision;
  - weather (a `CONFIG.weatherEffects` key);
  - fog of war exploration: `CONST.FOG_EXPLORATION_MODES` DISABLED,
    INDIVIDUAL or SHARED [14.353];
  - the transition on entering the scene, and its length [14.352].
  They go through the controller's `WorldScenes` port as one Scene update.
  They are the scene's, not features, so undo leaves them be.
  - **[done]** The day (`base`) and night (`dark`) lighting environments
    (hue, intensity, luminosity, saturation, shadows) and their `cycle`, and
    the fog's explored and unexplored colours (`fogColours`). Each value is
    written only if given, and `tests/e2e/structures.spec.ts` checks them on
    the real Scene.
- **[done] Compressed textures** [14.362]. Packs can ship GPU-compressed
  art (`.ktx2`, `.basis`) for stamps and texture sets.
  - A stamp's image becomes a native Tile, which Foundry's own loader
    decodes. The engine's own canvas draws texture-set fills and blends: the
    pack runtime loads a set's compressed images through
    `foundry.canvas.loadTexture` before anything redraws with them, and
    `canvasTexture` takes them from Foundry's cache (PIXI alone cannot decode
    them).
  - Browsers cannot show them as images, so a variant's `preview` and a
    texture set's `previews` (additive v1 fields) give the stamp browser, the
    tile HUD and the paint swatches a PNG or WebP to show. Without one the
    card shows only its name and the swatch its colour.
  - Unit-tested; not yet proven in Foundry, as no KTX2 encoder is available
    here to make a fixture (Foundry ships only the decoders).

### Priority 8: RGBA mask texture painting
Terrain today is polygons and brush strokes, each one biome with a
feathered edge. The operator asked for texture painting with an **RGBA mask
option**: a splat map, as in Dungeondraft and Inkarnate.
- **Design (operator decision, 2026-09-23): one splat map per level.** One
  RGBA mask image covers the scene on each level; each channel weights one
  texture role from the active set, blended by a PIXI shader. It is saved as
  a PNG in the world's data folder and can be baked to a native Tile. The
  paint tool gains a "Blend" mode that paints into the mask with a soft
  brush.
- **Mask.** A painted mask image whose four channels each weight one texture
  from the active set, blended per pixel. Soft, pressure-free brushes paint
  into one channel and take from the others, giving hand-painted edges no
  polygon can.
- **Scene and texture set.** The mask covers a scene area at a chosen
  resolution. A texture set assigns a texture role to each channel, and
  several masks can layer for more than four textures.
- **Persistence.** The mask is image data, not geometry, so it is stored as
  a file in the world's data rather than inlined in the scene flag. The
  scene flag keeps its path, bounds, channel roles and level.
- **Rendering.** The overlay draws the blend (a PIXI shader over the four
  textures). A GM can bake it to a native Tile or into a Level background,
  so it renders without the module.
- **Everything else as today.** Undo, levels, the scene spec (a mask can be
  given as a file path) and the e2e suite all apply.
- **[done] Blend painting.** The paint panel's Brush picks shapes, blend or
  unblend, and blending takes a strength (0.05–1) instead of a cost.
  - A level's first blend makes its `SplatLayer` (`tools/splat.ts`): the
    scene's bounds at 8 mask px per grid square, and channel roles filled
    as textures are first blended. A fifth texture on a full layer is
    refused.
  - A dab is a soft round brush into one channel. It takes the same weight
    from the others, and unblend just takes.
  - The mask is an exact PNG (`tools/png.ts`, which encodes and decodes
    itself: a canvas would premultiply the unused alpha channel away). It
    is saved at the stroke's end to
    `worlds/<world>/zephyr-cartography/splat-<scene>-<level|all>.png`,
    and the scene's `splats` flag keeps each layer's path, bounds, size,
    roles and level (`foundry/splat-store.ts`).
  - A whole stroke is one undo step, which restores the mask as it was.
  - `foundry/splat-renderer.ts` draws each layer as one quad beneath the
    painted terrain. Its shader blends the four channel textures, each
    tiled by repeat wrap at the painted terrain's tile size (see Texture
    tiling) and drawn as painted ground draws that texture (a biome's
    tinted like its biome, a pack material untinted).
  - `tests/e2e/pointer.spec.ts` reads the saved PNG back in Foundry and
    screenshots the blend.
  - **[done] Masks in the scene spec.** The spec's `splats` give a level
    (or every level) a mask image, an 8-bit RGBA or RGB PNG whose channels
    weight the four `roles`. `adoptSplat` lays it over the whole scene
    whatever its size.
    - The mask is copied to the level's own mask file, so painting over it
      never touches the original.
    - A built spec that brings masks is still one undo step: the batch folds
      the masks as they were into its entry (`steps`).
    - The decoder reads RGB too, its fourth channel weighting nothing.
    - A mask that cannot be read is reported as a `splat` problem.
  - **[done] Baking into a Tile.** The paint panel's Bake button (shown
    while blending) renders the level's blend into a PNG beside its mask.
    - The render uses an unparented copy of the mesh over the scene rect, so
      the canvas's pan and zoom stay out of the image. It is capped at 4096
      px a side.
    - The image becomes a native Tile over the scene on that level, beneath
      other tiles (`sort` -1). The layer records the Tile's id (`baked`),
      and the overlay stops drawing, so the map renders without the module.
    - Blending again, Unbake, or an undo takes the blend back live and
      deletes the Tile. A bake is not an undo step.
  - **[done] Baking into the Level's background.** The paint panel offers
    both targets while blending: "Bake into a tile" and "Bake into the
    level's background".
    - The background bake sets the native Level's `background` to the
      baked image, and the layer records the image it replaced (`baked:
      { into: 'background', previous }`).
    - Unbaking, blending again or an undo puts that image back, unless the
      GM has since set another there.
    - A blend on every level has no one background, so it bakes only into
      a Tile.
    - A layer saved with a bare Tile id reads as a Tile bake.
    - Both are proven in `tests/e2e/structures.spec.ts`.
  - **[done] Stacked masks: more than four textures.** A level's splat map
    is a stack of up to four layers (`SplatLayer.index`, sixteen textures).
    - A texture goes to the layer holding it, else the lowest with a free
      channel, else a new layer on top (`stackChannelFor`), saved to its own
      file (`splat-<scene>-<level>-<n>.png`; the first keeps the old path).
    - Painting a texture takes as much from the layers above it, so it
      shows through them. Unblending takes from every layer.
    - A stroke is one undo step across every layer it touched. Undoing the
      stroke that made a layer takes the layer away.
    - Layers draw in stack order, a stack on every level beneath a level's
      own. A bake renders the whole stack into one image, recorded on the
      first layer.
    - The scene spec stacks up to four masks per level, bottom to top as
      listed, replacing the level's stack as one undo step.
    - A layer saved before stacks reads as its level's first.
    - Proven in `tests/e2e/structures.spec.ts`.

### Priority 9: map composition, from intent to a playable map [done]
The scene spec places every feature by hand, and the floor-plan generator
only splits a rectangle into unnamed rooms. Neither knows what a woodland
or a tavern is. Composition is the layer above them (operator decisions,
2026-09-26):
- **An intent schema** (`compose/intent.ts`, published as
  `schema/map-intent.v1.schema.json`, same rules as the other schemas).
  It says *what* the map is, not where each thing goes: its size and seed,
  its `settings` (stamp tags, any of which a stamp must carry; none: any
  stamp), a ground biome, zones, paths and buildings. Exterior and interior
  share one schema: an exterior can hold buildings, and a building has
  rooms. Duplicate keys, an `opensTo` naming no room and a path to no
  building are refused.
- **The composer** (`compose/`, pure and unit-tested, seeded and
  repeatable; dependency-cruiser's `compose-is-pure` keeps it so) compiles
  an intent into an ordinary scene spec (`composeMap`). The realiser, the
  undo step and the native documents are unchanged, and the result can be
  edited like anything drawn by hand. What it could not do comes back as
  `ComposeProblem`s, each once: a role no loaded stamp fills (and where it
  was wanted), rooms that do not fit their footprint, rooms asked to adjoin
  that could not.
- **Stamps by tags, never by name** (`compose/role-tags.ts`,
  `compose/roles.ts`; operator decision, 2026-09-27: no asset is ever
  hardcoded). A stamp's role (tree, table, console, altar, emplacement,
  stairs, tabletop and so on) comes from its descriptive tags by ordered
  rules (a `terminal` `desk` is a desk, a `desk` `lamp` a light, a
  `prep` table a workbench, a `trap` a fitting, drawn only where a map
  names it, never scattered; a rule may need a
  combination, so `table` `clutter` is tabletop, not a table), and so
  does how the role stands (against a wall,
  its clearance, a defence's front facing out, a structure upright) and a
  land stamp's habitat (`cave`, `ice`, `forest`, else the role's usual
  ground; fungus a wood's or a cave's, never a marsh's; anything planted, a
  flower `bed` or a `potted` shrub, no wild ground's at all). A new asset tagged `console` composes with no code change. A
  pack's own `role` (null: never composed), `placement` and `habitats`
  override the tags, for facts only the picture shows (which edge of a bed
  is its head). Indoor roles take interior-scale stamps and outdoor works
  exterior ones. A role's matching pieces (chairs, tables, beds, pews) are
  one stamp per room; its other pieces vary piece by piece.
  - **Fittings.** Art whose tags name no role (a pipe run, an anvil, an
    alms box), or drawn at a scale its role never takes (a room's horse
    stall, a street stall's counter), is a `fitting`: no purpose dresses
    with it and it has no placeholder; it is drawn only where a map names
    it (role `fitting` and one of its tags). Room and yard scales only.
  - **Factions.** Art of a faction (`setting-grimdark-communist`, `-undead`, `-chaotic`,
    `-elven`, `-orcish`) is in a map only where the map names that faction,
    whatever broader setting (`setting-grimdark-human`) it also carries: a
    human fortress never climbs orcish stairs.
  - **Named pieces** (`compose/named.ts`) are drawn in art of their role
    carrying one of their tags, the art whose tags share most words with
    the piece's name first (a rooftop access hatch is the roof's hatch, not
    its vent stack), then one fixed by the name's hash. Art must fill half
    the footprint asked; a modular role (and a fitting's length of pipe,
    cable or kerb) is drawn as a run of its art where one piece falls
    short, but a fitting runs only where no one piece fills it, and art
    deeper than twice its width never runs (it would be slivers).
  - **Scene physics** (`compose/physics.ts`, applied in `behaviourOf`;
    a pack's own `physical`, `occlusion`, `terrain`, `hazard`, `tile` or
    `trap`, a `null` included, always wins). Foundry draws line of sight
    from walls, so a stamp's role and tags wall it: tall solid bodies
    (shelves, racks, dressers, machines, structures, vehicles; lockers,
    columns, statues, generators among storage and fittings) are walled
    round with terrain walls (sight and light limited, movement barred)
    traced along the art's own outline (`alpha`), never a box, so
    a token sees the piece through its near side but never what lies
    beyond it (operator, 2026-10-01: solid walls hid the piece itself);
    low furniture (tables, desks,
    counters, pews, benches, beds, crates, consoles) is seen over, crossed at
    twice the going (Modify Movement Cost) and half cover; defences
    (barricades, emplacements) bar movement, are seen over and are heavy
    cover; railings, fences and grilles bar movement only; rubble and logs
    are hard going. A piece giving cover but barring nothing is ringed with
    walls restricting nothing, flagged `cover` (0 to 1) under the module's
    id, which a game system's auto-cover can count near the
    target alongside move-blocking walls.
  - **Hazards** (`hazard`: fire, acid, toxic, radiation, electric, fall;
    tags `burning`, `acid`, `sludge`, `reactor`, `pit` and the like, never
    a decal or a lamp): a region over the footprint and its reach that
    scrolls a localized warning over a token coming in; the GM adds the
    harm the game system deals.
  - **Ambience**: a pack's `ambience` gives every stamp carrying a tag its
    sound and particle emitters (every `machine` hums, every `brazier`
    smokes), where the stamp declares none of its own. It reaches every
    loaded pack's stamps (a pack of sounds alone voices another pack's
    machines), the stamp's own pack's first, each file served from the pack
    that declares it.
  - **Overheads**: roofs, canopies and awnings fade over a token beneath and
    keep the weather off; a tree's crown cuts away round one. Foundry
    occludes a tile only over a token below its elevation, so their tiles
    hang at their physical height.
  - **Traps** (tagged `trap`, or `trap` in the pack; a sprung variant says
    `false`): hidden from players, over a region whose trap alert
    (`zephyr-cartography.trapAlert`) stops the first token to move in (moved by a
    player or the GM), pauses the game and whispers the GMs a card, spent
    before the card goes out; the GM springs it. A tile always says
    whether it is hidden, so a sprung trap's tile, updated in place, shows.
    `tests/e2e/physics.spec.ts` proves hazards, cover walls, traps and a
    hinged variant's `anchor` in Foundry.
- **Perspective** (pack `perspective`, per stamp and overridable per
  variant: `orthographic` straight down, `isometric` three-quarter with depth
  and no vanishing point, `front` a level elevation from the front or side,
  `central` one-point; the old `top-down` reads as orthographic). Art seen
  from above (orthographic or central) is turned like a plan; only the look
  of the turn differs (operator ruling, 2026-09-28). Isometric and front art
  turned half round stands upside down, so it stands as drawn, its back to the top wall or unturned
  in a corner, and a role with any art seen from above uses only that
  (`Floor.put` refuses a turn outright), save the roles of small pieces
  that vary one by one (storage, chests, clutter, tabletop, lights) and
  fittings, which keep all their art. A stamp whose default variant is
  side-on but another is seen from above is composed in that one, drawn
  and turned as such (`roleIndex` sets its `variant`). A light has no back, so isometric
  light art still stands by any wall, unturned. Isometric seats seat each
  table from above only, in rows across the room.
- **Interior.** A building's footprint, floor and wall materials, wall kind
  and rooms, each with a purpose (common room, bar, kitchen, storage,
  bedroom, hall, office, workshop, shrine, cell, mess, chapel, medicae,
  command, armoury, barracks, factory, interrogation), a relative
  size, its own floor if it differs (a kitchen's flagstones), and the rooms
  it opens onto.
  - `compose/layout.ts` partitions the footprint by weighted recursive
    splits over many seeded tries, scoring the room sizes and the adjacency
    asked for. The entrance room reaches the outer wall the building's
    front faces.
  - Doors join the rooms asked to adjoin (every room reachable), plus the
    front door. Walls are always drawn, in the wall material.
  - `compose/furnish.ts` gives each purpose a template of steps: pieces
    against walls, in corners, in clusters (a table with benches or seats
    beside it, a round one seated all round), in rows facing an altar with
    a centre aisle, or scattered, and underlays. A wall piece brings what
    goes with it: seats before a counter, a nightstand beside a bed, and a
    bar counter stands out from the wall with its
    shelves behind the barkeep. `dress` steps set tabletop pieces on every
    table, bar and desk. Door approaches and each piece's clearance stay
    open; an altar faces the front door.
- **Stacking** (`tools/stacking.ts`): a stamp set down wholly on a surface
  stamp (a table, a counter, a desk, a workbench, an altar) of its level
  stands at its top (its elevation plus its height, half a square when the
  pack gives none), so Foundry, which orders by elevation first, always
  draws the tankard on the bar. The GM's own placement stacks the same way;
  an elevation asked for outright is kept.
- **Storeys** (`compose/storeys.ts`). A building's `floors` are levels of
  the scene over the same footprint, so every floor's outer walls stand on
  the ones below; upper floors have no front door. The ground floor takes
  the scene's own lowest level (spec levels' `existing`), the rest stack
  above, and everything outside is on the ground level. A stairwell sized
  to the stair (a stamp whose `transition` climbs, found by tags) is fixed
  in one place on every floor, inside one room on each, against a wall,
  clear of every doorway and of furniture, and off the floor any storey's
  named fixtures are asked to stand on (`compose/claims.ts`), so a stair
  never takes a piece's spot; spots a storey whose rooms the intent places
  could never hold (behind secret doors) are never tried. A flight on each floor but the
  top joins it to the next; three floors or more make a switchback, each
  flight beside the one below, so no two level changes overlap. A spiral
  stair (a flight tagged `spiral`, seen from above) instead climbs from one
  spot through every floor (operator, 2026-10-03: a tower's middle floors
  drew two spirals side by side): its lowest steps carry the one
  `changeLevel` region, reaching every floor above through the stamp's
  `reach` (scene spec and feature; 1, the next level, by default), and each
  floor above shows its steps winding on, `inert`. On a scene
  of several levels the map drawn and edited is the viewed level's.
  - **Cellars** (`cellars`) lie below the ground floor on levels added
    beneath the scene's own (spec levels before the `existing` one go
    below it), round a well of their own clear of the stairwell up. Round
    a cellar's walls lies the dark of the earth (the map's `backdrop`, else
    near-black), never the scene's grey; upper storeys see the storeys below
    them instead (see Seen levels). Each
    way takes the access asked for (`floorAccess`, `cellarAccess`: stairs
    or a ladder; `compose/access.ts`), else another kind that climbs,
    reported as a stand-in; a building's `stairTags` draws its flights of
    stairs in art carrying one of them (a tavern's `spiral` wooden stair)
    where any does. A stair climbs from hall to hall: the floors
    above are laid out first (a corridor falls where the footprint puts
    it), and the ground floor is chosen among layouts whose hall holds a
    spot in every hall above, so the landing is never in a guest's room.
    Where no layout puts the hall there, the stair climbs from the fittest
    room one can: a public room (a taproom, a mess) before a working room
    (an office, a workshop), a private or service room (a kitchen, a store,
    a bedroom) last. Failing that, among the spots the storeys can share,
    one in their halls wins unless a spot elsewhere keeps more rooms beside
    those they open onto, ranked the same way. Where the storeys come out
    flawed with the flight chosen (too broad for any well they share, as in
    a stair core; or a long straight flight that fits between no doorways
    of a guest corridor, landing in a bedroom and cutting rooms off it),
    they are laid out again round the narrowest flight of the same kind,
    direction and source (a spiral stair), kept where that lays better.
  - **Partial storeys.** A storey whose rooms (each given a `rect`) cover
    only part of the footprint (a commander's office over its stair core)
    has flat roof over the rest, in the building's `roof` texture (its wall
    texture where it names none: a ship's hold under its bridge deck in
    tread plate, not a block of hull wall), laid under
    its rooms on its level: never a view down into the rooms below. The
    roof follows the storey below room by room, cut corners cut, so the
    void beside a tapered hull's bow stays void.
  - **Platforms** (`platforms`) are raised floors in the open (a feed grate
    over a machine, a catwalk along vats, an overpass): each on the level
    above the ground (named for the first platform where no building's
    floor names it), railed round with walls that stop a step but not a
    look, its `fixtures` standing on it. Its `stair` (a side and where along
    it) is a flight of the packs' standing on the ground against that side,
    turned to climb onto it, the railing open where it arrives (the whole
    side where the stair is broader, a catwalk's end); none for one reached
    from beyond the map, railed all round. Composed after the buildings, so
    they move nothing in them (`compose/platform.ts`).
  - **Storm doors** (`stormDoor`: a side) lead into the top cellar from
    outside: an areaway walled beside that wall on the cellar's level,
    with a door through into the cellar room behind it, and storm doors
    over it on the ground, back to the wall: art tagged `storm` first, then
    any hatch going down, only then a flight down (never a crypt stair
    while storm doors are loaded), drawn standing open where its art has
    an `open` state, so the way down is seen; below them in the areaway, on
    the cellar's level, a ladder (else a flight) climbing up to them is
    drawn, `inert`, the doors' own region being the way. Without
    such art a ladder stands in the areaway. The areaway is the building's
    annex: paths and dressing keep off it. A square round it (where the
    storm doors' leaves lie open and one steps onto the way down) is ground
    kept clear (a site's `clear`): nothing stands on it, but it is no part
    of the building, so a yard still measures its cart's spot from the walls.
  - **Borrowing.** A way between levels, or a guest room's bed, is never
    left out for want of art: with none in the map's settings, another
    setting's is used and reported (`borrowed`, `borrowed-art`). A flight
    over a level below takes a way that only climbs, never one leading
    both up and down that would open onto it. Where a flight arrives, the
    floor above shows the way down: a stair's own steps; over a ladder, a
    way-down piece of its kind in the map's settings (a well or hatch
    before a bare shaft; a trapdoor in the floor counts, outdoor storm
    doors never); else a framed opening. What it shows is an
    `inert` stamp (drawn, with none of its behaviour): the flight below is
    the one way between the floors. A ladder whose setting has only art
    seen from above (a ladder hatch, going down) takes that before another
    kind stands in: it is set in the floor above as the way between the
    floors, and a labelled box (`ladder up`, a placeholder) stands where it
    rises from.
  - **Corridors.** A hall opening onto four or more rooms is laid as a
    corridor two squares wide down the long axis, its rooms along both
    sides, each sized for what it holds (an inn's guest rooms).
  - **Porch and yard.** A building's `porch` is a board deck that many
    squares deep along the front wall at its door, its roof on posts (a
    fitting tagged `post`) at its outer corners and along its open front no
    more than three squares apart, and kept clear to walk: a lamp, a bench or
    two, a barrel. A `yard` lays trodden earth round the building. Its
    side is wherever its pen (`enclosure`, with fodder beside it) has
    ground, a flank before the back, never the front, so a map edge or a
    river on one side sends it to another. The smallest vehicle (a cart)
    stands beside the pen where both fit, else on another side, and stores
    stand along the back and the yard's side in clumps with open wall
    between. A river from a lake starts deep enough inside it that its
    square end and banks lie under the water.
  - **Taprooms and guest rooms.** A `bar` is a taproom: its counter
    stands out from an inner wall with shelves behind and stools before,
    and the floor it leaves is a common room's (hearth, long and round
    tables, lamps). A guest room's bed lies along it, head to a short
    wall, with its nightstand: a double bed or a four-poster where the room
    has floor to walk beside one, a single where it has not; a dresser or wardrobe (`dresser`) stands on
    another wall and an easy chair (`armchair`) across a corner, facing
    out, else against a wall; a table too big for the floor left stands
    against a wall, its chair before it; a guest's chest against a wall,
    never out in the floor; and, where people sleep, a toilet: a chamber
    pot in a corner wherever the map's setting has one (operator,
    2026-10-05; a corner step's `tags` take only art carrying them). A wall piece whose art fits no wall gives way to
    the smallest of its role (a dresser where a wardrobe will not go).
    Clutter keeps to the rooms its tags imply: a cooking pot to a kitchen, a
    reliquary to a shrine or chapel, a chamber pot to a bedroom, a
    traveller's pack to a bedroom or barracks.
  - **Stand-ins inside.** A role no stamp fills takes a fitting other
    one's: a work surface or desk is a long table (never a round one), a
    guest's chest is storage. A nightstand or an easy chair has none: a
    barrel by a bed reads as a store room, a plain chair is no easy chair.
  - **Placeholders** (`compose/placeholders.ts`). A role no loaded stamp
    fills still stands where the layout wants it, as a labelled box its
    usual size (a dark translucent rectangle, its role written across it,
    wrapped to fit and reading upward along a box standing upright, both
    native Drawings), reported as a `placeholder` problem: the map shows
    every piece its design calls for until the art exists. A real stand-in
    beats a box. Roles scattered by the dozen (clutter, what is set on a
    table, ground litter), shaped by what they serve (a stair, a bridge)
    or laid only to dress a floor (a rug, a decal) have none. A room keeps out pieces
    whose tags name another kind of room (a medicae bed, a cell's bunk)
    unless nothing else fills the role. A guest room holds a person's
    chest, not a store's crates; votive candles and censers are a shrine's
    icons, not a room's lamps. Small pieces a room holds many of (storage,
    chests, clutter, tabletop, lamps) keep art drawn with depth beside
    top-down art, for variety; piles drawn with depth line any wall, and
    a store's rows stack its larger pieces, varied.
- **Drawn to a brief.** An intent can place a design exactly, as a map
  prompt describes it:
  - **Named fixtures** (a room's `fixtures`, `furnish: 'fixtures'` for them
    alone). Each is a named piece: its role and tags choose the art, its
    size is the design's (the art is fitted to it, whichever way round art
    drawn with depth fits larger), and one name draws the same art in every
    room (`compose/named.ts`). No art: a labelled box. It stands against a
    wall exactly at its start, middle or end (or spread), in a corner, at a
    point, along a line, over a grid (a piece gives a quarter of its cell
    rather than be lost to a doorway), in rows (whole rows only, filling an
    area given to its edges), or before or behind another named fixture,
    facing it. A `fixed` one (a sign hung over a door, a floor inlay, rubble
    spilling from a collapsed doorway) stands exactly where asked, even
    across a doorway, and keeps no floor from others; one `astride` its
    point is centred there even into the wall (a firing port set in a hull),
    never drawn in to stand wholly inside. A piece's `state`
    (`ajar`, `lit`) draws its art in the variant whose state holds
    those words (a redraw with no ground painted round it first, its
    state ending `, no ground`; then the sharpest of several, by their
    `resolution`, of those drawn as its own is: never a side-on picture
    among plans), sized as
    that picture is before it is fitted, a run's modules with it and its
    end pieces refitted to their depth; as drawn where none does. A
    room's `doorOpen` leaves its doors standing open; its `doorLocked`
    starts them locked (an inn's guest rooms), in its door art's locked
    picture, else the room's own door, which locks. A run's `open` ends (map sides across
    its front, for a piece standing where asked) take no end piece, so two
    runs butt square into one piece: an L-shaped bar is two counters, the
    short leg open where it meets the long one and where it meets the wall.
  - **Rooms and doors.** Every room of a floor may give its `rect`; a room's
    `doorAt` places its doors along the walls it shares (a row of cells
    alike); `archTo` opens the whole shared wall as a doorless arch (a pier
    at each end where wide enough, a corridor's mouth), or only `archWidth`
    squares of it centred at `archAt` of its length (a narthex walled off
    from its nave but for one arch in line with the aisle); `chamfer` cuts its corners (an octagonal
    chamber), or only those `chamferAt` names (a hull's tapered bow, its blunt
    stern), the cut corners masonry where another room wraps them, void
    where none does. A building's front door takes `frontDoorAt`, a width
    and `frontDoorOpen`; its `openings` take a width, `open`, and a `room`
    whose own wall they pierce where it stands short of the footprint's
    edge. `wallBand` lays heavy masonry round the footprint, broken at the
    doorways by a threshold of the floor.
  - **Outside.** The map's own `fixtures` (named pieces at points), `paving`
    zones (hard standing laid crisp to their outline over the paths, or
    `soft` for standing water or a stain), a `backdrop` colour for the void
    round a ship or a tunnel (each level's background), and `lighting: dim`
    (half dark, no global light: rooms lit by their own lights and lamps,
    Foundry's walls cutting the light, which is what shades a map).
  - **Hewn passages** (`hewn`, `compose/hewn.ts`): tunnels (lines with a
    width that swells and pinches) and chambers (irregular blobs) cut
    through rock, their union rasterised, traced by marching squares and
    simplified into ragged walled rooms; rock left inside a loop stands as
    a walled pillar, and a passage running off the map opens off it.
    A network is cut on its `storey` (operator, 2026-10-04: caves of 2–3
    levels): 0 the scene's own level, -1 and below levels added beneath it
    as cellars are, each named by its network's `name` ("Lower
    galleries"; storey 0's names the scene's own level). The map's outdoor
    `fixtures` take a `storey` too, standing on that level, and the intent
    refuses one deeper than any network or cellar makes. A climb between
    levels is a stairs piece (a rope ladder, a worn flight) on the lower
    level, whose `changeLevel` region reaches the level above.
  - **Districts** (`districts`, `compose/district.ts`): a stretch of city
    cut into blocks by streets and, deeper, alleys; each block a walled roof
    (so no one walks into it) standing back from its streets by differing
    amounts, some losing a corner to a yard, larger ones keeping a
    courtyard; the ground kept open (a chapel, its forecourt) carved out
    first with a street round it. Street pieces stand against the
    frontages, roof pieces on the roofs. Every block has a front door, a
    square wide in the middle of its longest side (a native door, closed,
    for the GM to lock), and its way to the building's own map just
    inside it (a linked zone with no targets until the GM links it).
  - **Triggers** (intent `triggers`, `compose/triggers.ts`): a line from one
    point to another on a storey, made a thin line zone with a `trigger`
    effect and no art. A story event or an encounter is a trigger; `trap` on
    a fixture is only for a trap that is really there (operator, 2026-12-21).
  - **Ways to other maps** (intent `key` and `links`, `compose/links.ts`).
    A map with ways names itself by `key`; each way stands over a map edge
    (where a road runs off it, as wide as the road, else the edge's
    middle; or `along` it), over a named piece outside (a town on a
    chart), just inside a building's front door, or over an `area` of
    squares (a way down inside a building: a trapdoor in a shrine's
    floor, the foot of a tomb's stair), standing on its `storey` (0 the
    ground, -1 the top cellar: a trapdoor in a cellar floor), and leads to another
    map's way (`to: { map, link }`), or nowhere yet (`to: null`). It is a
    rectangle zone with a link. A way over a named piece (a building's art
    on a town, a town on a chart) also has a landing: a square beside the
    piece, clear of every named piece, before its front (the bottom side,
    where town art draws its doors) unless another side lies much nearer a
    path. The landing holds the way's own id, which the other map names, so
    a token coming back stands outside the art's walls, never trapped in
    them (operator, 2026-11-18); the way in over the piece takes the id of
    `<key>:entry`. Every id comes from keys: a map's scene is
    made under `sceneIdOf(key)` and a way's region under
    `linkRegionIdOf(map, link)`, so maps name each other's ways before
    either is built, and scenes made under their maps' ids arrive joined.
    The intent refuses a way with no map key, a key used twice, or a place
    not on the map.
  - **Grime.** Decal art (`decal` role: stains, cracks, scorch, dust) is
    strewn along a room's walls and into its corners by its `grime`
    (default a little, 0.2: the prompts ask for scatter "sparse and
    subtle"), only on open floor (never half under a pew or a desk), never
    across a doorway, beneath everything else. Marks that tell a story (a
    cult's graffito, a sigil, violet sorcerous burns, brood resin, a hung sheet)
    are fittings, drawn only where a map names them, never strewn.
  - The outdoors draws from its own random stream, so rearranging a room
    never replants the woods.
- **Walls and doors as drawn.** A room's wall band (half a square) is
  broken at each doorway (a secret door stays wall to look at). It is
  drawn as one band per run of wall (`wallRuns`): a run bends on through
  gentle turns as one smooth band (a hewn tunnel, a curve), breaks at a
  sharp corner, and meets the next run on the corner's mitre, never
  notched or overlapping; a doorway's jambs are squared off. A doorway
  is hung with **door art** where it exists (`door` role: top-down art with
  a pack `door` and variants carrying `doorState`, carrying one of the
  building's `doorTags`, as wide as the doorway within a quarter square):
  the door stamp lies along the wall across it, scaled to its width, in the
  variant for its state (open where the doorway stands open), and each
  room's wall gaps there (an opening the art fills; operator, 2026-10-03:
  "The walls should gap for the doors"), so the stamp is the native door in
  the gap and its art follows the door's state in play; a door to the
  outside still lets the day in. An archway is never
  hung. Without door art the room draws the door itself: its leaf across the
  gap when shut, swung into the room from its hinge when open (double doors,
  a leaf from each end, in a doorway wider than a square and a half).
- **Night** (intent `lighting`): the scene goes dark, and a room is lit by
  its hearth and lamps (pack lights), keeping its own flat light only when
  it has neither. Common rooms, halls and chapels get a lamp for every
  eight squares of wall, shared out evenly along every wall, so a great
  nave is lit end to end.
- **Exterior** (`compose/exterior.ts`). Zones (woodland, meadow, clearing,
  marsh, rocky ground, rubble, industrial yards, fortified camps, landing
  fields; everywhere, a circle, an edge strip or a polygon) with a density
  and optionally their own ground texture; roads and rivers from anchor to
  anchor (a map edge, a point or a building's front door), meandering.
  - Solid works (structures, vehicles, barricades, emplacements, cargo)
    keep their whole footprint off one another, paths and buildings.
    Defences line a fortified zone's edge, fronts facing out, the line
    breaking where a road passes. Storage that stands against a wall (a
    locker, a cabinet) is never strewn on open ground. A crater may cut a
    road but keeps clear of every standing piece and of other craters, and
    is optional dressing: where no crater art is loaded, nothing is
    reported.
  - Ground is layered: the base, then each zone's own ground, its edge
    wandering by noise. Worn earth wears into woods and meadows in short
    wandering strokes, never into a clearing.
  - Paths go round buildings (`compose/detour.ts`: the shorter way round
    the footprint, grown by the path's setback; a river keeps well back).
    A path to a door runs on from the step before it to the doorway.
  - Vegetation and props are scattered by Poisson disc, clumped by noise
    and thinning at a zone's edge, spaced by the pieces' own size. Nothing
    stands on a path, in a clearing that keeps it out, or where its canopy
    would spread over a building. Rocks line riverbanks.
  - **Woods hide what is in them** (operator, 2026-11-18, in play: tokens
    saw the whole map through a wood). Trees carry no sight walls of their
    own; the crowns laid are joined into woods, and round each wood of a
    dozen square squares or more run two rings of walls limiting sight and
    light and barring nothing (`compose/wood-edges.ts`): one on the
    canopy's edge, one a square and a half inside it, glades ringed the
    same way, nothing along the map's own edge. Foundry sees through one
    limited wall and not two, so a token sees into the first trees, never
    through the wood; a lone tree or a pair hides nothing.
  - Flowers and ground cover grow in patches (`patch`), open grass
    between them, never dotted evenly. A canopy reaches over a road or a
    river only as little as over a lake: the way is seen, never roofed
    over by a tree (operator, 2026-10-01).
  - **Lakes** (a `lake` zone) are open water over a bed of their own,
    drawn over the zones round them and over the ends of paths in them, in
    the same water as a river, so a river leaves a lake seamlessly;
    nothing stands in one, a canopy
    reaches only a little over it, and reeds and rocks dress its shore. A
    road goes round one as round a building (its box grown by the road's
    setback), unless it ends in it; a river runs out of it. A
    zone with a `key` is a path anchor: a river from a lake starts a
    square inside its shore nearest the other end.
  - **Bridges.** Wherever a road crosses a river, a `bridge` stamp is laid
    along the road (art drawn with depth only where the road runs as it
    is drawn), a bridge built for a road (tagged `road`) before a
    footbridge or a rope span; none loaded is reported. A road's `bridge`
    names the kind (tags, the first any loaded art carries preferred:
    `stone`, `timber`, `rope`), or is false for a ford, waded with no
    bridge and nothing reported.
  - **Sound before wrecked.** Art tagged as a wreck (`ruined`, `broken`,
    `collapsed`, `destroyed`, `abandoned`) stands as a bridge or a prop
    only where no sound art of its role is loaded (`soundFirst`): a
    lived-in place's well stands whole.
  - **Props** stand one named piece (by role) at a point or in a
    building's yard (its front first, or the side asked for), clear of
    paths, walls and what the building has outside (a porch), before
    anything is scattered round it.
  - **No painted ground.** A stamp placed by its role is drawn in its
    default variant's redraw with no ground painted round it (`groundFree`:
    the same state with `, no ground` appended) where the pack has one: a
    lawn or yard painted into a building's art clashes with the map's own
    ground (operator, 2026-10-04).
  - **Variants.** Every placement names its art with `drawnAs`: its key
    and the variant it is drawn in where that is not its default (the
    picture seen from above where the default is side-on, a named
    state), so nothing is sized and turned for one picture and drawn in
    another.
  - **Waymarks.** Where a road leading to a building turns off another,
    a milestone or wayside post stands at the corner.
  - A zone's dressing that clumping and thinning leave empty (a camp
    with no tents) is laid again evenly. Riverbank rocks are strewn at
    uneven steps and distances, never in a row. Painted areas can be
    `sharp`: their exact outline with a crisp edge (a deck, storm doors
    drawn as boards where no storm door art exists).
- **Rivers on charts.** On a chart (any scale but `battlemap`) a river
  broadens and narrows along its run (`riverWidths`, seeded noise on its
  own random stream, a third of its width either way); on a battlemap it
  keeps the one width its bridges are built across. An intent's river
  takes a `shade` to match the lake art it runs into, and an intent's road
  a `texture`.
- **Charts** (intent `scale`: `battlemap`, the default, or `city`,
  `regional`, `planet`, `system`). A chart of a town, a region, a world or
  a star system is drawn only from art of its own scale (the pack's `city`,
  `regional`, `planet` and `system` stamps), and only where it names a
  piece (`suitsScale`). What one stamp stands for sets its scale (operator,
  2026-10-02: "Region scale should be 1-4 stamps per town. Typically 1"):
  on a town map (`city`) each cottage, barn, field strip and tree clump is
  a stamp; on a region a whole town, castle or wizard's tower is one. It
  is its ground, its zones' ground, its paths and those places; nothing is
  scattered, worn, banked, bridged or waymarked. A place with no art of its
  scale stands as its labelled box, as on any map.
- **Presets** (`compose/presets.ts`): fantasy (a woodland inn, a tavern, a
  roadside inn with guest rooms, a cellar and a bridged river, a forest
  road, a marsh crossing), grimdark (a megacity outpost, a megacity chapel,
  a factory) and sci-fi (a void port), as intents.
- **Encounter maps** (`compose/encounter.ts`; operator 2026-11-04: "a wide
  variety of throwaway encounter maps", built from "a checklist of what to
  include"). A checklist (a landscape: forest, plains, hills, desert, marsh,
  tundra, wasteland or cave; a road: none, a road or a crossroads; the
  bridge a road takes over the river: any, stone, timber, rope or a ford;
  tick boxes for a river, a lake, ruins, a fortified camp, wreckage and
  cliffs; a setting: feudal, grimdark, warp-touched or sci-fi; a size; a
  cover; a seed) becomes an intent, pure and seeded. Each ticked feature
  takes its own spot; on covered ground (a wood, a bog) it stands in a
  clearing of its own; a river runs out of a ticked lake; the road runs
  through a camp; a road down the map beside a river down it keeps to one
  bank; cliffs are rocky heights along both long sides, each ending in a run
  of plan-view cliff face looking into the pass. The Map builder's Encounter section ticks it, "Generate
  encounter" puts the intent in the box and composes it, "Reroll" gives the
  same checklist another seed.
- **Where.** The module API's `compose(intent)`, and the Map builder's
  Compose section: a preset or pasted intent, "Compose map", and "Another
  layout" to reseed. Problems are listed, localised.
- **Builds survive a redrawn canvas.** Loading packs, or choosing another
  texture set, rebuilds the draw layer with a new controller, and so does
  any canvas redraw (a build's own new levels). Composing and building
  (the API and the Map builder) wait for the packs to settle
  (`PackRuntime.settled`) and build with the controller that leaves. A
  controller whose scene's features are saved by another writer (another
  client, or one the canvas replaced mid-build) takes them and redraws
  (`reloadIfChanged`, on `updateScene`), telling lists apart by feature
  id so its own saves never redraw. `tests/e2e/canvas.spec.ts` proves it.
- **Two modes** (operator decision, 2026-09-27): algorithmic, and
  AI-assisted, where a language model (Qwen by default) helps
  (`compose/assist.ts`, pure; `foundry/advisor.ts`, the call).
  - It chooses each place's stamps from the tag-matched candidates
    (numbered, with names and tags), which become the composer's
    `Preferences` (`compose/preferences.ts`).
  - It critiques the composed rooms (each piece, where it faces) and
    answers with fixes (turn, move, remove), each applied only if the
    piece stays in its room on no other piece.
  - Its answers are untrusted: anything unreadable or unknown is refused
    and reported; if it cannot be reached the map is composed without it.
  - The GM's browser calls an OpenAI-compatible endpoint (world settings
    `assistEndpoint` and `assistModel`; a key, if needed, is a client
    setting that never reaches players). The endpoint must allow the
    world's origin (CORS) over HTTPS; the lab's Bifrost at
    `https://ai.zephyr.ca/v1` does, serving `72gb-vllm/qwen3.8-27b`.
    Thinking is turned off (`chat_template_kwargs`). A question is
    abandoned after five minutes and the map composed without advice;
    probed 2026-09-27, whole-map questions to that model still ran past
    it, so the mode works but the model is too slow to help yet.
- **Cost.** A composed map is hundreds of features in one batch. The
  batch saves the feature list once, as it ends (`persist`). Picking the
  level already edited redraws nothing. A redrawn feathered fill reuses the
  mask rendered for its outline (`foundry/pixi-surface.ts`): rendering one
  is a large blur pass, and redrawing every mask per feature made a
  woodland take minutes.
- **Assets.** The photo texture sets carry CC0 walls (stone, brick,
  plaster, wood, rock, concrete, metal). The hand-painted set's walls are
  to be generated to match its style. The asset packs carry descriptive
  tags, each stamp's perspective, lights and level transitions derived
  from tags, and only the image facts tags cannot say.
- **Proof.** Unit tests for every rule (layout, adjacency, clearance,
  spacing, exclusion, detours, tags, perspective, stacking, storeys,
  advice). `tests/e2e/compose.spec.ts` composes a storeroom in the fixture
  pack (documents, one-step undo, the Map builder UI) and a two-storey
  house (native levels, outer walls on the same perimeter on each, one
  level-change region joining them, nothing upstairs over the stair).
  `tests/e2e/showcase.spec.ts` composes every preset in the real asset
  pack's art where it is installed among the test modules (it skips
  elsewhere); what the pack lacks is reported softly, and the screenshots
  are reviewed by eye against the operator's reference battlemaps.

---

## Stamp pack schema — the contract

The engine owns a **versioned schema** for asset packs, defined once in zod in
`src/stamps/schema.ts`. Everything derives from that file: the engine's types
(`z.infer`), its runtime validation (`parseStampPack`), and the **published JSON
Schema** at `schema/stamp-pack.v1.schema.json`. The JSON Schema is generated by
`pnpm schema:gen` and checked by `schema:check` in the gate. Node loads the
schema modules directly via type stripping, so they import only `zod` and
dependency-free leaf modules (`gen-schema.mjs` resolves their extensionless
imports).

- **Pack discovery:** an asset module ships one manifest, `zephyr-pack.json`,
  at its root and advertises it with `flags["zephyr-cartography"].pack` in its
  `module.json`. Any module can therefore be a pack. Paths inside the manifest
  are relative to that module's root.
- **Validation:** the manifest sets `"$schema"` to the public raw-GitHub URL of the
  JSON Schema (both repos are public) and `"schemaVersion": 1`. Packs validate
  against that URL at authoring time. The engine validates again at load and
  reports invalid packs instead of silently dropping them. Stamp-id uniqueness
  is checked in code, because JSON Schema can't express it.
- **Contents per stamp:**
  - identity, category, tags, scale band, perspective (orthographic,
    isometric, front or central; how the picture is drawn, overridable per
    variant);
  - `provenance`: where its images came from, their licence, and whether they
    are AI-generated (`source`: the pack's own repository for art made for it,
    or a provider; `license` as SPDX; optional `author` and `url`, the source
    page or the pack's repository; `ai`, its own flag, since work brought in
    from elsewhere can be AI-generated too), one per stamp.
  - **tiles** (the pack's `tiles`, beside its stamps): modular battlemap
    tiles, each `square` or `hex` (`orientation` pointy or flat), its `size`
    in cells, an edge socket per side (`edges`: n/e/s/w, or the hex's six
    sides; tiles that meet must match), its `walls` and `doors` as segments
    in cells, and its image `variants`. The engine does not place them yet;
  - **the library's other classes**, each with id, name, category, tags,
    style and provenance: `tokens` (image variants and the circular crop's
    `frame`), `characterArt` (image variants), `music` and `soundEffects`
    (a `path` and whether it `loop`s: music by default, effects not),
    `animations` (WebM/MP4 `video` variants) and `scenes` (size in squares,
    `gridSize`, `levels` each with its map `image` and optional Universal VTT
    `uvtt`, and the `foundry` scene document a compendium carries). The engine
    reads none of them yet: they are the pack's library, for galleries and
    releases;
  - `style`: how its art is made (`painted`, `photorealistic`, `hand-drawn`,
    `flat`, `pixel-art` or `line-art`), on stamps, texture sets and particle
    emitters. The engine reads none of it; galleries filter by it; Texture sets carry one too, and `sources` per role
    for each photo texture's own author; ambience sounds and particle emitters
    carry their own. The engine reads none of it: it is the pack's record, for
    galleries and credits;
  - **variants**: a free-text state label, an image, and a pixel size at the
    pack's `referenceGridSize`, plus its `resolution`: the image's long side
    rounded to the nearest step (32, 64, 128, 256, 512, 1K, 2K, 4K, 8K);
    texture sets carry the same per role in `resolutions`; and an optional
    `anchor`, the point of its image (fractions) that stands on the stamp's
    placed point and stays there as variants switch (a lowered ramp's hinge
    edge; omitted, the centre). Door art hangs with its image's top facing
    out of the room it is hung from, so a ramp lowered outward is hinged
    along its image's bottom edge, `anchor: {x: 0.5, y: 1}`;
  - `physical`: height in grid units, cover 0–1, blocksMovement;
  - `occlusion`: none, bounds or alpha, plus how the walls restrict each
    sense (on, off, or `limited`, `proximity`, `distance`), a one-way
    `direction`, and a `threshold`;
  - `light`: radii, colour, animation, darkness sources (`negative`),
    priority, colouration technique, luminosity, attenuation, saturation,
    contrast, shadows, whether it is walled and gives vision, the darkness
    range it is active in, and whether it is placed hidden;
  - `door`: type, `animation` (ascend, descend, slide, swing, swivel) and a
    Foundry door `sound`;
  - `transition`: stairs, ladder, lift or hatch; up, down or both; and the
    movement actions that use it;
  - `enterable` (submap-capable);
  - `ways`: the ways in drawn on the art (a lowered `ramp`, a `hatch`, a
    `door`), each a point of the image (fractions) and a `width` (a
    fraction of the image's long side), per stamp and overridable per
    variant (`null`: none, a ship with its ramps raised). Each is a gap
    in the stamp's occlusion and body walls, and where the stamp is
    linked to an interior, a teleport region of its own over each
    (`nthEntranceId` derives the further ids from the link's first), so
    nothing traps a token and every way in leads in;
  - `container`: `true`, or Item Piles pile options (type, starting closed or
    locked, distance, sounds, and which variant shows each pile state:
    closed, open, empty, locked); `false` for none. Omitted, its role and
    tags decide (`compose/physics.ts`): a chest, and storage or a fitting
    tagged chest, trunk, footlocker, strongbox, coffer, crate, locker,
    cabinet or reliquary, is a plain container; barrels and sacks are not;
  - `particles`: native particle emitters (textures, spawn area, count,
    lifetime, velocity, alpha, scale, fade, blend);
  - `sound`: an ambient sound emitter;
  - `tile`: alpha, hidden, combinable occlusion modes (fade, surface, radial,
    vision), alpha threshold, light and weather restrictions, video;
  - `surface`: a Define Surface floor or roof over the footprint, optionally
    revealed;
  - `terrain`: a movement-cost multiplier per movement action;
  - for composing (Priority 9), all optional overrides of what the tags
    say: `role` (null: never composed), `placement` (`against` a wall, a
    corner or free; the `clearance` kept before it; which image edge is
    its `back`; `upright`, never turned) and `habitats` (forest,
    grassland, marsh, rocky, cave, arctic, desert, urban, ruin). The roles
    are listed in `STAMP_ROLES`.
- **Variant overrides.** Structural properties sit on the stamp, and a
  **variant may override them**. `null` removes a property for that variant:
  `light: null` for an unlit variant, `particles` only on a "destroyed" one,
  `terrain` only when rubble, `container: false` for a smashed crate.
  `doorState` marks open or closed, and `physical` merges field by field.
- **Assets.** Every asset path (images, particle textures, sounds) is
  relative to the pack module and resolved to its served URL at load; an
  absolute URL passes through.
- **Texture sets.** The manifest also carries texture sets: role → image
  path, licence, credits.
- **Engine support, by field.**
  - Realised: identity through `enterable`, occlusion sense levels,
    `direction` and `threshold`, and `container` pile options (type, state,
    distance, inspection, sounds). A variant's `container` override is
    followed too: switching to a variant that is not a container removes the
    pile, and switching back (or undoing) makes a fresh one. `sound` becomes
    a native AmbientSound ("<stamp> sound") at its offset, on the stamp's
    level, removed by a variant with `sound: null`. `tile`, the new light
    and door fields, `surface` and `terrain` are realised too (see their
    priorities).
  - Particles run as native particle generators (Priority 6).
  - **[done] Pile `states`.** A container stamp shows the variant its pack
    names for its pile's state: locked, closed, empty (open with nothing
    in it) or open.
    - A locked pile falls back to its closed look, and an emptied one to
      its open look.
    - The state is read from Item Piles' own record (the pile actor's
      `item-piles.data` `closed` and `locked`) and its items.
    - The active GM rechecks on any token, actor or item change, one
      recheck at a time. A failed recheck is logged and never stalls the
      next.
    - A new pile's `closed` and `locked` are set outright (Item Piles'
      defaults when the pack gives none), since piles share Item Piles'
      default pile actor, and a new one would otherwise inherit the last
      one's state.
    - Proven in `tests/e2e/containers.spec.ts`.
  - A transition's `movement` is the movement actions that take its
    `changeLevel` region (none: any), realised since 14.361.
- **Evolution:** v1 changes are **additive only**. A breaking change becomes a new
  version with its own schema file, and the parser keeps reading supported
  older versions.

---

## Terrain / biomes

`BiomeKind` is the terrain enum. Water and ocean have no land texture role:
they render translucent, in a water texture from the set or a procedural
ripple. Every other biome is a tiled texture, or procedural grain in its
colour.

**Adding or renaming a biome requires lockstep updates**, or the build breaks /
tests fail: `tools/biome.ts` (`BiomeKind`, `BIOMES`, `BIOME_STYLES`) →
`tools/texture.ts` (`BIOME_TEXTURE`, `BIOME_TINT`) → `i18n.ts`
(`BIOME_TITLE_KEYS`) + `static/lang/en.json`. The paint panel offers every
biome from `BIOMES` with no further change.
`region.test.ts`, `texture.test.ts` and `i18n.test.ts` enforce it. A new biome's
texture *role* (its name) should be added to the packs' texture sets. A set
lacking a role renders that terrain as flat colour.

---

## Textures and asset packs

This repo bundles **no art**. Terrain textures are **texture sets** inside asset
packs (the `textureSets` of the pack manifest: role → image path, licence,
credits). The GM picks one set with the world `textureSet` setting, whose choices
fill in once packs load; an unset or uninstalled choice means the first loaded
set. The renderer resolves each biome/path **role** through the active set.
The stamp engine's own pack is `zephyr-cartography-assets` (its former
`-cc0` sibling merged into it): the generated art (stamps and the
hand-painted texture set) under `ai/`; other authors' openly licensed work
under a folder per licence (`cc0/`, `cc-by-4.0/`, …), the Poly Haven and
ambientCG texture sets with their fetch script and credits among it; and
the ambience library (looping sounds and particle images, with their
credits) whose `ambience` voices and smokes every pack's stamps by tag.
Every piece records its provenance (licence, author, source, AI flag).

- **Licence verified before bundling — never assumed** (in whichever pack ships it).
- Assets are **static module files referenced by runtime URL**, never
  `import`ed into TS (that would inline them into the size-limited bundle).

---

## Foundry packaging

- **Targets v14 only** (`module.json` minimum and verified 14). Build on v14
  APIs directly (native Levels, multi-destination teleports, per-level walls);
  never add a fallback or version branch for v13 or earlier.
- `module.json` (id `zephyr-cartography`):
  `esmodules`→`dist/zephyr-cartography.js`, `styles`→`dist/zephyr-cartography.css`,
  `languages`→`dist/lang/en.json`.
- Vite lib build → `dist/` (`src/static/` copied verbatim).
- Foundry runtime globals (`game`, `Hooks`, `foundry`, `canvas`, `CONFIG`,
  `PIXI`) come from the host page. They are referenced as globals and never imported.
