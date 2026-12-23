use crate::{accounting, model::*};
use std::collections::{HashMap, HashSet};

/// All stored allocations reserve capacity, including waiting and review links.
/// Evaluate bank facts before account selection and report filters.
pub fn evaluate(data: &DataSet) -> Vec<SharedLinkView> {
    let banks: HashMap<_, _> = data.transactions.iter().map(|t| (t.id.as_str(),t)).collect();
    let entries: HashMap<_, _> = data.transactions.iter().filter_map(|t| {
        data.accounts.iter().find(|a| a.id == t.account_id)
            .map(|a| (t.id.as_str(), accounting::classify(t, a, data.corrections.get(&t.id), &data.rules)))
    }).collect();
    let managed: HashSet<_> = data.deposits.iter().map(|d| d.transaction_id.as_str())
        .chain(data.returns.iter().map(|r| r.transaction_id.as_str())).collect();
    let mut totals = HashMap::<&str, i64>::new();
    for l in &data.shared_links {
        for id in [&l.purchase_id, &l.receipt_id] {
            let total = totals.entry(id).or_default();
            *total = total.saturating_add(l.amount_cents.max(0));
        }
    }
    data.shared_links.iter().map(|l| {
        let purchase = banks.get(l.purchase_id.as_str()).copied();
        let receipt = banks.get(l.receipt_id.as_str()).copied();
        let bank_ok = |t: &BankTransaction| !t.removed && t.currency == "USD" && t.date.as_str() >= data.preferences.tracking_start.as_str()
            && t.amount_cents.checked_abs().is_some_and(|v| totals.get(t.id.as_str()).copied().unwrap_or(0) <= v)
            && !managed.contains(t.id.as_str());
        let credit_kind = if l.purpose == SharedPurpose::Refund { Kind::Refund } else { Kind::Income };
        let valid = l.amount_cents > 0 && l.purchase_id != l.receipt_id
            && purchase.is_some_and(|t| t.amount_cents > 0 && bank_ok(t))
            && receipt.is_some_and(|t| t.amount_cents < 0 && bank_ok(t))
            && entries.get(l.purchase_id.as_str()).is_some_and(|e| e.kind == Kind::Expense)
            && entries.get(l.receipt_id.as_str()).is_some_and(|e| e.kind == credit_kind);
        let waiting = valid && (purchase.unwrap().pending || receipt.unwrap().pending);
        let status = if !valid { "review" } else if waiting { "waiting" } else { "applied" };
        SharedLinkView { link:l.clone(), active:valid && !waiting, status:status.into(),
            purchase:purchase.cloned(), receipt:receipt.cloned(),
            warning:(!valid).then(|| "A bank transaction disappeared, changed classification, or no longer covers its reserved allocations. Edit the link or unlink it to resolve.".into()) }
    }).collect()
}
