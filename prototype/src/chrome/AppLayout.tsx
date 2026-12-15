import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Outlet, useLocation } from "react-router-dom";
import { Boundary, ErrorMessage } from "../components/feedback";
import { TooltipLayer } from "../components/Tooltip";
import { Icon } from "../components/Icon";
import { DialogHost } from "../dialogs/DialogHost";
import { useApp } from "../state/AppState";
import { useDialogs } from "../state/dialogs";
import { BottomBar, Sidebar } from "./Nav";
import { Toaster } from "./Toaster";
import { Topbar } from "./Topbar";

/** Portaled to body: a fixed button inside the page shell can be clipped or re-anchored by any ancestor's overflow, filter or transform. */
function QuickAddFab() {
  const { readOnly } = useApp();
  const { open } = useDialogs();
  if (readOnly) return null;
  return createPortal(<button type="button" className="pj-fab" aria-label="הוספה מהירה" onClick={() => open("quickAdd", null)}><Icon name="plus" size={26} /></button>, document.body);
}

export function AppLayout() {
  const loc = useLocation();
  const { open, stack } = useDialogs();
  useEffect(() => { window.scrollTo(0, 0); }, [loc.pathname]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (!stack.some((s) => s.kind === "palette")) open("palette", null);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, stack]);
  return (
    <div className="pj-app">
      <a className="pj-skip" href="#pj-main">דילוג לתוכן הראשי</a>
      <Sidebar />
      <div className="pj-shell">
        <Topbar />
        <main id="pj-main" className="pj-main" tabIndex={-1}>
          <Boundary key={loc.pathname + loc.search} fallback={<ErrorMessage title="אירעה שגיאה בלתי צפויה בעמוד" text="שאר המסכים ממשיכים לעבוד." />}>
            <Outlet />
          </Boundary>
        </main>
        <QuickAddFab />
      </div>
      <BottomBar />
      <DialogHost />
      <Toaster />
      <TooltipLayer />
    </div>
  );
}
