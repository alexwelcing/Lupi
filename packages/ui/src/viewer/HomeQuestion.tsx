import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Vector3, type Group } from 'three';
import type { Frame } from '@atlas/core/types';
import { IconClose } from '../icons';
import { nomenclatureForGalleryId } from '../galleryNomenclature';
import { useStore, type LoadedFile } from '../store';
import { usePlayStore } from '../play/playStore';
import { useViewOccluder } from '../camera/useViewOccluder';
import { getCameraRig, withCameraGlide } from '../camera/rigApi';
import { resolveMolecularMeasurement } from '../measurements';
import { SelectionMarkers } from '../SelectionMarkers';
import { MeasurementLayer } from '../MeasurementLayer';
import { HOME_QUESTIONS, takeHomeGuide } from './homeGuide';
import { registerGuideHighlights } from './guideCapture';
import { guideTargets, type GuideTargets } from './guideTargets';
import './home-question.css';

const cues = {
  water: ['Turn the molecule. Watch the two hydrogen atoms on either side of the oxygen.', 'Show the angle'],
  caffeine: ['Tap an atom to check its symbol. Count the N atoms in the two connected rings.', 'Show nitrogen'],
  alanine_dipeptide: ['This is capped L-alanine. Look for a carbon bonded to both oxygen and nitrogen.', 'Show both bonds'],
};

interface Guide extends GuideTargets {
  frame: Frame;
  revealed: boolean;
}

/** Keep this temporary overlay separate from saved selections and measurements. */
export function useHomeGuide(file: LoadedFile | null, hidden: boolean) {
  const [guide, setGuide] = useState<Guide | null>(null);
  const frame = file?.trajectory.frames[0];
  const trayOpen = usePlayStore(s => !!guide && guide.frame === frame && s.trayOpen);
  useEffect(() => {
    if (!frame) return;
    const id = takeHomeGuide(useStore.getState().activeCardId);
    if (!id) return;
    const targets = guideTargets(id, frame);
    if (targets) setGuide({ ...targets, frame, revealed: false });
  }, [frame]);
  if (!guide || guide.frame !== frame || hidden || trayOpen) return null;
  return {
    ...guide,
    dismiss: () => setGuide(null),
    toggle() {
      if (!guide.revealed) faceGuide(guide);
      setGuide({ ...guide, revealed: !guide.revealed });
    },
  };
}

// Show the water plane head on. The other two gallery files already present
// their rings or carbonyls clearly from the front.
function faceGuide(guide: Guide) {
  if (guide.id !== 'water') {
    withCameraGlide(() => useStore.getState().setCameraPreset('front'));
    return;
  }
  const rig = getCameraRig();
  const angle = resolveMolecularMeasurement(guide.frame, 0, guide.paths[0]);
  if (!rig || angle?.status !== 'ready') return;
  const [a, o, b] = angle.atoms.map(atom => new Vector3(...atom.position));
  const normal = a.sub(o).cross(b.sub(o)).normalize();
  const { position, target } = rig.pose();
  const center = new Vector3(...target);
  const distance = center.distanceTo(new Vector3(...position));
  rig.glideTo({ target, position: center.addScaledVector(normal, distance).toArray() });
}

export function HomeQuestion({ guide, mobile }: {
  guide: NonNullable<ReturnType<typeof useHomeGuide>>;
  mobile: boolean;
}) {
  const { id, answer, revealed, toggle, dismiss } = guide;
  const [hint, action] = cues[id];
  const measuring = useStore(s => Boolean(s.measurement));
  const measure = () => {
    const state = useStore.getState();
    if (state.measurement || state.frame !== 0 || state.file?.trajectory.frames[0] !== guide.frame) return;
    useStore.setState({
      measurement: guide.paths[0], measurementTool: null, measurementTarget: null,
      measurementLinkError: false, playing: false, activePanel: 'telemetry',
    });
    dismiss();
  };
  const source = nomenclatureForGalleryId(id);
  const { ref } = useViewOccluder('home-question', mobile);
  return (
    <aside className="home-question" ref={ref} aria-labelledby="home-question-title" data-guide={id}>
      <button className="home-question__dismiss" type="button" aria-label="Dismiss question" onClick={dismiss}>
        <IconClose size={18} />
      </button>
      <h2 id="home-question-title">{HOME_QUESTIONS[id]}</h2>
      <p aria-live="polite">{revealed ? answer : hint}</p>
      <div>
        <button type="button" className="home-question__action" onClick={toggle}>
          {revealed ? 'Try again' : action}
        </button>
        {revealed && guide.paths.length === 1 && !measuring && (
          <button type="button" className="home-question__measure" onClick={measure}>Measure in Data</button>
        )}
        {source?.sourceUrl && (
          <a href={source.sourceUrl} target="_blank" rel="noopener noreferrer">
            PubChem {source.pubchemCid}
          </a>
        )}
      </div>
    </aside>
  );
}

export function GuideHighlights({ guide }: { guide: Guide }) {
  const atomScale = useStore(s => s.atomScale);
  const atomTypeScales = useStore(s => s.atomTypeScales);
  const hidden = useStore(s => s.hiddenAtomTypes);
  const group = useRef<Group>(null);
  useLayoutEffect(() => registerGuideHighlights(group.current!), []);
  return (
    <group ref={group}>
      {guide.atoms.length > 0 && (
        <SelectionMarkers
          frame={guide.frame}
          selectedAtoms={guide.atoms.filter(i => !hidden.has(guide.frame.types[i]))}
          hoveredAtom={null}
          atomScale={atomScale}
          atomTypeScales={atomTypeScales}
        />
      )}
      {guide.paths.map((path, index) => (
        <MeasurementLayer key={index} frame={guide.frame} frameIndex={0} measurement={path} hiddenAtomTypes={hidden} highlightOnly />
      ))}
    </group>
  );
}
