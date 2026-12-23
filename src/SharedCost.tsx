import { useState } from "react";
import type { Entry, Snapshot, SharedLink } from "./types";
import { cents, money, dateLabel } from "./format";
type Action = (
  name: string,
  args?: Record<string, unknown>,
) => Promise<boolean>;
export const linkStatus = (l: SharedLink) =>
  l.status === "waiting"
    ? "Waiting to post"
    : l.status === "review"
      ? "Needs review"
      : "Applied";
export const linkEligible = (e: Entry, purchase: boolean, data: Snapshot) =>
  !e.removed &&
  e.currency === "USD" &&
  e.date >= data.tracking_start &&
  (purchase
    ? e.kind === "expense" && e.amount_cents > 0
    : ["income", "refund"].includes(e.kind) && e.amount_cents < 0) &&
  !data.deposits.some((d) => d.transaction_id === e.id) &&
  !data.deposit_returns.some((r) => r.transaction_id === e.id);
export const reserved = (data: Snapshot, id: string, except?: string) =>
  data.shared_links
    .filter(
      (l) => l.id !== except && (l.purchase_id === id || l.receipt_id === id),
    )
    .reduce((n, l) => n + l.amount_cents, 0);

export function LinkEditor({
  data,
  action,
  link,
  anchor,
  onClose,
}: {
  data: Snapshot;
  action: Action;
  link?: SharedLink;
  anchor?: Entry;
  onClose: () => void;
}) {
  const [purchaseId, setPurchaseId] = useState(
    link?.purchase_id ?? (anchor && anchor.amount_cents > 0 ? anchor.id : ""),
  );
  const [receiptId, setReceiptId] = useState(
    link?.receipt_id ?? (anchor && anchor.amount_cents < 0 ? anchor.id : ""),
  );
  const [purpose, setPurpose] = useState<"repayment" | "refund">(
    link?.purpose ?? (anchor?.kind === "refund" ? "refund" : "repayment"),
  );
  const [query, setQuery] = useState("");
  const [choosing, setChoosing] = useState<"purchase" | "receipt">(
    !purchaseId ? "purchase" : "receipt",
  );
  const [amount, setAmount] = useState(
    link ? (link.amount_cents / 100).toFixed(2) : "",
  );
  const [error, setError] = useState(""),
    [saving, setSaving] = useState(false);
  const purchase = data.entries.find((e) => e.id === purchaseId),
    receipt = data.entries.find((e) => e.id === receiptId);
  const available = (e: Entry) =>
    Math.max(0, Math.abs(e.amount_cents) - reserved(data, e.id, link?.id));
  const limit =
    purchase && receipt ? Math.min(available(purchase), available(receipt)) : 0;
  const options = data.entries.filter(
    (e) =>
      linkEligible(e, choosing === "purchase", data) &&
      available(e) > 0 &&
      `${e.merchant} ${e.description} ${e.date}`
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  function choose(e: Entry) {
    if (choosing === "purchase") setPurchaseId(e.id);
    else {
      setReceiptId(e.id);
      if (!link) setPurpose(e.kind === "refund" ? "refund" : "repayment");
    }
    const other = choosing === "purchase" ? receipt : purchase;
    if (other)
      setAmount((Math.min(available(e), available(other)) / 100).toFixed(2));
  }
  return (
    <form
      className="shared-picker"
      onSubmit={async (event) => {
        event.preventDefault();
        if (saving) return;
        setError("");
        try {
          const value = cents(amount);
          if (
            !purchase ||
            !receipt ||
            !linkEligible(purchase, true, data) ||
            !linkEligible(receipt, false, data) ||
            value > limit
          )
            throw new Error(
              "Choose eligible transactions and an amount within their available balances.",
            );
          setSaving(true);
          const ok = await action("save_shared_link", {
            link: {
              id: link?.id ?? "",
              purchase_id: purchaseId,
              receipt_id: receiptId,
              amount_cents: value,
              purpose,
            },
            creditKind:
              receipt.kind !== (purpose === "refund" ? "refund" : "income")
                ? purpose === "refund"
                  ? "refund"
                  : "income"
                : null,
          });
          if (ok) onClose();
          else
            setError(
              "The link could not be saved. Check the available amount and classification; other links on this credit must use the same credit type.",
            );
        } catch (err) {
          setError(String(err));
        } finally {
          setSaving(false);
        }
      }}
    >
      <h4>{link ? "Edit link" : "Link repayment / refund"}</h4>
      <p>
        Search all accounts and months. Pending links wait until both
        transactions post.
      </p>
      {(["purchase", "receipt"] as const).map((side) => {
        const e = side === "purchase" ? purchase : receipt;
        const locked =
          !link &&
          anchor?.id === (side === "purchase" ? purchaseId : receiptId);
        return (
          <div className="notice" key={side} aria-label={`Selected ${side}`}>
            <b>
              {side === "purchase" ? "Purchase" : "Incoming credit"}:{" "}
              {e?.merchant ?? "Choose a transaction"}
            </b>
            {e && (
              <p>
                {e.date} ·{" "}
                {data.accounts.find((a) => a.id === e.account_id)?.institution}{" "}
                · {data.accounts.find((a) => a.id === e.account_id)?.mask} ·{" "}
                {e.pending ? "Pending" : "Posted"} · {money(available(e))}{" "}
                available
              </p>
            )}
            {!locked && (
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setChoosing(side);
                  setQuery("");
                }}
              >
                Choose {side === "purchase" ? "purchase" : "credit"}
              </button>
            )}
          </div>
        );
      })}
      <label>
        Search {choosing === "purchase" ? "purchases" : "incoming credits"}
        <input
          aria-label="Search link transactions"
          placeholder="Merchant, sender, description or date"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <div
        className="shared-candidates"
        role="list"
        aria-label="Available transactions"
      >
        {options.map((e) => (
          <button
            type="button"
            key={e.id}
            className={
              (choosing === "purchase" ? purchaseId : receiptId) === e.id
                ? "selected"
                : ""
            }
            onClick={() => choose(e)}
          >
            <span>
              <b>{e.merchant}</b>
              <small>
                {e.date} ·{" "}
                {data.accounts.find((a) => a.id === e.account_id)?.institution}{" "}
                · {e.pending ? "Pending" : "Posted"}
              </small>
              <small>{e.description}</small>
            </span>
            <strong>{money(available(e))} available</strong>
          </button>
        ))}
        {!options.length && (
          <p>
            No eligible transactions match. Try another search. Transfers, card
            repayments, deposits and unreviewed credits must be reclassified or
            resolved first.
          </p>
        )}
      </div>
      <label>
        Credit type
        <select
          aria-label="Linked credit type"
          value={purpose}
          onChange={(e) => setPurpose(e.target.value as "repayment" | "refund")}
        >
          <option value="repayment">Repayment · Money received</option>
          <option value="refund">Merchant refund</option>
        </select>
      </label>
      <p>
        {purpose === "refund"
          ? "The allocated refund reduces the purchase’s original month, once both sides post. Any unallocated credit remains a refund in its posting month."
          : "The allocated repayment reduces the purchase’s original month, once both sides post. Any unallocated credit remains Money received."}
      </p>
      {receipt &&
        receipt.kind !== (purpose === "refund" ? "refund" : "income") && (
          <p className="notice">
            Saving also changes this entire credit to{" "}
            {purpose === "refund" ? "Refund" : "Money received"}. Its
            unallocated remainder follows that classification.
          </p>
        )}
      <label>
        Amount to link
        <input
          aria-label="Link amount"
          value={amount}
          inputMode="decimal"
          onChange={(e) => setAmount(e.target.value)}
          required
        />
      </label>
      <p>
        Maximum allocation: {money(limit)}. Waiting and review links also
        reserve their amounts.
      </p>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="shared-actions">
        <button
          type="button"
          className="text-button"
          disabled={saving}
          onClick={onClose}
        >
          Cancel
        </button>
        <button className="button primary" disabled={saving || limit <= 0}>
          {saving ? "Saving…" : "Save link"}
        </button>
      </div>
    </form>
  );
}

