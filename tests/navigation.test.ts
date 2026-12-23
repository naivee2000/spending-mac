import { describe, expect, it } from "vitest";
import { freshLedger, matchesLedger, type LedgerType } from "../src/navigation";
import { demoSnapshot } from "../src/demo";
const view = { rent: false, robinhood: false, homeParking: false, homeParkingDescription: "SAMPLE HOME GARAGE" };
describe("Ledger navigation", () => {
  it("fresh merchant navigation replaces every stale transaction filter", () => {
    const e = demoSnapshot().entries.find((e) => e.merchant === "Sample Group Outing")!;
    for (const type of [
      "all",
      "income",
      "pending",
      "review",
      "shared",
      "excluded",
      "blank",
      "spending",
    ] as LedgerType[]) {
      const old = { ...freshLedger(), query: "Zelle", type };
      expect(matchesLedger(e, old, false, view)).toBe(false);
      const next = {
        ...freshLedger(),
        category: e.category,
        merchant: e.merchant,
        type: "spending" as const,
        scope: "report" as const,
      };
      expect(matchesLedger(e, next, false, view)).toBe(true);
    }
  });
  it("pending spending scope matches the summary amount and excludes incoming credits", () => {
    const data = demoSnapshot();
    const filter = {
      ...freshLedger(),
      type: "pending" as const,
      scope: "pending-spending" as const,
    };
    const entries = data.entries.filter((e) =>
      matchesLedger(e, filter, false, view),
    );
    expect(entries.reduce((n, e) => n + e.amount_cents, 0)).toBe(
      data.months[0].pending_cents,
    );
    expect(
      matchesLedger(
        { ...entries[0], kind: "income", amount_cents: -1000 },
        filter,
        false,
        view,
      ),
    ).toBe(false);
  });
  it("preserves reporting exclusions while general ledger keeps the records", () => {
    const e = demoSnapshot().entries.find((e) => e.merchant === "Rent")!;
    expect(matchesLedger(e, freshLedger(), false, view)).toBe(true);
    expect(
      matchesLedger(e, { ...freshLedger(), scope: "report" }, false, view),
    ).toBe(false);
  });
});
