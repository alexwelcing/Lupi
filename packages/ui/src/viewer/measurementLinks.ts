import type { MolecularMeasurement } from '../measurements';
import { useStore } from '../store';

/** The viewer can mount before or after the gallery loader. Own only the
 * pending verification, ruler or warning produced by this specific link. */
export function watchMeasurementLinks() {
  let active: { href: string; ruler: MolecularMeasurement | null } | null = null;

  async function restore() {
    const href = window.location.href;
    const { searchParams } = new URL(href);
    if (active && href !== active.href) {
      const previous = active;
      active = null;
      if (useStore.getState().measurement === previous.ruler) {
        useStore.setState({
          measurement: null, measurementLinkError: false, measurementTarget: null, measurementTool: null,
        });
      }
    }
    const state = useStore.getState();
    if (active || !searchParams.has('measure') || !state.file || state.loading || state.measurement || state.frame !== 0) return;
    const matches = state.activeCardId
      ? searchParams.get('sim') === state.activeCardId
      : state.file.featuredOmolXyz && searchParams.get('load') === state.file.sourceUrl;
    if (!matches) return;

    const attempt = { href, ruler: null as MolecularMeasurement | null };
    active = attempt;
    // Only a matching link needs the record verifier. Recheck after
    // loading it so a superseded link never starts hashing a stale frame.
    const current = () => {
      const live = useStore.getState();
      return active === attempt && window.location.href === href && live.file === state.file
        && live.activeCardId === state.activeCardId && !live.loading && live.frame === 0
        && !live.measurement && !live.measurementTool && !live.playing;
    };
    const measurement = await import('../measurementRecord').then(({ measurementSource, readMeasurementLink }) => {
      if (!current()) return null;
      return readMeasurementLink(measurementSource(state.file, state.activeCardId), searchParams);
    }).catch(() => null);
    if (!current()) return;

    attempt.ruler = measurement;
    useStore.setState({
      activePanel: 'telemetry', measurement, measurementLinkError: !measurement,
      measurementTarget: null, measurementTool: null,
    });
  }

  const unsubscribe = useStore.subscribe((state, previous) => {
    if (state.file !== previous.file || state.loading !== previous.loading) {
      active = null;
      void restore();
    } else if (active && state.measurement !== previous.measurement && state.measurement !== active.ruler) {
      // Keep refresh working until the person clears, edits or starts their own ruler.
      if (active.href === window.location.href) {
        const url = new URL(active.href);
        url.searchParams.delete('measure');
        window.history.replaceState(window.history.state, '', url);
      }
      active = null;
    }
  });
  window.addEventListener('popstate', restore);
  void restore();
  return () => {
    active = null;
    window.removeEventListener('popstate', restore);
    unsubscribe();
  };
}
