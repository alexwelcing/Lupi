// SI defining constants, exact (BIPM SI Brochure, 9th ed., Table 1).
const BOLTZMANN_J_PER_K = 1.380649e-23;
const J_PER_EV = 1.602176634e-19;
const PA_PER_BAR = 100_000;
// 2022 CODATA atomic mass constant (kg per u).
const KG_PER_U = 1.66053906892e-27;

/**
 * An independent ideal gas at the chosen T and absolute P. PV = NkBT gives
 * the mean volume per particle. Its cube root is a length scale, neither a
 * nearest-neighbour distance nor a change to the displayed bond lengths.
 */
export function idealGasReference(temperatureK: number, pressureBar: number) {
  if (!Number.isFinite(temperatureK) || !Number.isFinite(pressureBar) || temperatureK <= 0 || pressureBar <= 0) {
    throw new RangeError('Temperature and absolute pressure must be positive and finite.');
  }
  const kBT = BOLTZMANN_J_PER_K * temperatureK;
  const volumeM3 = kBT / (pressureBar * PA_PER_BAR);
  return {
    thermalScaleEv: kBT / J_PER_EV,
    cubeEdgeNm: Math.cbrt(volumeM3) * 1e9,
  };
}

/** Equilibrium translational speed of an ideal gas particle, with density per m/s. */
export function maxwellBoltzmann(temperatureK: number, massU: number) {
  if (!Number.isFinite(temperatureK) || !Number.isFinite(massU) || temperatureK <= 0 || massU <= 0) {
    throw new RangeError('Temperature and particle mass must be positive and finite.');
  }
  const mostProbable = Math.sqrt(2 * BOLTZMANN_J_PER_K * temperatureK / (massU * KG_PER_U));
  function density(speed: number) {
    if (speed < 0) return 0;
    const x = speed / mostProbable;
    return 4 * x * x * Math.exp(-x * x) / (Math.sqrt(Math.PI) * mostProbable);
  }
  return { mostProbable, density };
}
