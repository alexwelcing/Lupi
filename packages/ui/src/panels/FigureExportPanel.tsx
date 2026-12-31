/**
 * FigureExportPanel - focused export actions.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ELEMENT_DATA, hasCompleteElementMapping, resolveAtomicNumber } from '@atlas/core';
import { IconClose } from '../icons';
import { createKeyframe, type FlythroughSequence } from '../flythrough';
import { distanceWarning } from '../bonds/distanceCoverage';
import { useStore } from '../store';
import { getCameraRig } from '../camera/rigApi';
import { hasClipEncoder } from '../replay/clipEncoder';
import { buildMoleculeStudyFacts, renderStudySheetHtml, studySheetFileName } from '../studyFacts';

type ExportStatus =
  | { kind: 'idle'; label: string }
  | { kind: 'working'; label: string; video?: AbortController }
  | { kind: 'success'; label: string }
  | { kind: 'error'; label: string };

/** Live phase feed for long 3D exports (bonds → geometry → encode),
 *  rendered inline on the GLB/USDZ buttons while the export runs. */
type Export3DProgress = {
  target: 'glb' | 'usdz';
  phase: string;
  done: number;
  total: number;
};

function format3DProgress(p: Export3DProgress) {
  if (p.total > 0) {
    return `${p.phase} ${Math.min(100, Math.round((p.done / p.total) * 100))}%`;
  }
  return `${p.phase}…`;
}

const IMAGE_EXPORTS = [
  {
    id: 'png',
    label: 'PNG',
    meta: '2160 x 2160',
    width: 2160,
    height: 2160,
    format: 'png' as const,
    baseName: 'Lupi-png',
  },
  {
    id: 'jpg',
    label: 'JPG',
    meta: '1920 x 1080',
    width: 1920,
    height: 1080,
    format: 'jpeg' as const,
    baseName: 'Lupi-jpg',
  },
];

const VIDEO_EXPORT = {
  width: 1920,
  height: 1080,
  durationSeconds: 5,
  meta: '1080p / 5s',
};

const IconDownload = () => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M12 4v10" />
    <path d="m7 10 5 5 5-5" />
    <path d="M5 20h14" />
  </svg>
);

const IconStudySheet = () => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M7 4h7l3 3v13H7z" />
    <path d="M14 4v4h4" />
    <path d="M9 11h6" />
    <path d="M9 14h6" />
    <path d="M9 17h3" />
  </svg>
);

const IconCube = () => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z" />
    <path d="M12 12 4 7.5" />
    <path d="m12 12 8-4.5" />
    <path d="M12 12v9" />
  </svg>
);

const IconVideo = () => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <rect x="3" y="5" width="14" height="14" rx="2" />
    <path d="m17 9 4-2.5v11L17 15" />
  </svg>
);

function useCompactExportPanel() {
  const [compact, setCompact] = useState(false);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 768px)');
    const update = () => setCompact(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  return compact;
}

function createAutoFlythrough(
  file: ReturnType<typeof useStore.getState>['file'],
  cameraPosition: [number, number, number],
  cameraTarget: [number, number, number],
): FlythroughSequence {
  if (!file) {
    return {
      loop: false,
      keyframes: [
        createKeyframe(cameraPosition, cameraTarget, null, 'Start'),
        createKeyframe(
          [
            cameraTarget[0] - (cameraPosition[2] - cameraTarget[2]),
            cameraPosition[1],
            cameraTarget[2] + (cameraPosition[0] - cameraTarget[0]),
          ],
          cameraTarget,
          null,
          'End',
        ),
      ],
    };
  }

  const { min, max } = file.trajectory.globalBounds;
  const center: [number, number, number] = [
    (min[0] + max[0]) / 2,
    (min[1] + max[1]) / 2,
    (min[2] + max[2]) / 2,
  ];
  const span = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2], 1);
  const currentRadius = Math.hypot(
    cameraPosition[0] - center[0],
    cameraPosition[1] - center[1],
    cameraPosition[2] - center[2],
  );
  const radius = Math.max(currentRadius, span * 2.2);
  const lift = Math.max((max[1] - min[1]) * 0.35, span * 0.22);
  const startAngle = Math.atan2(cameraPosition[2] - center[2], cameraPosition[0] - center[0]);
  const makePosition = (turns: number, yOffset: number, scale = 1): [number, number, number] => {
    const angle = startAngle + turns * Math.PI * 2;
    return [
      center[0] + Math.cos(angle) * radius * scale,
      center[1] + yOffset,
      center[2] + Math.sin(angle) * radius * scale,
    ];
  };

  const keyframes = [
    createKeyframe(cameraPosition, center, null, 'Opening View'),
    createKeyframe(makePosition(0.24, lift, 0.92), center, null, 'Side Glide'),
    createKeyframe(makePosition(0.52, -lift * 0.28, 0.78), center, null, 'Close Pass'),
    createKeyframe(makePosition(0.82, lift * 0.18, 1.02), center, null, 'Final Orbit'),
  ];

  keyframes.forEach((kf, index) => {
    kf.transitionDuration = index === 0 ? 2.2 : 1.8;
    kf.holdDuration = index === 0 ? 0.35 : 0.15;
    kf.easing = 'ease-in-out';
  });

  return { loop: false, keyframes };
}

