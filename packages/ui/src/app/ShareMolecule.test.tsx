import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShareMolecule } from './ShareMolecule';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ShareMolecule', () => {
  it('copies only the public page without a sign-in flow or current URL settings', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    render(<ShareMolecule pageId="alanine_dipeptide" title="Alanine Dipeptide" compact={false} />);
    const trigger = screen.getByRole('button', { name: 'Share molecule' });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    await screen.findByText('Link copied.');
    expect(writeText).toHaveBeenCalledWith(window.location.origin + '/m/alanine_dipeptide');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('selects a manually copyable link when clipboard access is unavailable', async () => {
    vi.stubGlobal('navigator', {});
    render(<ShareMolecule pageId="water" title="Water" compact />);
    fireEvent.click(screen.getByRole('button', { name: 'Share molecule' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    const field = screen.getByLabelText<HTMLInputElement>('Public molecule link');
    expect(document.activeElement).toBe(field);
    expect(field.selectionStart).toBe(0);
    expect(field.selectionEnd).toBe(field.value.length);
  });
});
