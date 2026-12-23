import { ExportDialog } from "./ExportDialog";
import {
  freshLedger,
  matchesLedger,
  type LedgerFilters,
  type LedgerType,
} from "./navigation";
import { SharedCost, LinkedCreditsLedger } from "./SharedCost";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  Download,
  ArrowDownLeft,
  ArrowUpRight,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  CreditCard,
  ExternalLink,
  Landmark,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
import { command, getSnapshot, native, setDemo } from "./bridge";
import {
  cents,
  chicagoDate,
  currentMonth,
  dateLabel,
  groups,
  money,
  monthLabel,
  relativeTime,
  summarize,
} from "./format";
import { KIND_LABEL } from "./types";
import {
  inSpendingView,
  loadSpendingView,
  type SpendingView,
} from "./reporting";
import type {
  Account,
  Correction,
  DepositView,
  Entry,
  Kind,
  LinkProgress,
  Rule,
  Snapshot,
} from "./types";

function sharedLabel(e: Entry, data: Snapshot) {
  const links = data.shared_links.filter(
    (l) => l.purchase_id === e.id || l.receipt_id === e.id,
  );
  if (!links.length) return "";
  const label = links.some((l) => l.purpose === "refund")
    ? "Linked refund"
    : "Shared cost";
  return `${label}${links.some((l) => l.status === "review") ? " · needs review" : links.some((l) => l.status === "waiting") ? " · waiting to post" : ""}`;
}
function rowAmount(e: Entry) {
  return !e.pending && ["expense", "deposit"].includes(e.kind)
    ? e.spending_cents
    : e.amount_cents;
}
type Action = (
  name: string,
  args?: Record<string, unknown>,
) => Promise<boolean>;
const COLORS = [
  "#279776",
  "#73816a",
  "#8a9cbe",
  "#bb9f72",
  "#9687ac",
  "#c78672",
  "#89969b",
  "#7b9a84",
];
function IconButton({
  label,
  onClick,
  children,
  active = false,
  disabled = false,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      className={`icon-button ${active ? "is-active" : ""}`}
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  );
}
function Modal({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = ref.current;
    el?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
      if (e.key === "Tab" && el) {
        const items = el.querySelectorAll<HTMLElement>(
          'button:not([disabled]),input:not([disabled]),select,textarea,a[href],[tabindex="0"]',
        );
        const first = items[0],
          last = items[items.length - 1];
        if (
          e.shiftKey &&
          (document.activeElement === first || document.activeElement === el)
        ) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      before?.focus();
    };
  }, []);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={`modal ${wide ? "wide" : ""}`}
      >
        <div className="modal-heading">
          <h2>{title}</h2>
          <IconButton label="Close dialog" onClick={onClose}>
            <X size={18} />
          </IconButton>
        </div>
        {children}
      </div>
    </div>
  );
}
function CategorySelect({
  value,
  onChange,
  categories,
  blank = true,
}: {
  value: string | null;
  onChange: (s: string | null) => void;
  categories: string[];
  blank?: boolean;
}) {
  return (
    <select
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value || null)}
      aria-label="Category"
    >
      {blank && <option value="">— Leave blank</option>}
      {categories.map((c) => (
        <option key={c}>{c}</option>
      ))}
    </select>
  );
}
function ResourceLink({
  resource,
  href,
  children,
}: {
  resource: string;
  href: string;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      onClick={(e) => {
        if (native) {
          e.preventDefault();
          void command("open_resource", { resource }).catch(() => {});
        }
      }}
    >
      {children}
      <ExternalLink size={12} />
    </a>
  );
}

