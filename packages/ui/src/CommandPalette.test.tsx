import { fireEvent, render, screen } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DeferredCommandPalette } from './CommandPalette';

// Keep the first import a palette test, independent of renderer startup.
vi.mock('@atlas/scene', () => ({ emitIntent: vi.fn() }));
vi.mock('./store', () => ({ useStore: { getState: () => ({ setActivePanel: vi.fn(), togglePlay: vi.fn() }) } }));
vi.mock('./jev/askViewerCommand', () => ({ askViewerCommand: vi.fn() }));
vi.mock('./replay/actions', () => ({ openReplaySheet: vi.fn() }));
vi.mock('./remix/actions', () => ({ openRemixSheet: vi.fn(), rollRemix: vi.fn(), undoRemix: vi.fn() }));
vi.mock('./ink/illustrate', () => ({ setIllustrate: vi.fn() }));

const loadResults = vi.hoisted(() => vi.fn());
vi.mock(import('./CommandPaletteResults'), async (importOriginal) => {
  loadResults();
  return importOriginal();
});

const props = {
  hasFile: true,
  hasPanel: false,
  totalFrames: 1,
  inspect: vi.fn(),
  clearLoadedFile: vi.fn(),
  onClose: vi.fn(),
};

describe('DeferredCommandPalette', () => {
  const scrollIntoView = HTMLElement.prototype.scrollIntoView;
  beforeAll(() => { HTMLElement.prototype.scrollIntoView = vi.fn(); });
  afterAll(() => { HTMLElement.prototype.scrollIntoView = scrollIntoView; });

  it('keeps the command list cold while closed, then accepts input and Escape during the first import', async () => {
    const { rerender } = render(<DeferredCommandPalette {...props} open={false} />);
    expect(loadResults).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).toBeNull();

    rerender(<DeferredCommandPalette {...props} open />);
    const input = screen.getByRole('textbox');
    expect(document.activeElement).toBe(input);
    expect(screen.getByText('Loading commands…')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(props.onClose).toHaveBeenCalledTimes(1);
    rerender(<DeferredCommandPalette {...props} open={false} />);
    rerender(<DeferredCommandPalette {...props} open />);

    const nextInput = screen.getByRole('textbox');
    fireEvent.change(nextInput, { target: { value: 'subatomic' } });
    await screen.findByText(/Subatomic view/, {}, { timeout: 3000 });
    expect(loadResults).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(nextInput);
    expect(screen.queryByText('Open gallery')).toBeNull();
    fireEvent.keyDown(nextInput, { key: 'Enter' });
    expect(props.inspect).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(2);
  });

  it('keeps Escape out of the viewer until the palette closes', () => {
    const clearSelection = vi.fn();
    const onClose = vi.fn();
    // AtomPicker mounts before the palette and listens on window.
    window.addEventListener('keydown', clearSelection);
    try {
      const { rerender } = render(<DeferredCommandPalette {...props} open onClose={onClose} />);
      fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(clearSelection).not.toHaveBeenCalled();

      rerender(<DeferredCommandPalette {...props} open={false} onClose={onClose} />);
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(clearSelection).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('keydown', clearSelection);
    }
  });

  it('updates command availability when a molecule or trajectory opens', async () => {
    const { rerender } = render(<DeferredCommandPalette {...props} open hasFile={false} totalFrames={0} />);
    await screen.findByText('Open gallery');
    expect(screen.queryByText(/Subatomic view/)).toBeNull();
    rerender(<DeferredCommandPalette {...props} open />);
    expect(screen.getByText(/Subatomic view/)).toBeTruthy();
    expect(screen.queryByText('Play / pause trajectory')).toBeNull();
    rerender(<DeferredCommandPalette {...props} open totalFrames={3} />);
    expect(screen.getByText('Play / pause trajectory')).toBeTruthy();
  });
});
