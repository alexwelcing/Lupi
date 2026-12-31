# Subatomic view

In the web viewer, open a molecule and choose **Subatomic** in the header or
command palette. The inspector uses the current frame and starts on the
selected atom. It pauses playback and preserves the underlying camera.
Drag or use arrow keys to rotate, use + and − to zoom, and press Home to
reset. Select a nucleus to move the section, or use the previous and next
buttons. **Align slice** includes the closest independent neighbour directions.
Hover over a section for an interpolated value. Escape returns to the viewer.

The first view runs in the browser. To calculate molecular fields, check
the total charge and spin multiplicity (2S + 1) and choose **Calculate with
Rhizo**. Only that action sends the current elements and coordinates,
including hidden atoms, and those two numbers to the configured solver.
Closing the view or cancelling stops the request. Changing the electronic
state discards the result. See [privacy](privacy.md).

## Reading the view

- **Nucleus** shows an enlarged schematic with Z protons and A − Z neutrons.
  Packing and particle sizes are illustrative. A declared mass number takes
  priority. Otherwise the label identifies a most-abundant or example
  isotope. See [the NIST data](https://physics.nist.gov/PhysRefData/Compositions/).
  The electron count applies to the frame and equals ΣZ − charge.
- **Electrons** projects 60,000 samples of a number density. Brighter regions
  have more samples in projection. Zoom, oversampling and the display curve
  affect brightness. Dots carry no individual identities or trajectories.
- **Potential** maps electrostatic potential in volts relative to infinity.
  For a positive test charge, blue is lower energy and orange higher.
  The nuclear term is singular. Avoid quantitative readings near nuclei.
- **Bonding** shows molecular electron density minus the sum of spherical
  neutral atoms computed by Rhizo in the same orbital basis, in e/Å³. Green
  marks accumulation and pink depletion. Net charge, spin and polarization
  also contribute. The integral over all space is minus the molecular
  charge. The finite display grid can miss sharp core features. For a single
  atom this layer is called **Change**. Neither layer measures a bond energy.
- **Environment** models an ideal gas at the selected temperature and absolute
  pressure. The cube illustrates volume per particle, kBT/P. The energy scale
  is kBT. The Maxwell–Boltzmann distribution uses the sum of nominal isotope
  masses as one particle when a complete isolated frame is available.
  A static vacuum calculation does not predict temperature- or pressure-driven
  changes in geometry, phase or electronic structure.

The **atomic reference** uses [Lobato et al. radial profiles and EEQ
parameters](../apps/web/public/datasets/subatomic/NOTICE.txt) in a Web
Worker. Spherical free-atom densities are scaled using estimated populations
where applicable. The label identifies neutral references that omit charge
transfer. This preview is separate from Rhizo's density subtraction. Large
frames show the closest 128 sites to the inspected atom. Periodic copies are
omitted. Unscaled data only supports the nucleus illustration. Unidentified
atom types do not acquire invented elements.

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

## Local setup

The usual Lupi build works independently. With the two feature branches in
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

## Deployment and checks

The Worker route is optional. Without a private `RHIZO_FIELDS` service
binding, the viewer keeps the local layers available and reports the solver
offline. The Worker does not implement a solver or send inputs to a public
fallback. A shared installation needs an authenticated adapter with workload
quotas, isolated caches, cancellation propagation and no body logging before
enabling the binding. The adapter must set the local Host and Content-Length.
The Worker strips credentials and forwards only the bounded request body,
so enforce access before forwarding and keep each solver in one trust domain.

```sh
pnpm --filter @atlas/core exec vitest run src/subatomic
pnpm --filter @atlas/ui exec vitest run src/subatomic src/mcpViewerBridge.test.tsx src/molecules/pubchemLoad.test.ts
pnpm --filter @atlas/mcp-worker test
pnpm --filter @atlas/web build
python -m pytest ../lupine-rhizo/python/tests/test_fields.py ../lupine-rhizo/python/tests/test_field_server.py
```
