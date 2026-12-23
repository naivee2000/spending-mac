import type { Entry } from "./types";

export interface SpendingView {
  rent: boolean;
  robinhood: boolean;
  homeParking: boolean;
  homeParkingDescription?: string;
}

export const DEFAULT_SPENDING_VIEW: SpendingView = {
  rent: true,
  robinhood: true,
  homeParking: true,
};

export function isRent(entry: Entry): boolean {
  if (entry.category === "Rent") return true;
  const detailed = entry.detailed.toUpperCase();
  if (/CAR[_ ](?:AND[_ ]TRUCK[_ ])?RENTAL/.test(detailed)) return false;
  if (/(^|_)RENT$/.test(detailed)) return true;
  const description = `${entry.merchant} ${entry.description}`.toLowerCase();
  if (description.includes("biltrent")) return true;
  return /\brent\b/.test(description) &&
    !/\b(car|truck|vehicle|equipment|bike)\s+rent\b/.test(description);
}

export function isRobinhood(entry: Entry): boolean {
  return entry.category === "Robinhood" ||
    /\brobinhood\b/i.test(`${entry.merchant} ${entry.description}`);
}

export function isHomeParking(entry: Entry, description = ""): boolean {
  return !!description.trim() && entry.description.replace(/\s/g, "").toLowerCase() === description.replace(/\s/g, "").toLowerCase();
}

export function inSpendingView(entry: Entry, view: SpendingView): boolean {
  if (!entry.spending_cents) return true;
  return (view.rent || !isRent(entry)) &&
    (view.robinhood || !isRobinhood(entry)) &&
    (view.homeParking || !isHomeParking(entry, view.homeParkingDescription));
}

export function loadSpendingView(): SpendingView {
  try {
    const stored = JSON.parse(localStorage.getItem("spending-view") ?? "null");
    return {
      homeParkingDescription: typeof stored?.homeParkingDescription === "string" ? stored.homeParkingDescription : "",
      rent: typeof stored?.rent === "boolean" ? stored.rent : true,
      robinhood:
        typeof stored?.robinhood === "boolean" ? stored.robinhood : true,
      homeParking:
        typeof stored?.homeParking === "boolean" ? stored.homeParking : true,
    };
  } catch {
    return DEFAULT_SPENDING_VIEW;
  }
}
