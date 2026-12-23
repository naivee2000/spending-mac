import type { Entry } from "./types";
import { inSpendingView, type SpendingView } from "./reporting";
export type LedgerType =
  | "all"
  | "spending"
  | "income"
  | "shared"
  | "pending"
  | "excluded"
  | "review"
  | "blank";
export interface LedgerFilters {
  query: string;
  category: string | null;
  merchant: string | null;
  type: LedgerType;
  allMonths: boolean;
  scope: "all" | "report" | "pending-spending";
}
export const freshLedger = (): LedgerFilters => ({
  query: "",
  category: null,
  merchant: null,
  type: "all",
  allMonths: false,
  scope: "all",
});
export function matchesLedger(
  e: Entry,
  f: LedgerFilters,
  shared: boolean,
  view: SpendingView,
  note = "",
) {
  if (f.scope === "report" && !inSpendingView(e, view)) return false;
  if (
    f.scope === "pending-spending" &&
    !(e.pending && e.kind === "expense" && e.currency === "USD")
  )
    return false;
  if (f.category !== null && (e.category ?? "Uncategorized") !== f.category)
    return false;
  if (f.merchant && e.merchant !== f.merchant) return false;
  if (
    (f.type === "pending" && !e.pending) ||
    (f.type === "review" && !e.needs_review)
  )
    return false;
  if (f.type === "blank" && (e.category !== null || !e.spending_cents))
    return false;
  if (
    f.type === "spending" &&
    !e.spending_cents &&
    !(e.kind === "expense" && shared)
  )
    return false;
  if (
    (f.type === "shared" && !shared) ||
    (f.type === "income" && !e.income_cents)
  )
    return false;
  if (
    f.type === "excluded" &&
    !["card_payment", "transfer", "deposit", "deposit_return"].includes(e.kind)
  )
    return false;
  return `${e.merchant} ${e.description} ${e.category ?? ""} ${e.kind} ${note}`
    .toLowerCase()
    .includes(f.query.trim().toLowerCase());
}
