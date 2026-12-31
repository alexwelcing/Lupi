import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockTrajectory } from '@atlas/core/test-utils';
import { useStore } from './store';
import { resetStore } from './test-utils';
import { MOBILE_MEDIA_QUERY } from './hooks/useMediaQuery';

const auth = vi.hoisted(() => ({
  user: null as null | { uid: string },
  idToken: null as string | null,
  signIn: vi.fn(),
  refreshToken: vi.fn(),
}));

vi.mock('./auth/useFirebaseAuth', () => ({
  useFirebaseAuth: () => ({
    loading: false,
    signIn: auth.signIn,
    refreshToken: auth.refreshToken,
    user: auth.user,
    idToken: auth.idToken,
  }),
}));
vi.mock('./auth/firebase', () => ({ firebaseConfigured: true }));
vi.mock('./savedViews', async importOriginal => ({
  ...(await importOriginal<typeof import('./savedViews')>()),
  listUserSavedViews: vi.fn(async () => []),
  saveCurrentMolecularView: vi.fn(),
}));
vi.mock('./viewer/captureViewerThumbnail', () => ({ captureViewerThumbnail: vi.fn() }));
vi.mock('./analytics', async importOriginal => ({
  ...(await importOriginal<typeof import('./analytics')>()),
  track: vi.fn(),
}));

import { listUserSavedViews } from './savedViews';
import { SavedViewButton } from './SavedViewButton';

let mobile = false;

function renderSave(compact = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <div data-testid="header">
        <SavedViewButton compact={compact} />
      </div>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mobile = false;
  vi.clearAllMocks();
  auth.user = null;
  auth.idToken = null;
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query === MOBILE_MEDIA_QUERY && mobile;
    },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  resetStore();
  useStore.setState({
    file: {
      name: 'Benzaldehyde',
      size: 1,
      trajectory: createMockTrajectory(1, 14),
      thermo: null,
    },
    loadedAtomCount: 14,
    frame: 0,
    showBonds: true,
  });
});
afterEach(() => {
  cleanup();
  localStorage.removeItem('lupi.pendingSaveViewDraft');
  vi.unstubAllGlobals();
});

describe('SavedViewButton', () => {
  it('allows Escape while loading and retains the draft on subsequent opens', async () => {
    auth.user = { uid: 'u1' };
    auth.idToken = 'token';
    render(<SavedViewButton />);
    const trigger = screen.getByTestId('lupi-save-view-button');
    fireEvent.click(trigger);
    expect(screen.getByRole('status').textContent).toContain('Loading Save');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
    await act(() => vi.dynamicImportSettled());
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByTestId('lupi-save-view-panel')).toBeNull();
    expect(listUserSavedViews).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Study A' } });
    expect(listUserSavedViews).toHaveBeenCalledWith('u1');
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(trigger);
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Study A');
  });

  it('preserves a one-render open request and marks the current owner before the panel loads', async () => {
    auth.user = { uid: 'u1' };
    useStore.setState({ activeSavedView: { ownerId: 'u1', title: 'Study', slug: 'study', visibility: 'unlisted' } });
    const view = render(<SavedViewButton />);
    expect(screen.getByTestId('lupi-save-view-button').getAttribute('data-active')).toBe('true');
    view.rerender(<SavedViewButton requestOpen />);
    view.rerender(<SavedViewButton />);
    expect(await screen.findByDisplayValue('Study')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Unlisted' }).getAttribute('aria-checked')).toBe('true');
  });

  it('opens a pending save once the account is available and consumes its draft just once', async () => {
    const key = 'lupi.pendingSaveViewDraft';
    localStorage.setItem(key, JSON.stringify({ title: 'My study', slug: 'my-study' }));
    const view = render(<SavedViewButton />);
    expect(screen.queryByTestId('lupi-save-view-panel')).toBeNull();
    auth.user = { uid: 'u1' };
    view.rerender(<SavedViewButton />);
    expect(await screen.findByDisplayValue('My study')).toBeTruthy();
    expect(screen.getByDisplayValue('my-study')).toBeTruthy();
    expect(localStorage.getItem(key)).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    auth.user = { uid: 'u1' };
    view.rerender(<SavedViewButton />);
    expect(screen.queryByTestId('lupi-save-view-panel')).toBeNull();
  });

  it('opens an anchored popover inside the header on desktop', async () => {
    auth.user = { uid: 'u1' };
    auth.idToken = 'token';
    renderSave();
    fireEvent.click(screen.getByTestId('lupi-save-view-button'));
    const panel = await screen.findByTestId('lupi-save-view-panel');
    expect(screen.getByTestId('header').contains(panel)).toBe(true);
    expect(screen.queryByTestId('lupi-save-view-panel-backdrop')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    expect(screen.getByText('Source')).toBeTruthy();
  });

  it('opens a full-width bottom sheet portaled to <body> on a phone', async () => {
    mobile = true;
    auth.user = { uid: 'u1' };
    auth.idToken = 'token';
    renderSave(true);
    const trigger = screen.getByTestId('lupi-save-view-button');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(trigger);

    const sheet = await screen.findByTestId('lupi-save-view-panel');
    expect(sheet.getAttribute('role')).toBe('dialog');
    expect(sheet.getAttribute('aria-modal')).toBe('true');
    // Portaled: the sheet escapes the header (and its layout containment).
    expect(screen.getByTestId('header').contains(sheet)).toBe(false);
    expect(document.body.contains(sheet)).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.getAttribute('aria-controls')).toBe(sheet.id);
    expect(sheet.getAttribute('aria-labelledby')).toBeTruthy();
    expect(document.getElementById(sheet.getAttribute('aria-labelledby')!)?.textContent).toBe('Create a view link');

    // Compact summary replaces the four desktop meta rows.
    expect(screen.getByTestId('lupi-save-view-summary').textContent).toContain('14 atoms');
    expect(screen.queryByText('Source')).toBeNull();

    // The share URL is the link-name field's helper line, not an ellipsised box.
    expect(screen.getByText(/\/view\/benzaldehyde-publish$/)).toBeTruthy();

    // Primary action lives in the pinned footer, is touch sized, and is enabled with a token.
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save.getAttribute('disabled')).toBeNull();
    expect(save.style.height).toBe('48px');
    // Inputs use 16px text so iOS does not zoom on focus.
    expect((screen.getByLabelText('Name') as HTMLInputElement).style.fontSize).toBe('16px');
  });

  it('stays open for taps inside the portaled sheet and closes from the backdrop, the close button and Escape', async () => {
    mobile = true;
    auth.user = { uid: 'u1' };
    auth.idToken = 'token';
    renderSave(true);
    const trigger = screen.getByTestId('lupi-save-view-button');

    fireEvent.click(trigger);
    fireEvent.pointerDown(await screen.findByLabelText('Name'));
    expect(screen.queryByTestId('lupi-save-view-panel')).not.toBeNull();

    fireEvent.click(screen.getByTestId('lupi-save-view-panel-backdrop'));
    expect(screen.queryByTestId('lupi-save-view-panel')).toBeNull();

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('lupi-save-view-panel')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('lupi-save-view-panel')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('stacks full-width sign-in buttons for guests on a phone with no footer', async () => {
    mobile = true;
    renderSave(true);
    fireEvent.click(screen.getByTestId('lupi-save-view-button'));
    expect(await screen.findByRole('button', { name: /Continue with Google/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Continue with GitHub/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });
});
