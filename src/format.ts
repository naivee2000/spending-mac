import type { Entry, MonthSummary } from "./types";
export const money = (cents: number, decimals = true) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: decimals ? 2 : 0,
    maximumFractionDigits: decimals ? 2 : 0,
  }).format(cents / 100);
export const monthLabel = (month: string, short = false) =>
  new Date(`${month}-15T12:00:00`).toLocaleDateString("en-US", {
    month: short ? "short" : "long",
    ...(short ? {} : { year: "numeric" }),
  });
export const dateLabel = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
export const currentMonth = () => chicagoDate().slice(0, 7);
export function chicagoDate() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}
export function relativeTime(value: string | null) {
  if (!value) return "Not synced yet";
  const minutes = Math.max(
    0,
    Math.floor((Date.now() - new Date(value).getTime()) / 60000),
  );
  return minutes < 1
    ? "Just now"
    : minutes < 60
      ? `${minutes}m ago`
      : minutes < 1440
        ? `${Math.floor(minutes / 60)}h ago`
        : new Date(value).toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
          });
}
export function summarize(entries: Entry[], month: string): MonthSummary {
  return entries
    .filter((e) => e.date.startsWith(month))
    .reduce(
      (a, e) => ({
        month,
        spending_cents: a.spending_cents + e.spending_cents,
        income_cents: a.income_cents + e.income_cents,
        pending_cents:
          a.pending_cents +
          (e.pending && e.kind === "expense" && e.currency === "USD"
            ? e.amount_cents
            : 0),
      }),
      { month, spending_cents: 0, income_cents: 0, pending_cents: 0 },
    );
}
export function groups(
  entries: Entry[],
  key: (e: Entry) => string,
): [string, number][] {
  const result = new Map<string, number>();
  for (const e of entries) {
    if (!e.spending_cents) continue;
    const k = key(e);
    result.set(k, (result.get(k) ?? 0) + e.spending_cents);
  }
  return [...result].sort((a, b) => b[1] - a[1]);
}
export function cents(input: string): number {
  if (!/^\d+(\.\d{1,2})?$/.test(input.trim()))
    throw new Error("Enter a positive amount with up to two decimal places.");
  const [whole, fraction = ""] = input.trim().split(".");
  const value = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(value) || value <= 0)
    throw new Error("Enter a positive amount.");
  return value;
}
