import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { EnvironmentControls } from './EnvironmentControls';
import { idealGasReference, maxwellBoltzmann } from './idealGas';

describe('ideal gas reference', () => {
  it('uses absolute pressure in bar and reports the thermal scale and cube edge in eV and nm', () => {
    const gas = idealGasReference(300, 1);
    expect(gas.thermalScaleEv).toBeCloseTo(0.025852, 8);
    expect(gas.cubeEdgeNm).toBeCloseTo(3.459937, 6);
    expect(idealGasReference(600, 2).cubeEdgeNm).toBeCloseTo(gas.cubeEdgeNm);
    expect(idealGasReference(300, 8).cubeEdgeNm).toBeCloseTo(gas.cubeEdgeNm / 2);
  });

  it('normalizes the speed distribution and scales its mode as the square root of T / mass', () => {
    const { mostProbable, density } = maxwellBoltzmann(300, 18);
    expect(mostProbable).toBeCloseTo(526.449, 3);
    expect(maxwellBoltzmann(600, 36).mostProbable).toBeCloseTo(mostProbable);
    expect(density(0)).toBe(0);
    expect(density(mostProbable)).toBeGreaterThan(density(mostProbable + 1));
    expect(density(mostProbable)).toBeGreaterThan(density(mostProbable - 1));
    let probability = 0;
    const dv = mostProbable / 100;
    for (let i = 0; i < 600; i++) probability += density(i * dv) * dv;
    expect(probability).toBeCloseTo(1, 10);
  });

  it('rejects invalid conditions', () => {
    for (const value of [0, -1, Infinity, NaN]) {
      expect(() => idealGasReference(value, 1)).toThrow(RangeError);
      expect(() => idealGasReference(300, value)).toThrow(RangeError);
      expect(() => maxwellBoltzmann(300, value)).toThrow(RangeError);
      expect(() => maxwellBoltzmann(value, 18)).toThrow(RangeError);
    }
  });
});

describe('EnvironmentControls', () => {
  afterEach(cleanup);

  it('plots the speed distribution for a known mass and keeps it independent of pressure', () => {
    const { rerender } = render(<EnvironmentControls massU={194} />);
    fireEvent.click(screen.getByText('Environment'));
    const curve = () => screen.getByRole('img').querySelector('polyline')?.getAttribute('points');
    const initial = curve();
    expect(screen.getByLabelText('Most probable speed').textContent).toBe('160 m/s');
    fireEvent.change(screen.getByRole('slider', { name: 'Pressure' }), { target: { value: '8' } });
    expect(curve()).toBe(initial);
    fireEvent.change(screen.getByRole('slider', { name: 'Temperature' }), { target: { value: '600' } });
    expect(curve()).not.toBe(initial);
    expect(screen.getByLabelText('Most probable speed').textContent).toBe('227 m/s');
    rerender(<EnvironmentControls massU={18} />);
    expect(screen.getByLabelText('Most probable speed').textContent).toBe('745 m/s');
    rerender(<EnvironmentControls />);
    expect(screen.queryByLabelText('Most probable speed')).toBeNull();
    expect(screen.getByLabelText('Cube edge')).toBeTruthy();
  });

  it('updates the reference and its collapsed summary, and resets to 300 K and 1 bar', () => {
    render(<EnvironmentControls />);
    const summary = screen.getByText('Environment');
    expect(summary.closest('details')?.open).toBe(false);
    fireEvent.click(summary);
    expect(screen.getByText('Ideal gas only')).toBeTruthy();
    expect(screen.getByText(/electronic state stay fixed/)).toBeTruthy();
    const temperature = screen.getByRole('slider', { name: 'Temperature' });
    const pressure = screen.getByRole('slider', { name: 'Pressure' });
    fireEvent.change(pressure, { target: { value: '8' } });
    expect(screen.getByText('1.73 nm')).toBeTruthy();
    expect(screen.getByText('25.85 meV')).toBeTruthy();
    fireEvent.change(temperature, { target: { value: '600' } });
    expect(screen.getByText('51.70 meV')).toBeTruthy();
    expect(screen.getByText('2.18 nm')).toBeTruthy();
    fireEvent.click(summary);
    expect(summary.textContent).toContain('600 K · 8 bar');
    fireEvent.click(summary);
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(summary.textContent).toContain('300 K · 1 bar');
    expect(screen.getByText('3.46 nm')).toBeTruthy();
  });
});
