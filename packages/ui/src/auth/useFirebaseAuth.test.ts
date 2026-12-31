import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const client = vi.hoisted(() => ({
  load: vi.fn(),
  observe: vi.fn(),
  redirect: vi.fn(),
  popup: vi.fn(),
  custom: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock('./firebaseClient', () => {
  client.load();
  return {
    firebaseAuth: { currentUser: null },
    browserLocalPersistence: {},
    googleAuthProvider: { providerId: 'google.com' },
    githubAuthProvider: { providerId: 'github.com' },
    getRedirectResult: client.redirect,
    onIdTokenChanged: client.observe,
    signInWithPopup: client.popup,
    signInWithRedirect: vi.fn(),
    signInWithCustomToken: client.custom,
    signOut: client.signOut,
    setPersistence: async () => undefined,
  };
});
vi.mock('../analytics', () => ({
  track: vi.fn(),
  ANALYTICS_EVENTS: { SIGNUP_START: 'start', SIGNUP_COMPLETE: 'complete' },
}));

const user = { uid: 'viewer', providerData: [], getIdToken: async () => 'test-token' };

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  for (const key of ['API_KEY', 'APP_ID', 'PROJECT_ID', 'AUTH_DOMAIN']) {
    vi.stubEnv(`VITE_FIREBASE_${key}`, 'test');
  }
  client.redirect.mockResolvedValue(null);
  client.observe.mockImplementation((_auth, listener) => listener(null));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  localStorage.clear();
  sessionStorage.clear();
  document.cookie = 'lupi_viewer_auth=; Max-Age=0; Path=/';
});

async function mount() {
  const { useFirebaseAuth } = await import('./useFirebaseAuth');
  return renderHook((open: boolean) => useFirebaseAuth(open ? 'account' : 'observe'), { initialProps: false });
}

it('skips Firebase for an anonymous viewer, then shares one observer across Save and Account', async () => {
  const { result, rerender } = await mount();
  expect(client.load).not.toHaveBeenCalled();
  expect(result.current.loading).toBe(false);
  rerender(true);
  const { rerender: account } = await mount();
  account(true);
  await waitFor(() => expect(client.observe).toHaveBeenCalledTimes(1));
  expect(client.redirect).toHaveBeenCalledTimes(1);
  client.popup.mockResolvedValue({ user });
  await act(() => result.current.signIn('github'));
  expect(client.popup).toHaveBeenCalledWith(expect.anything(), { providerId: 'github.com' });
  expect(result.current.idToken).toBe('test-token');
  await act(() => result.current.signOut());
  expect(client.signOut).toHaveBeenCalledOnce();
});

it('resumes a provider redirect before Save is opened', async () => {
  sessionStorage.setItem('firebase:pendingRedirect:test:[DEFAULT]', 'true');
  client.redirect.mockResolvedValue({ user });
  const { result } = await mount();
  await waitFor(() => expect(result.current.user?.uid).toBe('viewer'));
  expect(result.current.idToken).toBe('test-token');
  expect(document.cookie).toContain('lupi_viewer_auth=1');
});

it.each(['hint', 'local', 'indexedDB', 'cross-tab'])('restores existing accounts via %s', async source => {
  if (source === 'hint') document.cookie = 'lupi_viewer_auth=1; Path=/';
  if (source === 'local') localStorage.setItem('firebase:authUser:test:[DEFAULT]', 'present');
  if (source === 'indexedDB') {
    vi.stubGlobal('indexedDB', { databases: async () => [{ name: 'firebaseLocalStorageDb' }] });
  }
  client.observe.mockImplementation((_auth, listener) => listener(user));
  const { result } = await mount();
  if (source === 'cross-tab') {
    act(() => { window.dispatchEvent(new StorageEvent('storage', {
      key: 'firebase:authUser:test:[DEFAULT]', newValue: 'present',
    })); });
  }
  await waitFor(() => expect(result.current.idToken).toBe('test-token'));
});

it('can sign in programmatically without opening the panel', async () => {
  client.custom.mockResolvedValue({ user });
  const { result } = await mount();
  await act(() => result.current.signInWithCustomToken('test-input'));
  expect(client.custom).toHaveBeenCalledWith(expect.anything(), 'test-input');
  expect(result.current.idToken).toBe('test-token');
});
