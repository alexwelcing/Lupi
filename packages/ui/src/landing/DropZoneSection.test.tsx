import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetStore } from '../test-utils';
import { DropZoneSection } from './DropZoneSection';
import { prepareParserWorker } from '@atlas/parsers/parserWorker';
import { parseFile } from '@atlas/parsers/parseFile';

vi.mock('@atlas/parsers/parserWorker', () => ({ prepareParserWorker: vi.fn() }));
vi.mock('@atlas/parsers/parseFile', () => ({
  detectFileType: () => 'xyz',
  parseFile: vi.fn(async () => { throw new Error('Invalid XYZ'); }),
}));

describe('DropZoneSection retry behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetStore();
    globalThis.IntersectionObserver = class IntersectionObserver {
      constructor(_callback: IntersectionObserverCallback) {}
      observe() {}
      unobserve() {}
      disconnect() {}
      root = null;
      rootMargin = '';
      thresholds = [];
      takeRecords() { return []; }
    };
  });

  it('does not start a worker while a file hovers over the drop zone', () => {
    render(<DropZoneSection />);
    fireEvent.dragEnter(screen.getByLabelText('Choose molecular data files'));
    expect(prepareParserWorker).not.toHaveBeenCalled();
  });

  it('lets a researcher choose the same file again after a parse error', async () => {
    const { container } = render(<DropZoneSection />);
    const file = new File(['not xyz'], 'broken.xyz', { type: 'text/plain' });

    let input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });
    // By its aria-label: findByRole would compute jsdom styles for the whole
    // section on every poll, which under load took longer than the test's limit.
    await screen.findByLabelText('Choose another molecular data file', { selector: 'button' });
    expect(container.querySelector('[role=alert]')?.textContent).toContain('Invalid XYZ');
    expect(parseFile).toHaveBeenCalledTimes(1);
    expect(prepareParserWorker).not.toHaveBeenCalled();

    input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(parseFile).toHaveBeenCalledTimes(2));
  });
});
