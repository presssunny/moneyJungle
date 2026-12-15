import axios from "axios";
import { api } from "./api";
import type { CardIdentityOverview, ExplanationOption, SettlementInput, SettlementMatch, SettlementPreview, SettlementSuggestions } from "../types/models";

/** "unavailable": the settlement store is not there yet — this database has no settlement tables (409) or the running server predates the settlement routes (404) — shown as such, not as a failure. */
export const UNAVAILABLE = "unavailable" as const;
async function unlessUnavailable<T>(load: () => Promise<T>): Promise<T | typeof UNAVAILABLE> {
  try { return await load(); } catch (e) { if (axios.isAxiosError(e) && (e.response?.status === 409 || e.response?.status === 404)) return UNAVAILABLE; throw e; }
}

export const getSettlementSuggestions = () => unlessUnavailable(async () => (await api.get<SettlementSuggestions>("/credit/settlements/suggestions")).data);
export const getSettlementMatches = () => unlessUnavailable(async () => (await api.get<SettlementMatch[]>("/credit/settlements")).data);
export async function getExplanationOptions(cardId: number) { return (await api.get<ExplanationOption[]>("/credit/settlements/explanation-options", { params: { cardId } })).data; }
export async function getCardIdentity() { return (await api.get<CardIdentityOverview>("/credit/cards/identity")).data; }
export async function previewSettlement(input: SettlementInput) { return (await api.post<SettlementPreview>("/credit/settlements/preview", input)).data; }
export async function approveSettlement(input: SettlementInput, token: string) {
  return (await api.post<{ id: number; status: string; version: number }>("/credit/settlements/approve", { ...input, token, consent: true })).data;
}
export async function rejectSettlement(input: SettlementInput, token: string) { return (await api.post<{ id: number }>("/credit/settlements/reject", { ...input, token })).data; }
export async function revokeSettlement(id: number, version: number) { return (await api.post<{ id: number; version: number }>(`/credit/settlements/${id}/revoke`, { version })).data; }
