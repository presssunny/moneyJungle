import { sessionSourceExists } from "../imports/importLifecycle.service";
import { Prisma } from "../../../generated/prisma/client";
import { prisma } from "../../config/database";
import { reconciliationService } from "../bank/reconciliation.service";
import { countedExpense } from "../dashboard/dashboard.repository";
import { fingerprint } from "./journey.utils";
import type { ReviewItem } from "../../types/journey.types";
export type { ReviewItem } from "../../types/journey.types";
export async function review(userId: number): Promise<ReviewItem[]> {
  const [bank, credit, sessions, uncategorized] = await Promise.all([
    reconciliationService.getReconciliation(userId),
    prisma.creditImport.findMany({ where: { userId, status: { not: "confirmed" } }, orderBy: { id: "asc" } }),
    prisma.importSession.findMany({ where: { userId, status: { notIn: ["completed", "cancelled", "rolled_back"] } }, orderBy: { createdAt: "asc" } }),
    prisma.expense.count({ where: { userId, categoryId: null, ...countedExpense() } }),
  ]);
  const committedReviews = new Set(await Promise.all(sessions.filter(s => s.status === "review").map(async s => {
    const result = s.result as { documentId?: number; creditImportId?: number } | null;
    if (!result?.documentId || !await sessionSourceExists(userId, result)) return null;
    const incomplete = await prisma.importRow.count({ where: {
      sessionId: s.id,
      OR: [
        { resolution: { notIn: ["include", "duplicate", "exclude"] } },
        { resolution: "include", outputRef: { equals: Prisma.AnyNull } },
      ],
    } });
    if (incomplete) return null;
    return s.id;
  })));
  const items: Omit<ReviewItem,"fingerprint">[] = [
    ...sessions.map(s => ({ key: `session:${s.id}`, topic: (s.result as {creditImportId?:number}|null)?.creditImportId ? `credit:${(s.result as {creditImportId:number}).creditImportId}` : `session:${s.id}`, title: `${s.fileName} — ${s.status === "recovery" ? "הייבוא נעצר — כדאי לבדוק מה נוסף" : "המשך העלאה ובדיקה"}`, to: `/imports?session=${s.id}`, blocking: !committedReviews.has(s.id) })),
    ...credit.map(c => ({ key: `credit:${c.id}`, title: `${c.totalTransactions} עסקאות בדוח ${c.fileName} ממתינות לאישור`, to: `/accounts?tab=credit&importId=${c.id}`, blocking: true })),
    ...bank.needsReview.map(r => ({ key: `bank:${r.id}`, title: `${r.description || "תנועת בנק"} — ${r.resolutionLabel ?? "ללא סיווג"}`, to: `/accounts?tab=reconcile&row=${r.id}`, blocking: r.resolution === null })),
  ];
  if (uncategorized) items.push({ key: "uncategorized", title: `${uncategorized} הוצאות ללא קטגוריה`, to: "/transactions?tab=expenses&uncat=1", blocking: false });
  return items.map(item => ({ ...item, fingerprint: fingerprint(item) }));
}
