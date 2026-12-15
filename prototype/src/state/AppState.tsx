import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { monthKey, parseMonthKey, TODAY } from "../lib/format";
import { setActorRole } from "./mockServer";
import { ROLES, SCENARIOS, THEMES, type Month, type Role, type Scenario, type ThemeId } from "../types";

const KEYS = { theme: "pj_theme", scenario: "pj_scenario", role: "pj_role", month: "pj_month", privacy: "mj_privacy_hidden", login: "pj_login" };

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Not persisted; the choice still applies for this session.
  }
}
function pick<T extends string>(raw: string | null, allowed: readonly T[], fallback: T): T {
  return allowed.find((a) => a === raw) ?? fallback;
}

interface AppState {
  month: Month;
  setMonth: (m: Month) => void;
  theme: ThemeId;
  setTheme: (t: ThemeId) => void;
  scenario: Scenario;
  setScenario: (s: Scenario) => void;
  /** Effective role: the "viewer" scenario forces VIEWER. */
  role: Role;
  setRole: (r: Role) => void;
  readOnly: boolean;
  /** Same behavior as the product's PrivacyContext: amounts render as masked glyphs, persisted. */
  hidden: boolean;
  setHidden: (h: boolean) => void;
  loggedIn: boolean;
  setLoggedIn: (v: boolean) => void;
  dirtyRef: MutableRefObject<boolean>;
}

const Ctx = createContext<AppState | null>(null);

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error("AppStateProvider is missing");
  return v;
}

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeId>(() => pick(read(KEYS.theme), THEMES.map((t) => t.id), "neon-purple"));
  const [scenario, setScenarioState] = useState<Scenario>(() => pick(read(KEYS.scenario), SCENARIOS.map((s) => s.id), "complete"));
  const [roleChoice, setRoleChoice] = useState<Role>(() => pick(read(KEYS.role), ROLES.map((r) => r.id), "ADMIN"));
  const [month, setMonthState] = useState<Month>(() => parseMonthKey(read(KEYS.month)) ?? { y: TODAY.y, m: TODAY.m });
  const [hidden, setHiddenState] = useState<boolean>(() => read(KEYS.privacy) === "1");
  const [loggedIn, setLoggedInState] = useState<boolean>(() => read(KEYS.login) !== "0");
  const dirtyRef = useRef(false);

  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);

  const setTheme = useCallback((t: ThemeId) => { write(KEYS.theme, t); setThemeState(t); }, []);
  const setScenario = useCallback((s: Scenario) => { write(KEYS.scenario, s); setScenarioState(s); }, []);
  const setRole = useCallback((r: Role) => { write(KEYS.role, r); setRoleChoice(r); }, []);
  const setMonth = useCallback((m: Month) => { write(KEYS.month, monthKey(m)); setMonthState(m); }, []);
  const setHidden = useCallback((h: boolean) => { write(KEYS.privacy, h ? "1" : null); setHiddenState(h); }, []);
  const setLoggedIn = useCallback((v: boolean) => { write(KEYS.login, v ? "1" : "0"); setLoggedInState(v); }, []);

  const role: Role = scenario === "viewer" ? "VIEWER" : roleChoice;
  setActorRole(role);
  const value = useMemo<AppState>(
    () => ({ month, setMonth, theme, setTheme, scenario, setScenario, role, setRole, readOnly: role === "VIEWER", hidden, setHidden, loggedIn, setLoggedIn, dirtyRef }),
    [month, setMonth, theme, setTheme, scenario, setScenario, role, setRole, hidden, setHidden, loggedIn, setLoggedIn],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
