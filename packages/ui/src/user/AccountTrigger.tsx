import type { CSSProperties, Ref } from 'react';

interface AccountTriggerProps {
  compact: boolean;
  expanded?: boolean;
  signedInColor?: string;
  loading?: boolean;
  onClick?: () => void;
  ref?: Ref<HTMLButtonElement>;
}

/** Keep the same phone footprint before, during and after the auth client loads. */
export function AccountTrigger({ compact, expanded = false, signedInColor, loading, onClick, ref }: AccountTriggerProps) {
  const style: CSSProperties = {
    position: 'relative',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    boxSizing: 'border-box',
    flexShrink: 0,
    gap: 7,
    width: compact ? 40 : undefined,
    minHeight: 40,
    padding: compact ? 0 : '0 12px',
    color: expanded ? '#142619' : '#edf3e6',
    background: expanded ? '#d5ef9c' : '#23352b',
    border: '1px solid #425849',
    borderRadius: 7,
    cursor: loading ? 'wait' : 'pointer',
    font: '500 13px/1.4 system-ui,sans-serif',
  };
  const label = compact ? (
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
      <circle cx="12" cy="7.5" r="4" />
      <path d="M4.5 20c0-3.5 3-5.5 7.5-5.5s7.5 2 7.5 5.5" />
    </svg>
  ) : 'Account';
  if (loading) return (
    <span role="status" aria-label="Loading account…" style={style}>
      {label}
    </span>
  );
  return (
    <button
      ref={ref}
      type="button"
      data-testid="lupi-agent-dock-button"
      aria-label="Account"
      title={compact ? 'Account' : undefined}
      aria-expanded={expanded}
      aria-controls={expanded ? 'lupi-account-panel' : undefined}
      aria-haspopup="dialog"
      style={style}
      onClick={onClick}
    >
      {signedInColor && <span aria-hidden="true" style={{
        position: compact ? 'absolute' : undefined, top: 4, right: 4,
        width: 7, height: 7, borderRadius: '50%',
        background: signedInColor, boxShadow: `0 0 10px ${signedInColor}`,
      }} />}
      {label}
    </button>
  );
}
