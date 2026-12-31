# Subatomic view

## Fields in the main viewer

Choose **Fields** (the stacked layers on phones), then **Density** or
**Potential**. Select an atom to pass a camera-facing slice through its
position. Rotation, pan, zoom and selection use the existing viewer camera.
The scale shows units and the model name. Tap it to expand or collapse the
site and spacing details. These start collapsed on short screens. When the
source lacks a mass number, the legend labels the isotope as an example.
Opening the layer pauses playback. Resuming playback or loading another
file closes it.
The layer is local to this inspection and excluded from saved thumbnails.

The live layer uses the same whole-frame neutral free-atom reference on
small and large structures, including hidden atoms. The worker builds both
fields once per frame. Fine views can switch to direct samples after motion
stops. A contour connecting two atoms does not establish a chemical bond.
Use **Subatomic** for Rhizo calculations, profiles, the enlarged nucleus
and environmental estimates.

## Detailed inspector

In the web viewer, open a molecule and choose **Subatomic** in the header or
command palette. The inspector uses the current frame and starts on the
selected atom. It pauses playback and preserves the underlying camera.
Drag or use arrow keys to rotate, use + and − to zoom, and press Home to
reset. Select a nucleus to move the section, or use the previous and next
buttons. On small structures, **Align slice** includes the closest independent neighbour directions.
Slice markers and taps include only nuclei within ±0.10 Å of the plane.
Use the atom arrows to select a site outside that band. Hover readings are
interpolated grid estimates. Near a nucleus, within one cell diagonal,
the potential readout is withheld. Rotating the schematic nucleus leaves
the molecular orientation unchanged. Escape returns to the viewer.

