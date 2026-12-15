import { Icon } from "../components/Icon";
import { useApp } from "../state/AppState";
import { ROLES, SCENARIOS, THEMES } from "../types";

export function DisplayPanel() {
  const { theme, setTheme, scenario, setScenario, role, setRole } = useApp();
  return (
    <div className="pj-display">
      <fieldset>
        <legend>ערכת נושא</legend>
        <div className="pj-swatches">
          {THEMES.map((t) => (
            <button key={t.id} type="button" className="pj-swatch" data-theme-pick={t.id} aria-pressed={theme === t.id} onClick={() => setTheme(t.id)}>
              <span className="pj-swatch-dot" data-theme={t.id} aria-hidden="true" />
              <span>{t.label}</span>
              {theme === t.id && <Icon name="check" size={14} />}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>תרחיש נתונים</legend>
        <div className="pj-radios">
          {SCENARIOS.map((s) => (
            <label key={s.id} className="pj-radio">
              <input type="radio" name="pj-scenario" value={s.id} checked={scenario === s.id} onChange={() => setScenario(s.id)} />
              <span><strong>{s.label}</strong><small>{s.hint}</small></span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="pj-field">
        <span>תפקיד</span>
        <select value={role} disabled={scenario === "viewer"} onChange={(e) => setRole(ROLES.find((r) => r.id === e.target.value)?.id ?? "ADMIN")}>
          {ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
        </select>
      </label>
    </div>
  );
}
