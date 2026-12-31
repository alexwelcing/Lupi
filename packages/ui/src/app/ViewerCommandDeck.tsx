import { memo } from 'react';
import { useStore } from '../store';
import { CommandButtons, type ViewerCommand } from './CommandButtons';
import './commands.css';
import './commandSelection.css';
export type { ViewerCommand } from './CommandButtons';

function commandIsActive(
  command: ViewerCommand,
  activePanel: ReturnType<typeof useStore.getState>['activePanel'],
  studyLensOpen: boolean,
) {
  switch (command) {
    case 'visuals':
      return activePanel === 'studio';
    case 'analyze':
      return activePanel === 'telemetry';
    case 'science':
      return activePanel === 'science';
    case 'camera':
      return activePanel === 'flythrough';
    case 'capture':
      return activePanel === 'export';
    case 'learn':
      return studyLensOpen;
    case 'elements':
      return activePanel === 'elements';
  }
}

export function activateViewerCommand(command: ViewerCommand) {
  const state = useStore.getState();
  const alreadyActive = commandIsActive(command, state.activePanel, state.studyLensOpen);

  state.setViewMenuOpen(false);
  if (command === 'learn') {
    state.setActivePanel(null);
    state.setStudioDeck(null);
    state.setStudyLensOpen(!alreadyActive);
    return;
  }

  state.setStudyLensOpen(false);
  if (alreadyActive) {
    state.setActivePanel(null);
    return;
  }

  switch (command) {
    case 'visuals':
      state.setStudioDeck(state.studioDeck === 'scene' ? 'scene' : 'molecule');
      if (state.activePanel !== 'studio') state.setActivePanel('studio');
      break;
    case 'analyze':
      state.setStudioDeck(null);
      state.setActivePanel('telemetry');
      break;
    case 'science':
      state.setStudioDeck(null);
      state.setActivePanel('science');
      break;
    case 'camera':
      state.setStudioDeck(null);
      state.setActivePanel('flythrough');
      break;
    case 'capture':
      state.setStudioDeck(null);
      state.setActivePanel('export');
      break;
    case 'elements':
      state.setStudioDeck(null);
      state.setActivePanel('elements');
      break;
  }
}

/**
 * One stable, game-style command deck for every viewer size.
 *
 * The old shell split navigation between two desktop rails and a different
 * mobile tab bar. This deck owns the complete task hierarchy and guarantees
 * that only one large surface is active at a time.
 */
export const ViewerCommandDeck = memo(function ViewerCommandDeck({ compact }: { compact: boolean }) {
  const activePanel = useStore(s => s.activePanel);
  const studyLensOpen = useStore(s => s.studyLensOpen);
  const hasScience = useStore(s => Boolean(s.file?.science));

  return <CommandButtons compact={compact} hasScience={hasScience} activate={activateViewerCommand}
    isActive={id => commandIsActive(id, activePanel, studyLensOpen)} />;
});
