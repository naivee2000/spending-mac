import { CATEGORIES } from "./types";
import type {
  Correction,
  Deposit,
  DepositReturn,
  Entry,
  Kind,
  Rule,
  Settlement,
  Snapshot,
} from "./types";
import { summarize, currentMonth, chicagoDate } from "./format";

const month = currentMonth() < "2026-10" ? "2026-10" : currentMonth();
const day = Number(chicagoDate().slice(8, 10));
const date = (d: number) =>
  `${month}-${String(Math.min(day, d)).padStart(2, "0")}`;
let seq = 0;
function entry(
  merchant: string,
  amount: number,
  category: string | null,
  d: number,
  account = "demo-chase",
  kind: Kind = "expense",
  pending = false,
): Entry {
  const t: Entry = {
    id: `sample-${++seq}`,
    account_id: account,
    amount_cents: Math.round(amount * 100),
    date: date(d),
    pending,
    merchant,
    description: `${merchant.toUpperCase()} • SAMPLE BANK DESCRIPTION`,
    currency: "USD",
    primary: "",
    detailed: "",
    confidence: "HIGH",
    pending_id: null,
    removed: false,
    kind,
    category,
    source: "Sample bank category",
    note: "",
    spending_cents: 0,
    income_cents: 0,
    needs_review: false,
  };
  if (!pending) {
    if (kind === "expense" || kind === "refund")
      t.spending_cents = t.amount_cents;
    if (kind === "income") t.income_cents = -t.amount_cents;
  }
  if (kind === "card_payment")
    t.note = "Card repayment; excluded from spending and money received.";
  if (pending) t.note = "Pending authorization. Excluded from posted totals.";
  return t;
}
const originals: Entry[] = [
  entry(
    "Pending shared dinner",
    120,
    "Dining",
    25,
    "demo-chase",
    "expense",
    true,
  ),
  entry(
    "Pending repayment from Sam",
    -45,
    null,
    25,
    "demo-boa",
    "income",
    true,
  ),
  entry("Sample Group Outing", 300, "Entertainment", 20),
  entry("Zelle from A", -100, null, 21, "demo-boa", "income"),
  entry("Zelle from B", -80, null, 22, "demo-boa", "income"),
  entry("Rent", 1485, "Monthly", 1, "demo-boa"),
  entry("Payroll", -4250, null, 2, "demo-boa", "income"),
  entry("Whole Foods Market", 86.42, "Groceries + Misc", 2),
  entry("Netflix", 15.49, "Monthly", 3),
  entry("Target", 47.68, "Groceries + Misc", 3),
  entry("Blue Bottle Coffee", 6.75, "Dining", 4),
  entry("Uber", 22.84, "Transportation", 4),
  entry("Sweetgreen", 16.45, "Dining", 5),
  entry("ComEd", 64.32, "Monthly", 5, "demo-boa"),
  entry("Uniqlo", 79.9, "Shopping", 6),
  entry("Trader Joe’s", 62.17, "Groceries + Misc", 6),
  entry("Zelle from Alex", -45, null, 7, "demo-boa", "income"),
  entry("United Airlines", 248.6, "Transportation", 7),
  entry("Spotify", 11.99, "Monthly", 8),
  entry("Robinhood Financial", 200, "Robinhood", 8, "demo-boa"),
  entry("Chipotle", 14.3, "Dining", 8),
  entry("Hertz", 2000, "Transportation", 8),
  entry("Hertz refund", -1500, "Transportation", 10, "demo-chase", "refund"),
  entry("CHASE CREDIT CRD", 600, null, 9, "demo-boa", "card_payment"),
  entry("Payment Thank You", -600, null, 9, "demo-chase", "card_payment"),
  entry("The Art Institute", 32, "Entertainment", 9),
  entry("Target", 29.54, "Groceries + Misc", 10),
  entry("Amazon", 34.99, "Shopping", 10),
  entry("Zelle to Jamie", 35, null, 11, "demo-boa"),
  entry("Starbucks", 7.4, "Dining", 11),
  entry("Whole Foods Market", 58.61, "Groceries + Misc", 12),
  entry("Lyft", 18.65, "Transportation", 12),
  entry("Marriott", 219, "Entertainment", 13),
  entry("Apple iCloud", 2.99, "Monthly", 13),
  entry("ATM withdrawal", 60, null, 14, "demo-boa"),
  entry("Local Pharmacy", 12.8, "Other", 14),
  entry("Amazon refund", -19.99, "Shopping", 15, "demo-chase", "refund"),
  entry("Café Ba-Ba-Reeba!", 68.2, "Dining", 15),
  entry(
    "Hilton security hold",
    2000,
    "Entertainment",
    16,
    "demo-chase",
    "expense",
    true,
  ),
  entry(
    "Uber",
    24.38,
    "Transportation",
    16,
    "demo-boa-credit",
    "expense",
    true,
  ),
];
const depositTx = originals.find((e) => e.merchant === "Hertz")!;
const returnTx = originals.find((e) => e.merchant === "Hertz refund")!;
let state: Snapshot = {
  accounts: [
    {
      id: "demo-boa",
      provider_id: "demo-boa",
      connection_id: "demo-bank",
      name: "Advantage Checking",
      mask: "1842",
      institution: "Bank of America",
      kind: "depository",
      selected: true,
    },
    {
      id: "demo-boa-credit",
      provider_id: "demo-boa-credit",
      connection_id: "demo-bank",
      name: "Customized Cash Rewards",
      mask: "2609",
      institution: "Bank of America",
      kind: "credit",
      selected: true,
    },
    {
      id: "demo-chase",
      provider_id: "demo-chase",
      connection_id: "demo-bank2",
      name: "Sapphire Preferred",
      mask: "5137",
      institution: "Chase",
      kind: "credit",
      selected: true,
    },
  ],
  entries: [],
  deposits: [
    {
      id: "sample-deposit",
      transaction_id: depositTx.id,
      amount_cents: 200000,
      category: "Transportation",
      from_rule: false,
      merchant: "Hertz",
      date: depositTx.date,
      account_id: depositTx.account_id,
      returned_cents: 150000,
      retained_cents: 0,
      outstanding_cents: 50000,
      active: true,
      warning: null,
    },
  ],
  deposit_returns: [
    {
      id: "sample-return",
      deposit_id: "sample-deposit",
      transaction_id: returnTx.id,
      amount_cents: 150000,
    },
  ],
  settlements: [],
  shared_links: [],
  corrections: {},
  user_notes: {},
  connections: [
    {
      id: "demo-bank",
      institution_id: "sample-boa",
      institution: "Bank of America",
      environment: "sample",
      last_sync: new Date().toISOString(),
      bank_updated_at: new Date().toISOString(),
      last_error: null,
      readiness: "HISTORICAL_UPDATE_COMPLETE",
      refresh_available: true,
      retry_count: 0,
      retry_at: null,
      disconnected: false,
    },
    {
      id: "demo-bank2",
      institution_id: "sample-chase",
      institution: "Chase",
      environment: "sample",
      last_sync: new Date().toISOString(),
      bank_updated_at: new Date().toISOString(),
      last_error: null,
      readiness: "HISTORICAL_UPDATE_COMPLETE",
      refresh_available: true,
      retry_count: 0,
      retry_at: null,
      disconnected: false,
    },
  ],
  rules: [
    {
      id: "sample-target",
      merchant: "Target",
      category: "Groceries + Misc",
      refundable_deposit: false,
    },
  ],
  preferences: {
    environment: "production",
    launch_at_login: false,
    always_on_top: false,
    categories: [...CATEGORIES],
    category_aliases: {},
  },
  months: [],
  credentials_configured: false,
  tracking_start: `${month}-01`,
  demo: true,
};
function recompute() {
  state.entries = originals.map((original) => {
    const e = { ...original };
    const correction = state.corrections[e.id];
    const rule = state.rules.find(
      (r) => r.merchant.toLowerCase() === e.merchant.toLowerCase(),
    );
    if (rule && !/zelle|wire|atm/i.test(e.merchant) && e.kind === "expense") {
      e.category = rule.category;
      e.source = "Merchant rule";
    }
    if (correction) {
      if (correction.kind) e.kind = correction.kind;
      if (correction.category_set) e.category = correction.category;
      e.source = "Your correction";
    }
    if (e.category)
      e.category = state.preferences.category_aliases[e.category] ?? e.category;
    e.spending_cents =
      !e.pending && ["expense", "refund"].includes(e.kind) ? e.amount_cents : 0;
    e.income_cents = !e.pending && e.kind === "income" ? -e.amount_cents : 0;
    const deposit = state.deposits.find((d) => d.transaction_id === e.id);
    if (deposit) {
      e.kind = "deposit";
      e.spending_cents = e.amount_cents - deposit.amount_cents;
      e.income_cents = 0;
      e.note = "Confirmed refundable deposit; excluded from spending.";
    }
    const returned = state.deposit_returns
      .filter((r) => r.transaction_id === e.id)
      .reduce((a, r) => a + r.amount_cents, 0);
    if (returned) {
      if (e.kind === "income")
        e.income_cents = Math.max(0, -e.amount_cents - returned);
      else e.spending_cents = e.amount_cents + returned;
      e.kind = "deposit_return";
      e.note =
        "Return of a confirmed deposit; excluded from spending and income.";
    }
    return e;
  });
  for (const d of state.deposits) {
    d.returned_cents = state.deposit_returns
      .filter((r) => r.deposit_id === d.id)
      .reduce((a, r) => a + r.amount_cents, 0);
    d.retained_cents = state.settlements
      .filter((s) => s.deposit_id === d.id)
      .reduce((a, s) => a + s.amount_cents, 0);
    d.outstanding_cents = d.amount_cents - d.returned_cents - d.retained_cents;
  }
  for (const s of state.settlements) {
    const d = state.deposits.find((d) => d.id === s.deposit_id);
    const original = originals.find((e) => e.id === d?.transaction_id);
    if (
      original &&
      state.accounts.find((a) => a.id === original.account_id)?.selected
    )
      state.entries.push({
        ...original,
        id: `settlement:${s.id}`,
        date: s.date,
        amount_cents: s.amount_cents,
        kind: "settlement",
        category: s.category,
        spending_cents: s.amount_cents,
        income_cents: 0,
        source: "Confirmed settlement",
        note: "Recognized in settlement month.",
      });
  }
  const totals = new Map<string, number>();
  for (const l of state.shared_links)
    for (const id of [l.purchase_id, l.receipt_id])
      totals.set(id, (totals.get(id) ?? 0) + l.amount_cents);
  for (const l of state.shared_links) {
    const purchase = state.entries.find((e) => e.id === l.purchase_id),
      receipt = state.entries.find((e) => e.id === l.receipt_id);
    l.purpose ??= "repayment";
    l.purchase = purchase ? { ...purchase } : null;
    l.receipt = receipt ? { ...receipt } : null;
    const valid =
      !!purchase &&
      !!receipt &&
      l.amount_cents > 0 &&
      purchase.amount_cents > 0 &&
      receipt.amount_cents < 0 &&
      purchase.kind === "expense" &&
      receipt.kind === (l.purpose === "refund" ? "refund" : "income") &&
      [purchase, receipt].every(
        (e) =>
          !e.removed &&
          e.currency === "USD" &&
          (totals.get(e.id) ?? 0) <= Math.abs(e.amount_cents),
      );
    l.status = !valid
      ? "review"
      : purchase!.pending || receipt!.pending
        ? "waiting"
        : "applied";
    l.active = l.status === "applied";
    l.warning =
      l.status === "review"
        ? "The transaction or allocation changed. Edit or unlink to resolve."
        : null;
    if (l.active) {
      purchase!.spending_cents -= l.amount_cents;
      if (l.purpose === "refund") receipt!.spending_cents += l.amount_cents;
      else receipt!.income_cents -= l.amount_cents;
    }
    if (l.status === "review") {
      if (purchase) purchase.needs_review = true;
      if (receipt) receipt.needs_review = true;
    }
  }
  state.entries = state.entries.filter(
    (e) => state.accounts.find((a) => a.id === e.account_id)?.selected,
  );
  state.entries.sort((a, b) => b.date.localeCompare(a.date));
  state.months = [
    ...new Set([month, ...state.entries.map((e) => e.date.slice(0, 7))]),
  ]
    .sort()
    .reverse()
    .map((m) => summarize(state.entries, m));
}
export function demoSnapshot(): Snapshot {
  recompute();
  return structuredClone(state);
}
export function demoCommand(
  command: string,
  args: Record<string, unknown> = {},
): unknown {
  const id = () => crypto.randomUUID();
  switch (command) {
    case "save_transaction_details": {
      const transactionId = String(args.transactionId);
      if (typeof args.note === "string") {
        const note = args.note.trim();
        if (note) state.user_notes[transactionId] = note;
        else delete state.user_notes[transactionId];
      }
      if (args.reset) delete state.corrections[transactionId];
      else if (args.correction)
        state.corrections[transactionId] = args.correction as Correction;
      if (args.rule) {
        const rule = args.rule as Rule;
        state.rules = state.rules.filter(
          (r) => r.merchant.toLowerCase() !== rule.merchant.toLowerCase(),
        );
        state.rules.push({ ...rule, id: id() });
      }
      break;
    }
    case "set_correction": {
      const c = args.correction as Correction;
      if (c.category_set || c.kind)
        state.corrections[String(args.transactionId)] = c;
      else delete state.corrections[String(args.transactionId)];
      break;
    }
    case "save_shared_link": {
      const backup = structuredClone(state);
      try {
        const link = args.link as Snapshot["shared_links"][number];
        state.shared_links = state.shared_links.filter((l) => l.id !== link.id);
        if (args.creditKind) {
          state.corrections[link.receipt_id] = {
            ...state.corrections[link.receipt_id],
            category_set:
              state.corrections[link.receipt_id]?.category_set ?? false,
            category: state.corrections[link.receipt_id]?.category ?? null,
            kind: args.creditKind as Entry["kind"],
          };
        }
        const idValue = link.id || id();
        state.shared_links.push({
          ...link,
          id: idValue,
          purpose: link.purpose ?? "repayment",
          active: false,
          status: "waiting",
          warning: null,
        });
        recompute();
        if (
          state.shared_links.some(
            (l) =>
              l.status === "review" &&
              (l.id === idValue ||
                l.receipt_id === link.receipt_id ||
                l.purchase_id === link.purchase_id),
          )
        )
          throw new Error(
            "Allocation exceeds the available amount or conflicts with an existing link.",
          );
      } catch (error) {
        state = backup;
        throw error;
      }
      break;
    }
    case "remove_shared_link": {
      state.shared_links = state.shared_links.filter((l) => l.id !== args.id);
      break;
    }
    case "set_note": {
      const transactionId = String(args.transactionId);
      const note = String(args.note ?? "").trim();
      if (note) state.user_notes[transactionId] = note;
      else delete state.user_notes[transactionId];
      break;
    }
    case "save_merchant_rule": {
      const rule = args.rule as Rule;
      state.rules = state.rules.filter(
        (r) =>
          r.id !== rule.id &&
          r.merchant.toLowerCase() !== rule.merchant.toLowerCase(),
      );
      state.rules.push({ ...rule, id: rule.id || id() });
      if (rule.refundable_deposit) {
        for (const t of originals.filter(
          (e) =>
            !e.pending &&
            e.amount_cents > 0 &&
            e.merchant.toLowerCase() === rule.merchant.toLowerCase(),
        )) {
          if (!state.deposits.some((d) => d.transaction_id === t.id))
            state.deposits.push({
              id: id(),
              transaction_id: t.id,
              amount_cents: t.amount_cents,
              category: rule.category,
              from_rule: true,
              merchant: t.merchant,
              date: t.date,
              account_id: t.account_id,
              returned_cents: 0,
              retained_cents: 0,
              outstanding_cents: t.amount_cents,
              active: true,
              warning: null,
            });
        }
      }
      break;
    }
    case "delete_merchant_rule":
      state.rules = state.rules.filter((r) => r.id !== args.id);
      break;
    case "set_account_selected":
      state.accounts = state.accounts.map((a) =>
        a.id === args.id ? { ...a, selected: Boolean(args.selected) } : a,
      );
      break;
    case "set_preferences":
      state.preferences = {
        ...state.preferences,
        launch_at_login: Boolean(args.launchAtLogin),
        always_on_top: Boolean(args.alwaysOnTop),
      };
      break;
    case "add_category": {
      const name = String(args.name).trim();
      if (!name || state.preferences.categories.includes(name))
        throw new Error("Choose a unique name.");
      state.preferences.categories.push(name);
      break;
    }
    case "rename_category": {
      const old = String(args.old),
        name = String(args.new).trim();
      if (!name || state.preferences.categories.includes(name))
        throw new Error("Choose a unique name.");
      state.preferences.categories = state.preferences.categories.map((c) =>
        c === old ? name : c,
      );
      state.preferences.category_aliases[old] = name;
      break;
    }
    case "save_deposit": {
      const d = args.deposit as Deposit;
      const t = originals.find((t) => t.id === d.transaction_id);
      if (
        !t ||
        t.pending ||
        d.amount_cents <= 0 ||
        d.amount_cents > t.amount_cents
      )
        throw new Error("Enter an amount within this posted charge.");
      const existing = state.deposits.find((p) => p.id === d.id);
      if (
        existing &&
        d.amount_cents < existing.returned_cents + existing.retained_cents
      )
        throw new Error(
          "Deposit cannot be less than allocated returns and settlements.",
        );
      state.deposits = state.deposits.filter((p) => p.id !== d.id);
      state.deposits.push({
        ...d,
        id: d.id || id(),
        merchant: t.merchant,
        date: t.date,
        account_id: t.account_id,
        returned_cents: 0,
        retained_cents: 0,
        outstanding_cents: d.amount_cents,
        active: true,
        warning: null,
      });
      break;
    }
    case "remove_deposit":
      state.deposits = state.deposits.filter((d) => d.id !== args.id);
      state.deposit_returns = state.deposit_returns.filter(
        (r) => r.deposit_id !== args.id,
      );
      state.settlements = state.settlements.filter(
        (s) => s.deposit_id !== args.id,
      );
      break;
    case "save_deposit_return": {
      const r = args.allocation as DepositReturn;
      const d = state.deposits.find((d) => d.id === r.deposit_id);
      const t = originals.find((e) => e.id === r.transaction_id);
      const used = state.deposit_returns
        .filter((a) => a.transaction_id === r.transaction_id && a.id !== r.id)
        .reduce((a, r) => a + r.amount_cents, 0);
      if (
        !d ||
        !t ||
        t.pending ||
        r.amount_cents <= 0 ||
        r.amount_cents > d.outstanding_cents ||
        r.amount_cents + used > -t.amount_cents
      )
        throw new Error(
          "Return exceeds the available credit or outstanding deposit.",
        );
      state.deposit_returns.push({ ...r, id: r.id || id() });
      break;
    }
    case "save_settlement": {
      const s = args.settlement as Settlement;
      const d = state.deposits.find((d) => d.id === s.deposit_id);
      if (
        !d ||
        s.amount_cents <= 0 ||
        s.amount_cents > d.outstanding_cents ||
        s.date < d.date
      )
        throw new Error("Check the amount and settlement date.");
      state.settlements.push({ ...s, id: s.id || id() });
      break;
    }
    case "remove_allocation":
      state.deposit_returns = state.deposit_returns.filter(
        (r) => r.id !== args.id,
      );
      state.settlements = state.settlements.filter((s) => s.id !== args.id);
      break;
    case "sync_now":
      return "Sample mode uses fictional data. Connect banks in the desktop app for live updates.";
    case "get_link_progress":
      return null;
    case "save_credentials":
    case "begin_link":
      throw new Error(
        "Leave sample mode in the installed Mac app to connect real banks.",
      );
    default:
      throw new Error(
        `This action is not available in sample mode: ${command}`,
      );
  }
  recompute();
  return null;
}
