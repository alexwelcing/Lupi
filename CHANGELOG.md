# Changelog

Since 2026-09-20 every merge to `main` deploys to lupi.live, so entries from
then on are dated by the day they merged, with their pull requests.

## 2026-12-29 - Research samples and the OMol25 library

- **Try a file before uploading your own.** Choose **Research samples** on
  the [homepage](https://lupi.live/). Follow five images of lithium migration,
  inspect an off-equilibrium DFT snapshot, compare 58 illustrative copper
  frames or find the hydrogens on a graphene ribbon. Preview the first lines,
  check the source and open or download the file without signing in. (#187)
- **[Browse OMol25](https://lupi.live/library/omol25).** Five overlapping
  collections expose 37,005,261 indexed rows. The two neutral splits are
  complete. Three larger splits expose indexed previews. One molecule may
  occur in several geometries. Choose a collection, enter a row number or
  try [neutral validation row 1008](https://lupi.live/library/omol25?collection=neutral-validation&offset=1008).
  Download its XYZ with source IDs. Bond lines are inferred. (#188)
- **[Search all five OMol25 collections](https://lupi.live/library/omol25?view=search).**
  Try `H₁₄C₄N₄OS₃` or a ColabFit configuration or property ID. Each collection
  reports its own matches and search limits. In Browse, jump to a row such
  as `#841,735` or follow a preview’s source link to the full ColabFit
  download. A partial search can miss structures. (#189)

Typing filters the visible page. Remote collection searches can time out.
The [neutral validation filters](https://lupi.live/library/omol25?view=facets)
search 27,697 structures locally after a small index download.

## 2026-12-28 - Share a measurement and revisit a trajectory frame

- **Reopen an exact measurement.** [See the H–O–H angle in Water](https://lupi.live/?sim=water&measure=v1.2-1-3.4ca06463903e2d5c4c79814d11890a26e84102f31aa72b3393dff7f4db385d00).
  This gallery model gives 103.98°. In Data, choose **Copy measurement link**
  to reopen the same atoms. **Download JSON** saves their ordered rows,
  coordinates, units, result and source together. Both options work with
  verified single-frame XYZ entries in the public gallery. Find atoms by
  exact element, row or source ID where available. (#168, #176, #181)
- **Export a clean figure.** Still images and thumbnails exclude the temporary
  guide highlights, including colors refracted through transparent atoms.
  Your measurement stays visible. The first WebGL2 PNG now uses the same
  lighting as a repeat capture. (#175, #177)
- **Compare source frames.** Touch and keyboard controls select whole frames.
  When paused, Lupi requests the selected frame first on supported HTTP
  trajectories and can show a buffered frame on the first scene update.
  [Try the 10,000-atom R32 trajectory](https://lupi.live/?sim=hfc_r32_research).
  (#182, #183, #184, #185)

In [three local runs per build](https://github.com/alexwelcing/Lupi/pull/185),
the median time from pressing Home to submitting the updated R32 draw fell
from 2,396 to 219 ms with the first frame buffered. Browser CPU time during
the initial uncached seek rose 8.8% over a 15-second window. These tests used
Chromium with software WebGL2, a 390 × 720 touch viewport and a simulated
4.8 Mbps connection with 150 ms latency. Physical phone performance remains
unverified.

[All changes in #168–185](https://github.com/alexwelcing/Lupi/compare/cc06a28...ca1db6b)

## Unreleased - privacy page, licence and clean-up (branch `claude/sleepy-edison-taqk9i`)

- **The Lupine Sphere Grid gallery entry is gone.** Its data files mapped a
  local agent installation (home-directory file paths); they, the gallery
  snapshot and `tools/generate-sphere-grid-gallery.mjs` are removed, with
  every reference (gallery data, featured ids, library facts, the URL
  allowlist, the frozen mobile gallery, now 23 items). Served files and docs
  no longer carry local-machine paths, and `tools/atomize-media.mjs` and
  `tools/build-omol25-validation-index.mjs` record sources repo-relative or
  by file name.
- **A privacy page at `/privacy/`**, linked from the landing footer and
  summarised in the README: the cookieless first-party visit counter, the
  optional sign-in for saving views, the one hint cookie, and the features
  that send input to PubChem, Jev or Hugging Face.
- **Relicensed** by the copyright holder (2026-11-11): code MIT (was
  AGPL-3.0-or-later); first-party prose and data CC BY 4.0 (was CC BY-SA 4.0 /
  ODbL). Third-party material keeps its own terms (`NOTICE.md`).

## Unreleased - picking and a lighter CI (branch `claude/nifty-volta-ophavr`)

- **A click picks the atom under the pointer.** The picker treated every
  atom as a 2 Å sphere and took the first one the ray entered, so a
  neighbour in front stole clicks: a core Si in the gallery SiO2 was picked
  from its own centre pixel about 9% of the time, ATP's P never. It now
  ray-casts the drawn atoms and sticks (front-most wins, a stick picks the
  atom of its half), with a 5 / 8 / 14 px near-miss allowance for mouse,
  pen and touch (`packages/scene/src/atomPick.ts`). The selection ring and
  the atom card follow the drawn radius.
- **The gallery's amorphous silica is silica glass now.** The old file held a
  quartz-like crystal with as many Si as O (Si–Si 1.80 Å). It is replaced by
  a real melt-quenched glass (LAMMPS, Vashishta 1990 potential; inputs in
  `scripts/gallery-sio2/`): 4,000 SiO₂ at 2.20 g/cm³, Si–O 1.62 Å, Si–O–Si
  146°, 96% four-coordinated Si, with a new thumbnail.
- **CI is one ~3 min build check on pull requests**; a push to main deploys
  without waiting. Playwright (bar the release smoke), audits, lint and the
  unit tests left CI, and the retired release controller, the local
  verifiers, render-parity goldens, smoke plugins and the testbed were
  deleted (about 20,000 lines). See AGENTS.md "CI and checks".

## Unreleased - Sprint S2, finishing S1 (branch `claude/nifty-volta-ophavr`)

- **Chalk**, a fifth Illustrate drawing for the dark plate, after Shaders'
  Chalkboard (MIT): chalk outlines and contour, a pastel of the element
  colour, dusty strokes toward the light.
- **One drawing everywhere**: the `/m`, card, tile, switcher and Daily ink
  drawings take the viewer's toon Illustrate look, so the hand-off to 3D
  lands on the same picture.
- **The Light Fuse** rests the post recipe pixel by pixel with its front and
  burns a lime ember along it.
- **Instant Replay clips** are rendered frame by frame at 30 fps into MP4
  through WebCodecs (MediaRecorder as the fallback).
- **Fixes**: interpolated trajectories draw their bonds again on WebGPU; the
  ink contour keeps its meeting lines on a portrait phone; `/scale`'s slider
  labels no longer overlap; the arrival waits for the opening plate; the atom
  card never shows a home directory; a CLI that does not exist is no longer
  named in an error.
- **Upkeep**: slow unit tests made cheaper; Rive, gifenc and unused renderer
  dependencies out of the lockfile; every local verifier run and passing; V2
  render-parity candidates re-derived. (`docs/sprints/2026-10-s2/status.md`)

## Unreleased - Sprint S1, Shaders week (branch `claude/nifty-volta-ophavr`)

- **Engrave and Halftone**, two new Illustrate drawings ported into TSL from
  Shaders (MIT, open-sourced 2026-10-06), in Looks, the palette, `I`, share
  links, saved views, MCP and exports. (`docs/ink-and-light.md`)
- **The ink contour**: the Illustrate look inks where balls meet and sticks
  enter balls, with a heavier outer silhouette, live and in exports
  (`view.ink.contour`).
- **The Light Fuse**: ink turns to light along the molecule's bonds from the
  touched atom.
- **The morph arrival**: switching molecules, the atoms on screen flow into
  the new one. (`docs/morph-arrival.md`)
- **Foil refinished**: Holo, Gold leaf and Pearl redrawn; codes and odds
  unchanged.
- **Fixes**: the pill no longer names a Foil finish under ink; an MCP export
  no longer moves the live camera; the header no longer flashes over the
  opening plate; Lupi Daily fits a 390 px phone.
- **Upkeep**: builds leave the tree clean; about 4,450 lines of dead code and
  the unused WGSL render pipelines removed; root clutter and an orphan public
  JSON with local paths deleted; stale root notes archived; docs corrected;
  CI runs the Worker tests once. (`docs/sprints/2026-10-s1/status.md`)

## 2026-10-05 - The native Apple app and /scale

- **`apps/apple`**, a native SwiftUI + RealityKit app for iPhone Pro and iPad
  Pro (`live.lupi.app`, iOS 26.0), replaces the Expo app (owner decision D1);
  `apps/mobile` is frozen as a reference. M0–M2, M3a and M4 of
  `docs/ar/plan.md` are built: the play session, keeping and shelves with the
  Lupi account, building from atoms, the scale content (the salt ladder to a
  googolplex, copper, diamond, the diamondoids), and personalities, sound and
  polish. M3b is not started. (#123, #125)
- Its four Swift packages (LupiKit, LupiScale, LupiGame, LupiCloud) build and
  test on Linux. Nothing has been compiled against Apple's SDK or run on a
  device; `docs/ar/status.md` is the owner's checklist.
- **LupiScale**, the scale spine of `docs/ar/scale-spec.md`, agrees byte for
  byte with the TypeScript reference in `packages/core/src/scale`. Its release
  `buildCut` gate is 8 ms, twice a GitHub-hosted runner's time. (#124)
- **`/scale`** on lupi.live draws the same records with exact counts
  (`packages/ui/src/scale`). (#123)
- **CI**: `.github/workflows/apple.yml` runs `swift test` in every package,
  parses and type-checks the app against stand-ins for Apple's frameworks, and
  runs `pnpm apple:check`.

## 2026-10-03 - OMol25 front and centre, with inferred bonds

- **`lupi-bonds.molecular.v1`** (`packages/core/src/bonds/`): a non-periodic
  XYZ frame of at most 2,000 atoms that declares chemistry gets covalent
  sticks, dashed metal coordination and dotted s-block ionic contacts,
  labelled as Lupi's inference in the legend, Learn, the atom card, MCP and
  exports. Everything else keeps `lupi-bonds.distance.v1`. (#122,
  `docs/omol25-bonds-and-discovery.md`)
- The edge writes each OMol25 row's charge, spin multiplicity and their
  provenance into the XYZ comment, and the parser reads them into
  `Frame.chemistry`.
- OMol25 on the home shelf, the finder, the Library, the switcher, the palette
  and the random pick, with 24 featured neutral-validation rows and their ink
  drawings (`/datasets/omol25/featured.v1.json`).
- MCP: `lupi.set_viewer { bondProfile, showBondContacts }`,
  `lupi.viewer_state { includeBonds }` and the bond fields of `status()`. A
  molecular GLB exports covalent bonds, coordination and contacts as three
  meshes.
- **ChatGPT plugin**: a public, read-only MCP endpoint at `/chatgpt/mcp` with
  five tools over OMol25 and PubChem, and the embedded viewer
  `ui://lupi/molecule-v2.html` (`apps/chatgpt-widget`, `plugins/lupi-live`).
  (#119, `docs/chatgpt-plugin.md`)

## 2026-10-03 - Wave 3: phone sheets, Instant Replay, Remix, Lupi Daily, Ink and Light

- **Phone sheets** with Peek, Half and Full heights; the molecule eases into
  the free area, display only. (#118,
  `docs/brainstorm/2026-09-viewer-play/wave3-status.md`)
- **Overlays ride display motion**: rings, labels, measurements, trails and
  vector glyphs follow their atoms through the toys and are at rest in every
  capture.
- **Instant Replay**: a `replay=` link (about 0.5–1.5 KB, nothing stored) and
  a 9:16 clip labelled "Illustrative"; `/play?sim=…` links to a gallery
  molecule unfurl with its ink card.
- **Remix codes and Foil**: `r1-` codes resolve to the same look on any
  device from the frozen r1 catalog. One code in 24 is Foil (Holo, Gold leaf
  or Pearl), which never reaches an export.
- **Lupi Daily** at `/daily/`: one mystery molecule a day from 2026-10-01, six
  clues, shares that never name the answer, and `/daily/text`
  (`docs/daily.md`).
- **The Illustrate look** (Ink and Sketch), ink tiles on the wall, the finder
  and the Library, and Ink-to-Light (`docs/ink-and-light.md`).

## 2026-10-03 - Wave 2: Quiet Idle, the grounded look and /m pages

- **Quiet Idle**: the canvas draws only when something changes. (#117,
  `docs/brainstorm/2026-09-viewer-play/wave2-status.md`)
- **Tug, Burst and Heat** join Poke as one-finger verbs, and the atom under
  the cursor glows on desktop.
- **The look**: baked contact occlusion, a floor shadow under every molecule
  up to 50,000 atoms, one softbox rig and Neutral tone mapping for Paper and
  Studio. Exports, MCP images and thumbnails now carry AO, bloom, depth of
  field, tone mapping and vignette.
- **Phone**: the compact atom card and the Switch caption.
- **`/m/<id>`**: zero-canvas molecule pages with Open Graph cards and ink
  drawings. Environment HDRs are self-hosted.

## 2026-10-02 - Wave 1, the Buckyball Minute, and graphic fidelity

- **The Lupi camera rig** replaces OrbitControls: a 1:1 drag, a flick that
  coasts and clicks into a named symmetry face, a tap that catches, a
  double-tap that glides to an atom; `?controls=orbit` brings the old
  controls back. (#115, `docs/brainstorm/2026-09-viewer-play/wave1-status.md`)
- **The home page** opens on an ink C60 (SVG, zero canvases) and hands over
  to the viewer with no splash.
- **Display motion**: the arrival, the poke ripple, Scatter and Spin,
  labelled "Illustrative · Reset" and never in an export.
- **One Play pill** and the Play tray; Motion comfort (Standard, Gentle,
  Still); sound and haptics off by default.
- **Graphic fidelity**: near-native DPR budgeted by structure size, FXAA on
  impostor edges, and supersampled, tiled raster exports. (#116)

## 2026-09-29 - The R3F v10 port and Export V2

- The viewer runs on React Three Fiber v10 and three r186's
  `WebGPURenderer`, on WebGPU or on its WebGL2 backend (`?renderer=webgl2`
  forces it). (#113, `docs/brainstorm/2026-09-viewer-play/port-status.md`)
- Atoms and bonds are TSL ray-cast impostors, and every material and the post
  pipeline (GTAO, bloom, depth of field, tone mapping, vignette) are TSL. No
  GLSL remains.
- The viewer opens on the sage plate; labels are canvas sprites and the axes
  gizmo an SVG overlay.
- **Export V2**: captures render into their own render targets, and WebGPU
  and WebGL2 are separate execution classes (the same `specId`, a different
  `rendererFingerprint` and `artifactKey`).
- **Removed**: GPU Studio, immersive XR (USDZ Quick Look stays), `r3f-perf`
  and `leva`.

## 2026-09-22 to 2026-09-28 - /scan and a smarter switcher

- **`/scan`**: a photo becomes molecules, with a vgpu swirl, Jev's sculpting
  judgments, and SAM 3 and SAM 3D Objects through Hugging Face. (#108,
  `docs/scan-pipeline.md`)
- **The switcher**: the particles form what you search for (#109); Jev reads
  property questions and code ranks by measured values, and
  `lupi.search_molecules` gains library facets and sorting (#110,
  `docs/library-facts.md`).
- **Vision on Hugging Face**: the scanner's vision hop runs on Hugging Face
  (`HF_TOKEN`) instead of Anthropic, and defaults to an instruct VLM. (#111,
  #112)

## 2026-09-21 - The atom card

- The clicked-atom card lays its facts out as labelled tiles, stays a
  constant size on screen, and docks as a full-width sheet under the header
  on phones. (#106)

## [Unreleased] - Jev on the edge and the molecule switcher

### Added
- **Your views library**: every saved view the signed-in person owns, newest
  first, with a thumbnail captured from the viewer at save time, rename,
  copy link, open, two-step delete, and a public / unlisted switch. Opens
  from the Account menu or the Save panel; a bottom sheet on phones and a
  centered dialog on desktop (`packages/ui/src/user/SavedViewsLibrary.tsx`).
- **Update in place**: opening your own `/view/<slug>` puts the Save panel in
  "Update your view" mode with the saved name, link name and visibility
  prefilled, plus a "Save as new" fork. Saving records the active view so the
  panel stays in that mode.
- **Unlisted views**: `visibility: 'unlisted'` is accepted by the Firestore
  rules, kept out of listings, and the share page answers with `noindex`
  instead of 404 (`functions/src/socialMeta.ts`).
- **Account menu** rebuilt on the shared Lupi primitives: avatar, email,
  provider, saved-view count, the three most recent views with thumbnails,
  and a phone bottom sheet.
- **Save view on phones** is a bottom sheet portaled to `<body>` with a
  pinned Save / Copy / Share footer, trapped focus and 16px inputs; the
  desktop popover is left-aligned so it stays on screen.

- **One Jev client** (`packages/core/src/jev/`): the edge seam and the
  command lab from PR #99 now share one request encoder, deadline, retry
  rule, and strict answer validator, plus one viewer-command interpreter
  with the lab's thirteen code-owned commands and gate. The lab's wrappers,
  fixtures, receipts, and request hashes are unchanged; its scripts run
  under `tsx`.
- **`POST /v1/viewer/command`**: free text to one code-owned viewer command
  or nothing, exact literals answered in code, gated Jev decisions cached for
  an hour. Listed in `/health` under `jev.routes`.
- **Command palette "Ask"**: when nothing in the palette matches, it asks the
  edge and offers the answer as one labeled suggestion (`Jev · 97% ·
  inferred`) that runs through the viewer bridge only when selected.
- **Jev seam on the Cloudflare edge** (`apps/mcp-worker/src/jev.ts`): one
  module calls TypeSafe's System One API with constant instructions, a 1.5 s
  timeout, one retry, a one hour cache, and an aggregate `lupi_jev` log line.
  The key is a Worker secret (`wrangler secret put TYPESAFE_API_KEY`);
  `/health` reports `jev.configured`. Without the key every route answers
  `configured: false`. See `docs/jev-integration.md`.
- **`POST /v1/switch/judge`**: intent, best pick, and per-candidate fit for
  the molecule switcher, bounded to 40 candidates and 32 KB.

- **Labeled evaluation of the switcher judgment** (`tools/eval-jev-switch.mjs`,
  `docs/jev-switch-eval-2026-09-19.json`): 27 cases, 25 exact picks and two
  correct picks the labels omitted, median 214 ms direct.

### Changed
- **Periodic-table grids removed** from the switcher and from the Library's
  OMol25 facets, replaced by one shared `ElementChips` control ordered by
  structure count with the tail behind a "more" toggle. A grid of 18 columns
  never fit a side panel or a phone.
- **Switcher redesigned against the live model**: element chips with counts
  plus a compact heat-lit table that fits the panel; recent-molecule chips;
  thumbnails; the judgment pool is the whole gallery so class queries work;
  conservative ordering with a "Maybe" hint below the promotion threshold;
  the judgment starts when typing pauses rather than after the PubChem
  lookup; a typed name overrides the element filter; the panel is wider on
  desktop.
- **Elements panel replaced by the molecule switcher**
  (`packages/ui/src/switcher/`): one search box plus the periodic table,
  results on the first keystroke from the gallery, the same-origin OMol25
  validation index, and PubChem names; Enter swaps the structure in place and
  the panel stays open. Jev re-orders the list with a labeled "Best guess"
  when configured; the deterministic list is the whole feature when not.
  Deck label is now "Switch" (shortcut 7).

## [Unreleased] - Library restoration

### Added
- **`/library` route** (`packages/ui/src/library/`): the browsable, source-backed
  molecular library removed by the 2026-09-04 reset, rebuilt on the surviving
  federated providers and edge routes instead of reverted. `/library` searches
  every connected source with source and element chips; `/library/gallery` is
  the full 104-entry catalog with domain, type, and functional-group filters
  (the `useGalleryFilters` hook is recovered from `e15adff^`);
  `/library/omol25` pages the public ColabFit OMol25 collections through the
  same-origin dataset edge and facets the 27,697-row validation slice by
  periodic table; `/library/research` lists the eight cited Zenodo records;
  `/library/potentials` mounts the NIST potential browser; `/library/random`
  opens a random OMol25 structure. Every card states its source and what the
  viewer adds; no inference is presented as dataset truth.
- **Library in the header** on the landing page, and a "Search the full
  library" handoff under the homepage finder.
- **`lupi.browse_collection`** browser MCP tool (31 tools now) so agents can
  page the 34.3M-row OMol25 split, not just the federated top-N.

- **Same-origin OMol25 validation index**
  (`tools/build-omol25-validation-index.mjs`,
  `apps/web/public/datasets/omol25/`): the faceted OMol25 view no longer
  depends on a GCS bucket. The compact index binds record `i` to Hugging
  Face row `i`, is spot-checked against the dataset edge when built, and
  every hit opens through the edge structure route.
- **Static previews for 72 gallery entries** (`tools/build-gallery-previews.mjs`,
  `packages/ui/src/gallery/previews.json`): the landing finder, the wall,
  and the Library gallery show source-bound SVG art for every local XYZ
  entry up to 1,200 atoms, not just the twelve student models.
- **`library_searched` analytics event**: aggregate shape only (collection,
  source filter, whether a query was typed, element and result counts).

### Changed
- **NIST potentials rebuilt natively** (`library/PotentialsCollection.tsx`):
  the Library no longer mounts the legacy inline-styled panel; filters run
  on `@atlas/nist`, cards say whether a demo trajectory exists, and
  potentials without one open a procedural crystal and say so.
- **Ownership contract amended** (2026-09-18): public navigation is Explore,
  Library, How to use, and Open a file. Research execution stays retired.
- `?tab=browse|simulations|omol25|research|potentials` and
  `/materials/omol25*` redirect into the Library instead of the retired page;
  `?tab=equilibrium` and the other research-execution URLs remain retired.

## [Unreleased] - Molecule-first landing

### Changed
- **Search is the first fast path** (`MoleculeFinder`): the landing hero is
  now the h1 and one search box. Local gallery molecules match on the first
  keystroke with no network; from two letters PubChem's compound dictionary
  autocomplete fills in names, so a couple of characters reach 100M+
  compounds. Enter opens the top result, arrow keys move through the list,
  and a name with no local match goes straight to PubChem. The viewer
  bundle only loads on a pick (`openMolecule` is code-split behind the
  click); the landing chunk still imports no three.js.
- **Molecule wall** (`MoleculeWall`): every directly openable gallery
  entry (103 today, from water to the 953k-atom block) is a dense tile
  under the search, familiar molecules first. Tiles are plain `/?sim=`
  links that load in place on click.
- **PubChem loads without the MCP bridge** (`molecules/pubchemLoad.ts`):
  the PUG REST JSON record (3D conformer, 2D fallback) is parsed straight
  into a viewer frame with PubChem's own connection table as source bonds.
  Compounds deep-link as `?molecule=<name>` or `?molecule=cid:<n>`, which
  the viewer restores on reload and Back/Forward like `?sim=`/`?load=`.
  The federated PubChem provider now uses the autocomplete endpoint and the
  name load path no longer depends on the dev-only bridge.
- **Less copy**: the deck paragraph, two CTAs, caffeine figure, three-step
  guide and file-intro paragraph are gone; the starter set with its
  prompts, the tips strip (`#learn`) and the drop zone remain.

## [Unreleased] - Large-Scene Renderer + Impostor Fidelity

### Changed
- **Compact atom instance layout** (`AtomsOptimized`): per-atom GPU/CPU
  footprint drops from 40 B to 15 B for static molecules (27 B with a
  trajectory target buffer). Type slot is a `u8`, property a normalized
  `u16`, and the atom index is `gl_InstanceID`. Radius, per-type scale and
  type visibility live in a 256-entry R32F radius palette, so the atom-scale
  slider and hide-type toggles are a 1 KB texture update instead of an O(n)
  instance rewrite. Static frames alias the interpolation target buffer to
  the position buffer; type slots are re-uploaded only when the type buffer
  or slot table changes; capacity shrinks when a much smaller molecule
  follows a large one.
- **Raw GLSL ES 3.00 impostor material with early-Z**: the sphere impostor
  is now a `RawShaderMaterial` that owns its prefix, which lets it declare
  `EXT_conservative_depth` (`layout(depth_greater)`) when the browser exposes
  it. The billboard sits on the sphere's front tangent plane, so the GPU
  keeps early depth rejection despite the `gl_FragDepth` write and dense
  scenes skip shading for most occluded fragments. Output color space is
  handled per render target exactly as Three does (sRGB to the canvas,
  linear into render targets).
- **Quality tiers are now real**: the device quality tier reaches the atom
  shader as compile-time defines (0 = analytic environment, 1 = image-based
  lighting, 2 = clearcoat and texture detail on top), and the renderer lowers
  the tier by atom count (>400k drops clearcoat/texture, >2M drops IBL).
- **Sub-pixel culling**: atoms whose projected radius falls under a
  device-pixel threshold collapse in the vertex shader for scenes of 50k+
  atoms (0.5 px once cluster splats carry the far view, 0.3 px while
  playing).
- **Bonds are ray-cast cylinder impostors**: one instanced box per bond,
  ray-cast to a finite cylinder in the fragment shader with exact depth.
  Bonds are perfectly round at any zoom (the old tube was a 4-sided prism),
  the two endpoint colors split at the geometric midpoint, and frame
  interpolation happens on the GPU from the live playback ref, so
  trajectory substeps no longer rebuild instance matrices on the CPU. Per
  bond GPU data is 34 bytes (58 with a trajectory target) instead of two
  64-byte matrices plus colors and taper radii, and there is no CPU
  scratch copy. Bonds share the atom shader's quality tiers, conservative
  depth, IBL/analytic environment, specular AA and sub-pixel culling.
- **GPU bond grid scales with the scene**: the WebGPU bond pipeline sizes
  its spatial grid from the atom capacity (32³ up to 80³ cells) instead of a
  fixed 32³ × 64-slot grid, which stretched over large boxes and silently
  dropped bonds past a few hundred thousand atoms.
- **Cluster splats build off the main thread**: the far-LOD cluster grid
  now runs in the same scene-analysis worker as per-atom occlusion instead
  of an idle callback on the main thread, so pausing or loading a
  million-atom scene no longer stalls the frame for the build.
- **Hidden-type bond filtering** compacts typed arrays in two passes instead
  of pushing into JavaScript arrays per bond; the viewer caches the
  per-type covalent-radius scan per type buffer instead of rescanning every
  atom on each source-frame change during playback.
- **Typed-array spatial hash**: `SpatialHash3D` is a counting-sort uniform
  grid (no string keys, no per-atom allocation). Interactive picking is now
  allowed up to 5,000,000 atoms (was 200,000).

- **XYZ / extended-XYZ parse in TypeScript, bytes to typed arrays**: the
  parser worker no longer sends XYZ through the WASM serde bridge (whole-file
  string, line vector, boxed JavaScript number arrays that could not be
  transferred and were copied twice more on the main thread). The new
  byte-level parser writes `Float32Array`/`Int32Array` frames directly,
  transfers them zero-copy, and understands extended-XYZ `Lattice=` boxes and
  `Properties=` column layouts (extra columns become per-atom properties;
  velocities/forces map to `vx..`/`fx..`). On a 1M-atom file it parses in
  ~0.5 s versus ~1.8 s plus a 125 MB boxed intermediate.
- **LAMMPS data files parse in TypeScript too**: `lammpsDataParser.ts` is a
  byte-level port of the WASM `read_data` parser with identical semantics
  (atomic/charge/molecular/full styles with `# style` hints and accelerator
  suffixes, Masses mass+label element resolution with `type_id`, Bonds,
  Velocities before or after Atoms, triclinic tilt, skipped coefficient
  sections). A parity test runs the committed WASM artifact on the same
  fixtures. On a 1M-atom charge-style file it parses in ~1.2 s versus ~6 s
  plus a 190 MB boxed intermediate. The worker no longer initializes WASM
  for XYZ or data files; only thermo logs still use it.
- **Parser worker fixes**: gzip decompression concatenated chunks byte by
  byte while scanning the chunk list (quadratic); it is now one linear copy.
  LAMMPS data frames from WASM are converted to typed arrays inside the
  worker so their buffers transfer. Per-frame bounds and type sets ship
  with every frame, so the main thread no longer rescans every atom of every
  frame after hydration; the displacement join uses a dense index instead
  of a Map entry per atom.

### Added
- **Per-atom ambient occlusion for large scenes**: `computeAtomOcclusion`
  (pure) plus `useAtomOcclusion` (Web Worker) bake a neighbor-density
  openness map (QuteMol/VMD style) for scenes of 50k+ atoms. The impostor
  shader darkens ambient/environment light on buried atoms, so surfaces,
  voids and grain boundaries read at every zoom level without screen-space
  AO.
- **Analytic studio environment**: when no PMREM probe is installed (the
  large-scene default) atoms are lit by a hemisphere sky/ground model with an
  overhead softbox band instead of a flat constant, and highlights use a
  footprint-driven roughness floor (specular anti-aliasing) so small atoms
  no longer strobe.

## [Unreleased] - Periodic Table Explorer, Settings & Run Configurator

### Added
- **Enriched periodic-table data + Elements explorer panel**: `ElementData`
  now carries group, period, category, and electronegativity (with a canonical
  `PERIODIC_LAYOUT` in `@atlas/core`); the Elements command-deck panel offers
  a searchable periodic grid and element detail cards, and AtomInfoHUD shows
  the enriched per-element facts.
- **Settings panel with cross-session persistence**: a real Settings surface
  (atom-type visibility + radius per loaded type, playback speed/loop, and
  preferences) whose whitelisted values — the same key set as shareable-URL
  state — persist to `lupi:settings:v1` on this device, with an opt-out toggle
  and a reset-to-defaults action.
- **New Run configurator**: a guided modal (command palette "New run", or
  seeded from the Elements explorer) that structures a procedural lattice —
  1–4 elements, sc/bcc/fcc, atom count up to the 1,000,000 cap, optional
  spacing and viewer patch — previews the exact `lupi.generate_molecule`
  request, and executes it through the viewer MCP bridge.

## [Unreleased] - Gallery Truth Audit + One Billion Atoms

### Added
- **One billion atoms in view** (`/?billion-atoms`, gallery card "One
  Billion Atoms"): a procedural 630³-unit-cell FCC copper block —
  1,000,188,000 atoms — rendered through hierarchical brick LOD. No atom
  data exists in memory: every position is derived in the vertex shader
  from its instance index (lattice + FCC basis + deterministic thermal
  shimmer). 9,261 bricks classify per frame into four tiers (atoms /
  2³-cell / 6³-cell / brick splats), so drawn primitives stay in the low
  millions while the scene semantically holds the full billion. The HUD
  separates "atoms at full detail" (up to ~3.5M near the camera) from
  aggregate-tier accounting, with High/Medium/Low budgets. Labeled
  explicitly as a rendering scale testbed, not a simulation.
- `tools/audit-gallery-claims.mjs` (`pnpm audit:gallery-claims`): parses
  every local gallery asset (dump/XYZ/data/glimbin/MLIP JSON, gz-aware,
  content-sniffed) and fails CI-style when a card's atom/frame labels
  disagree with the file.

### Fixed
- **Gallery card accuracy**: 7 cards claimed wrong scales — worst,
  "Cantor Alloy Dislocation Glide" claimed 2,500,000 atoms over a
  13,086-atom file and "Tungsten Collision Cascade" claimed 4,000,000
  over 31,250 (128–191× overclaims); also LLZO (12,000→960), GST
  (32,000→4,096), SiO₂ glass (24,000→12,000), graphene ribbon (86→112),
  alanine dipeptide (66→70). Labels now match the files, and the four
  famous-study recreations say "representative recreation" with the
  original study's scale moved into the description.
- Share links now restore the shared view faithfully: `setFile`'s
  per-file scene defaults no longer clobber URL-decoded state (vector
  field, color scheme, bonds…) — the decode re-applies once after the
  file mounts.
- Streaming playback no longer unmount-thrashes the scene when playback
  briefly outruns frame fetches — the viewer holds the last resident
  frame; Molecule controls similarly stop flickering on placeholder
  frames while scrubbing streamed trajectories.
- Flythrough/orbit video export restores the camera pose and FOV after
  recording (previously flythrough left the viewport at the final pose).
- XR grab survives brief hand-tracking dropouts (0.25 s grace) instead of
  spontaneously throwing the molecule with stale velocity; releases from
  tracking loss drop gently.
- `.data` element resolution: united-atom pseudo-masses (CH2 ≈ N,
  NH2 ≈ O) no longer mislabel chemistry — the Masses comment label wins
  when the file mass is consistent with "element + implicit hydrogens",
  the nearest standard mass otherwise (so GAFF's "ca" stays carbon, real
  Ca stays calcium).
- USDZ export's triangle budget now accounts for bond cylinders, and the
  property-legend HUD caches per-frame ranges instead of rescanning every
  playback tick; gallery output sidecars can't double-attach on
  overlapping loads.

## [Unreleased] - Research Payloads, Vector/Energy Views, Export Scaling, AR Grab

### Added
- **Real research payload support (MaginnGroup HFC validation)**: the LAMMPS
  `.data` parser now reads the Masses section and remaps atom types to
  elements (mass table + `# c3`-style label fallback), so research topology
  files render with correct CPK chemistry; Velocities sections parse into
  `vx/vy/vz` properties, molecule ids into `mol`, original type ids survive
  as `type_id`, triclinic tilt is honored, and `Atoms # style` hints are
  respected. Trailing `#` comments on data lines no longer corrupt parsing.
- **`fix ave/chunk` profile parser** (`parseChunkProfile`): the spatial-profile
  time series real transport studies produce (temperature/density/velocity
  profiles) parse, replay in sync with trajectory playback in the Telemetry
  panel, and can be dropped alongside — or attached to — a loaded structure.
  Thermo tables in the `fix print` dialect load the same way.
- **Vector glyph representation** — the first view beyond ball-and-stick:
  per-atom force/velocity/dipole arrows (instanced camera-facing ribbon
  impostors, GPU frame interpolation, p95 auto-scaling, magnitude colormap),
  with a Vectors section in Molecule controls, `?s=` URL round-tripping, and
  derived `|F|`/`|v|` magnitudes available to property coloring.
- **Colormap legend HUD**: property coloring and vector fields now show a
  readable legend (colormap bar + numeric bounds + quantity name).
- **Curated LAMMPS research collection**: R32/R125 hydrofluorocarbon liquids
  (10k/8k atoms) simulated with the Maginn group's published force fields,
  streamed as `.glimbin` with full per-atom research payload (charges,
  velocities, forces, per-atom PE/KE) plus thermo + temperature-profile
  sidecars; reproducible via `tools/sims/make_hfc_trajectories.py`.
- **AR/VR entry buttons** (production UI, previously dev-testbed-only) and
  physical hand manipulation in XR: one-hand pinch-grab now carries wrist
  rotation, a second pinch enters two-hand grab (scale + rotate + translate),
  release keeps linear + angular momentum, and controllers grab via squeeze.
- `tools/verify-exports.mjs`: headless export scaling harness (10k/100k/500k).

### Changed
- **3D export scales to large systems**: bond detection during export now uses
  the spatial-hash detector in x-sorted slabs (the O(N²) loop and its 50k-atom
  gate are gone), sphere tessellation adapts to atom count, GLB keeps
  `EXT_mesh_gpu_instancing` (500k atoms ≈ 6 s / 42 MB), USDZ bakes instanced
  meshes into merged geometry instead of exploding per-atom `Mesh` objects
  (100k atoms ≈ 1.5 s where it previously froze for tens of seconds; 1M no
  longer OOMs), and GLB/USDZ exports report progress and disable their
  buttons while running.
- Large streamable dumps dropped on the landing page now take the worker
  transcode path (progressive frame-0 paint, OPFS-backed `.glimbin`,
  frames-on-demand replay) instead of an in-memory whole-file parse.
- Gallery entries can declare simulation output sidecars
  (`outputs.thermoUrl` / `outputs.profileUrls`) and `autoPlay` now applies to
  streamed glimbin trajectories.

## [0.3.0] - Lupi Studio, Mobile UX, Data Layer, and Viral Sharing

### Added
- First-class Lupi Studio world controls: 360 panorama/image/video backgrounds, world preset browsing, yaw/pitch framing, motion pause/speed, opacity, brightness, contrast, saturation, and mobile-sized Studio panels.
- 'Picnic' material scene + 'Picnic Park' environment preset (park HDRI lighting + cinematic postprocess + lavender background) for natural outdoor cinematic viewing and sharing of assets/molecules.
- Expanded TanStack React Query integration for saved views loading, recent lists (with invalidation on save), better caching, loading states, and refetch – foundational for reliable viral sharing and data-driven UIs.
- Mobile-specific quick actions bar (play, controls, gallery) with toolbar role, aria-labels, 44px+ targets.
- Enhanced a11y across screenshot-tested features: aria labels/pressed/expanded on controls tabs, close buttons (now 44px), quick bar, cinema link, bottom sheets, study lens, mcp textarea, ModeTabs.
- Improved social share previews for special views (cinematic + picnic descriptions in OG/Twitter meta and interstitial HTML).
- Mobile-friendly interstitial HTML for shared view crawlers (responsive styles, touch targets).

### Changed
- ViewerControlsDrawer/ModeTabs: larger touch targets (44px+), better mobile padding/gaps, a11y preserved and enhanced for controls on small viewports.
- Lupi Studio is promoted from a background picker into a first-class creative control surface for presentation worlds and molecule staging.
- Saved view and share flows: useQuery for data, auto-invalidation, state (including picnic, cinematic, park env) fully preserved in shares/look links.
- ComparisonTheater (cinema): mobile stacked layout, a11y roles/labels on playback controls/timeline/speeds for stacked "movie watching" experience.
- Bottom sheets, auth callouts, quick bars, headers: responsive tweaks, larger hit areas, semantic roles/labels for mobile UX and screen reader support.
- TanStack Query provider at app root; migrated key data paths (saved views) from manual useEffect + direct Firestore.

### Removed
- Experimental voice control is out of the 0.3 release; MCP remains available through text/agent commands and the bridge verifier.

### Fixed
- Mobile usability and accessibility issues in controls drawer, study lens/export, mcp/agent, gallery interactions, saved view panels, cinema controls – all verified via repeated --profile=mobile Playwright screenshot tests.
- MCP bridge verification now follows the current dock identity flow and passes in production-like builds where the local Codex auth override is unavailable.
- Touch targets, text overflow, layout on 390x844 mobile viewport for screenshot-covered features.
- Sharing for viral growth: public saved views load correctly with full state/assets visible (no login wall), social meta now highlights cinematic/picnic for engaging previews, copy/native/X/LinkedIn shares polished.
- Assets/images (gallery snapshots, backgrounds, molecule previews) reliably viewable in shared views, mobile, picnic/cinema modes.

## [Unreleased]

### SEO route expansion for LUPI study and materials surfaces

### Added
- Static, crawler-ready HTML generation for route-specific metadata after the
  Vite build, driven by the shared `seo-routes.json` manifest.
- Public `/study/organic-functional-groups` and `/materials/omol25` routes with
  dedicated React pages, canonical metadata, Open Graph/Twitter metadata,
  schema.org JSON-LD, sitemap entries, footer links, and agent-readable guidance.
- Search-intent route cluster for `/study/functional-group-examples`,
  `/study/organic-chemistry-3d-molecule-viewer`,
  `/materials/omol25-molecule-geometry`, and `/materials/million-atom-viewer`,
  with route-specific page copy, canonicals, social metadata, JSON-LD, sitemap
  entries, footer links, and agent-readable guidance.
- OMol25 route copy that clearly separates real DFT XYZ geometry and
  method-derived functional-group screens from source bond topology claims.
- Cloud Run static routing now serves generated route `index.html` files
  generically before falling back to the SPA shell, avoiding future
  extensionless-directory redirects as more SEO routes are added.

### Phase-change trajectories published to the gallery

### Added
- **Gallery bake CLI** (`npm run bake:glimbin -- <file.lammpstrj[.gz]>`,
  `tools/bake-glimbin.mjs`): the Scenario-1 write path of
  `docs/trajectory-architecture.md` as a CI-runnable command — the same
  parse → `GlimbinStreamWriter` pipeline as the in-browser ingest worker,
  writing the `.glimbin` v2 + manifest pair to disk with one frame in
  flight. The bake augments the generator's sidecar manifest with a
  `glimbin` block (bytes, frames, atoms/frame) that gallery cards read.
- **Three streamed gallery cards** — `cu_melt`, `cu_solidify`, `cu_sinter`:
  showcase-size (~26–33k atoms, 100 frames) real EAM copper MD from
  `tools/sims/make_phase_trajectories.py`, baked to `.glimbin` v2 and
  streamed from the CORS-enabled `shed-489901-nist-demos` GCS bucket via
  Range requests. Card metadata is derived from the bake manifests.

### Changed
- `docs/trajectory-architecture.md` Scenario-1 write path now names the
  bake command and the correct publication bucket
  (`shed-489901-nist-demos`; the legacy `glim-datasets` bucket has no
  CORS policy and stays rejected by `gallery-data.test.ts`).

### Off-main-thread transcode: the initial parse no longer blocks the viewer

### Added
- **Transcode worker** (`@atlas/parsers` → `transcodeDumpFile`): a dropped
  multi-frame LAMMPS dump is now parsed *and* transcoded to `.glimbin` entirely
  off the main thread. The React Three Fiber canvas never blocks during the
  initial parse of a long simulation. Frame 0 still paints progressively (atoms
  stream in via transferable slabs); the full trajectory is written straight to
  OPFS via a sync-access handle as it parses, then the view swaps onto the
  streaming substrate **in place** — no scene reset, no camera jump.
- **Single-pass, O(1-frame) memory:** `parseDumpStream`/`parseDumpStreamFromBytes`
  gained a `multiFrame` mode that yields each later frame whole, one at a time,
  and `GlimbinStreamWriter` encodes frames incrementally. Peak memory during the
  initial parse is one frame plus the parser's sliding buffer — never the whole
  text, never the whole trajectory. This replaces the previous "fast-paint frame
  0, then re-parse the entire file in memory" fallback.

### Full dump-dialect support on the streaming fast path

### Added
- **The streaming parser now takes what LAMMPS actually writes**, instead of
  demoting it to the slow in-memory path: triclinic (tilted) cells with the
  proper bound correction for unscaling, scaled (`xs ys zs`) and unwrapped
  (`xu yu zu`) coordinates, extra per-atom columns parsed as named properties
  (color the melt front by `c_pe` on a streamed file), per-frame NPT boxes,
  and transparent gzip (magic-sniffed in the ingest worker, not by extension).
- **glimbin v2**: frame records can carry their own box
  (`FLAG_PER_FRAME_BOX`), so NPT / deforming-cell trajectories round-trip
  exactly — including LAMMPS tilt flips. v1 files (the remote gallery
  fixtures) read unchanged.
- **Byte-level parser core** — the step change. Profiling (committed as
  `tools/bench-ingest.mjs`) showed the parser, not the transcode writer, was
  94% of ingest time, and the cost was the string layer itself: TextDecoder
  over every byte plus rope/slice management. The core now parses raw bytes
  in a recycled Uint8Array (consumed space reclaimed by copyWithin — a
  memmove, not an allocation); the only strings ever materialized are the
  ~9 header lines per frame. Measured on a 113 MB real EAM trajectory
  (376 frames): **171 MB/s parse, 156 MB/s parse+transcode — 2.0× the string
  core, ~3.5× the original** (45 MB/s). A 1 GB trajectory ingests in ~6.5 s,
  off the main thread, one frame resident.
- Unterminated final rows (torn writes from killed runs) are now explicitly
  dropped rather than parsed as half-written numbers.
- Verified against a real LAMMPS torture case generated for the purpose —
  triclinic prism, NPT, scaled coordinates, four property columns — committed
  as a fixture: exact lattice-site reconstruction, properties and per-frame
  boxes preserved end-to-end.

### Changed
- The compatibility contract findings for triclinic / scaled / unwrapped /
  extra-columns / gzip flipped from blockers to informational notes;
  `lupi-doctor` now reports capabilities, not refusals. Blockers remaining:
  missing coordinates, missing `type`, not-a-dump, malformed head.

### The dump contract as a system: doctor CLI + declarative scenarios

### Added
- **Executable compatibility contract** (`@atlas/parsers` →
  `analyzeDumpHead`): the rules for "which dump dialect gets which viewer
  path" now live in one module with structured findings (tier, reason,
  actionable fix) instead of being implicit in parser internals.
  `canStreamDump` delegates to it, so the gate and the explanation can
  never disagree. Human-readable mirror: `docs/lammps-dump-contract.md`.
- **`lupi-doctor`** (`npm run doctor -- [--deep] <file>`): tells a real
  LAMMPS user exactly how their file will behave in Lupi — which tier,
  why, and the `dump` command change that gets the fast path. `--deep`
  adds frames/throughput/type-range stats and a transformation metric.
- **Declarative scenario system** in `tools/sims/`: a scenario is
  `setup × protocol` data, not a script. Every output now carries a
  `<name>.manifest.json` with full provenance (potential, protocol,
  seed, LAMMPS version) and verification hints that
  `verify-real-trajectory` consumes. New third scenario proves the
  abstraction: `cu-sinter` — two misoriented Cu nanoparticles coalescing
  at 0.75 T_m with a real grain boundary in the neck.

### Real phase-change demo trajectories

### Added
- **`tools/sims/make_phase_trajectories.py`**: generates genuine LAMMPS MD
  trajectories (EAM `Cu_u3` copper) sized for the multi-frame streaming path —
  `cu-melt` (a Cu(100) slab whose surfaces melt at T_m and the disorder front
  propagates inward) and `cu-solidify` (liquid Cu quenched into a glass).
  `npm run sims:phase-change` builds the >5 MB demo pair; `--size showcase`
  scales to ~26k atoms.
- **Real-data regression tests**: gzipped `ci`-size runs of both scenarios are
  committed under `packages/parsers/src/__fixtures__/` and driven through the
  full parse → transcode → read-back pipeline by `realDumpPipeline.test.ts`,
  including a physics assertion that the transformation is actually present
  (fraction of atoms displaced beyond one lattice constant).
- **`tools/verify-real-trajectory.mjs`** (`npm run verify:real-trajectory`):
  pushes any real `.lammpstrj` through the exact viewer pipeline and reports
  frames, throughput, transcode size, and peak RSS.

### Reliable bring-your-own-data: streaming + persistent local library

### Added
- **`.glimbin` encoder** (`@atlas/core/glimbin`): `assembleGlimbinBlob`,
  `writeFrameData`, `writeFrameIndex`, `computeGlimbinFlags`, `canEncodeGlimbin`.
  Closes the loop on the binary trajectory format — a trajectory parsed in the
  browser can now be re-emitted as a frame-indexed `.glimbin`, not just decoded
  from a pre-baked bucket fixture.
- **`LocalGlimbinSource`** (`@atlas/parsers/LocalGlimbinSource`): the Blob-backed
  twin of `StreamingLoader`. Reads a local `.glimbin` (an in-memory encode or an
  OPFS file) frame-by-frame via `blob.slice()` with the same LRU cache + prefetch,
  so an uploaded trajectory streams instead of being pinned whole in the store.
- **Local trajectory library** (`trajectoryLibrary.ts`): uploaded trajectories are
  transcoded to `.glimbin` and persisted in OPFS, content-addressed by hash, with
  a Firestore-shaped manifest. A new "Your library" list on the landing page
  re-opens them with no re-upload or re-parse. This is the local-first foundation
  for the planned Firebase Storage sync.

### Fixed
- **Multi-frame trajectories no longer silently lose frames.** Large dumps that
  took the within-frame streaming fast path were rendered as frame 0 only — the
  simulation's time dimension was dropped. The streaming dump parser now reports
  `hasMoreFrames`, and the uploader falls back to a full parse that captures every
  frame, then streams it through the substrate above with bounded steady-state
  memory.

## [0.3.0] - 2026-05-30

### Federated molecule search, in-house OMol25, and agent API keys

### Added
- **Federated molecule search:** one search box (and the `lupi.search_molecules`
  MCP tool) fans out across six sources — your saved views, the curated Lupi
  library, the built-in gallery, the NIST potentials catalog, Meta's OMol25
  neutral-validation set, and PubChem — then merges and ranks the hits.
- **Real OMol25 geometry, hosted in-house:** the OMol25 neutral-validation split
  (27,697 molecules) is mirrored to our GCS bucket as a compact search index plus
  one `.xyz` per structure carrying true DFT coordinates, total energy, and band
  gap. An OMol25 hit now opens with its real geometry through the viewer's normal
  loader instead of a formula-based guess. Reproducible via
  `tools/omol25-structures.py`.
- **Curated library:** signed-in users (and agents) can add owner-stamped
  molecules to a shared, public-readable `moleculeLibrary` that backs the
  `library` search source.
- **API keys for agents:** a signed-in user can mint `lupi_pk_…` keys that an
  agent exchanges for a Firebase custom token — driving the viewer / MCP without
  Google OAuth. See `docs/api-keys.md`.

### Fixed
- **Production sign-in:** removed `Cross-Origin-Embedder-Policy: require-corp`
  from the dev server and prod nginx. require-corp broke Firebase's cross-origin
  auth iframe (sign-in completed but the app stayed logged out) for no benefit
  absent SharedArrayBuffer; COOP `same-origin-allow-popups` is retained for popups.

## [0.2.1] - 2026-04-25

### Fixed
- **Gallery Scroll Bug:** Fixed an issue where the Gallery component was unscrollable on the live site. The `FileDropZone` wrapper was inadvertently trapped inside a fixed WebGL container context. Moved the layout structure to restore document flow and allow the gallery to be reached.

## [0.2.0] - 2026-04-25

### GlimPSE Atomic Viewer - Performance & UX Remediation

This release focuses on resolving critical technical debt across the application architecture, improving rendering performance, and refining the overall UX/UI of the viewer shell.

### Added
- **Snapshot Previews:** Integrated static `.jpg` snapshots for simulation gallery items, providing actual visual context of the atomic structures and replacing the legacy procedural bokeh placeholders.
- **URL-Based Routing:** Fully wired client-side navigation using `URLSearchParams` (`?sim=`). This enables simulation deep-linking, back-button history, and shareable bookmarks.

### Changed
- **Scroll Architecture:** Migrated the viewer shell from a restrictive custom `overflow: hidden` container to standard document-level scrolling. The viewport now uses dynamic fixed/absolute positioning to lock the 3D canvas during rendering while preserving page scroll functionality.
- **Font Optimization:** Eliminated duplicate and unused Google Font imports across the application. Streamlined to standard typefaces and applied `font-display: swap` to fix TTFB blocking.
- **Responsive Layouts:** Implemented mobile-first CSS media queries in the layout grid system, shifting away from fixed-width containers to fluid, adaptable arrays.
- **WCAG Compliance:** Increased the brightness of the `--text-dim` metadata CSS variable to meet the strict WCAG AA standard (4.1:1+ contrast ratio) against the `elevated` UI surfaces.
- **State Integrity:** Resolved the "Try a demo" CTA by deeply coupling it to the application state manager via the new routing infrastructure, deprecating the brittle custom event channels. Addressed redundant remounts of the primary WebGPU components during state shifts.
