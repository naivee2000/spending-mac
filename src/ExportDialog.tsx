import { useState } from "react";
import type { Snapshot } from "./types";
import { exportCsv, exportEntries, type ExportOptions } from "./export";
import { currentMonth, monthLabel } from "./format";
import { native } from "./bridge";
import { invoke } from "@tauri-apps/api/core";
export function ExportDialog({
  data,
  month,
  onClose,
}: {
  data: Snapshot;
  month: string;
  onClose: () => void;
}) {
  const first = data.tracking_start.slice(0, 7),
    last = currentMonth();
  const [options, setOptions] = useState<ExportOptions>({
    start: [first, `${last.slice(0, 4)}-01`].sort().at(-1)!,
    end: last,
    accounts: data.accounts.filter((a) => a.selected).map((a) => a.id),
    notes: false,
    descriptions: false,
  });
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [saved, setSaved] = useState("");
  const years = Array.from(
    { length: Number(last.slice(0, 4)) - Number(first.slice(0, 4)) + 1 },
    (_, i) => String(Number(first.slice(0, 4)) + i),
  );
  const valid =
    options.start <= options.end &&
    options.start >= first &&
    options.end <= last;
  const count = valid ? exportEntries(data, options).length : 0;
  const update = (patch: Partial<ExportOptions>) => {
    setOptions((o) => ({ ...o, ...patch }));
    setError("");
    setSaved("");
  };
  async function save() {
    setBusy(true);
    setError("");
    setSaved("");
    try {
      const contents = exportCsv(data, options),
        filename = `Spending_${options.start}_to_${options.end}.csv`;
      if (native) {
        const path = await invoke<string | null>("save_csv_export", {
          filename,
          contents,
        });
        if (path) setSaved("CSV saved successfully.");
      } else {
        const url = URL.createObjectURL(
          new Blob([contents], { type: "text/csv;charset=utf-8" }),
        );
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setSaved("CSV downloaded.");
      }
    } catch (e) {
      setError(`Could not save CSV. ${String(e)}`);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <p className="modal-copy">
        Export imported transactions across accounts. Includes pending entries,
        transfers, rent and parking, regardless of dashboard filters.
      </p>
      <fieldset disabled={busy} className="export-fields">
        <div className="export-presets">
          {[
            ["This month", month, month],
            [
              "Year to date",
              [first, `${last.slice(0, 4)}-01`].sort().at(-1)!,
              last,
            ],
            ["All history", first, last],
          ].map(([label, start, end]) => (
            <button
              key={label}
              className="button"
              onClick={() => update({ start, end })}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="export-range">
          {(["start", "end"] as const).map((key) => (
            <div key={key}>
              <label>{key === "start" ? "From" : "To"}</label>
              <div className="export-month">
                <select
                  aria-label={`${key} month`}
                  value={options[key].slice(5)}
                  onChange={(e) =>
                    update({
                      [key]: `${options[key].slice(0, 4)}-${e.target.value}`,
                    })
                  }
                >
                  {Array.from({ length: 12 }, (_, i) =>
                    String(i + 1).padStart(2, "0"),
                  ).map((m) => (
                    <option key={m} value={m}>
                      {monthLabel(`2000-${m}`).split(" ")[0]}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={`${key} year`}
                  value={options[key].slice(0, 4)}
                  onChange={(e) =>
                    update({
                      [key]: `${e.target.value}-${options[key].slice(5)}`,
                    })
                  }
                >
                  {years.map((y) => (
                    <option key={y}>{y}</option>
                  ))}
                </select>
              </div>
            </div>
          ))}
        </div>
        {!valid && (
          <p className="error-text" role="alert">
            Choose a start month before the end month, within available history.
          </p>
        )}
        <div className="export-account-heading">
          <b>Accounts</b>
          <button
            className="text-button"
            onClick={() =>
              update({
                accounts:
                  options.accounts.length === data.accounts.length
                    ? []
                    : data.accounts.map((a) => a.id),
              })
            }
          >
            {options.accounts.length === data.accounts.length
              ? "Deselect all"
              : "Select all"}
          </button>
        </div>
        <div className="export-accounts">
          {data.accounts.map((a) => (
            <label className="checkbox-label" key={a.id}>
              <input
                type="checkbox"
                checked={options.accounts.includes(a.id)}
                onChange={(e) =>
                  update({
                    accounts: e.target.checked
                      ? [...options.accounts, a.id]
                      : options.accounts.filter((id) => id !== a.id),
                  })
                }
              />
              {a.institution} · {a.subtype || a.name} · {a.mask}
            </label>
          ))}
        </div>
        <b>Additional details</b>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={options.notes}
            onChange={(e) => update({ notes: e.target.checked })}
          />
          Include personal notes
        </label>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={options.descriptions}
            onChange={(e) => update({ descriptions: e.target.checked })}
          />
          Include statement descriptions
        </label>
      </fieldset>
      <p className="small muted">
        Amounts are in USD. Bank debits are negative. Amount spent is your net
        personal cost. Pending entries count as zero spent or received.
      </p>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {saved && <p role="status">{saved}</p>}
      <div className="modal-footer">
        <span>{count} transactions</span>
        <div className="export-presets">
          <button className="button" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button
            className="button primary"
            disabled={busy || !valid || !count || !options.accounts.length}
            onClick={() => void save()}
          >
            {busy ? "Saving…" : "Export CSV"}
          </button>
        </div>
      </div>
    </>
  );
}