export function SharedCost({
  entry,
  data,
  action,
  onView,
}: {
  entry: Entry;
  data: Snapshot;
  action: Action;
  onView: (entry: Entry) => void;
}) {
  const [editing, setEditing] = useState<SharedLink | null | undefined>(
    undefined,
  );
  const links = data.shared_links.filter(
    (l) => l.purchase_id === entry.id || l.receipt_id === entry.id,
  );
  const purchase = entry.amount_cents > 0;
  const applied = links
    .filter((l) => l.active)
    .reduce((n, l) => n + l.amount_cents, 0);
  const waiting = links
    .filter((l) => l.status === "waiting")
    .reduce((n, l) => n + l.amount_cents, 0);
  const eligible = linkEligible(entry, purchase, data);
  if (!links.length && !eligible)
    return (
      <section className="shared-cost">
        <h3>Linked repayments / refunds</h3>
        <p>
          Reclassify this entry as Spending, Money received or Refund before
          linking. Transfers, card repayments and deposits use separate
          accounting.
        </p>
      </section>
    );
  return (
    <section className="shared-cost" aria-label="Linked repayments / refunds">
      <h3>{purchase ? "Repayments / refunds" : "Linked purchases"}</h3>
      {links.length > 0 && (
        <>
          <div className="shared-total">
            <span>Original bank {purchase ? "charge" : "credit"}</span>
            <strong>{money(Math.abs(entry.amount_cents))}</strong>
          </div>
          {links.map((l) => {
            const other = data.entries.find(
              (e) => e.id === (purchase ? l.receipt_id : l.purchase_id),
            );
            const facts = purchase ? l.receipt : l.purchase;
            return (
              <div className="shared-link" key={l.id}>
                <div>
                  <b>
                    {other?.merchant ??
                      facts?.merchant ??
                      "Unavailable transaction"}
                  </b>
                  <small>
                    {dateLabel(other?.date ?? facts?.date ?? entry.date)} ·{" "}
                    {l.purpose === "refund" ? "Refund" : "Repayment"} ·{" "}
                    {linkStatus(l)}
                  </small>
                  {l.warning && <p className="error-text">{l.warning}</p>}
                </div>
                <strong>{money(l.amount_cents)}</strong>
                {other && (
                  <button className="text-button" onClick={() => onView(other)}>
                    View transaction
                  </button>
                )}
                <button className="text-button" onClick={() => setEditing(l)}>
                  Edit
                </button>
                <button
                  className="text-button"
                  onClick={() =>
                    void action("remove_shared_link", { id: l.id })
                  }
                >
                  Unlink
                </button>
              </div>
            );
          })}
          <div className="shared-total">
            <span>Applied credits</span>
            <strong>{money(applied)}</strong>
          </div>
          <div className="shared-total shared-net">
            <span>
              {purchase
                ? "Your cost counted in spending"
                : entry.kind === "refund"
                  ? "Unallocated posting-month refund"
                  : "Still counted as Money received"}
            </span>
            <strong>
              {money(
                purchase
                  ? entry.spending_cents
                  : entry.kind === "refund"
                    ? Math.max(0, -entry.spending_cents)
                    : entry.income_cents,
              )}
            </strong>
          </div>
          {(waiting > 0 || entry.pending) && (
            <div className="notice">
              <p>
                {money(waiting)} linked credits waiting to post. Official totals
                are unchanged until both sides post.
              </p>
              {purchase && (
                <p>
                  Estimated personal cost after pending credits:{" "}
                  <b>
                    {money(Math.max(0, entry.amount_cents - applied - waiting))}
                  </b>
                </p>
              )}
            </div>
          )}
        </>
      )}
      {eligible &&
        Math.abs(entry.amount_cents) > reserved(data, entry.id) &&
        editing === undefined && (
          <button className="text-button" onClick={() => setEditing(null)}>
            + {purchase ? "Link repayment / refund" : "Link to a purchase"}
          </button>
        )}
      {eligible && Math.abs(entry.amount_cents) <= reserved(data, entry.id) && (
        <p>
          This amount is fully allocated. Waiting and review links reserve their
          amounts.
        </p>
      )}
      {editing !== undefined && (
        <LinkEditor
          data={data}
          action={action}
          link={editing ?? undefined}
          anchor={entry}
          onClose={() => setEditing(undefined)}
        />
      )}
    </section>
  );
}