export function FigureExportPanel({
  showCloseButton = true,
  embedded = false,
}: {
  showCloseButton?: boolean;
  embedded?: boolean;
}) {
  const setActivePanel = useStore(s => s.setActivePanel);
  const file = useStore(s => s.file);
  const frame = useStore(s => s.frame);
  const triggerExport = useStore(s => s.triggerExport);
  const setShowScaleBar = useStore(s => s.setShowScaleBar);
  const selectedAtoms = useStore(s => s.selectedAtoms);
  const measurement = useStore(s => s.measurement);
  const lastBondCount = useStore(s => s.lastBondCount);
  const lastBondDetail = useStore(s => s.lastBondDetail);
  const showBonds = useStore(s => s.showBonds);
  const warning = showBonds ? distanceWarning(lastBondDetail?.coverage) : null;
  const recording = useStore(s => s.exportRequest.type === 'video' ? s.exportRequest : null);
  const videoProgress = useRef<HTMLProgressElement>(null);
  const [lastStatus, setStatus] = useState<ExportStatus>({
    kind: 'idle',
    label: 'Ready',
  });
  const status = lastStatus.kind === 'working' && lastStatus.video && lastStatus.video.signal !== recording?.signal
    ? { kind: 'idle' as const, label: 'Ready' } : lastStatus;
  const video = status.kind === 'working' ? status.video : undefined;
  const [progress3d, setProgress3d] = useState<Export3DProgress | null>(null);
  const [printWidth, setPrintWidth] = useState('2160');
  const [printHeight, setPrintHeight] = useState('2160');
  const validPrintSize = [printWidth, printHeight].every(value => /^\d+$/.test(value) && Number(value) >= 64 && Number(value) <= 4096);
  const hasVideoExport = hasClipEncoder() || typeof globalThis.MediaRecorder !== 'undefined';
  const compact = useCompactExportPanel();
  const usdzNote = useId();

  useEffect(() => {
    if (status.kind !== 'success') return;
    const timer = window.setTimeout(() => setStatus({ kind: 'idle', label: 'Ready' }), 2400);
    return () => window.clearTimeout(timer);
  }, [status.kind, status.label]);

  const currentFrame = file?.trajectory.frames[frame] ?? null;

  const systemInfo = useMemo(() => {
    if (!file || !currentFrame) return null;
    const counts = new Map<number, number>();
    const hasElementIdentity = hasCompleteElementMapping(currentFrame);
    if (hasElementIdentity) {
      for (let i = 0; i < currentFrame.natoms; i++) {
        const atomicNumber = resolveAtomicNumber(currentFrame, currentFrame.types[i])!;
        counts.set(atomicNumber, (counts.get(atomicNumber) ?? 0) + 1);
      }
    }
    const formula = Array.from(counts.entries())
      .sort(([a], [b]) => sortFormulaTypes(a, b))
      .map(([atomicNumber, count]) => `${ELEMENT_DATA[atomicNumber].symbol}${count > 1 ? count : ''}`)
      .join('');

    return {
      formula,
      natoms: currentFrame.natoms,
      totalFrames: file.trajectory.totalFrames,
    };
  }, [currentFrame, file]);

  const runImageExport = useCallback(
    (preset: (typeof IMAGE_EXPORTS)[number]) => {
      if (!file) return;
      setShowScaleBar(true);
      setStatus({ kind: 'working', label: `Rendering ${preset.label}` });
      triggerExport({
        type: 'image',
        resolution: { width: preset.width, height: preset.height },
        format: preset.format,
        transparent: false,
        baseName: `${preset.baseName}-${safeName(file.name)}`,
        onComplete: (success, blob, filename, failure) => {
          if (success && blob && filename) {
            handoffDownload(blob, filename, preset.label, setStatus);
          } else {
            setStatus({ kind: 'error', label: failure?.message ?? `${preset.label} failed` });
          }
        },
      });
    },
    [file, setShowScaleBar, triggerExport],
  );

  // Use the same byte-validated, source-addressed capture as the agent
  // export, without auto-fitting or boosting the artist's chosen scale.
  const runTransparentExport = useCallback(async () => {
    if (!file || !validPrintSize) return;
    setStatus({ kind: 'working', label: 'Rendering transparent PNG' });
    try {
      const { handleExportAsset } = await import('../mcp/tools');
      const result = await handleExportAsset({
        id: 'transparent-png-ui',
        tool: 'lupi.export_asset',
        arguments: {
          format: 'png', transparent: true,
          width: Number(printWidth), height: Number(printHeight),
          fitCamera: false, atomScale: useStore.getState().atomScale,
          baseName: `Lupi-transparent-${safeName(file.name)}`,
          timeoutMs: 120_000,
        },
      });
      const asset = result.asset as { dataBase64?: string; filename?: string } | undefined;
      if (!asset?.dataBase64 || !asset.filename) throw new Error('Transparent export produced no PNG.');
      const binary = atob(asset.dataBase64);
      const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
      handoffDownload(new Blob([bytes], { type: 'image/png' }), asset.filename, 'transparent PNG', setStatus);
    } catch (error) {
      setStatus({ kind: 'error', label: error instanceof Error ? error.message : 'Transparent PNG failed' });
    }
  }, [file, printWidth, printHeight, validPrintSize]);

  const runStudySheetExport = useCallback(() => {
    if (!file || !currentFrame) return;
    useStore.setState({ playing: false });
    const facts = buildMoleculeStudyFacts({
      file,
      frameIndex: frame,
      selectedAtoms,
      lastBondCount,
      lastBondDetail,
      showBonds,
      measurement,
      shareUrl: typeof window === 'undefined' ? undefined : window.location.href,
    });
    if (!facts) {
      setStatus({ kind: 'error', label: 'Study sheet failed' });
      return;
    }
    const filename = studySheetFileName(facts);
    setStatus({ kind: 'working', label: 'Rendering study view' });
    const openFallbackSheet = () => {
      openStudySheetWindow(renderStudySheetHtml(facts), filename, setStatus);
    };

    triggerExport({
      type: 'image',
      resolution: { width: 1280, height: 720 },
      format: 'png',
      transparent: false,
      baseName: `Lupi-study-view-${safeName(file.name)}`,
      onComplete: async (success, blob) => {
        if (!success || !blob) {
          openFallbackSheet();
          return;
        }
        try {
          const visualSnapshotDataUrl = await blobToDataUrl(blob);
          const html = renderStudySheetHtml(facts, {
            visualSnapshotDataUrl,
            visualCaption:
              'Rendered from the active Lupi camera, atom colors, material style, optional visual bond guides, and background at export time. Bond guides are not source topology unless the data provenance section says source bonds exist.',
          });
          openStudySheetWindow(html, filename, setStatus);
        } catch {
          openFallbackSheet();
        }
      },
    });
  }, [currentFrame, file, frame, lastBondCount, lastBondDetail, measurement, selectedAtoms, showBonds, triggerExport]);

  const runUsdExport = useCallback(() => {
    if (!file) return;
    setStatus({ kind: 'working', label: 'Building USDZ' });
    setProgress3d({ target: 'usdz', phase: 'preparing', done: 0, total: 0 });
    triggerExport({
      type: 'usdz',
      format: 'usdz',
      baseName: `Lupi-usdz-${safeName(file.name)}`,
      onProgress: (phase, done, total) => setProgress3d({ target: 'usdz', phase, done, total }),
      onComplete: (success, blob, filename, failure) => {
        setProgress3d(null);
        if (success && blob && filename) {
          handoffDownload(blob, filename, 'USDZ', setStatus);
        } else {
          setStatus({ kind: 'error', label: failure?.message ?? 'USDZ failed' });
        }
      },
    });
  }, [file, triggerExport]);

  const runGlbExport = useCallback(() => {
    if (!file) return;
    setStatus({ kind: 'working', label: 'Building GLB' });
    setProgress3d({ target: 'glb', phase: 'preparing', done: 0, total: 0 });
    triggerExport({
      type: 'glb',
      format: 'glb',
      baseName: `Lupi-glb-${safeName(file.name)}`,
      onProgress: (phase, done, total) => setProgress3d({ target: 'glb', phase, done, total }),
      onComplete: (success, blob, filename, failure) => {
        setProgress3d(null);
        if (success && blob && filename) {
          handoffDownload(blob, filename, 'GLB', setStatus);
        } else if (success) {
          setStatus({ kind: 'success', label: 'Exported GLB' });
        } else {
          setStatus({ kind: 'error', label: failure?.message ?? 'GLB failed' });
        }
      },
    });
  }, [file, triggerExport]);

  const runVideoExport = useCallback(
    (motion: 'rotate' | 'flythrough') => {
      if (!file || !hasVideoExport) return;
      // The rig writes the store camera at rest: mid-coast it still holds the pose before the flick.
      getCameraRig()?.settleNow();
      const { cameraPosition, cameraTarget } = useStore.getState();
      const label = motion === 'rotate' ? 'rotation' : 'auto flythrough';
      const controller = new AbortController();
      const { signal } = controller;
      const isCurrent = () => !signal.aborted && useStore.getState().exportRequest.signal === signal;
      setStatus({ kind: 'working', label: `Rendering ${label}`, video: controller });
      triggerExport({
        type: 'video',
        frameAccurate: true,
        signal,
        onRecordProgress: fraction => {
          // Avoid rerendering the whole panel for each encoded frame.
          if (videoProgress.current && isCurrent()) videoProgress.current.value = fraction;
        },
        resolution: { width: VIDEO_EXPORT.width, height: VIDEO_EXPORT.height },
        format: 'mp4',
        orbit: motion === 'rotate',
        cinematic: false,
        flythrough:
          motion === 'flythrough' ? createAutoFlythrough(file, cameraPosition, cameraTarget) : undefined,
        durationSeconds: VIDEO_EXPORT.durationSeconds,
        baseName: `Lupi-${motion === 'rotate' ? 'rotate' : 'auto-flythrough'}-${safeName(file.name)}`,
        onComplete: (success, blob, filename, failure) => {
          if (!isCurrent()) return;
          if (failure?.code === 'aborted') {
            setStatus({ kind: 'idle', label: 'Ready' });
            return;
          }
          if (success && blob && filename) {
            const format = blob.type.startsWith('video/webm') || /\.webm$/i.test(filename) ? 'WebM' : 'MP4';
            handoffDownload(blob, filename, `${format} ${label}`, setStatus);
          } else {
            setStatus({
              kind: success ? 'success' : 'error',
              label: success ? `Recorded ${label}` : failure?.message ?? `${label} failed`,
            });
          }
        },
      });
    },
    [file, hasVideoExport, triggerExport],
  );

  const busy = status.kind === 'working' || !!recording;
  const videoMeta = hasVideoExport ? VIDEO_EXPORT.meta : 'Not supported here';

  return (
    <div
      data-testid="simple-export-panel"
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
        boxSizing: 'border-box',
        overflowY: 'auto',
        background: '#080b10',
        color: '#e5edf7',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          padding: embedded ? '8px 10px' : compact ? '8px 10px 7px' : '14px 16px 12px',
          borderBottom: '1px solid rgba(148, 163, 184, 0.16)',
          flexShrink: 0,
        }}
      >
        <div style={{ minWidth: 0 }}>
          {!embedded && (
            <div
              style={{
                fontSize: compact ? 10 : 11,
                fontWeight: 800,
                letterSpacing: 0,
                color: '#7dd3fc',
                textTransform: 'uppercase',
              }}
            >
              Export
            </div>
          )}
          {systemInfo && (
            <div
              style={{
                marginTop: embedded ? 0 : 4,
                color: 'rgba(203, 213, 225, 0.68)',
                fontSize: compact ? 10 : 11,
                fontFamily: 'var(--font-mono), ui-monospace, monospace',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                maxWidth: compact ? 'calc(100vw - 76px)' : 290,
              }}
            >
              {compact
                ? `${systemInfo.formula ? `${systemInfo.formula} / ` : ''}${systemInfo.natoms.toLocaleString()} atoms / frame ${frame + 1}`
                : `${systemInfo.formula || file?.name} / ${systemInfo.natoms.toLocaleString()} atoms / frame ${frame + 1}`}
            </div>
          )}
        </div>
        {showCloseButton && (
          <button
            type="button"
            aria-label="Close export"
            onClick={() => setActivePanel(null)}
            style={{
              display: 'grid',
              placeItems: 'center',
              width: compact ? 26 : 28,
              height: compact ? 26 : 28,
              color: 'rgba(226, 232, 240, 0.76)',
              background: 'rgba(255,255,255,0.04)',
              border: '1px solid rgba(148, 163, 184, 0.18)',
              borderRadius: 8,
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            <IconClose />
          </button>
        )}
      </div>

      {warning && (
        <div
          role="alert"
          data-testid="export-bond-warning"
          style={{ position: 'sticky', top: 0, zIndex: 1, padding: '10px 12px', background: '#302718',
            color: '#ffe6bc', fontSize: 13, lineHeight: 1.45, flexShrink: 0 }}
        >
          {warning} Images, models and video require complete links.
          <button type="button" disabled={busy} onClick={() => useStore.getState().toggleBonds()}
            style={{ display: 'block', marginTop: 6, minHeight: 44, padding: '0 12px', background: '#fff0d5',
              color: '#231c10', fontWeight: 650, borderRadius: 8, border: 0, cursor: 'pointer' }}>
            Hide links to export
          </button>
        </div>
      )}

      <div
        style={{
          display: 'grid',
          gap: compact ? 10 : 14,
          padding: compact ? 8 : 12,
        }}
      >
        <ExportSection label="Image" compact={compact}>
          {IMAGE_EXPORTS.map(preset => (
            <ExportAction
              key={preset.id}
              testId={`export-${preset.id}`}
              icon={<IconDownload />}
              label={preset.label}
              meta={preset.meta}
              disabled={!file || busy || !!warning}
              onClick={() => runImageExport(preset)}
              compact={compact}
            />
          ))}
          <details>
            <summary style={{ minHeight: 44, padding: '10px 0', cursor: 'pointer' }}>Transparent PNG · custom size</summary>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <label style={{ minWidth: 0, fontSize: 12 }}>Width (px)
                <input aria-label="Transparent PNG width" type="number" min={64} max={4096} step={1}
                  value={printWidth} onChange={event => setPrintWidth(event.target.value)}
                  style={{ width: '100%', boxSizing: 'border-box', minHeight: 44 }} />
              </label>
              <label style={{ minWidth: 0, fontSize: 12 }}>Height (px)
                <input aria-label="Transparent PNG height" type="number" min={64} max={4096} step={1}
                  value={printHeight} onChange={event => setPrintHeight(event.target.value)}
                  style={{ width: '100%', boxSizing: 'border-box', minHeight: 44 }} />
              </label>
            </div>
            <p style={{ fontSize: 12, lineHeight: 1.45 }}>
              Exact pixels (64–4096 per side), not print DPI. Turn off Contact shadows in Style for clean artwork.
              Visible links require a supported small single-frame graph. Inferred links remain visual guides, not verified bond orders.
            </p>
            <ExportAction testId="export-transparent-png" icon={<IconDownload />}
              label="Export transparent PNG" meta={validPrintSize ? `${printWidth} × ${printHeight}` : 'Enter a valid size'}
              disabled={!file || busy || !validPrintSize || !!warning}
              onClick={() => { void runTransparentExport(); }} compact={compact} />
          </details>
          <ExportAction
            testId="export-study-sheet"
            icon={<IconStudySheet />}
            label="Study sheet"
            meta="print / PDF"
            disabled={!file || !currentFrame || busy}
            onClick={runStudySheetExport}
            compact={compact}
          />
        </ExportSection>

        <details>
          <summary style={{ minHeight: 44, padding: 12, cursor: 'pointer' }}>3D models and video</summary>
          <p id={usdzNote} style={{ fontSize: 13, lineHeight: 1.45, color: '#c6d8cc', margin: '0 0 10px' }}>
            USDZ omits the metadata that identifies inferred links. Choose GLB to keep those labels.
          </p>
          <ExportSection label="3D model" compact={compact}>
            <ExportAction
              testId="export-glb"
              icon={<IconCube />}
              label="GLB"
              meta={
                progress3d?.target === 'glb'
                  ? format3DProgress(progress3d)
                  : systemInfo
                    ? `${systemInfo.natoms.toLocaleString()} atoms`
                    : 'glTF 3D model'
              }
              disabled={!file || busy || !!warning}
              onClick={runGlbExport}
              compact={compact}
            />
            <ExportAction
              testId="export-usdz"
              describedBy={usdzNote}
              icon={<IconCube />}
              label="USDZ"
              meta={
                progress3d?.target === 'usdz'
                  ? format3DProgress(progress3d)
                  : systemInfo
                    ? `${systemInfo.natoms.toLocaleString()} atoms`
                    : 'AR model'
              }
              disabled={!file || busy || !!warning}
              onClick={runUsdExport}
              compact={compact}
            />
          </ExportSection>

          <ExportSection label="Video" compact={compact}>
            <ExportAction
              testId="export-mp4-rotate"
              icon={<IconVideo />}
              label="MP4 rotate"
              meta={hasVideoExport ? '360° orbit · 5s' : videoMeta}
              disabled={!file || busy || !!warning || !hasVideoExport}
              onClick={() => runVideoExport('rotate')}
              compact={compact}
            />
            <ExportAction
              testId="export-mp4-auto-flythrough"
              icon={<IconVideo />}
              label="Auto flythrough"
              meta={hasVideoExport ? 'auto camera path · 5s' : videoMeta}
              disabled={!file || busy || !!warning || !hasVideoExport}
              onClick={() => runVideoExport('flythrough')}
              compact={compact}
            />
          </ExportSection>
        </details>
        <p style={{ fontSize: 12, color: '#afc0b4', margin: 0 }}>
          To share an interactive view, use Save in the top bar.
        </p>
      </div>

      <div
        data-testid="export-status"
        hidden={!!warning && status.kind === 'idle'}
        role={status.kind === 'error' ? 'alert' : 'status'}
        style={{
          position: status.kind === 'error' || video ? 'sticky' : 'static', bottom: 0, zIndex: 1, flexShrink: 0,
          display: video ? 'flex' : undefined, alignItems: 'center', gap: 10,
          margin: compact ? '0 8px 8px' : '0 12px 12px',
          padding: compact ? '7px 8px' : '9px 10px',
          border: `1px solid ${statusColor(status.kind, 0.36)}`,
          borderRadius: 8,
          color: statusColor(status.kind, 1),
          background: status.kind === 'error' ? '#301c22' : '#101622',
          fontSize: compact ? 10 : 11,
          fontWeight: 650,
          letterSpacing: 0,
        }}
      >
        {status.label}
        {video && (
          <>
            <progress ref={videoProgress} aria-label="Video export progress"
              style={{ flex: 1, minWidth: 0, accentColor: '#7dd3fc' }} />
            <button type="button" onClick={() => {
              video.abort();
              setStatus({ kind: 'idle', label: 'Ready' });
            }} style={{ minHeight: 44, padding: '0 12px', color: '#eaf7ff', background: '#223047',
              border: 0, borderRadius: 8, fontSize: 13, cursor: 'pointer' }}>
              Cancel
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function ExportSection({
  label,
  compact,
  children,
}: {
  label: string;
  compact?: boolean;
  children: ReactNode;
}) {
  return (
    <section style={{ display: 'grid', gap: compact ? 5 : 6 }}>
      <div
        style={{
          color: 'rgba(203, 213, 225, 0.6)',
          fontSize: compact ? 9 : 10,
          fontWeight: 800,
          letterSpacing: 0.4,
          textTransform: 'uppercase',
        }}
      >
        {label}
      </div>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: compact ? 'repeat(2, minmax(0, 1fr))' : '1fr',
          gap: compact ? 6 : 8,
        }}
      >
        {children}
      </div>
    </section>
  );
}

function ExportAction({
  icon,
  label,
  meta,
  disabled,
  onClick,
  testId,
  describedBy,
  compact,
}: {
  icon: ReactNode;
  label: string;
  meta: string;
  disabled?: boolean;
  onClick: () => void;
  testId: string;
  describedBy?: string;
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={onClick}
      style={{
        width: '100%',
        minHeight: compact ? 44 : 54,
        display: 'grid',
        gridTemplateColumns: compact ? '24px minmax(0, 1fr)' : '34px minmax(0, 1fr) auto',
        alignItems: 'center',
        gap: compact ? 7 : 10,
        padding: compact ? '7px 8px' : '9px 10px',
        color: disabled ? 'rgba(148, 163, 184, 0.46)' : '#eaf7ff',
        background: disabled ? 'rgba(15, 23, 42, 0.34)' : 'rgba(15, 23, 42, 0.72)',
        border: '1px solid rgba(125, 211, 252, 0.18)',
        borderRadius: 8,
        cursor: disabled ? 'not-allowed' : 'pointer',
        textAlign: 'left',
      }}
    >
      <span
        style={{
          display: 'grid',
          placeItems: 'center',
          width: compact ? 24 : 34,
          height: compact ? 24 : 34,
          color: disabled ? 'rgba(148, 163, 184, 0.42)' : '#7dd3fc',
          background: 'rgba(125, 211, 252, 0.08)',
          border: '1px solid rgba(125, 211, 252, 0.16)',
          borderRadius: compact ? 6 : 8,
        }}
      >
        {icon}
      </span>
      <span style={{ minWidth: 0 }}>
        <span
          style={{
            display: 'block',
            fontSize: compact ? 11 : 13,
            fontWeight: 760,
            lineHeight: 1.12,
            whiteSpace: compact ? 'normal' : 'nowrap',
            overflowWrap: 'anywhere',
          }}
        >
          {label}
        </span>
        <span
          style={{
            display: 'block',
            marginTop: compact ? 1 : 2,
            color: 'rgba(203, 213, 225, 0.58)',
            fontSize: compact ? 9 : 10,
            fontFamily: 'var(--font-mono), ui-monospace, monospace',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {meta}
        </span>
      </span>
      {!compact && (
        <span
          style={{
            color: 'rgba(125, 211, 252, 0.64)',
            fontSize: 14,
            lineHeight: 1,
          }}
        >
          &gt;
        </span>
      )}
    </button>
  );
}

function statusColor(kind: ExportStatus['kind'], alpha: number) {
  if (kind === 'success') return `rgba(52, 211, 153, ${alpha})`;
  if (kind === 'error') return `rgba(248, 113, 113, ${alpha})`;
  if (kind === 'working') return `rgba(125, 211, 252, ${alpha})`;
  return `rgba(148, 163, 184, ${alpha})`;
}

function handoffDownload(
  blob: Blob,
  filename: string,
  label: string,
  setStatus: (status: ExportStatus) => void,
) {
  setStatus({ kind: 'working', label: `Downloading ${label}` });
  window.setTimeout(() => {
    downloadBlob(blob, filename);
    window.requestAnimationFrame(() => {
      setStatus({ kind: 'success', label: `Downloaded ${label}` });
    });
  }, 80);
}

function openStudySheetWindow(html: string, filename: string, setStatus: (status: ExportStatus) => void) {
  setStatus({ kind: 'working', label: 'Opening study sheet' });
  const sheetWindow = window.open('', '_blank', 'width=920,height=1100');
  if (!sheetWindow) {
    handoffDownload(
      new Blob([html], { type: 'text/html;charset=utf-8' }),
      filename,
      'Study sheet',
      setStatus,
    );
    return;
  }

  sheetWindow.document.open();
  sheetWindow.document.write(html);
  sheetWindow.document.close();
  sheetWindow.focus();
  window.setTimeout(() => {
    try {
      sheetWindow.print();
      setStatus({ kind: 'success', label: 'Opened study sheet' });
    } catch {
      handoffDownload(
        new Blob([html], { type: 'text/html;charset=utf-8' }),
        filename,
        'Study sheet',
        setStatus,
      );
    }
  }, 250);
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read image blob'));
    reader.readAsDataURL(blob);
  });
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = filename;
  link.href = url;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function sortFormulaTypes(a: number, b: number) {
  if (a === 6 && b !== 6) return -1;
  if (b === 6 && a !== 6) return 1;
  if (a === 1 && b !== 6) return -1;
  if (b === 1 && a !== 6) return 1;
  return a - b;
}

function safeName(value: string) {
  return (
    value
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-z0-9_-]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 72) || 'Lupi'
  );
}