The first view runs in the browser. To calculate molecular fields, check
the total charge and spin multiplicity (2S + 1) and choose **Calculate with
Rhizo**. This sends the current elements and coordinates, including hidden
atoms, and those two numbers to the solver. On [Lupi Live](https://lupi.live/?sim=water),
exact public examples such as gallery water work anonymously. Sign in under
Account for other inputs, including edited structures and electronic states.
Measuring a new axis sends a temporary calculation ID and the requested points.
On Lupi Live it also returns the encrypted calculation state to the solver.
Closing the view or cancelling stops the request. Changing the electronic
state discards the result. See [privacy](privacy.md).

## Reading the view

- **Nucleus** shows an enlarged schematic with Z protons and A − Z neutrons.
  Packing and particle sizes are illustrative. A declared mass number takes
  priority. Otherwise the label identifies a most-abundant or example
  isotope. See [the NIST data](https://physics.nist.gov/PhysRefData/Compositions/).
  The electron count applies to the frame and equals ΣZ − charge.
- **Electrons** on small structures projects 60,000 samples of a number density. Brighter regions
  have more samples in projection. Zoom, oversampling and the display curve
  affect brightness. Dots carry no individual identities or trajectories.
- **Potential** maps electrostatic potential in volts relative to infinity.
  For a positive test charge, blue is lower energy and orange higher.
  The nuclear term is singular. Avoid quantitative readings near nuclei.
- **Density change** shows molecular electron density minus the sum of spherical
  neutral atoms computed by Rhizo in the same orbital basis, in e/Å³. Green
  marks accumulation and pink depletion. Net charge, spin and polarization
  also contribute. The integral over all space is minus the molecular
  charge. The finite display grid can miss sharp core features. Basis choice can
  reverse the sign. A density difference alone cannot measure bond energy.
- **Environment** models an ideal gas at the selected temperature and absolute
  pressure. The cube illustrates volume per particle, kBT/P. The energy scale
  is kBT. The Maxwell–Boltzmann distribution uses the sum of nominal isotope
  masses as one particle when a complete isolated frame is available.
  A static vacuum calculation does not predict temperature- or pressure-driven
  changes in geometry, phase or electronic structure.

For up to 128 sites the **atomic reference** uses [Lobato et al. radial profiles and EEQ
parameters](../apps/web/public/datasets/subatomic/NOTICE.txt) in a Web
Worker. Spherical free-atom densities are scaled using estimated populations
where applicable. The label identifies neutral references that omit charge
transfer. If the charge fit loses connectivity or fails, the viewer pauses
the preview and offers **Use neutral free atoms**. That choice omits net
charge. It prevents a failed fit from silently producing a different model's
potential. This preview is separate from Rhizo's density subtraction.
Unscaled data only supports the nucleus illustration. Unidentified atom
types do not acquire invented elements.

## Inspecting large structures

Above 128 atoms, frames with known elements and distances in Å use a
whole-frame neutral free-atom reference. A worker computes both scalar
fields together. With **Fields** open, the inspector shares that worker and
its grid. Returning to the molecule keeps the current slice. Closing the last
view releases the worker. Every supplied site contributes, including hidden
atoms. The calculation omits periodic copies, net charge and charge transfer.
The salt benchmark uses neutral Na and Cl. Its potential cannot
predict an ionic crystal's electric field, lattice energy or bond strength.
The particle inventory still reports ΣZ − charge for the input frame.

- **Electrons** projects the integrated density from the volume. Brightness
  is relative to the peak of the current projection.
- **Density** (e/Å³) and **Potential** (V) show a section through the chosen
  atom. The overview uses at most 96 samples per axis, with grid pitch h
  in Å. Cubic deposition with atomic second-moment corrections and a
  binomial filter conserves each integral and centroid. Smoothing adds
  5h²/6 to the variance along each axis. Overlapping peaks in this view
  cannot establish bonding.
- Type a one-based atom number and choose **Go**, then **Resolve around**
  for an atom-scale section. This evaluates the radial profiles directly
  after movement settles. A work limit protects against degenerate inputs.
  The label identifies a smoothed preview if direct refinement cannot finish.
  Tap either section to measure the unsmoothed model at a point, then jump
  to the nearest atom. Profiles use a 16 Å cutoff. The potential of a point
  nucleus is singular at its centre.

### Measuring navigation

Use `?sim=massive_1m&frames=1` to keep the latest motion rate, 95th
percentile gap and maximum gap visible on a device. The meter uses the
most recent 240 changed camera intervals in an interaction, measured at
frame completion. An idle view can show 0 fps and the previous motion
result together. Display refresh and physical input latency are separate.

While navigating a fully loaded, single-frame matte diagram, the viewer
can group atoms in spatial cells. The threshold is 400,000 sites, or
100,000 on software and the lowest device tier. Each visible site
contributes to its cell's count, centroid, spread and mean color. During motion,
the renderer can skip a group's pixels if nearer geometry already covers
its entire projected area. A label identifies the grouped preview. Individual
atoms return when motion stops. Field calculations, picking,
measurements and captures keep the source geometry. Bonds, special
materials, active vector overlays and trajectories keep the regular path.

```sh
node tools/bench-navigation.mjs --strict --screenshots --out=/tmp/lupi-camera
node tools/bench-navigation.mjs --strict --field=density --out=/tmp/lupi-density
node tools/bench-navigation.mjs --strict --field=potential --xyz=/path/to/large.xyz --out=/tmp/lupi-potential
```

Run after the web build. The default is a desktop and a 390 × 844 touch
viewport at device scale 3 using Chromium's WebGL2 fallback. Pass
`--backend=webgpu` for the alternate software adapter. Compare changed
camera renders per second to the input rate. Drag, pan and pinch send
60 updates per second, discrete wheel zoom sends eight. Strict mode
requires the grouped path and rejects a jump over 25% of gesture travel
or more than 250 ms of queued motion after the last input.
The harness checks for drift and verifies that the viewer stops drawing.
Use a physical device to evaluate thermal throttling and screen latency.

### Reproducing the scale check

```sh
pnpm --filter @atlas/web build
node tools/bench-million.mjs --out=/tmp/lupi-scale
```

The benchmark creates two periodic XYZ inputs from the shipped 5.64 Å
rock-salt cell (50 × 50 × 50 and 100 × 100 × 50 cells). It opens each
from the landing page and checks source coordinates, type and unit metadata,
render counts, pixel coverage, the 14M and 56M neutral electron totals,
direct measurements and stationary redraws. Pass `--executable=/path/to/chromium`
to select Chromium. By default the benchmark populates the file input
directly, without advance notice. Pass `--picker` to click the real import
button and supply the file immediately. This also records the interval
from button click to file selection, when the browser can start downloading
the parser. Each JSON line is one run. Report the hardware, renderer and
import mode alongside timings.

For large single-frame local imports an interactive depth-buffered diagram
can appear during graphics initialization. File selection to diagram paint
and file selection to full viewer readiness are timed separately. A second
clock starts on **Subatomic** and includes the worker and cloud presentation.
Presentation estimates allow two animation frames. Hardware WebGL completion
uses a GPU fence. Diagram depth cueing affects only the displayed colours.
The scale bar measures distance at the camera target plane.

## Molecular calculations

The optional [Lupine Rhizo](https://github.com/alexwelcing/lupine-rhizo)
service solves a density-fitted all-electron Hartree–Fock single point using
PySCF with a minimal STO-3G orbital basis. Singlets use RHF and open shells
use UHF. The response identifies the auxiliary basis, energy in hartree and
grid spacing. State defaults are editable. Missing charge defaults to zero.
When multiplicity is missing the viewer suggests neutral
[atomic ground terms](https://physics.nist.gov/PhysRefData/ASD/ionEnergy.html),
[triplet dioxygen](https://webbook.nist.gov/cgi/cbook.cgi?ID=C7782447&Mask=1000)
or the lowest multiplicity compatible with electron parity. Verify unusual
states, radicals, ions and metals independently. Convergence does not establish
a ground state. The basis lacks diffuse and polarization functions. Correlation
and relativistic effects are omitted. Open shells may exhibit spin contamination.

Rhizo only accepts intact isolated geometries in Å. Limits include 96 atoms
(H–I), 300 orbitals, 24 Å extent per axis, charge within ±8, multiplicity
1–17 and an in-memory integral budget. The server checks orbital populations,
convergence and returned values. The browser checks the binary envelope,
input identity, array sizes and finite values before enabling the difference
layer. Unsupported, cancelled and failed calculations produce no such layer.

## Measure a profile

In **Density change** or **Potential** after a successful solve, choose
**Measure axis**. The selected nucleus B anchors the section. The nearest
other nucleus defaults to A. Use the dropdown to change A. **Align slice**
places the A → B line in the section without moving the probe. The probe
is fixed to the input geometry even if the camera rotates. Its marker is
hidden when outside the section. If it lies in the section beyond the edge
of the screen, **Fit probe** adjusts zoom to reveal it. An older server without direct probe
support only supplies the grid.

- **Between** covers 10–90% of A → B in 5% steps, opening at the midpoint.
- **Beyond B** continues along that direction, 1.0–3.5 Å past B at 0.1 Å
  intervals. It opens at 1.8 Å. These ranges are separate.
- One request evaluates all 43 points and both quantities from the solved
  density matrices. Dragging the slider, changing the quantity and returning
  to an already measured axis in the same solution require no new solver
  work. Selecting a different A requests that axis. An expired or evicted
  state requires another explicit solve. Closing a pending profile cancels it.
- The plot uses a linear vertical axis fitted to the current range. Compare
  the numbers when changing ranges. Grid colours use fixed symmetric log
  scales clipped at ±24 V and ±0.2 e/Å³. Hatching marks missing samples.
  Direct potentials use the Coulomb integrals of the solved density. The
  display grid also uses an auxiliary potential fit and interpolation.
  Differences between these readings are numerical diagnostics.
- **Save CSV** exports both ranges at full precision with one-based source
  rows, coordinates, method, charge, multiplicity and units. A singular
  potential is blank. Retain the original structure alongside the CSV.
  No server handle is exported.

## Local setup

The usual Lupi build works independently. With Lupi and Lupine Rhizo in
sibling checkouts, follow [development](development.md) for Node and pnpm.
From the Lupi root, use a Python environment with a supported PySCF wheel.

```sh
python3 -m venv ../.rhizo-fields
. ../.rhizo-fields/bin/activate
python -m pip install -e '../lupine-rhizo/python[fields,test]'
pnpm dev:subatomic --python "$(command -v python)"
```

Open <http://127.0.0.1:3000/?sim=caffeine>. The launcher runs Vite and
the loopback-only Python service on port 7432. GET `/v1/subatomic` advertises
`lupine.fields.v1`. A POST returns the matching input, method, energy,
samples and two grids. The server runs one uncached calculation at a time
in a disposable process. It keeps up to eight results in memory by exact
geometry, element order, charge and spin. Restart to clear this cache.
See `docs/molecular-fields.md` in the companion Rhizo checkout for the
wire format, resource limits and verification against direct integrals.

## Reproduce the examples

After setup, run `pnpm check:subatomic` from Lupi. It finds the sibling
Rhizo checkout and uses the active Python environment. Override with
`--rhizo PATH --python PATH` if needed. No running viewer is required.
Install Rhizo into that interpreter as shown above. The checks use the
gallery files, verify anonymous access fingerprints, exercise the preview
worker, run numerical controls and test real local and hosted solver jobs.

| Example | Observation to verify |
| --- | --- |
| Water, O 1 and H 2 | The computed midpoint Δρ is about −0.5953 e/Å³. Conventional RHF gives −0.5953 with STO-3G and +0.3151 with cc-pVDZ. Both the molecular and reference densities change. |
| Acetonitrile C 3 → N 1 and benzonitrile C 8 → N 1 | At 1.8 Å beyond N, conventional RHF gives benzonitrile minus acetonitrile at −30.98 mV with STO-3G and +8.80 mV with cc-pVDZ. |
| Water dimer | Moving H···O from 1.834 Å to 1.835 Å stops the EEQ preview at its connectivity cutoff. Choosing neutral atoms explicitly gives about +0.04468 V at the test point for both distances. |

The independent basis checks run in the test suite. Interactive Rhizo fields
still use DF-HF/STO-3G. Direct evaluation removes display sampling error,
while basis dependence and the limitations of Hartree–Fock remain.

## Deployment and checks

Deploy the [compute backend](../apps/render-backend/README.md) first. Its
image pins and verifies the Rhizo sources and exercises a solve and profile.
Lupi Live's Worker uses the existing renderer endpoint and service credential
for a separate `/v1/subatomic` route. The Worker requires same-origin requests
and four quota bindings. Per minute, each Cloudflare location allows about
3 solves and 20 profiles per IP, with shared limits of 10 and 60. Hosted
jobs have 80 s for a solve and 30 s for a profile. The browser holds sealed
state in memory for reuse across instances. It expires after 30 minutes.

Anonymous eligibility matches the element order, coordinates, charge and
multiplicity of the public examples. After changes to the gallery or state
defaults, run `pnpm exec tsx tools/public-fields.mts` and review the diff.
Eligibility does not guarantee convergence within resource limits.
Other deployments keep the local layers. An optional private `RHIZO_FIELDS`
binding takes precedence. Only use it inside a single trust domain with
its own access controls, workload limits and cache isolation.

GET reports configuration. The browser check below verifies the full path
with one anonymous water solve and one 43-point measurement. It also checks
that moving the slider reuses the measurement and idle views stop drawing.
Add `--evidence=PATH` to save the water CSV and screenshot in a directory.

```sh
pnpm --filter @atlas/ui exec vitest run src/mcpViewerBridge.test.tsx src/molecules/pubchemLoad.test.ts
pnpm --filter @atlas/mcp-worker test
pnpm --filter @atlas/web build
pnpm verify:subatomic --url=https://lupi.live
```
