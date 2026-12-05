// A labelled on/off switch, styled like the Auto-print switch.
export function Toggle({ label, checked, onChange, disabled = false, hint }: { label: string; checked: boolean; onChange: (on: boolean) => void; disabled?: boolean; hint?: string }) {
  return (
    <label className="auto-switch toggle-row" title={hint}>
      <input type="checkbox" role="switch" aria-label={label} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="auto-switch-track" aria-hidden="true"><span /></span>
      <span>{label}</span>
    </label>
  );
}
