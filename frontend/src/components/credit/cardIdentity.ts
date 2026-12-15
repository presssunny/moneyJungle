import { cardDigits } from "../../utils/format";
import { identityWarnings, type WalletCard } from "./walletModel";

/**
 * Display-only card naming for the UX2 proposals. A card is named only by its own id; its digits are shown once
 * (not "ויזה 2349 · 2349"), and a card whose digits are not confirmed, or are shared with another card, carries the
 * unverified-identity notes from identityWarnings. Nothing is inferred, merged or blocked.
 */
export function cardLabel(card: WalletCard): string {
  if (card.lastFour && card.name.includes(card.lastFour)) return card.name;
  return `${card.name} · ${cardDigits(card.lastFour)}`;
}

/** The identity notes behind the "ספרות לא אומתו" marker; empty when the digits are confirmed and unique. */
export function identityNotes(card: WalletCard, cards: WalletCard[]): string[] {
  const notes = identityWarnings(card, cards);
  const shared = (card.sharesLastFourWith ?? []).length > 0;
  if (card.lastFourStatus !== "confirmed" && !notes.includes("ספרות לא אומתו")) {
    notes.unshift(card.lastFour ? "ספרות לא אומתו" : "ספרות הכרטיס לא ידועות — לא מזהים כרטיס לפי הספרות");
  }
  return card.lastFourStatus === "confirmed" && !shared ? [] : notes;
}