export default function App() {
  const [data, setData] = useState<Snapshot | null>(null),
    [fatal, setFatal] = useState("");
  const [expanded, setExpanded] = useState(window.innerWidth >= 900),
    [month, setMonth] = useState(currentMonth());
  const [tab, setTab] = useState<"overview" | "transactions" | "deposits">(
    "overview",
  );
  const [modal, setModal] = useState<
    "connections" | "settings" | "rules" | null
  >(null);
  const setupShown = useRef(false);
  useEffect(() => {
    if (!data || data.demo || setupShown.current) return;
    setupShown.current = true;
    if (!data.connections.length) setModal("connections");
  }, [data]);
  useEffect(() => {
    if (data) setSpendingView(v => ({ ...v, homeParkingDescription: data.preferences.home_parking_description ?? "" }));
  }, [data?.preferences.home_parking_description]);
  const [exportData, setExportData] = useState<Snapshot | null>(null);
  const [exportError, setExportError] = useState("");
  async function openExport() {
    try { setExportData(data?.demo ? data : await command<Snapshot>("get_export_snapshot")); setExportError(""); } catch(e) { setExportError(String(e)); }
  }
  const [detail, setDetail] = useState<Entry | null>(null),
    [depositDetail, setDepositDetail] = useState<DepositView | null>(null);
  const [flow, setFlow] = useState<"spending" | "income">("spending"),
    [account, setAccount] = useState("all");
  const [overviewCategory, setOverviewCategory] = useState<string | null>(null);
  const [filters, setFilters] = useState(freshLedger);
  const { category, merchant, type, query } = filters;
  const setCategory = (category: string | null) =>
    setFilters((f) => ({ ...f, category }));
  const setMerchant = (merchant: string | null) =>
    setFilters((f) => ({ ...f, merchant }));
  const setType = (type: string) =>
    setFilters((f) => ({ ...f, type: type as LedgerType }));
  const setQuery = (query: string) => setFilters((f) => ({ ...f, query }));
  const [origin, setOrigin] = useState<{
    category: string | null;
    scroll: number;
  } | null>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const [detailHistory, setDetailHistory] = useState<Entry[]>([]);
  function openLedger(next: Partial<LedgerFilters> = {}) {
    setOrigin({
      category: overviewCategory,
      scroll: pageRef.current?.scrollTop ?? 0,
    });
    setFilters({ ...freshLedger(), ...next });
    setTab("transactions");
    requestAnimationFrame(() => {
      if (pageRef.current) pageRef.current.scrollTop = 0;
    });
  }
  function backOverview() {
    setOverviewCategory(origin?.category ?? null);
    setTab("overview");
    requestAnimationFrame(() => {
      if (pageRef.current) pageRef.current.scrollTop = origin?.scroll ?? 0;
    });
  }
  const [busy, setBusy] = useState(false),
    [toast, setToast] = useState("");
  const [spendingView, setSpendingView] = useState(loadSpendingView);
  const [viewOpen, setViewOpen] = useState(false);
  const viewRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    localStorage.setItem("spending-view", JSON.stringify(spendingView));
  }, [spendingView]);
  useEffect(() => {
    if (!viewOpen) return;
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setViewOpen(false);
        viewRef.current?.querySelector("button")?.focus();
      }
    };
    document.addEventListener("keydown", key);
    const close = (event: MouseEvent) => {
      if (!viewRef.current?.contains(event.target as Node)) setViewOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", key);
    };
  }, [viewOpen]);
  const setIncluded = (key: keyof SpendingView, included: boolean) =>
    setSpendingView((current) => ({ ...current, [key]: included }));
  async function reload() {
    try {
      const next = await getSnapshot();
      setData(next);
      setFilters((f) => ({
        ...f,
        category: f.category
          ? (next.preferences.category_aliases[f.category] ?? f.category)
          : null,
      }));
      setOverviewCategory((c) =>
        c ? (next.preferences.category_aliases[c] ?? c) : null,
      );
      setAccount((a) => {
        if (
          a !== "all" &&
          !next.accounts.some((x) => x.id === a && x.selected)
        ) {
          setToast(
            "That account is no longer available. Showing all accounts.",
          );
          return "all";
        }
        return a;
      });
      setFatal("");
      setMonth((m) =>
        next.months.some((x) => x.month === m)
          ? m
          : (next.months[0]?.month ?? currentMonth()),
      );
    } catch (e) {
      setFatal(String(e));
    }
  }
  useEffect(() => {
    void reload();
    let alive = true;
    let unlisten: (() => void) | undefined, unview: (() => void) | undefined;
    if (native) {
      void import("@tauri-apps/api/event").then(async ({ listen }) => {
        const a = await listen("ledger-changed", () => void reload());
        const b = await listen<boolean>("view-changed", (e) =>
          setExpanded(e.payload),
        );
        if (alive) {
          unlisten = a;
          unview = b;
        } else {
          a();
          b();
        }
      });
    }
    const resize = () => setExpanded(window.innerWidth >= 900);
    window.addEventListener("resize", resize);
    return () => {
      alive = false;
      unlisten?.();
      unview?.();
      window.removeEventListener("resize", resize);
    };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 6500);
    return () => clearTimeout(t);
  }, [toast]);
  const act: Action = async (name, args = {}) => {
    try {
      await command(name, args);
      await reload();
      return true;
    } catch (e) {
      setToast(String(e));
      return false;
    }
  };
  async function resize(value: boolean) {
    if (native) {
      const { getCurrentWindow, LogicalSize } =
        await import("@tauri-apps/api/window");
      await getCurrentWindow().setSize(
        new LogicalSize(value ? 1120 : 640, value ? 760 : 380),
      );
    }
    setExpanded(value);
  }
  async function sync() {
    setBusy(true);
    try {
      setToast(await command<string>("sync_now"));
      await reload();
    } catch (e) {
      setToast(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function toggleDemo(value: boolean) {
    setDemo(value);
    setDetail(null);
    setDepositDetail(null);
    setFilters(freshLedger());
    setOverviewCategory(null);
    setAccount("all");
    await reload();
  }
  const selectedEntries = useMemo(
    () =>
      data?.entries.filter(
        (e) => account === "all" || e.account_id === account,
      ) ?? [],
    [data, account],
  );
  const reportingEntries = selectedEntries.filter((e) =>
    inSpendingView(e, spendingView),
  );
  const monthEntries = reportingEntries.filter((e) => e.date.startsWith(month));
  const ledgerMonthEntries = selectedEntries.filter((e) =>
    e.date.startsWith(month),
  );
  const reviewEntries = ledgerMonthEntries.filter((e) => e.needs_review);
  const summary = summarize(reportingEntries, month);
  const monthSummaries =
    data?.months.map((m) => summarize(reportingEntries, m.month)) ?? [];
  const categories = groups(monthEntries, (e) => e.category ?? "Uncategorized");
  const outstanding =
    data?.deposits
      .filter(
        (d) => d.active && (account === "all" || d.account_id === account),
      )
      .reduce((a, d) => a + d.outstanding_cents, 0) ?? 0;
  const visible = expanded
    ? selectedEntries.filter(
        (e) =>
          (filters.allMonths || e.date.startsWith(month)) &&
          matchesLedger(
            e,
            filters,
            !!sharedLabel(e, data!),
            spendingView,
            data?.user_notes[e.id],
          ),
      )
    : monthEntries.filter((e) =>
        flow === "income"
          ? e.income_cents > 0
          : !e.pending &&
            ["expense", "refund", "deposit", "settlement"].includes(e.kind) &&
            !(e.kind === "deposit" && !e.spending_cents),
      );
  const latestEntries = monthEntries
    .filter((e) => e.spending_cents !== 0 || e.income_cents !== 0)
    .slice(0, 5);
  const excludedNames = (["rent", "robinhood", "homeParking"] as const)
    .filter((k) => !spendingView[k] && (k !== "homeParking" || !!spendingView.homeParkingDescription))
    .map(
      (k) =>
        ({ rent: "Rent", robinhood: "Robinhood", homeParking: "Home parking" })[
          k
        ],
    );
  const activeFilters = !!(
    query ||
    category ||
    merchant ||
    type !== "all" ||
    filters.allMonths ||
    filters.scope !== "all"
  );
  const connections = data?.connections ?? [];
  const activeBanks = connections.filter((c) => !c.disconnected);
  const hasErrors = activeBanks.some((c) => c.last_error);
  const lastSync =
    activeBanks
      .map((c) => c.last_sync)
      .filter((s): s is string => !!s)
      .sort()[0] ?? null;
  const initializing = activeBanks.some(
    (c) => c.readiness !== "HISTORICAL_UPDATE_COMPLETE",
  );
  const accountName = (id: string) => {
    const a = data?.accounts.find((a) => a.id === id);
    return a ? `${a.institution} · ${a.mask}` : "Account";
  };
  if (fatal)
    return (
      <main className="locked-screen">
        <ShieldCheck size={32} />
        <h1>Your ledger is locked</h1>
        <p>{fatal}</p>
        <button
          className="button primary"
          onClick={async () => {
            try {
              await command("retry_unlock");
              await reload();
            } catch (e) {
              setFatal(String(e));
            }
          }}
        >
          Retry Keychain access
        </button>
        <button className="text-button" onClick={() => void toggleDemo(true)}>
          Explore sample data
        </button>
      </main>
    );
  if (!data)
    return (
      <main className="locked-screen">
        <RefreshCw size={24} className="spin" />
        <p>Opening your ledger…</p>
      </main>
    );

  return (
    <div
      className={`app ${expanded ? "expanded" : "compact"} ${native ? "native" : ""}`}
    >
      <div
        className="titlebar"
        data-tauri-drag-region
        onMouseDown={(e) => {
          if (
            native &&
            e.button === 0 &&
            !(e.target as HTMLElement).closest("button,input,select,a")
          )
            void import("@tauri-apps/api/window").then(({ getCurrentWindow }) =>
              getCurrentWindow().startDragging(),
            );
        }}
      >
        <div className="wordmark">
          <span className="brand-mark">
            <i />
            <i />
            <i />
          </span>
          spending<span className="wordmark-dot">.</span>
        </div>
        <div className="titlebar-actions">
          {data.demo && (
            <button
              className="sample-pill"
              onClick={() =>
                native
                  ? void toggleDemo(false)
                  : setToast(
                      "Sample preview · Open the Mac app to connect real banks.",
                    )
              }
            >
              Sample data {native && <X size={10} />}
            </button>
          )}
          <IconButton
            label="Accounts and connections"
            onClick={() => setModal("connections")}
          >
            <Landmark size={15} />
          </IconButton>
          <IconButton label="Settings" onClick={() => setModal("settings")}>
            <Settings2 size={15} />
          </IconButton>
          <IconButton
            label={expanded ? "Switch to quick view" : "Expand dashboard"}
            onClick={() => void resize(!expanded)}
          >
            {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </IconButton>
        </div>
      </div>

      {expanded && (
        <aside className="sidebar">
          <div className="sidebar-label">YOUR MONEY</div>
          <nav aria-label="Dashboard navigation">
            <button
              className={tab === "overview" ? "active" : ""}
              onClick={() => setTab("overview")}
            >
              <Wallet size={17} />
              Overview
            </button>
            <button
              className={tab === "transactions" ? "active" : ""}
              onClick={() => setTab("transactions")}
            >
              <SlidersHorizontal size={17} />
              Transactions
            </button>
            <button
              className={tab === "deposits" ? "active" : ""}
              onClick={() => setTab("deposits")}
            >
              <ShieldCheck size={17} />
              Deposits{outstanding > 0 && <span className="nav-dot" />}
            </button>
          </nav>
          <div className="sidebar-label account-label">ACCOUNTS</div>
          {data.accounts.map((a) => (
            <button
              className={`sidebar-account ${account === a.id ? "selected" : ""}`}
              key={a.id}
              onClick={() => setAccount(account === a.id ? "all" : a.id)}
              disabled={!a.selected}
            >
              <span
                className={`bank-initial ${a.institution === "Chase" ? "chase" : ""}`}
              >
                {a.institution.slice(0, 1).toUpperCase()}
              </span>
              <span>
                <b>{a.institution}</b>
                <small>
                  {a.subtype || (a.kind === "credit" ? "Credit" : a.name)} · {a.mask}
                </small>
              </span>
            </button>
          ))}
          {!data.accounts.length && (
            <button
              className="sidebar-connect"
              onClick={() => setModal("connections")}
            >
              <Plus size={15} />
              Connect a bank
            </button>
          )}
          <div className="sidebar-bottom">
            <span>
              <span className="status-dot" />
              Stored on your Mac
            </span>
            <button onClick={() => setModal("rules")}>
              Merchant rules <ChevronRight size={13} />
            </button>
            <small>Tracking since {data.tracking_start}</small>
          </div>
        </aside>
      )}

      <main className="main-content">
        {expanded ? (
          <div className="page-heading">
            <div>
              <span className="eyebrow">A CLEARER PICTURE</span>
              <h1>
                {tab === "overview"
                  ? "Your month, at a glance."
                  : tab === "transactions"
                    ? "Every little detail."
                    : "Money on its way back."}
              </h1>
            </div>
            <div className="heading-controls">
              {tab === "deposits" ? (
                <>
                  <span className="scope-note">All dates</span>
                  <select
                    aria-label="Account filter"
                    value={account}
                    onChange={(e) => setAccount(e.target.value)}
                  >
                    <option value="all">All accounts</option>
                    {data.accounts
                      .filter((a) => a.selected)
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.institution} · {a.mask}
                        </option>
                      ))}
                  </select>
                </>
              ) : (
                <>
                  <div className="spending-view" ref={viewRef}>
                    <button
                      className="spending-view-button"
                      aria-label="Spending view"
                      aria-expanded={viewOpen}
                      onClick={() => setViewOpen((open) => !open)}
                    >
                      Spending view
                      <span>
                        {spendingView.rent && spendingView.robinhood && (spendingView.homeParking || !spendingView.homeParkingDescription)
                          ? "All"
                          : "Custom"}
                      </span>
                      <ChevronDown size={13} />
                    </button>
                    {viewOpen && (
                      <div className="spending-view-menu">
                        <strong>Include in spending</strong>
                        <label>
                          <input
                            type="checkbox"
                            checked={spendingView.rent}
                            onChange={(e) =>
                              setIncluded("rent", e.target.checked)
                            }
                          />
                          Rent
                        </label>
                        <label>
                          <input
                            type="checkbox"
                            checked={spendingView.robinhood}
                            onChange={(e) =>
                              setIncluded("robinhood", e.target.checked)
                            }
                          />
                          Robinhood
                        </label>
                        <label>
                          <input
                            type="checkbox"
                            checked={spendingView.homeParking}
                            onChange={(e) =>
                              setIncluded("homeParking", e.target.checked)
                            }
                          />
                          Home parking
                        </label>
                        <small>Excluded items stay in Transactions.</small>
                      </div>
                    )}
                  </div>
                  <select
                    aria-label="Account filter"
                    value={account}
                    onChange={(e) => setAccount(e.target.value)}
                  >
                    <option value="all">All accounts</option>
                    {data.accounts
                      .filter((a) => a.selected)
                      .map((a) => (
                        <option value={a.id} key={a.id}>
                          {a.institution} · {a.mask}
                        </option>
                      ))}
                  </select>
                  <select
                    aria-label="Selected month"
                    value={month}
                    onChange={(e) => {
                      setMonth(e.target.value);
                    }}
                  >
                    {data.months.map((m) => (
                      <option key={m.month} value={m.month}>
                        {monthLabel(m.month)}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="compact-summary">
            <div>
              <button
                className="month-heading"
                onClick={() => void resize(true)}
              >
                {monthLabel(month)}
                <ChevronDown size={12} />
              </button>
              <div className="quick-account">
                <span>
                  {account === "all" ? "All accounts" : accountName(account)}
                </span>
                {account !== "all" && (
                  <button
                    className="text-button"
                    onClick={() => setAccount("all")}
                  >
                    All accounts
                  </button>
                )}
              </div>
              <div className="quick-spent">
                {money(summary.spending_cents)}
                <span>
                  spent
                  {Object.values(spendingView).some((included) => !included)
                    ? " · filtered"
                    : ""}
                </span>
              </div>
            </div>
            <button
              className={`quick-income ${flow === "income" ? "selected" : ""}`}
              onClick={() => setFlow(flow === "income" ? "spending" : "income")}
            >
              <span>
                <ArrowDownLeft size={12} />
                Money received
              </span>
              <strong>{money(summary.income_cents)}</strong>
            </button>
          </div>
        )}

        {!expanded ? (
          <div className="quick-body">
            <section className="quick-ledger">
              <div className="quick-table-heading">
                <span>Date</span>
                <span>Category</span>
                <span>
                  {flow === "income" ? "Sender" : "Merchant"}
                  {flow === "income" && (
                    <button onClick={() => setFlow("spending")}>
                      Show spending
                    </button>
                  )}
                </span>
              </div>
              <div className="quick-scroll">
                {visible.length ? (
                  visible.map((e) => (
                    <button
                      className="quick-row"
                      key={e.id}
                      onClick={() => setDetail(e)}
                    >
                      <span className="row-date">{dateLabel(e.date)}</span>
                      <span
                        className={`row-category ${!e.category ? "blank" : ""}`}
                      >
                        {e.kind === "income"
                          ? "Money received"
                          : (e.category ?? "—")}
                      </span>
                      <span className="row-merchant">
                        <b>{e.merchant}</b>
                        {sharedLabel(e, data) && (
                          <small className="shared-badge">
                            {sharedLabel(e, data)}
                          </small>
                        )}
                        <small
                          className={
                            e.income_cents > 0 || e.spending_cents < 0
                              ? "positive"
                              : ""
                          }
                        >
                          {e.income_cents > 0
                            ? `+${money(Math.abs(e.amount_cents))}`
                            : money(rowAmount(e))}
                        </small>
                      </span>
                    </button>
                  ))
                ) : (
                  <div className="quick-empty">
                    <p>
                      {activeBanks.length
                        ? initializing
                          ? "Bank history is still importing."
                          : "No posted transactions for this month and account."
                        : "Your spending, all together."}
                    </p>
                    <button
                      className="text-button"
                      onClick={() =>
                        activeBanks.length
                          ? setFlow(flow === "spending" ? "income" : "spending")
                          : setModal("connections")
                      }
                    >
                      {activeBanks.length
                        ? "Switch spending / received"
                        : "Connect your banks"}
                      <ArrowUpRight size={12} />
                    </button>
                    {account !== "all" && (
                      <button
                        className="text-button"
                        onClick={() => setAccount("all")}
                      >
                        All accounts
                      </button>
                    )}
                    {!data.demo && !activeBanks.length && (
                      <button
                        className="subtle-button"
                        onClick={() => void toggleDemo(true)}
                      >
                        Explore sample data
                      </button>
                    )}
                  </div>
                )}
              </div>
            </section>
            <section className="month-history">
              <div className="month-table-heading">
                <span>Month</span>
                <span>Spending</span>
              </div>
              {monthSummaries.map((m) => (
                <button
                  key={m.month}
                  className={`month-row ${month === m.month ? "active" : ""}`}
                  onClick={() => {
                    setMonth(m.month);
                    setFlow("spending");
                  }}
                >
                  <span>
                    {monthLabel(m.month, true)}
                    <small>{m.month.slice(0, 4)}</small>
                  </span>
                  <strong>{money(m.spending_cents)}</strong>
                </button>
              ))}
              {data.months.length < 2 && (
                <p className="history-hint">
                  Your monthly history builds here.
                </p>
              )}
            </section>
          </div>
        ) : (
          <div className="page-scroll" ref={pageRef}>
            {tab !== "deposits" && excludedNames.length > 0 && (
              <p className="scope-note">
                Excluding {excludedNames.join(", ")} from spending totals.
                Transactions remain visible.
              </p>
            )}
            {!data.accounts.length && (
              <div className="welcome-panel">
                <div className="welcome-icon">
                  <Landmark size={23} />
                </div>
                <h2>A home for your spending.</h2>
                <p>
                  Bring your bank accounts together. See purchases once, keep
                  repayments out, and make sense of your month.
                </p>
                <button
                  className="button primary"
                  onClick={() => setModal("connections")}
                >
                  Connect your first bank <ArrowUpRight size={15} />
                </button>
                <button
                  className="text-button"
                  onClick={() => void toggleDemo(true)}
                >
                  Take a look with sample data
                </button>
              </div>
            )}
            {tab === "overview" && (
              <>
                <div className="summary-grid">
                  <SummaryCard
                    label="Total spending"
                    value={money(summary.spending_cents)}
                    sub="After refunds and linked repayments"
                  />
                  <SummaryCard
                    label="Money received"
                    value={money(summary.income_cents)}
                    sub="Linked repayments excluded"
                    positive
                  />
                  <SummaryCard
                    label="Received − spent"
                    value={money(summary.income_cents - summary.spending_cents)}
                    sub="Spending summary, not bank balance"
                  />
                </div>
                <section className="chart-panel panel">
                  <div className="section-heading">
                    <div>
                      <h2>How the month is going</h2>
                      <p>Cumulative posted spending</p>
                    </div>
                    <span className="chart-legend">
                      <i />
                      {monthLabel(month, true)}
                    </span>
                  </div>
                  <Trend entries={monthEntries} month={month} />
                </section>
                <div className="breakdown-grid">
                  <section className="panel category-panel">
                    <div className="section-heading">
                      <div>
                        <h2>
                          {overviewCategory
                            ? overviewCategory
                            : "Where it went"}
                        </h2>
                        <p>
                          {overviewCategory
                            ? "Merchants in this category"
                            : "Spending by category"}
                        </p>
                      </div>
                      {overviewCategory && (
                        <IconButton
                          label="Back to categories"
                          onClick={() => {
                            setOverviewCategory(null);
                          }}
                        >
                          <ArrowLeft size={16} />
                        </IconButton>
                      )}
                    </div>
                    {overviewCategory ? (
                      <Breakdown
                        items={groups(
                          monthEntries.filter(
                            (e) =>
                              (e.category ?? "Uncategorized") ===
                              overviewCategory,
                          ),
                          (e) => e.merchant,
                        )}
                        onClick={(name) => {
                          openLedger({
                            category: overviewCategory,
                            merchant: name,
                            type: "spending",
                            scope: "report",
                          });
                        }}
                      />
                    ) : (
                      <Breakdown
                        items={categories}
                        colors
                        onClick={(name) => {
                          setOverviewCategory(name);
                        }}
                      />
                    )}
                  </section>
                  <section className="panel recent-panel">
                    <div className="section-heading">
                      <div>
                        <h2>Latest activity</h2>
                        <p>Small things add up.</p>
                      </div>
                      <button
                        className="text-button"
                        onClick={() => {
                          openLedger();
                        }}
                      >
                        View all
                        <ChevronRight size={12} />
                      </button>
                    </div>
                    {monthEntries
                      .filter(
                        (e) => e.spending_cents !== 0 || e.income_cents !== 0,
                      )
                      .slice(0, 5)
                      .map((e) => (
                        <button
                          className="activity-row"
                          key={e.id}
                          onClick={() => setDetail(e)}
                        >
                          <span className="merchant-avatar">
                            {e.merchant[0]}
                          </span>
                          <span>
                            <b>{e.merchant}</b>
                            {sharedLabel(e, data) && (
                              <small className="shared-badge">
                                {sharedLabel(e, data)}
                              </small>
                            )}
                            <small>
                              {dateLabel(e.date)} ·{" "}
                              {e.category ?? KIND_LABEL[e.kind]}
                            </small>
                          </span>
                          <strong
                            className={
                              e.income_cents > 0 || e.spending_cents < 0
                                ? "positive"
                                : ""
                            }
                          >
                            {e.income_cents > 0
                              ? `+${money(Math.abs(e.amount_cents))}`
                              : money(e.spending_cents)}
                          </strong>
                        </button>
                      ))}
                    {!latestEntries.length && (
                      <p className="empty-copy">
                        Your latest transactions will appear here.
                      </p>
                    )}
                  </section>
                </div>
                <div className="overview-notes">
                  {reviewEntries.length > 0 && (
                    <button
                      onClick={() => {
                        openLedger({ type: "review" });
                      }}
                    >
                      <CircleHelp size={14} />
                      {reviewEntries.length}{" "}
                      {reviewEntries.length === 1 ? "entry" : "entries"} need
                      review
                      <ChevronRight size={13} />
                    </button>
                  )}
                  <button
                    onClick={() => {
                      openLedger({
                        type: "pending",
                        scope: "pending-spending",
                      });
                    }}
                  >
                    <span className="soft-dot" />
                    {money(summary.pending_cents)} pending{" "}
                    <ChevronRight size={13} />
                  </button>
                  <button onClick={() => setTab("deposits")}>
                    <ShieldCheck size={14} />
                    {money(outstanding)} in refundable deposits
                    <ChevronRight size={13} />
                  </button>
                </div>
              </>
            )}
            {tab === "transactions" && (
              <section className="panel ledger-panel">
                {type === "shared" && (
                  <LinkedCreditsLedger
                    data={data}
                    action={act}
                    onView={setDetail}
                  />
                )}
                {origin && (
                  <div className="ledger-context">
                    <button className="text-button" onClick={backOverview}>
                      <ArrowLeft size={14} /> Back to{" "}
                      {origin.category ?? "Overview"}
                    </button>
                    <span>
                      Overview{origin.category ? ` → ${origin.category}` : ""}
                      {merchant ? ` → ${merchant}` : ""}
                    </span>
                  </div>
                )}
                <div className="filter-chips">
                  {query && (
                    <button onClick={() => setQuery("")}>
                      Search: {query} <X size={12} />
                    </button>
                  )}
                  {type !== "all" && (
                    <button onClick={() => setType("all")}>
                      {type} <X size={12} />
                    </button>
                  )}
                  {filters.scope !== "all" && (
                    <button
                      onClick={() =>
                        setFilters((f) => ({ ...f, scope: "all" }))
                      }
                    >
                      {filters.scope === "report"
                        ? "Included in spending"
                        : "Pending spending"}{" "}
                      <X size={12} />
                    </button>
                  )}
                  {filters.allMonths && (
                    <button
                      onClick={() =>
                        setFilters((f) => ({ ...f, allMonths: false }))
                      }
                    >
                      All months <X size={12} />
                    </button>
                  )}
                  {activeFilters && (
                    <button onClick={() => setFilters(freshLedger())}>
                      Clear filters
                    </button>
                  )}
                </div>
                <div className="ledger-context">
                  <span>
                    {visible.length} transactions · Net spending{" "}
                    {money(visible.reduce((n, e) => n + e.spending_cents, 0))}
                  </span>
                </div>
                <div className="ledger-toolbar">
                  <label className="search-field">
                    <Search size={16} />
                    <input
                      aria-label="Search transactions"
                      placeholder="Search merchants, descriptions or notes"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                    {query && (
                      <button
                        aria-label="Clear search"
                        onClick={() => setQuery("")}
                      >
                        <X size={13} />
                      </button>
                    )}
                  </label>
                  <select
                    aria-label="Transaction type"
                    value={type}
                    onChange={(e) => setType(e.target.value)}
                  >
                    <option value="all">All transactions</option>
                    <option value="spending">Spending</option>
                    <option value="income">Money received</option>
                    <option value="shared">Linked repayments / refunds</option>
                    <option value="pending">Pending</option>
                    <option value="excluded">Transfers & deposits</option>
                    <option value="review">Needs review</option>
                    <option value="blank">Uncategorized spending</option>
                  </select>
                  <select
                    aria-label="Category filter"
                    value={category ?? ""}
                    onChange={(e) => {
                      setCategory(e.target.value || null);
                      setMerchant(null);
                    }}
                  >
                    <option value="">All categories</option>
                    {data.preferences.categories.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                    <option>Uncategorized</option>
                  </select>
                </div>
                {(category || merchant) && (
                  <div className="filter-chips">
                    {category && (
                      <button
                        onClick={() => {
                          setCategory(null);
                          setMerchant(null);
                        }}
                      >
                        {category}
                        <X size={12} />
                      </button>
                    )}
                    {merchant && (
                      <button onClick={() => setMerchant(null)}>
                        {merchant}
                        <X size={12} />
                      </button>
                    )}
                  </div>
                )}
                <div className="ledger-table-wrap">
                  <table className="ledger-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Merchant / sender</th>
                        <th>Category</th>
                        <th>Account</th>
                        <th>Amount</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {visible.map((e) => (
                        <tr
                          key={e.id}
                          onClick={() => setDetail(e)}
                          tabIndex={0}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") setDetail(e);
                          }}
                        >
                          <td>{dateLabel(e.date)}</td>
                          <td>
                            <b>{e.merchant}</b>
                            {sharedLabel(e, data) && (
                              <small className="shared-badge">
                                {sharedLabel(e, data)}
                              </small>
                            )}
                            <small>
                              {e.pending
                                ? "Pending · excluded from totals"
                                : KIND_LABEL[e.kind]}
                              {!inSpendingView(e, spendingView)
                                ? " · Excluded from spending view"
                                : ""}
                              {e.needs_review ? " · Review needed" : ""}
                            </small>
                          </td>
                          <td>{e.category ?? "—"}</td>
                          <td className="account-cell">
                            {accountName(e.account_id)}
                          </td>
                          <td
                            className={`amount-cell ${e.income_cents > 0 || e.spending_cents < 0 ? "positive" : ""}`}
                          >
                            {e.amount_cents < 0 ? "+" : ""}
                            {money(Math.abs(rowAmount(e)))}
                          </td>
                          <td>
                            <ChevronRight size={13} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!visible.length && (
                    <div className="empty-copy">
                      <p>
                        {initializing
                          ? "Bank history is still importing. Totals may be incomplete."
                          : activeFilters
                            ? "No transactions match these filters."
                            : "No transactions in this month for this account."}
                      </p>
                      {activeFilters && (
                        <button
                          className="button"
                          onClick={() => setFilters(freshLedger())}
                        >
                          Clear filters
                        </button>
                      )}
                      {account !== "all" && (
                        <button
                          className="button"
                          onClick={() => setAccount("all")}
                        >
                          All accounts
                        </button>
                      )}
                      {!filters.allMonths && (
                        <button
                          className="button"
                          onClick={() =>
                            setFilters((f) => ({ ...f, allMonths: true }))
                          }
                        >
                          Search all months
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <div className="ledger-count">
                  {visible.length} transactions · Posting dates · USD
                </div>
              </section>
            )}
            {tab === "deposits" && (
              <>
                <div className="deposit-intro">
                  <div>
                    <span className="eyebrow">
                      REFUNDABLE DEPOSITS OUTSTANDING
                    </span>
                    <div className="deposit-total">{money(outstanding)}</div>
                  </div>
                  <p>
                    Pending holds never count as spending. Posted charges count
                    unless you confirm a refundable deposit. Link returns here
                    as they arrive.
                  </p>
                </div>
                <div className="deposit-grid">
                  {data.deposits
                    .filter(
                      (d) => account === "all" || d.account_id === account,
                    )
                    .map((d) => (
                      <button
                        key={d.id}
                        className={`panel deposit-card ${!d.active ? "warning-card" : ""}`}
                        onClick={() => setDepositDetail(d)}
                      >
                        <div>
                          <span className="merchant-avatar">
                            <ShieldCheck size={18} />
                          </span>
                          <span
                            className={`small-badge ${d.outstanding_cents === 0 ? "settled" : ""}`}
                          >
                            {!d.active
                              ? "Review needed"
                              : d.outstanding_cents === 0
                                ? "Settled"
                                : "Awaiting return"}
                          </span>
                        </div>
                        <h2>{d.merchant}</h2>
                        <p>
                          {dateLabel(d.date)} · {accountName(d.account_id)}
                        </p>
                        <strong>{money(d.outstanding_cents)}</strong>
                        <span className="muted"> outstanding</span>
                        <div className="deposit-progress">
                          <i
                            style={{
                              width: `${Math.min(100, (100 * (d.returned_cents + d.retained_cents)) / d.amount_cents)}%`,
                            }}
                          />
                        </div>
                        <div className="deposit-card-footer">
                          <span>{money(d.returned_cents)} returned</span>
                          <ChevronRight size={15} />
                        </div>
                        {d.warning && <p className="error-text">{d.warning}</p>}
                      </button>
                    ))}
                </div>
                {!data.deposits.some(
                  (d) => account === "all" || d.account_id === account,
                ) && (
                  <div className="panel empty-copy">
                    <ShieldCheck size={25} />
                    <h3>
                      {account === "all"
                        ? "No confirmed deposits"
                        : "No deposits for this account"}
                    </h3>
                    {account !== "all" && (
                      <button
                        className="button"
                        onClick={() => setAccount("all")}
                      >
                        All accounts
                      </button>
                    )}
                    <p>
                      Open a posted transaction and choose “Mark refundable
                      deposit” when you know it will be returned.
                    </p>
                    <button className="button" onClick={() => openLedger()}>
                      Find a transaction
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </main>
      <footer className="statusbar">
        <button onClick={() => setModal("connections")}>
          <span
            className={`status-dot ${hasErrors ? "warning" : initializing ? "loading" : ""}`}
          />
          {data.demo
            ? "Sample data"
            : hasErrors
              ? "Bank needs attention"
              : initializing
                ? "Importing bank history…"
                : lastSync
                  ? `Synced ${relativeTime(lastSync).toLowerCase()}`
                  : "Connect your banks"}
        </button>
        {!expanded && summary.pending_cents > 0 && (
          <span className="pending-note">
            {money(summary.pending_cents, false)} pending
          </span>
        )}
        <div className="footer-actions">
          <IconButton label="Export transactions" onClick={() => void openExport()}><Download size={13}/></IconButton>
          <IconButton
            label="Refresh bank data"
            disabled={busy}
            onClick={() => void sync()}
          >
            <RefreshCw size={13} className={busy ? "spin" : ""} />
          </IconButton>
          <IconButton
            label="Always on top"
            active={data.preferences.always_on_top}
            onClick={() =>
              void act("set_preferences", {
                launchAtLogin: data.preferences.launch_at_login,
                alwaysOnTop: !data.preferences.always_on_top,
              })
            }
          >
            <Pin size={13} />
          </IconButton>
          <button onClick={() => void resize(!expanded)}>
            {expanded ? "Quick view" : "Dashboard"}
            {expanded ? <Minimize2 size={12} /> : <ArrowUpRight size={13} />}
          </button>
        </div>
      </footer>
      {toast && (
        <div className="toast" role="status">
          <span>{toast}</span>
          <button
            aria-label="Dismiss notification"
            onClick={() => setToast("")}
          >
            <X size={14} />
          </button>
        </div>
      )}
      {exportError && <div className="toast" role="alert" onClick={()=>setExportError("")}>{exportError}</div>}
      {exportData && <Modal title="Export transactions" onClose={()=>setExportData(null)}><ExportDialog data={exportData} month={month} onClose={()=>setExportData(null)}/></Modal>}
      {modal === "connections" && (
        <Connections
          data={data}
          action={act}
          onClose={() => setModal(null)}
          onSample={() => {
            setModal(null);
            void toggleDemo(!data.demo);
          }}
          onToast={setToast}
          refresh={reload}
        />
      )}
      {modal === "settings" && (
        <Settings
          data={data}
          action={act}
          onClose={() => setModal(null)}
          openRules={() => setModal("rules")}
        />
      )}
      {modal === "rules" && (
        <Rules data={data} action={act} onClose={() => setModal(null)} />
      )}
      {detail && (
        <TransactionDetail
          saveDetails={async (args) => {
            await command("save_transaction_details", args);
            await reload();
            setToast("Changes saved");
          }}
          key={detail.id}
          unavailable={!data.entries.some((e) => e.id === detail.id)}
          onView={(e) => {
            setDetailHistory((h) => [...h, detail]);
            setDetail(e);
          }}
          backLabel={
            detailHistory.length ? "Back to previous transaction" : undefined
          }
          entry={data.entries.find((e) => e.id === detail.id) ?? detail}
          data={data}
          action={act}
          onClose={() => {
            const previous = detailHistory.at(-1);
            setDetail(previous ?? null);
            setDetailHistory((h) => h.slice(0, -1));
          }}
          onDeposit={(d) => {
            setDetail(null);
            setDepositDetail(d);
          }}
        />
      )}
      {depositDetail && (
        <DepositDetail
          deposit={
            data.deposits.find((d) => d.id === depositDetail.id) ??
            depositDetail
          }
          data={data}
          action={act}
          onClose={() => setDepositDetail(null)}
        />
      )}
    </div>
  );
}

function SummaryCard({
  label,
  value,
  sub,
  positive = false,
}: {
  label: string;
  value: string;
  sub: string;
  positive?: boolean;
}) {
  return (
    <section className="summary-card">
      <span>{label}</span>
      <strong className={positive ? "positive" : ""}>{value}</strong>
      <small>{sub}</small>
    </section>
  );
}
function Breakdown({
  items,
  onClick,
  colors = false,
}: {
  items: [string, number][];
  onClick: (s: string) => void;
  colors?: boolean;
}) {
  const max = Math.max(1, ...items.map(([, v]) => Math.abs(v)));
  return (
    <div className="breakdown-list">
      {items.map(([label, amount], i) => (
        <button
          className="breakdown-row"
          key={label}
          onClick={() => onClick(label)}
        >
          <div>
            <span>
              {colors && (
                <i style={{ background: COLORS[i % COLORS.length] }} />
              )}
              {label}
            </span>
            <strong>
              {money(amount)}
              <ChevronRight size={12} />
            </strong>
          </div>
          <div className="bar-track">
            <i
              style={{
                width: `${(100 * Math.abs(amount)) / max}%`,
                background: colors ? COLORS[i % COLORS.length] : "#279776",
              }}
            />
          </div>
        </button>
      ))}
      {!items.length && (
        <p className="empty-copy">Posted spending will appear here.</p>
      )}
    </div>
  );
}
function Trend({ entries, month }: { entries: Entry[]; month: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const last = new Date(`${month}-01T12:00:00`);
  const length =
    month === currentMonth()
      ? Number(chicagoDate().slice(8, 10))
      : new Date(last.getFullYear(), last.getMonth() + 1, 0).getDate();
  let sum = 0;
  const values = Array.from({ length: Math.max(2, length) }, (_, i) => {
    sum += entries
      .filter((e) => Number(e.date.slice(8, 10)) === i + 1)
      .reduce((s, e) => s + e.spending_cents, 0);
    return sum;
  });
  const min = Math.min(0, ...values),
    max = Math.max(100, ...values),
    range = Math.max(100, max - min);
  const x = (i: number) => 18 + (i / (values.length - 1)) * 762;
  const y = (v: number) => 154 - ((v - min) / range) * 130;
  const line = values
    .map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`)
    .join(" ");
  const index = hover ?? values.length - 1;
  return (
    <div className="trend">
      <div className="trend-value">
        {hover !== null ? (
          <>
            {dateLabel(`${month}-${String(index + 1).padStart(2, "0")}`)}{" "}
            <b>{money(values[index])}</b>
          </>
        ) : (
          <span>
            {money(values.at(-1) ?? 0)} <small>so far</small>
          </span>
        )}
      </div>
      <svg
        viewBox="0 0 850 185"
        role="img"
        aria-label={`Cumulative spending in ${monthLabel(month)}`}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          setHover(
            Math.max(
              0,
              Math.min(
                values.length - 1,
                Math.round(
                  ((((event.clientX - rect.left) / rect.width) * 850 - 18) /
                    762) *
                    (values.length - 1),
                ),
              ),
            ),
          );
        }}
      >
        {[0, 0.5, 1].map((n) => (
          <g key={n}>
            <line
              x1="18"
              x2="780"
              y1={y(min + range * n)}
              y2={y(min + range * n)}
              stroke="#edf0ed"
              strokeDasharray="3 5"
            />
            <text
              x="797"
              y={y(min + range * n) + 4}
              fill="#8d948f"
              fontSize="10"
            >
              {money(min + range * n, false)}
            </text>
          </g>
        ))}
        <path
          d={line}
          fill="none"
          stroke="#008b57"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {hover !== null && (
          <line
            x1={x(index)}
            x2={x(index)}
            y1="15"
            y2="158"
            stroke="#a8b9af"
            strokeDasharray="3 4"
          />
        )}
        <circle
          cx={x(index)}
          cy={y(values[index])}
          r="3.5"
          fill="#008b57"
          stroke="white"
          strokeWidth="2"
        />
        <text x="18" y="181" fill="#8d948f" fontSize="10">
          {monthLabel(month, true)} 1
        </text>
        <text x="780" y="181" textAnchor="end" fill="#8d948f" fontSize="10">
          {monthLabel(month, true)} {length}
        </text>
      </svg>
    </div>
  );
}

function Connections({
  data,
  action,
  onClose,
  onSample,
  onToast,
  refresh,
}: {
  data: Snapshot;
  action: Action;
  onClose: () => void;
  onSample: () => void;
  onToast: (s: string) => void;
  refresh: () => Promise<void>;
}) {
  const [client, setClient] = useState(""),
    [secret, setSecret] = useState(""),
    [environment, setEnvironment] = useState(data.preferences.environment),
    [saving, setSaving] = useState(false),
    [progress, setProgress] = useState<LinkProgress | null>(null);
  useEffect(() => {
    let live = true;
    const poll = async () => {
      try {
        const p = await command<LinkProgress | null>("get_link_progress");
        if (live) setProgress(p);
        if (p?.status === "complete") await refresh();
      } catch {}
    };
    void poll();
    const interval = setInterval(() => void poll(), 3000);
    return () => {
      live = false;
      clearInterval(interval);
    };
  }, []);
  async function connect(id: string | null) {
    setSaving(true);
    try {
      setProgress(
        await command<LinkProgress>("begin_link", { reconnectId: id }),
      );
    } catch (e) {
      onToast(String(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Modal title="Your accounts" onClose={onClose} wide>
      <div className="connection-intro">
        <ShieldCheck size={20} />
        <p>
          Read-only bank access. Transactions are stored on this Mac;
          credentials are kept in macOS Keychain.
        </p>
      </div>
      {data.demo && (
        <div className="notice">
          These are fictional accounts.{" "}
          {native ? (
            <button onClick={onSample}>
              Leave sample mode to connect your banks
            </button>
          ) : (
            "Open the installed Mac app to connect your real banks."
          )}
        </div>
      )}
      {data.connections.map((c) => (
        <section className="connection-card" key={c.id}>
          <div className="connection-title">
            <span
              className={`bank-initial ${c.institution === "Chase" ? "chase" : ""}`}
            >
              {c.institution.slice(0, 1).toUpperCase()}
            </span>
            <div>
              <b>{c.institution}</b>
              <small>
                {c.disconnected
                  ? "Disconnected"
                  : c.environment === "sandbox"
                    ? "Sandbox · test accounts"
                    : data.demo
                      ? "Sample connection"
                      : "Connected"}
              </small>
            </div>
            {!data.demo && !c.disconnected && (
              <button
                className="text-button"
                disabled={saving}
                onClick={() => void connect(c.id)}
              >
                Reconnect
                <ExternalLink size={12} />
              </button>
            )}
          </div>
          {data.accounts
            .filter((a) => a.connection_id === c.id)
            .map((a) => (
              <label className="account-toggle" key={a.id}>
                <input
                  type="checkbox"
                  checked={a.selected}
                  onChange={(e) =>
                    void action("set_account_selected", {
                      id: a.id,
                      selected: e.target.checked,
                    })
                  }
                />
                <span>
                  {a.name}
                  <small>
                    {a.subtype || (a.kind === "credit" ? "Credit" : a.name)} · {a.mask}
                  </small>
                </span>
              </label>
            ))}
          <div className="freshness">
            <span>
              App synced <b>{relativeTime(c.last_sync)}</b>
            </span>
            <span>
              Bank data <b>{relativeTime(c.bank_updated_at)}</b>
            </span>
          </div>
          {c.readiness !== "HISTORICAL_UPDATE_COMPLETE" && (
            <p className="notice">
              {c.readiness === "NOT_READY"
                ? "Initial bank history is loading. An empty list does not mean you have no spending."
                : "Recent data imported; finishing history. Totals may be incomplete."}
            </p>
          )}
          {c.last_error && <p className="error-text">{c.last_error}</p>}
          {!c.refresh_available && (
            <p className="muted small">
              Using the provider’s regularly updated feed; on-demand refresh is
              unavailable.
            </p>
          )}
        </section>
      ))}
      {!data.demo && (
        <>
          {!data.credentials_configured ? (
            <form
              className="credentials-form"
              onSubmit={async (e: FormEvent) => {
                e.preventDefault();
                setSaving(true);
                if (
                  await action("save_credentials", {
                    clientId: client,
                    secret,
                    environment,
                  })
                ) {
                  setClient("");
                  setSecret("");
                  onToast(
                    "Credentials saved to Keychain. Connect a bank below.",
                  );
                }
                setSaving(false);
              }}
            >
              <h3>1. Set up Plaid</h3>
              <p>
                Create a Plaid developer account and activate eligible Trial or Production access
                with Transactions. Enter your Client ID and Production secret. The app cannot
                inspect your billing plan.
              </p>
              <div className="resource-links">
                <ResourceLink
                  resource="signup"
                  href="https://dashboard.plaid.com/signup"
                >
                  Create Plaid account
                </ResourceLink>
                <ResourceLink
                  resource="trial"
                  href="https://support.plaid.com/hc/en-us/articles/39994173227159-What-is-the-Plaid-Trial-plan"
                >
                  Free Trial details
                </ResourceLink>
                <ResourceLink resource="keys" href="https://dashboard.plaid.com/developers/keys">Get API credentials</ResourceLink>
              </div>
              <details><summary>Advanced options</summary><label>
                Environment
                <select
                  value={environment}
                  onChange={(e) => setEnvironment(e.target.value)}
                >
                  <option value="production">Production · real accounts</option>
                  <option value="sandbox">Sandbox · test accounts</option>
                </select>
              </label></details>
              <label>
                Client ID
                <input
                  autoComplete="off"
                  spellCheck={false}
                  value={client}
                  onChange={(e) => setClient(e.target.value)}
                  required
                />
              </label>
              <label>
                Plaid secret
                <input
                  type="password"
                  autoComplete="new-password"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  required
                />
              </label>
              <button
                className="button primary"
                type="submit"
                disabled={saving}
              >
                {saving ? "Saving…" : "Save to Keychain"}
              </button>
            </form>
          ) : (
            <div className="connect-actions">
              <button
                className="button primary"
                disabled={saving || progress?.status === "waiting"}
                onClick={() => void connect(null)}
              >
                <Plus size={15} />
                {saving ? "Opening…" : data.connections.length ? "Connect another bank" : "2. Connect a bank"}
              </button>
              <p>
                Choose your checking, savings, or credit accounts. Use Reconnect
                for an existing bank; free Trial slots are lifetime connections.
              </p>
              <details>
                <summary>Update Plaid credentials</summary>
                <form
                  className="credentials-form"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (
                      await action("save_credentials", {
                        clientId: client,
                        secret,
                        environment,
                      })
                    ) {
                      setClient("");
                      setSecret("");
                      onToast("Keychain credentials updated.");
                    }
                  }}
                >
                  <label>
                    Environment
                    <select
                      value={environment}
                      onChange={(e) => setEnvironment(e.target.value)}
                    >
                      <option value="production">Production</option>
                      <option value="sandbox">Sandbox</option>
                    </select>
                  </label>
                  <label>
                    Client ID
                    <input
                      value={client}
                      onChange={(e) => setClient(e.target.value)}
                      required
                    />
                  </label>
                  <label>
                    Secret
                    <input
                      type="password"
                      value={secret}
                      onChange={(e) => setSecret(e.target.value)}
                      required
                    />
                  </label>
                  <button className="button" type="submit">
                    Update Keychain
                  </button>
                </form>
              </details>
            </div>
          )}
          {progress && (
            <div
              className={`notice ${progress.status === "error" ? "error-text" : ""}`}
            >
              <p>{progress.message}</p>
              {progress.status === "waiting" && (
                <button
                  className="text-button"
                  onClick={async () => {
                    await command("cancel_link");
                    setProgress(null);
                  }}
                >
                  Cancel connection
                </button>
              )}
            </div>
          )}
          <div className="connection-help">
            <p>
              Daily updates target 9 a.m. Chicago time while the app is running,
              and catch up after sleep or a network outage.
            </p>
            <details>
              <summary>If the free connection is unavailable</summary>
              <p>
                Check the provider error and Trial eligibility first. Paid
                options include{" "}
                <ResourceLink
                  resource="simplefin"
                  href="https://beta-bridge.simplefin.org/"
                >
                  SimpleFIN
                </ResourceLink>{" "}
                ($1.50/month or $15/year plus tax, subject to bank coverage) and{" "}
                <ResourceLink
                  resource="pricing"
                  href="https://plaid.com/pricing/"
                >
                  Plaid paid access
                </ResourceLink>{" "}
                at confirmed pricing. This app does not enroll you in either.
              </p>
            </details>
          </div>
        </>
      )}
      <div className="modal-footer">
        <button className="text-button" onClick={onSample}>
          {data.demo ? "Return to my ledger" : "Explore sample data"}
        </button>
        <button className="button" onClick={onClose}>
          {data.connections.length ? "Continue to dashboard" : "Set up later"}
        </button>
      </div>
    </Modal>
  );
}

function Settings({
  data,
  action,
  onClose,
  openRules,
}: {
  data: Snapshot;
  action: Action;
  onClose: () => void;
  openRules: () => void;
}) {
  const [newCategory, setNewCategory] = useState(""),
    [editing, setEditing] = useState<string | null>(null),
    [name, setName] = useState("");
  return (
    <Modal title="Make it yours" onClose={onClose}>
      <div className="settings-section">
        <h3>Desktop</h3>
        <label className="switch-row">
          <span>
            Always on top<small>Keep the quick view above other windows.</small>
          </span>
          <input
            type="checkbox"
            checked={data.preferences.always_on_top}
            onChange={(e) =>
              void action("set_preferences", {
                alwaysOnTop: e.target.checked,
                launchAtLogin: data.preferences.launch_at_login,
              })
            }
          />
        </label>
        <label className="switch-row">
          <span>
            Launch at login
            <small>Start in the menu bar and keep daily updates running.</small>
          </span>
          <input
            type="checkbox"
            checked={data.preferences.launch_at_login}
            onChange={(e) =>
              void action("set_preferences", {
                alwaysOnTop: data.preferences.always_on_top,
                launchAtLogin: e.target.checked,
              })
            }
          />
        </label>
      </div>
      <div className="settings-section">
        <h3>Home parking</h3>
        <form onSubmit={async e => {
          e.preventDefault();
          const value = new FormData(e.currentTarget).get("parking") as string;
          await action("set_preferences", { launchAtLogin: data.preferences.launch_at_login, alwaysOnTop: data.preferences.always_on_top, homeParkingDescription: value });
        }}>
          <label>Exact statement description<input name="parking" defaultValue={data.preferences.home_parking_description ?? ""} placeholder="Optional home parking description" /></label>
          <p>Matching transactions follow the Home parking switch in Spending view. Leave blank to disable matching.</p>
          <button className="button" type="submit">Save parking rule</button>
        </form>
      </div>
      <div className="settings-section">
        <h3>Spending categories</h3>
        <p>
          Rename a category or add your own. Merchant rules and past assignments
          follow renames.
        </p>
        <div className="category-settings">
          {data.preferences.categories.map((c, i) => (
            <div key={c}>
              <span
                className="category-dot"
                style={{ background: COLORS[i % COLORS.length] }}
              />
              {editing === c ? (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (await action("rename_category", { old: c, new: name }))
                      setEditing(null);
                  }}
                >
                  <input
                    aria-label="New category name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    autoFocus
                  />
                  <button aria-label="Save category name" type="submit">
                    <Check size={15} />
                  </button>
                  <button
                    aria-label="Cancel rename"
                    type="button"
                    onClick={() => setEditing(null)}
                  >
                    <X size={15} />
                  </button>
                </form>
              ) : (
                <>
                  <span>{c}</span>
                  <button
                    className="text-button"
                    onClick={() => {
                      setEditing(c);
                      setName(c);
                    }}
                  >
                    Rename
                  </button>
                </>
              )}
            </div>
          ))}
        </div>
        <form
          className="inline-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await action("add_category", { name: newCategory }))
              setNewCategory("");
          }}
        >
          <input
            aria-label="New category"
            placeholder="New category"
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value)}
            required
            maxLength={48}
          />
          <button className="button" type="submit">
            <Plus size={14} />
            Add
          </button>
        </form>
      </div>
      <button className="settings-link" onClick={openRules}>
        Merchant rules
        <ChevronRight size={15} />
      </button>
      <p className="settings-note">
        USD · Posting dates · Tracking since {data.tracking_start}
        <br />
        Closing the window keeps updates running. Quit Spending from its
        menu-bar icon to stop the app.
      </p>
    </Modal>
  );
}

function Rules({
  data,
  action,
  onClose,
}: {
  data: Snapshot;
  action: Action;
  onClose: () => void;
}) {
  const [merchant, setMerchant] = useState(""),
    [category, setCategory] = useState<string | null>(
      data.preferences.categories[0],
    ),
    [deposit, setDeposit] = useState(false);
  return (
    <Modal title="Merchant rules" onClose={onClose}>
      <p className="modal-copy">
        Rules match the exact bank-provided merchant name. Your per-transaction
        corrections take priority. Outgoing Zelle, wires, and ATM withdrawals
        stay blank until manually assigned.
      </p>
      <div className="rule-list">
        {data.rules.map((r) => (
          <div key={r.id}>
            <span>
              <b>{r.merchant}</b>
              <small>
                {r.refundable_deposit
                  ? "Confirmed refundable deposits"
                  : (r.category ?? "Leave category blank")}
              </small>
            </span>
            <IconButton
              label={`Delete rule for ${r.merchant}`}
              onClick={() => void action("delete_merchant_rule", { id: r.id })}
            >
              <Trash2 size={14} />
            </IconButton>
          </div>
        ))}
        {!data.rules.length && (
          <p className="muted">
            No custom rules yet. Target defaults to Groceries + Misc.
          </p>
        )}
      </div>
      <form
        className="rule-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            await action("save_merchant_rule", {
              rule: {
                id: "",
                merchant: merchant.trim(),
                category,
                refundable_deposit: deposit,
              },
            })
          ) {
            setMerchant("");
            setDeposit(false);
          }
        }}
      >
        <h3>Add a rule</h3>
        <label>
          Exact merchant name
          <input
            placeholder="e.g. Target"
            value={merchant}
            onChange={(e) => setMerchant(e.target.value)}
            required
          />
        </label>
        <label>
          Category
          <CategorySelect
            value={category}
            onChange={setCategory}
            categories={data.preferences.categories}
          />
        </label>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={deposit}
            onChange={(e) => setDeposit(e.target.checked)}
          />
          Every matching posted charge is a refundable deposit
        </label>
        {deposit && (
          <p className="notice">
            Use only for a merchant whose matching charges are always refundable
            security deposits. Matching historical charges will also be
            reclassified. Removing the rule keeps deposits already confirmed by
            it.
          </p>
        )}
        <button className="button primary" type="submit">
          Save merchant rule
        </button>
      </form>
    </Modal>
  );
}

function TransactionDetail({
  entry: e,
  unavailable,
  onView,
  backLabel,
  saveDetails,
  data,
  action,
  onClose,
  onDeposit,
}: {
  entry: Entry;
  unavailable: boolean;
  onView: (e: Entry) => void;
  backLabel?: string;
  saveDetails: (args: Record<string, unknown>) => Promise<void>;
  data: Snapshot;
  action: Action;
  onClose: () => void;
  onDeposit: (d: DepositView) => void;
}) {
  const saved = data.corrections[e.id];
  const savedNote = data.user_notes[e.id] ?? "";
  const [category, setCategory] = useState(e.category),
    [kind, setKind] = useState<Kind>(e.kind),
    [userNote, setUserNote] = useState(savedNote),
    [saving, setSaving] = useState(false),
    [confirmClose, setConfirmClose] = useState(false),
    [reset, setReset] = useState(false),
    [nextEntry, setNextEntry] = useState<Entry | null>(null),
    [rule, setRule] = useState(false),
    [depositMode, setDepositMode] = useState(false),
    [depositAmount, setDepositAmount] = useState(
      (e.amount_cents / 100).toFixed(2),
    ),
    [error, setError] = useState("");
  const account = data.accounts.find((a) => a.id === e.account_id);
  const deposit = data.deposits.find(
    (d) =>
      d.transaction_id === e.id ||
      data.deposit_returns.some(
        (r) => r.transaction_id === e.id && r.deposit_id === d.id,
      ) ||
      data.settlements.some(
        (s) => `settlement:${s.id}` === e.id && s.deposit_id === d.id,
      ),
  );
  const derived = ["deposit", "deposit_return", "settlement"].includes(e.kind);
  const baseline = useRef({
    category: e.category,
    kind: e.kind,
    note: savedNote,
    version: `${e.amount_cents}:${e.date}:${e.pending}:${e.currency}`,
  });
  const noteChanged = userNote.trim() !== baseline.current.note;
  const correctionChanged =
    category !== baseline.current.category || kind !== baseline.current.kind;
  const dirty = noteChanged || correctionChanged || rule || reset;
  const stale =
    unavailable ||
    baseline.current.version !==
      `${e.amount_cents}:${e.date}:${e.pending}:${e.currency}`;
  const hasLinks = data.shared_links.some(
    (l) => l.purchase_id === e.id || l.receipt_id === e.id,
  );
  function leave() {
    if (nextEntry) onView(nextEntry);
    else onClose();
  }
  function requestClose() {
    setNextEntry(null);
    if (dirty) setConfirmClose(true);
    else onClose();
  }
  async function save(close = true) {
    if (saving || stale) return false;
    setSaving(true);
    setError("");
    try {
      const correction: Correction = {
        category_set:
          category !== baseline.current.category
            ? true
            : (saved?.category_set ?? false),
        category,
        kind: kind !== baseline.current.kind ? kind : (saved?.kind ?? null),
      };
      await saveDetails({
        transactionId: e.id,
        expected: baseline.current.version,
        note: noteChanged ? userNote : null,
        correction: correctionChanged && !reset ? correction : null,
        reset,
        rule: rule
          ? {
              id: "",
              merchant: e.merchant,
              category,
              refundable_deposit: false,
            }
          : null,
      });
      baseline.current = {
        ...baseline.current,
        note: userNote.trim(),
        category,
        kind,
      };
      setRule(false);
      setReset(false);
      setConfirmClose(false);
      if (close) leave();
      return true;
    } catch (err) {
      setError(String(err));
      return false;
    } finally {
      setSaving(false);
    }
  }
  return (
    <Modal
      title="Transaction details"
      onClose={() => {
        if (!saving) requestClose();
      }}
    >
      {backLabel && (
        <button className="text-button" onClick={requestClose}>
          <ArrowLeft size={14} />
          {backLabel}
        </button>
      )}
      {stale && (
        <p className="error-text" role="alert">
          This transaction changed or is no longer available. Close and reopen
          it before saving. Your draft is still shown below.
        </p>
      )}
      {confirmClose && (
        <div
          className="notice unsaved-prompt"
          role="group"
          aria-label="Unsaved changes"
        >
          <p>Save your changes before leaving?</p>
          <button
            className="button primary"
            disabled={saving || stale}
            onClick={() => void save()}
          >
            Save changes
          </button>
          <button className="button" disabled={saving} onClick={leave}>
            Discard
          </button>
          <button
            className="text-button"
            onClick={() => {
              setConfirmClose(false);
              setNextEntry(null);
            }}
          >
            Keep editing
          </button>
        </div>
      )}
      <div className="transaction-hero">
        <span className="merchant-avatar large">{e.merchant[0]}</span>
        <h2>{e.merchant}</h2>
        {data.shared_links.some((l) => l.purchase_id === e.id) && (
          <span>Original bank charge</span>
        )}
        <strong className={e.amount_cents < 0 ? "positive" : ""}>
          {e.amount_cents < 0 ? "+" : ""}
          {money(Math.abs(e.amount_cents))}
        </strong>
        <span>
          {dateLabel(e.date)}, {e.date.slice(0, 4)} ·{" "}
          {e.pending ? "Pending" : KIND_LABEL[e.kind]}
        </span>
      </div>
      <dl className="transaction-facts">
        <div>
          <dt>Account</dt>
          <dd>
            {account?.institution} · {account?.name} · {account?.mask}
          </dd>
        </div>
        <div>
          <dt>Statement description</dt>
          <dd className="raw-description">{e.description}</dd>
        </div>
        <div>
          <dt>Category source</dt>
          <dd>
            {e.source}
            {e.confidence && e.confidence !== "UNKNOWN"
              ? ` · ${e.confidence.toLowerCase()} provider confidence`
              : ""}
          </dd>
        </div>
        <div>
          <dt>Counts toward spending</dt>
          <dd>{money(e.spending_cents)}</dd>
        </div>
        <div>
          <dt>Counts as received</dt>
          <dd>{money(e.income_cents)}</dd>
        </div>
      </dl>
      {e.note && <p className="notice">{e.note}</p>}
      <div className="transaction-note">
        <label htmlFor="transaction-user-note">Your note</label>
        <textarea
          id="transaction-user-note"
          aria-label="Your note"
          placeholder="What was this for?"
          value={userNote}
          maxLength={1000}
          rows={3}
          onChange={(event) => {
            setUserNote(event.target.value);
          }}
        />
        <small>Private to this app · saved with Save changes</small>
      </div>
      <SharedCost
        entry={e}
        data={data}
        action={action}
        onView={(other) => {
          if (dirty) {
            setNextEntry(other);
            setConfirmClose(true);
          } else onView(other);
        }}
      />
      {!derived && (
        <div className="detail-edit">
          <label>
            Transaction type
            <select
              disabled={hasLinks}
              value={kind}
              onChange={(event) => {
                setKind(event.target.value as Kind);
                setReset(false);
              }}
            >
              {(
                [
                  "expense",
                  "income",
                  "refund",
                  "transfer",
                  "card_payment",
                  "review",
                ] as Kind[]
              )
                .filter(
                  (k) =>
                    !(
                      (k === "income" || k === "refund") &&
                      e.amount_cents >= 0
                    ) && !(k === "expense" && e.amount_cents < 0),
                )
                .map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABEL[k]}
                  </option>
                ))}
            </select>
          </label>
          {hasLinks && (
            <p className="notice">
              Unlink repayments in Shared cost before changing the transaction
              type.
            </p>
          )}
          {["expense", "refund"].includes(kind) && (
            <>
              <label>
                Category
                <CategorySelect
                  value={category}
                  onChange={(value) => {
                    setCategory(value);
                    setReset(false);
                  }}
                  categories={data.preferences.categories}
                />
              </label>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={rule}
                  onChange={(event) => setRule(event.target.checked)}
                />
                Also save a category rule for {e.merchant}
                <small>
                  Applies to matching existing and future transactions.
                  Individual corrections take priority.
                </small>
              </label>
            </>
          )}
          <button
            className="text-button"
            disabled={hasLinks}
            onClick={() => {
              setReset(true);
              setRule(false);
              setError("");
            }}
          >
            Reset to automatic
          </button>
          {reset && (
            <p className="notice">
              Automatic classification will be restored when you save. Your note
              is preserved.
            </p>
          )}
        </div>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="modal-footer">
        <span>{dirty ? "Unsaved changes" : "Saved on this Mac"}</span>
        <button
          className="button primary"
          disabled={!dirty || saving || stale}
          onClick={() => void save()}
        >
          {saving ? "Saving…" : "Save changes"}
        </button>
      </div>
      {deposit ? (
        <button
          className="settings-link"
          onClick={() => {
            if (dirty) {
              setError(
                "Save or discard your changes before opening deposit details.",
              );
            } else onDeposit(deposit);
          }}
        >
          Manage refundable deposit
          <ChevronRight size={15} />
        </button>
      ) : (
        !e.pending &&
        e.amount_cents > 0 &&
        !derived && (
          <div className="deposit-mark">
            <button
              className="text-button"
              disabled={hasLinks}
              onClick={() => setDepositMode(!depositMode)}
            >
              <ShieldCheck size={14} />
              {hasLinks
                ? "Unlink repayments/refunds before marking a deposit"
                : "Mark refundable deposit"}
              <ChevronDown size={13} />
            </button>
            {depositMode && (
              <form
                onSubmit={async (event) => {
                  event.preventDefault();
                  setError("");
                  try {
                    const amount = cents(depositAmount);
                    if (
                      await action("save_deposit", {
                        deposit: {
                          id: "",
                          transaction_id: e.id,
                          amount_cents: amount,
                          category: e.category,
                          from_rule: false,
                        },
                      })
                    ) {
                      setDepositMode(false);
                    }
                  } catch (err) {
                    setError(String(err));
                  }
                }}
              >
                <p>
                  Only the refundable portion is excluded. Any remainder stays
                  spending in its original posting month.
                </p>
                <label>
                  Refundable amount
                  <input
                    aria-label="Refundable amount"
                    inputMode="decimal"
                    value={depositAmount}
                    onChange={(event) => setDepositAmount(event.target.value)}
                  />
                </label>
                {error && <p className="error-text">{error}</p>}
                <button className="button" type="submit">
                  Confirm refundable portion
                </button>
              </form>
            )}
          </div>
        )
      )}
    </Modal>
  );
}

function DepositDetail({
  deposit: d,
  data,
  action,
  onClose,
}: {
  deposit: DepositView;
  data: Snapshot;
  action: Action;
  onClose: () => void;
}) {
  const [returnId, setReturnId] = useState(""),
    [returnAmount, setReturnAmount] = useState(""),
    [retained, setRetained] = useState(""),
    [settledDate, setSettledDate] = useState(chicagoDate()),
    [category, setCategory] = useState(d.category),
    [error, setError] = useState(""),
    [undo, setUndo] = useState(false);
  const candidates = data.entries.filter(
    (e) =>
      !e.pending &&
      e.amount_cents < 0 &&
      e.kind !== "card_payment" &&
      e.kind !== "transfer" &&
      e.date >= d.date,
  );
  const returns = data.deposit_returns.filter((r) => r.deposit_id === d.id);
  const settlements = data.settlements.filter((s) => s.deposit_id === d.id);
  return (
    <Modal title="Refundable deposit" onClose={onClose}>
      <div className="deposit-detail-heading">
        <h2>{d.merchant}</h2>
        <p>
          {dateLabel(d.date)} · {money(d.amount_cents)} originally refundable
        </p>
        <strong>{money(d.outstanding_cents)}</strong>
        <span> outstanding</span>
      </div>
      {d.warning && <p className="error-text">{d.warning}</p>}
      <div className="allocation-list">
        {returns.map((r) => {
          const e = data.entries.find((e) => e.id === r.transaction_id);
          return (
            <div key={r.id}>
              <ArrowDownLeft size={15} />
              <span>
                <b>{e?.merchant ?? "Bank return"}</b>
                <small>{e ? dateLabel(e.date) : "Transaction updated"}</small>
              </span>
              <strong>{money(r.amount_cents)}</strong>
              <IconButton
                label="Remove return allocation"
                onClick={() => void action("remove_allocation", { id: r.id })}
              >
                <X size={13} />
              </IconButton>
            </div>
          );
        })}
        {settlements.map((s) => (
          <div key={s.id}>
            <ArrowUpRight size={15} />
            <span>
              <b>Confirmed retained amount</b>
              <small>
                {dateLabel(s.date)} · {s.category ?? "Uncategorized"}
              </small>
            </span>
            <strong>{money(s.amount_cents)}</strong>
            <IconButton
              label="Undo retained amount"
              onClick={() => void action("remove_allocation", { id: s.id })}
            >
              <X size={13} />
            </IconButton>
          </div>
        ))}
      </div>
      {d.active && d.outstanding_cents > 0 && (
        <>
          <form
            className="deposit-allocation-form"
            onSubmit={async (e) => {
              e.preventDefault();
              setError("");
              try {
                if (
                  await action("save_deposit_return", {
                    allocation: {
                      id: "",
                      deposit_id: d.id,
                      transaction_id: returnId,
                      amount_cents: cents(returnAmount),
                    },
                  })
                ) {
                  setReturnId("");
                  setReturnAmount("");
                }
              } catch (err) {
                setError(String(err));
              }
            }}
          >
            <h3>Link money returned</h3>
            <p>
              A linked return clears the deposit without becoming income or a
              spending refund.
            </p>
            <label>
              Posted credit
              <select
                aria-label="Deposit return transaction"
                value={returnId}
                onChange={(e) => {
                  setReturnId(e.target.value);
                  const t = candidates.find((t) => t.id === e.target.value);
                  if (t)
                    setReturnAmount(
                      (
                        Math.min(-t.amount_cents, d.outstanding_cents) / 100
                      ).toFixed(2),
                    );
                }}
                required
              >
                <option value="">Choose the actual bank credit</option>
                {candidates.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.date} · {e.merchant} · {money(-e.amount_cents)}
                  </option>
                ))}
              </select>
            </label>
            <div className="inline-form">
              <input
                aria-label="Returned amount"
                inputMode="decimal"
                placeholder="Returned amount"
                value={returnAmount}
                onChange={(e) => setReturnAmount(e.target.value)}
                required
              />
              <button className="button" type="submit">
                Link return
              </button>
            </div>
            {!candidates.length && (
              <p className="muted small">
                No eligible posted credits yet. Refresh after the bank posts the
                return.
              </p>
            )}
          </form>
          <form
            className="deposit-allocation-form"
            onSubmit={async (e) => {
              e.preventDefault();
              setError("");
              try {
                if (
                  await action("save_settlement", {
                    settlement: {
                      id: "",
                      deposit_id: d.id,
                      amount_cents: cents(retained),
                      date: settledDate,
                      category,
                    },
                  })
                )
                  setRetained("");
              } catch (err) {
                setError(String(err));
              }
            }}
          >
            <h3>Confirm money kept</h3>
            <p>
              Use only when the merchant confirms it kept this portion. It
              becomes spending on the settlement date. If a separate bank charge
              already records the cost, don’t enter it again here.
            </p>
            <div className="two-fields">
              <label>
                Amount kept
                <input
                  aria-label="Amount kept"
                  inputMode="decimal"
                  value={retained}
                  onChange={(e) => setRetained(e.target.value)}
                  required
                />
              </label>
              <label>
                Settlement date
                <input
                  type="date"
                  min={d.date}
                  max={chicagoDate()}
                  value={settledDate}
                  onChange={(e) => setSettledDate(e.target.value)}
                  required
                />
              </label>
            </div>
            <label>
              Expense category
              <CategorySelect
                value={category}
                onChange={setCategory}
                categories={data.preferences.categories}
              />
            </label>
            <button className="button" type="submit">
              Confirm retained amount
            </button>
          </form>
        </>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="undo-deposit">
        <button className="text-button danger" onClick={() => setUndo(!undo)}>
          Undo deposit classification
        </button>
        {undo && (
          <div className="notice">
            <p>
              This restores ordinary charge/refund accounting and removes linked
              deposit allocations and settlement entries together.
            </p>
            <button
              className="button"
              onClick={async () => {
                if (await action("remove_deposit", { id: d.id })) onClose();
              }}
            >
              Restore ordinary accounting
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
