import type { Snapshot } from "./types";
import { KIND_LABEL } from "./types";
export interface ExportOptions {
  start: string;
  end: string;
  accounts: string[];
  notes: boolean;
  descriptions: boolean;
}
export function exportEntries(data: Snapshot, o: ExportOptions) {
  return data.entries
    .filter(
      (e) =>
        !e.removed &&
        e.date.slice(0, 7) >= o.start &&
        e.date.slice(0, 7) <= o.end &&
        o.accounts.includes(e.account_id),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}
function cell(value: string) {
  const safe = /^[\s]*[=+\-@\t\r]/.test(value) ? "'" + value : value;
  return '"' + safe.replace(/"/g, '""') + '"';
}
function amount(cents: number) {
  return (cents / 100).toFixed(2);
}
export function exportCsv(data: Snapshot, o: ExportOptions) {
  const headers = [
    "Date",
    "Amount spent",
    "Category",
    "Merchant",
    "Account",
    "Bank amount",
    "Money received",
    "Type",
    "Status",
    ...(o.notes ? ["Personal note"] : []),
    ...(o.descriptions ? ["Statement description"] : []),
  ];
  const rows = exportEntries(data, o).map((e) => {
    const a = data.accounts.find((a) => a.id === e.account_id);
    return [
      cell(e.date),
      amount(e.spending_cents),
      cell(e.category ?? ""),
      cell(e.merchant),
      cell(
        a ? `${a.institution} · ${a.subtype || a.name} · ${a.mask}` : "Account",
      ),
      e.kind === "settlement" ? "" : amount(-e.amount_cents),
      amount(e.income_cents),
      cell(KIND_LABEL[e.kind]),
      cell(
        `${e.pending ? "Pending" : "Posted"}${e.needs_review ? " · Needs review" : ""}`,
      ),
      ...(o.notes ? [cell(data.user_notes[e.id] ?? "")] : []),
      ...(o.descriptions ? [cell(e.description)] : []),
    ].join(",");
  });
  return (
    "\uFEFF" + [headers.map(cell).join(","), ...rows].join("\r\n") + "\r\n"
  );
}
