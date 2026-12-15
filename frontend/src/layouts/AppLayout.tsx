import { useCallback, useEffect, useRef, type MutableRefObject, type RefObject } from "react";
import { Link, Outlet, useLocation, useSearchParams } from "react-router-dom";
import { QuickAddFab } from "../components/common/QuickAddFab";
import { Toaster } from "../components/common/Toaster";
import { FilterBar } from "../components/filters/FilterBar";
import { Header } from "../components/header/Header";
import { BottomNav } from "../components/nav/BottomNav";
import { Sidebar } from "../components/sidebar/Sidebar";
import { FiltersProvider } from "../context/FiltersContext";
import { PrivacyProvider, usePrivacy } from "../context/PrivacyContext";

function JourneyReturn(){
  const [params]=useSearchParams();const to=params.get("returnTo");
  return to&&(/^\/imports\?session=[0-9a-f-]{36}$/i.test(to)||["/check-in","/review"].includes(to))?<p><Link to={to}>חזרה לתהליך הבדיקה</Link></p>:null;
}

/**
 * Privacy mode and remounting: formatCurrency returns plain strings, so pages
 * only show the masked/unmasked text after they render again. Only <main> (the
 * routed page) is keyed on the mode and remounts; the header, sidebar, filters,
 * FAB and toasts merely re-render and keep their state. Because a remount drops
 * page state, AppLayout tracks typing inside <main> since the last navigation
 * (and open dialogs); PrivacyProvider then asks before toggling.
 */
export function AppLayout() {
  const mainRef = useRef<HTMLElement>(null);
  const dirtyRef = useRef(false);
  const hasUnsavedWork = useCallback(
    // Any open dialog counts, not only those inside <main>: a Drawer portals to <body> (Banker UX1 condition c).
    () => dirtyRef.current || !!document.querySelector('[role="dialog"][aria-modal="true"]'),
    []
  );
  return (
    <PrivacyProvider hasUnsavedWork={hasUnsavedWork}>
      <AppFrame mainRef={mainRef} dirtyRef={dirtyRef} />
    </PrivacyProvider>
  );
}

function AppFrame({ mainRef, dirtyRef }: { mainRef: RefObject<HTMLElement>; dirtyRef: MutableRefObject<boolean> }) {
  const { hidden } = usePrivacy();
  const { pathname } = useLocation();
  // A new page, or a fresh remount, starts with nothing unsaved.
  useEffect(() => {
    dirtyRef.current = false;
  }, [pathname, hidden, dirtyRef]);

  return (
    <FiltersProvider>
      <a href="#main-content" className="skip-link">
        דילוג לתוכן הראשי
      </a>
      <div className="layout">
        <Sidebar />
        <div className="layout-main">
          {/* Header + filters stick together, so the filter strip never overlaps
              the title and the content below it always has a known offset. */}
          <div className={`layout-topbar${pathname === "/" || pathname === "/budgets" ? " layout-topbar--dashboard" : ""}`}>
            <Header />
            <FilterBar />
          </div>
          <main
            key={hidden ? "amounts-hidden" : "amounts-shown"}
            ref={mainRef}
            className="layout-content"
            id="main-content"
            tabIndex={-1}
            onInput={(e) => {
              // Only typing into a form counts as unsaved work — not row checkboxes or the ledger's URL-backed filters.
              const t = e.target as HTMLElement;
              if (t instanceof HTMLInputElement && (t.type === "checkbox" || t.type === "radio")) return;
              if (t.closest("form")) dirtyRef.current = true;
            }}
          >
            <JourneyReturn/>
            <Outlet />
          </main>
        </div>
      </div>
      <QuickAddFab />
      <BottomNav />
      <Toaster />
    </FiltersProvider>
  );
}
