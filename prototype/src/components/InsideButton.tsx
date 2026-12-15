import { useDialogs } from "../state/dialogs";
import type { InsideMetric } from "../data";
import { Button } from "./ui";

/** Opens the "what is inside this amount" drawer; kept outside links and buttons so it is never a nested control. */
export function InsideButton({ metric, title, label = "מה בתוך הסכום", categoryId }: { metric: InsideMetric; title: string; label?: string; categoryId?: string }) {
  const { open } = useDialogs();
  return <Button size="sm" variant="ghost" icon="info" aria-label={`${label}: ${title}`} onClick={() => open("inside", { metric, title, categoryId })}>{label}</Button>;
}
