export const CATEGORIES = [
  "Groceries + Misc",
  "Monthly",
  "Shopping",
  "Transportation",
  "Entertainment",
  "Dining",
  "Robinhood",
  "Other",
];
export type Kind =
  | "expense"
  | "income"
  | "refund"
  | "transfer"
  | "card_payment"
  | "deposit"
  | "deposit_return"
  | "settlement"
  | "review";
export interface Account {
  subtype?: string;
  id: string;
  provider_id: string;
  connection_id: string;
  name: string;
  mask: string;
  institution: string;
  kind: string;
  selected: boolean;
}
export interface Correction {
  category_set: boolean;
  category: string | null;
  kind: Kind | null;
}
export interface Rule {
  id: string;
  merchant: string;
  category: string | null;
  refundable_deposit: boolean;
}
export interface Deposit {
  id: string;
  transaction_id: string;
  amount_cents: number;
  category: string | null;
  from_rule: boolean;
}
export interface DepositView extends Deposit {
  merchant: string;
  date: string;
  account_id: string;
  returned_cents: number;
  retained_cents: number;
  outstanding_cents: number;
  active: boolean;
  warning: string | null;
}
export interface DepositReturn {
  id: string;
  deposit_id: string;
  transaction_id: string;
  amount_cents: number;
}
export interface Settlement {
  id: string;
  deposit_id: string;
  amount_cents: number;
  date: string;
  category: string | null;
}
export interface Entry {
  id: string;
  account_id: string;
  amount_cents: number;
  date: string;
  pending: boolean;
  merchant: string;
  description: string;
  currency: string;
  primary: string;
  detailed: string;
  confidence: string;
  pending_id: string | null;
  removed: boolean;
  kind: Kind;
  category: string | null;
  source: string;
  note: string;
  spending_cents: number;
  income_cents: number;
  needs_review: boolean;
}
export interface BankConnection {
  id: string;
  institution_id: string;
  institution: string;
  environment: string;
  last_sync: string | null;
  bank_updated_at: string | null;
  last_error: string | null;
  readiness: string;
  refresh_available: boolean;
  retry_count: number;
  retry_at: string | null;
  disconnected: boolean;
}
export interface Preferences {
  tracking_start?: string;
  home_parking_description?: string;
  environment: string;
  launch_at_login: boolean;
  always_on_top: boolean;
  categories: string[];
  category_aliases: Record<string, string>;
}
export interface MonthSummary {
  month: string;
  spending_cents: number;
  income_cents: number;
  pending_cents: number;
}
export interface SharedLink {
  purpose: "repayment" | "refund";
  status: "waiting" | "applied" | "review";
  purchase?: Pick<
    Entry,
    | "id"
    | "merchant"
    | "date"
    | "amount_cents"
    | "pending"
    | "removed"
    | "account_id"
    | "currency"
  > | null;
  receipt?: Pick<
    Entry,
    | "id"
    | "merchant"
    | "date"
    | "amount_cents"
    | "pending"
    | "removed"
    | "account_id"
    | "currency"
  > | null;
  id: string;
  purchase_id: string;
  receipt_id: string;
  amount_cents: number;
  active: boolean;
  warning: string | null;
}
export interface Snapshot {
  shared_links: SharedLink[];
  accounts: Account[];
  entries: Entry[];
  deposits: DepositView[];
  deposit_returns: DepositReturn[];
  settlements: Settlement[];
  corrections: Record<string, Correction>;
  user_notes: Record<string, string>;
  connections: BankConnection[];
  rules: Rule[];
  preferences: Preferences;
  months: MonthSummary[];
  credentials_configured: boolean;
  tracking_start: string;
  demo: boolean;
}
export interface LinkProgress {
  id: string;
  status: string;
  message: string;
}
export const KIND_LABEL: Record<Kind, string> = {
  expense: "Spending",
  income: "Money received",
  refund: "Refund",
  transfer: "Own transfer",
  card_payment: "Card repayment",
  deposit: "Refundable deposit",
  deposit_return: "Deposit return",
  settlement: "Deposit settlement",
  review: "Needs review",
};
