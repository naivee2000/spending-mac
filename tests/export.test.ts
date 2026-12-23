import { describe, it, expect } from "vitest";
import { demoSnapshot } from "../src/demo";
import { exportCsv, exportEntries } from "../src/export";
const setup = () => {
  const d = demoSnapshot();
  return {
    d,
    o: {
      start: "2000-01",
      end: "2099-12",
      accounts: d.accounts.map((a) => a.id),
      notes: false,
      descriptions: false,
    },
  };
};
describe("CSV export", () => {
  it("includes the full ledger and ignores spending exclusions", () => {
    const { d, o } = setup();
    expect(exportEntries(d, o)).toHaveLength(d.entries.length);
    expect(exportEntries(d, o).some((e) => e.kind === "card_payment")).toBe(
      true,
    );
  });
  it("filters dates and multiple accounts and sorts chronologically", () => {
    const { d, o } = setup();
    o.accounts = [d.accounts[0].id];
    const rows = exportEntries(d, o);
    expect(rows.every((e) => e.account_id === o.accounts[0])).toBe(true);
    expect(rows.map((e) => e.date)).toEqual(rows.map((e) => e.date).sort());
    expect(exportEntries(d, { ...o, start: "2099-01" })).toHaveLength(0);
  });
  it("preserves net amounts and bank signs, escapes cells and includes optional fields", () => {
    const { d, o } = setup();
    d.entries = [
      {
        ...d.entries[0],
        merchant: '=HYPERLINK("bad")',
        amount_cents: 30000,
        spending_cents: 12000,
        description: '中文, "quoted"\nline',
        kind: "expense",
      },
    ];
    d.user_notes[d.entries[0].id] = "sample note";
    const csv = exportCsv(d, { ...o, notes: true, descriptions: true });
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("120.00");
    expect(csv).toContain("-300.00");
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).toContain('中文, ""quoted""\nline');
    expect(csv).toContain("sample note");
    expect(exportCsv(d, o)).not.toContain("sample note");
  });
  it("leaves generated settlement bank amounts empty", () => {
    const { d, o } = setup();
    d.entries = [
      { ...d.entries[0], kind: "settlement", spending_cents: 35000 },
    ];
    expect(exportCsv(d, o)).toContain(',,0.00,"Deposit settlement"');
  });
});
