import type { ReactNode } from 'react';
import { IconExport, IconFlythrough, IconStudy, IconTelemetryTool, LupiGlyph } from '../icons';

export type ViewerCommand = 'visuals' | 'analyze' | 'science' | 'camera' | 'capture' | 'learn' | 'elements';

const COMMANDS: Array<{
  id: ViewerCommand;
  label: string;
  shortcut: string;
  icon: ReactNode;
  requiresScience?: boolean;
}> = [
  { id: 'learn', label: 'Learn', shortcut: '5', icon: <IconStudy /> },
  { id: 'visuals', label: 'Style', shortcut: '1', icon: <IconVisuals /> },
  { id: 'analyze', label: 'Data', shortcut: '2', icon: <IconTelemetryTool /> },
  {
    id: 'science',
    label: 'Path',
    shortcut: '6',
    icon: <IconScience />,
    requiresScience: true,
  },
  { id: 'camera', label: 'Camera', shortcut: '3', icon: <IconFlythrough /> },
  { id: 'capture', label: 'Export', shortcut: '4', icon: <IconExport /> },
  { id: 'elements', label: 'Switch', shortcut: '7', icon: <IconElements /> },
];

export function CommandButtons({ compact = false, hasScience = false, isActive, activate }: {
  compact?: boolean;
  hasScience?: boolean;
  isActive?: (id: ViewerCommand) => boolean;
  activate?: (id: ViewerCommand) => void;
}) {
  return (
    <nav className="lupine-command-deck" data-compact={compact} role="toolbar" aria-label="Viewer commands">
      {COMMANDS.filter(command => !command.requiresScience || hasScience).map(command => {
        const active = isActive?.(command.id) ?? false;
        return (
          <button
            key={command.id}
            type="button"
            className="lupine-command-slot"
            data-command={command.id}
            aria-label={`${command.label} command`}
            aria-keyshortcuts={command.shortcut}
            aria-pressed={active}
            aria-expanded={active}
            aria-controls={command.id === 'learn' ? 'viewer-study-panel' : 'viewer-command-panel'}
            title={`${command.label} [${command.shortcut}]`}
            onClick={() => activate?.(command.id)}
          >
            <span className="lupine-command-slot__key" aria-hidden="true">
              {command.shortcut}
            </span>
            <span className="lupine-command-slot__icon" aria-hidden="true">
              {command.icon}
            </span>
            <span className="lupine-command-slot__label">{command.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

function IconScience() {
  return (
    <LupiGlyph>
      <path d="M6.5 16.5 10 11l2.4 2.2L17.5 6.5" />
      <circle cx="6.5" cy="16.5" r="1.2" />
      <circle cx="10" cy="11" r="1.2" />
      <circle cx="12.4" cy="13.2" r="1.2" />
      <circle cx="17.5" cy="6.5" r="1.2" />
    </LupiGlyph>
  );
}

function IconVisuals() {
  return (
    <LupiGlyph>
      <circle cx="8" cy="12" r="2" />
      <circle cx="15.8" cy="8.2" r="1.7" />
      <circle cx="15.8" cy="16" r="1.7" />
      <path d="m9.8 11 4.3-2.1M9.8 13l4.3 2.1" />
    </LupiGlyph>
  );
}

function IconElements() {
  return (
    <LupiGlyph>
      <rect x="4.5" y="4.5" width="6.5" height="6.5" rx="1" />
      <rect x="13" y="4.5" width="6.5" height="6.5" rx="1" />
      <rect x="4.5" y="13" width="6.5" height="6.5" rx="1" />
      <rect x="13" y="13" width="6.5" height="6.5" rx="1" />
    </LupiGlyph>
  );
}
