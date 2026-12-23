import { describe, expect, it } from "vitest";
import { cents, groups, summarize } from "../src/format";
import { demoSnapshot } from "../src/demo";
import { inSpendingView, isHomeParking, isRent, isRobinhood } from "../src/reporting";

describe("Money and dashboard totals", () => {
  it("parses cents exactly without floating point addition", () => {
    expect(cents("19.99")).toBe(1999);
    expect(cents("0.10")).toBe(10);
    expect(cents("2000")).toBe(200000);
    expect(() => cents("19.999")).toThrow();
    expect(() => cents("-20")).toThrow();
    expect(() => cents("NaN")).toThrow();
  });
  it("uses the same entries for quick-view, category, and expanded spending totals", () => {
    const data = demoSnapshot();
    for (const month of data.months) {
      const summary = summarize(data.entries, month.month);
      expect(summary).toEqual(month);
      const categoryTotal = groups(
        data.entries.filter((e) => e.date.startsWith(month.month)),
        (e) => e.category ?? "Uncategorized",
      ).reduce((n, [, amount]) => n + amount, 0);
      expect(categoryTotal).toBe(month.spending_cents);
    }
  });
  it("never counts sample repayment entries in spending or income", () => {
    const repayments = demoSnapshot().entries.filter(
      (e) => e.kind === "card_payment",
    );
    expect(repayments).toHaveLength(2);
    expect(
      repayments.every((e) => e.spending_cents === 0 && e.income_cents === 0),
    ).toBe(true);
  });
  it("keeps pending holds out of posted totals", () => {
    const pending = demoSnapshot().entries.filter((e) => e.pending);
    expect(pending.some((e) => e.amount_cents === 200000)).toBe(true);
    expect(
      pending.every((e) => e.spending_cents === 0 && e.income_cents === 0),
    ).toBe(true);
  });
  it("includes blank-category outgoing payments and cash in spending", () => {
    const entries = demoSnapshot().entries.filter(
      (e) => e.category === null && e.kind === "expense" && !e.pending,
    );
    expect(entries.reduce((n, e) => n + e.spending_cents, 0)).toBe(9500);
  });
  it("keeps sample deposits and linked returns outside spending", () => {
    const data = demoSnapshot();
    expect(data.deposits[0].outstanding_cents).toBe(50000);
    expect(data.entries.find((e) => e.kind === "deposit")?.spending_cents).toBe(
      0,
    );
    expect(
      data.entries.find((e) => e.kind === "deposit_return")?.spending_cents,
    ).toBe(0);
  });
  it("returns an isolated sample snapshot", () => {
    const first = demoSnapshot();
    first.accounts[0].name = "mutated";
    expect(demoSnapshot().accounts[0].name).not.toBe("mutated");
  });
  it("excludes rent and Robinhood consistently without removing ledger records", () => {
    const data = demoSnapshot();
    const rent = data.entries.find((e) => e.merchant === "Rent")!;
    const robinhood = data.entries.find((e) => e.merchant === "Robinhood Financial")!;
    expect(isRent(rent)).toBe(true);
    expect(isRobinhood(robinhood)).toBe(true);
    const filtered = data.entries.filter((e) =>
      inSpendingView(e, { rent: false, robinhood: false, homeParking: true }),
    );
    const month = data.months[0].month;
    expect(summarize(filtered, month).spending_cents).toBe(
      summarize(data.entries, month).spending_cents -
      rent.spending_cents - robinhood.spending_cents,
    );
    expect(groups(filtered.filter((e) => e.date.startsWith(month)),
      (e) => e.category ?? "Uncategorized").reduce((total, [, amount]) => total + amount, 0))
      .toBe(summarize(filtered, month).spending_cents);
    expect(data.entries).toContain(rent);
    expect(data.entries).toContain(robinhood);
  });
  it("excludes rent refunds but leaves car rentals in Transportation", () => {
    const data = demoSnapshot();
    const rent = data.entries.find((e) => e.merchant === "Rent")!;
    const refund = { ...rent, amount_cents: -5000, spending_cents: -5000, kind: "refund" as const };
    const carRental = { ...rent, merchant: "Car rental", description: "CAR RENTAL", detailed: "TRANSPORTATION_CAR_RENTAL", category: "Transportation" };
    const bilt = { ...rent, merchant: "BILT PAYMENT DES:BILTRENT", description: "BILT PAYMENT DES:BILTRENT", primary: "", detailed: "", category: "Monthly" };
    const utility = { ...rent, merchant: "Comcast", description: "COMCAST", primary: "RENT_AND_UTILITIES", detailed: "RENT_AND_UTILITIES_INTERNET", category: "Monthly" };
    expect(isRent(refund)).toBe(true);
    expect(inSpendingView(refund, { rent: false, robinhood: true, homeParking: true })).toBe(false);
    expect(isRent(carRental)).toBe(false);
    expect(isRent(bilt)).toBe(true);
    expect(isRent(utility)).toBe(false);
  });
  it("filters the configured parking description while keeping other garages visible", () => {
    const base = demoSnapshot().entries.find((e) => e.kind === "expense")!;
    const home = {
      ...base,
      merchant: "Sample Garage",
      description: "SAMPLE HOME GARAGE",
      category: "Monthly",
      amount_cents: 25000,
      spending_cents: 25000,
    };
    const other = { ...home, description: "SAMPLE DOWNTOWN GARAGE" };
    const refund = { ...home, amount_cents: -25000, spending_cents: -25000, kind: "refund" as const };
    const view = { rent: true, robinhood: true, homeParking: false, homeParkingDescription: "SAMPLE HOME GARAGE" };
    expect(isHomeParking(home, view.homeParkingDescription)).toBe(true);
    expect(inSpendingView(home, view)).toBe(false);
    expect(inSpendingView(refund, view)).toBe(false);
    expect(inSpendingView(other, view)).toBe(true);
    expect(inSpendingView(home, { ...view, homeParking: true })).toBe(true);
  });
});