export function LinkedCreditsLedger({
  data,
  action,
  onView,
}: {
  data: Snapshot;
  action: Action;
  onView: (e: Entry) => void;
}) {
  const [editing, setEditing] = useState<SharedLink | null>(null);
  return (
    <section className="linked-register">
      <h3>All linked repayments / refunds</h3>
      <p>
        All accounts and dates, including missing bank transactions. Amounts
        remain reserved until edited or unlinked.
      </p>
      {!data.shared_links.length && (
        <p>
          No links yet. Open a spending transaction or incoming credit to create
          one.
        </p>
      )}
      {data.shared_links.map((l) => (
        <div className="shared-link" key={l.id}>
          <div>
            <b>
              {l.purchase?.merchant ?? "Unavailable purchase"} ←{" "}
              {l.receipt?.merchant ?? "Unavailable credit"}
            </b>
            <small>
              {l.purchase?.date} · {l.receipt?.date} ·{" "}
              {l.purpose === "refund" ? "Refund" : "Repayment"} ·{" "}
              {linkStatus(l)}
            </small>
            {l.warning && <p className="error-text">{l.warning}</p>}
          </div>
          <strong>{money(l.amount_cents)}</strong>
          {data.entries.some((e) => e.id === l.purchase_id) && (
            <button
              className="text-button"
              onClick={() =>
                onView(data.entries.find((e) => e.id === l.purchase_id)!)
              }
            >
              View purchase
            </button>
          )}
          <button className="text-button" onClick={() => setEditing(l)}>
            Edit
          </button>
          <button
            className="text-button"
            onClick={() => void action("remove_shared_link", { id: l.id })}
          >
            Unlink
          </button>
        </div>
      ))}
      {editing && (
        <LinkEditor
          key={editing.id}
          data={data}
          action={action}
          link={editing}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}
