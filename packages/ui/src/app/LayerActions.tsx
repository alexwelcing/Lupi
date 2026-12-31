/** Shared by the static opening controls and the live header. */
export function LayerActions({ fieldsOpen = false, toggleFields, inspect }: {
  fieldsOpen?: boolean;
  toggleFields?: () => void;
  inspect?: () => void;
}) {
  return (
    <div className="viewer-layers">
      <button className="viewer-action" type="button" data-command="fields" onClick={toggleFields} title="Density and potential"
        aria-pressed={fieldsOpen} aria-controls={fieldsOpen ? 'viewer-fields' : undefined} aria-label="Fields">
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round">
          <path d="m2 8 10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5" />
        </svg>
        <span>Fields</span>
      </button>
      <button className="viewer-action" type="button" data-command="subatomic" onClick={inspect} title="Subatomic view"
        aria-haspopup="dialog" aria-label="Subatomic view">
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
          <circle cx="12" cy="12" r="9.5" strokeDasharray="1.8 2" />
          <circle cx="9" cy="10" r="2.4" fill="currentColor" />
          <circle cx="15.3" cy="11" r="2.6" />
          <circle cx="11" cy="16" r="2.2" />
        </svg>
        <span>Subatomic</span>
      </button>
    </div>
  );
}
