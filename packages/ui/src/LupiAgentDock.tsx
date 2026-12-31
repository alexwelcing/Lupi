import { lazy, Suspense, useEffect, useState } from 'react';
import { useStore } from './store';
import { AccountTrigger } from './user/AccountTrigger';

const AccountMenu = lazy(() => import('./user/AccountMenu'));
const SavedViewsLibrary = lazy(() => import('./user/SavedViewsLibrary'));

/** The "Your views" library is opened from Account or Save; it mounts (and
 *  pulls the auth/Firestore clients) only while the store flag is set. */
function SavedViewsLibraryHost() {
  const open = useStore(s => s.savedViewsLibraryOpen);
  if (!open) return null;
  return (
    <Suspense fallback={null}>
      <SavedViewsLibrary />
    </Suspense>
  );
}

/** Authentication and saved-view clients are fetched only when Account is opened. */
export function LupiAgentDock({ compact = false, requestOpen }: { compact?: boolean; requestOpen?: boolean }) {
  const [activated, setActivated] = useState(false);
  useEffect(() => { if (requestOpen) setActivated(true); }, [requestOpen]);
  return (
    <>
      {activated ? (
        <Suspense fallback={<AccountTrigger compact={compact} loading />}>
          <AccountMenu compact={compact} />
        </Suspense>
      ) : (
        <AccountTrigger compact={compact} onClick={() => setActivated(true)} />
      )}
      <SavedViewsLibraryHost />
    </>
  );
}
