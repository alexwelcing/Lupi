# Phase-change demo trajectories

Real LAMMPS molecular dynamics — not synthetic fixtures — that exercise the
viewer's multi-frame bring-your-own-data path with visually dramatic
transformations. All scenarios use the classic Foiles–Baskes–Daw `Cu_u3`
EAM copper potential that ships with LAMMPS, and dump in exactly the
dialect the streaming fast path handles (the executable contract:
`packages/parsers/src/dumpContract.ts`, human version:
`docs/lammps-dump-contract.md`).

| Scenario | Thermostat target | What to compare |
| --- | --- | --- |
| `cu-melt` | Heat a Cu(100) slab from 300 to 1700 K, then hold. | Compare ordering at the two free surfaces and in the interior. |
| `cu-solidify` | Quench periodic bulk copper from 2000 to 300 K. | Compare local order before and after cooling. |
| `cu-sinter` | Heat two copper particles from 300 to 1000 K, then hold. | Watch the contact between particles carved from differently oriented lattices. |

The cooling rate depends on the preset. At 0.002 ps per step, the 1700 K
target drop spans 10 ps for `ci`, 90 ps for `demo` and 120 ps for `showcase`
(60,000 steps, about 1.42 × 10¹³ K/s). The files contain positions.
Determining a phase or a transport mechanism needs additional analysis.

## Scenarios are data

A scenario is `setup` (geometry + potential) × `protocol` (a list of NVT
`Phase`s: temperature ramp/hold, steps, dump on/off). Adding a new
transformation means adding a `Scenario` entry to the registry in
`make_phase_trajectories.py` — no new script, and it automatically gets
sizing presets, manifests, and verification.

Every output gets a sidecar **`<name>.manifest.json`** with full
provenance: potential, protocol phases, seed, LAMMPS version, dump
cadence, and an `expected.min_moved_fraction` verification hint (melting
moves nearly every atom; sintering legitimately moves few). Downstream
tooling keys off the manifest — the parser pipeline tests read its
threshold, and gallery/library ingestion can trust its metadata.

## Generate

```bash
pip install lammps   # PyPI wheel; ships the potential files
python3 tools/sims/make_phase_trajectories.py --list
python3 tools/sims/make_phase_trajectories.py all --size demo   # or: npm run sims:phase-change
```

Sizes: `ci` (~1k atoms, seconds — the committed test fixtures), `demo`
(~7–12k atoms, a few minutes, >5 MB so the drag-and-drop streaming path
engages), `showcase` (~20–34k atoms, ~10 minutes, tens of MB).

Output lands in `tools/sims/output/` (gitignored). Drag a `.lammpstrj`
into the viewer: frame 0 paints progressively while the worker transcodes
the trajectory to `.glimbin` in OPFS, then the timeline appears and the
file shows up under “Your library” for next time.

To publish a run to the gallery, bake it first —
`npm run bake:glimbin -- tools/sims/output/<name>.lammpstrj` — then
follow the Scenario-1 write path in `docs/trajectory-architecture.md`
(upload `.glimbin` + manifest to GCS, card metadata from the manifest).

## Verify and diagnose

The exact viewer ingest pipeline (streaming gate → multi-frame parse →
incremental `.glimbin` transcode → `LocalGlimbinSource` read-back) and the
first-to-last-frame displacement threshold are regression-tested by the
`@atlas/parsers` unit suite:

```bash
pnpm --filter @atlas/parsers test          # the full pipeline + physics check
npm run doctor -- [--deep] <file>          # compatibility report for ANY user file
```

Gzipped `ci`-size runs of all scenarios are committed at
`packages/parsers/src/__fixtures__/` and locked in by
`packages/parsers/src/realDumpPipeline.test.ts`, so the pipeline is
regression-tested against what LAMMPS *actually writes* (scientific-
notation box bounds, `pp pp ff` boundaries), not just hand-rolled text.
`lupi-doctor` runs the viewer's compatibility contract against any LAMMPS
user's file and says which path it takes, why, and what to change.
