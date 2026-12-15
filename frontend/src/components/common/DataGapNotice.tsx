import { useId, type ReactNode } from "react";
import { Icon } from "./Icon";

interface DataGapNoticeProps {
  title: string;
  children?: ReactNode;
  /** info = context; warning = the gap changes a figure; missing = the data is not there at all. */
  tone?: "info" | "warning" | "missing";
}

/** A note that explains a gap in the data (role="note", titled), instead of a silent 0 or blank. */
export function DataGapNotice({ title, children, tone = "info" }: DataGapNoticeProps) {
  const titleId = useId();
  return (
    <div role="note" aria-labelledby={titleId} className={`data-gap-notice data-gap-notice-${tone}`}>
      <Icon name={tone === "info" ? "info" : "alert"} size={18} />
      <div className="data-gap-notice-body">
        <p className="data-gap-notice-title" id={titleId}>
          {title}
        </p>
        {children}
      </div>
    </div>
  );
}
