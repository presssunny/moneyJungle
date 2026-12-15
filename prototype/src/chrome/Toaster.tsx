import { Icon } from "../components/Icon";
import { Button } from "../components/ui";
import { useDialogs } from "../state/dialogs";

export function Toaster() {
  const { toasts, dismissToast } = useDialogs();
  return (
    <div className="pj-toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`pj-toast pj-toast-${t.tone}`} role={t.tone === "error" ? "alert" : "status"}>
          <Icon name={t.tone === "error" || t.tone === "warning" ? "alert" : t.tone === "info" ? "info" : "check-circle"} size={18} />
          <span>{t.message}</span>
          {t.undo && <Button size="sm" variant="ghost" icon="undo" onClick={() => { t.undo?.(); dismissToast(t.id); }}>ביטול הפעולה</Button>}
          <button type="button" className="pj-iconbtn" aria-label="סגירת הודעה" onClick={() => dismissToast(t.id)}><Icon name="close" size={16} /></button>
        </div>
      ))}
    </div>
  );
}
