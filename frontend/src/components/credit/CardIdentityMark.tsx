import type { WalletCard } from "./walletModel";
import { identityNotes } from "./cardIdentity";

/** Short "ספרות לא אומתו" chip for a card whose identity is not confirmed; the full notes are in the title and for screen readers. */
export function CardIdentityMark({ card, cards }: { card: WalletCard | undefined; cards: WalletCard[] | undefined }) {
  if (!card) return null;
  const notes = identityNotes(card, cards ?? []);
  if (!notes.length) return null;
  const full = notes.join(" · ");
  return (
    // role=img + aria-label: the full notes are announced, but another card's name never sits in this row's text.
    <span className="card-id-mark" role="img" aria-label={full} title={full}>
      <span aria-hidden="true">⚠ ספרות לא אומתו</span>
    </span>
  );
}
