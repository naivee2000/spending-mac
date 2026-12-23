use crate::model::*;
use chrono::{Datelike, NaiveDate, Utc};
use std::collections::{BTreeMap, HashMap, HashSet};

pub fn normalized(s: &str) -> String {
    s.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}
fn contains_any(s: &str, needles: &[&str]) -> bool {
    needles.iter().any(|p| s.contains(p))
}

pub fn manually_categorized_payment(t: &BankTransaction) -> bool {
    let text = format!("{} {} {}", t.merchant, t.description, t.detailed).to_lowercase();
    let has_token = |word: &str| {
        text.split(|c: char| !c.is_alphanumeric())
            .any(|token| token == word)
    };
    t.amount_cents > 0
        && (has_token("zelle")
            || has_token("atm")
            || contains_any(
                &text,
                &[
                    "wire transfer",
                    "wire out",
                    "outgoing wire",
                    "wire sent",
                    "cash withdrawal",
                ],
            )
            || t.detailed.contains("WITHDRAWAL")
            || t.detailed.contains("WIRE_TRANSFER"))
}

pub fn classify(
    t: &BankTransaction,
    account: &Account,
    correction: Option<&Correction>,
    rules: &[MerchantRule],
) -> LedgerEntry {
    let text = format!("{} {}", t.merchant, t.description).to_lowercase();
    let detail = t.detailed.to_uppercase();
    let card_payment = (contains_any(&detail, &["CREDIT_CARD_PAYMENT", "CREDIT_CARD_REPAYMENT"])
        || contains_any(
            &text,
            &[
                "credit card payment",
                "credit card autopay",
                "payment to chase card",
                "payment to bank of america card",
                "chase credit crd",
                "chase card payment",
                "bank of america credit card payment",
            ],
        )
        || (account.kind == "credit"
            && t.amount_cents < 0
            && contains_any(
                &text,
                &[
                    "payment thank you",
                    "payment - thank you",
                    "payment received",
                    "autopay payment",
                    "automatic payment",
                    "online payment",
                    "payment credited",
                    "epay payment",
                ],
            )))
        && !detail.contains("FEE")
        && !contains_any(&text, &["late fee", "payment fee", "interest charge"]);
    let own_transfer = contains_any(&detail, &["ACCOUNT_TRANSFER"])
        && contains_any(
            &text,
            &[
                "between your accounts",
                "between my accounts",
                "own account transfer",
            ],
        );
    let fee = contains_any(&detail, &["FEE", "INTEREST_CHARGE"]);
    let reward = contains_any(&detail, &["CASHBACK", "CASH_BACK", "REWARDS"]);
    let refund = contains_any(&detail, &["REFUND", "REVERSAL"])
        || contains_any(&text, &["refund", "merchandise return", "purchase return"]);
    let (mut kind, mut note, mut review) = if card_payment {
        (
            Kind::CardPayment,
            "Card repayment; excluded from spending and money received.".into(),
            false,
        )
    } else if own_transfer {
        (
            Kind::Transfer,
            "Confirmed movement between your own accounts.".into(),
            false,
        )
    } else if t.amount_cents < 0 && refund {
        (
            Kind::Refund,
            "Refund reduces spending on its posting date.".into(),
            false,
        )
    } else if t.amount_cents < 0 && account.kind == "credit" {
        if reward {
            (
                Kind::Refund,
                "Card reward credit reduces spending.".into(),
                false,
            )
        } else {
            (
                Kind::Review,
                "Review this card credit: identify a payment, refund, or other adjustment.".into(),
                true,
            )
        }
    } else if t.amount_cents < 0 {
        (
            Kind::Income,
            "Money received, including incoming Zelle and wires.".into(),
            false,
        )
    } else {
        (Kind::Expense, String::new(), false)
    };
    let mut source = "Bank category".to_string();
    let rule = rules
        .iter()
        .find(|r| normalized(&r.merchant) == normalized(&t.merchant));
    let robinhood = normalized(&format!("{} {}", t.merchant, t.description))
        .split_whitespace()
        .any(|word| word == "robinhood");
    let mut category = if manually_categorized_payment(t) {
        source = "Manual assignment needed".into();
        None
    } else if let Some(r) = rule.filter(|r| !r.refundable_deposit) {
        source = "Merchant rule".into();
        r.category.clone()
    } else if robinhood {
        source = "Robinhood default".into();
        Some("Robinhood".into())
    } else {
        let provider = format!("{} {}", t.primary, detail);
        let name = if contains_any(&provider, &["GROCER", "SUPERMARKET"]) {
            "Groceries + Misc"
        } else if contains_any(
            &provider,
            &[
                "RENT",
                "UTILITIES",
                "INSURANCE",
                "INTERNET",
                "PHONE",
                "SUBSCRIPTION",
                "STREAMING",
                "SOFTWARE",
            ],
        ) && !contains_any(&provider, &["CAR_RENTAL", "CAR_AND_TRUCK_RENTALS"])
        {
            "Monthly"
        } else if contains_any(
            &provider,
            &["FOOD_AND_DRINK", "RESTAURANT", "COFFEE", "FOOD_DELIVERY"],
        ) {
            "Dining"
        } else if contains_any(
            &provider,
            &["LODGING", "HOTEL", "ENTERTAINMENT", "ARTS", "MUSEUM"],
        ) {
            "Entertainment"
        } else if contains_any(
            &provider,
            &[
                "TRANSPORTATION",
                "FLIGHT",
                "AIRLINE",
                "GAS",
                "PARKING",
                "CAR_RENTAL",
                "CAR_AND_TRUCK_RENTALS",
                "PUBLIC_TRANSIT",
                "TAXI",
                "AUTOMOTIVE",
            ],
        ) {
            "Transportation"
        } else if contains_any(
            &provider,
            &[
                "GENERAL_MERCHANDISE",
                "CLOTHING",
                "ELECTRONICS",
                "RETAIL",
                "DEPARTMENT_STORE",
            ],
        ) {
            "Shopping"
        } else {
            source = "Merchant keywords".into();
            if contains_any(
                &text,
                &[
                    "target",
                    "whole foods",
                    "trader joe",
                    "aldi",
                    "kroger",
                    "costco",
                    "safeway",
                    "h-e-b",
                    "grocery",
                ],
            ) {
                "Groceries + Misc"
            } else if contains_any(
                &text,
                &[
                    "netflix",
                    "spotify",
                    "icloud",
                    "apple.com/bill",
                    "electric",
                    "utilities",
                    "internet",
                    "insurance",
                    "rent payment",
                    "comcast",
                    "at&t",
                    "verizon",
                    "subscription",
                ],
            ) {
                "Monthly"
            } else if contains_any(
                &text,
                &[
                    "uber eats",
                    "doordash",
                    "grubhub",
                    "restaurant",
                    "cafe",
                    "café",
                    "coffee",
                    "starbucks",
                    "chipotle",
                    "mcdonald",
                ],
            ) {
                "Dining"
            } else if contains_any(
                &text,
                &[
                    "uber",
                    "lyft",
                    "airlines",
                    "airways",
                    "delta air",
                    "united air",
                    "southwest",
                    "parking",
                    "shell oil",
                    "hertz",
                    "enterprise rent",
                    "avis rent",
                    "amtrak",
                ],
            ) {
                "Transportation"
            } else if contains_any(
                &text,
                &[
                    "hotel",
                    "marriott",
                    "hilton",
                    "hyatt",
                    "airbnb",
                    "ticketmaster",
                    "cinema",
                    "theatre",
                    "theater",
                    "concert",
                ],
            ) {
                "Entertainment"
            } else if contains_any(
                &text,
                &[
                    "amazon",
                    "nike",
                    "apple store",
                    "best buy",
                    "nordstrom",
                    "uniqlo",
                ],
            ) {
                "Shopping"
            } else {
                source = "Default".into();
                "Other"
            }
        };
        Some(name.to_string())
    };
    if fee && !robinhood {
        category = Some("Other".into());
    }
    if normalized(&t.merchant) == "target" && !manually_categorized_payment(t) && rule.is_none() {
        category = Some("Groceries + Misc".into());
        source = "Target default".into();
    }
    if let Some(c) = correction {
        if let Some(k) = &c.kind {
            kind = k.clone();
            note = "Transaction type assigned by you.".into();
            review = kind == Kind::Review;
            source = "Your correction".into();
        }
        if c.category_set {
            category = c.category.clone();
            source = "Your correction".into();
        }
    }
    if !matches!(
        kind,
        Kind::Expense | Kind::Refund | Kind::Settlement | Kind::Deposit
    ) {
        category = None;
    }
    if matches!(kind, Kind::Expense)
        && contains_any(
            &text,
            &["hotel", "marriott", "hilton", "hertz", "rental", "deposit"],
        )
    {
        note = "Includes posted spending. If a portion is a refundable security deposit, mark it in details.".into();
    }
    let valid = !t.pending && !t.removed && t.currency == "USD";
    let spending = if valid && matches!(kind, Kind::Expense | Kind::Refund) {
        t.amount_cents
    } else {
        0
    };
    let income = if valid && kind == Kind::Income {
        -t.amount_cents
    } else {
        0
    };
    if t.currency != "USD" {
        review = true;
        note = format!(
            "{} transaction excluded from USD totals. Review separately.",
            t.currency
        );
    }
    LedgerEntry {
        bank: t.clone(),
        kind,
        category,
        source,
        note,
        spending_cents: spending,
        income_cents: income,
        needs_review: review,
    }
}

pub fn snapshot(data: DataSet, credentials_configured: bool) -> Snapshot {
    let accounts: HashMap<_, _> = data.accounts.iter().map(|a| (a.id.as_str(), a)).collect();
    let txs: HashMap<_, _> = data
        .transactions
        .iter()
        .map(|t| (t.id.as_str(), t))
        .collect();
    let mut entries: Vec<LedgerEntry> = data
        .transactions
        .iter()
        .filter(|t| !t.removed && t.date >= data.preferences.tracking_start)
        .filter_map(|t| {
            accounts
                .get(t.account_id.as_str())
                .filter(|a| a.selected)
                .map(|a| classify(t, a, data.corrections.get(&t.id), &data.rules))
        })
        .collect();
    let shared_links = crate::shared::evaluate(&data);
    let mut deposits = Vec::new();
    let mut total_credit_allocations = HashMap::<&str, i64>::new();
    for r in &data.returns {
        *total_credit_allocations
            .entry(&r.transaction_id)
            .or_default() += r.amount_cents;
    }
    let mut active_ids = HashSet::new();
    for d in &data.deposits {
        let origin = txs.get(d.transaction_id.as_str()).copied();
        let returned: i64 = data
            .returns
            .iter()
            .filter(|r| r.deposit_id == d.id)
            .filter(|r| {
                txs.get(r.transaction_id.as_str()).is_some_and(|t| {
                    !t.removed
                        && !t.pending
                        && t.amount_cents < 0
                        && t.currency == "USD"
                        && r.amount_cents <= -t.amount_cents
                })
            })
            .map(|r| r.amount_cents)
            .sum();
        let retained: i64 = data
            .settlements
            .iter()
            .filter(|s| s.deposit_id == d.id)
            .map(|s| s.amount_cents)
            .sum();
        let returns_valid = data
            .returns
            .iter()
            .filter(|r| r.deposit_id == d.id)
            .all(|r| {
                txs.get(r.transaction_id.as_str()).is_some_and(|t| {
                    t.removed
                        || (!t.pending
                            && t.currency == "USD"
                            && t.amount_cents < 0
                            && total_credit_allocations
                                .get(r.transaction_id.as_str())
                                .copied()
                                .unwrap_or(0)
                                <= -t.amount_cents)
                })
            });
        let active = origin.is_some_and(|t| {
            !t.removed
                && !t.pending
                && t.currency == "USD"
                && t.amount_cents >= d.amount_cents
                && d.amount_cents > 0
        }) && returned + retained <= d.amount_cents
            && returns_valid;
        if active {
            active_ids.insert(d.id.clone());
        }
        deposits.push(DepositView { deposit: d.clone(), merchant: origin.map_or("Unavailable".into(), |t| t.merchant.clone()), date: origin.map_or(String::new(), |t| t.date.clone()), account_id: origin.map_or(String::new(), |t| t.account_id.clone()), returned_cents: if active { returned } else { 0 }, retained_cents: if active { retained } else { 0 }, outstanding_cents: if active { d.amount_cents - returned - retained } else { 0 }, active, warning: if active { None } else { Some("Bank facts changed. Deposit allocation is suspended; review the charge and its returns.".into()) } });
    }
    for entry in &mut entries {
        if let Some(d) = data
            .deposits
            .iter()
            .find(|d| d.transaction_id == entry.bank.id && active_ids.contains(&d.id))
        {
            entry.spending_cents = entry.bank.amount_cents - d.amount_cents;
            entry.income_cents = 0;
            entry.kind = Kind::Deposit;
            entry.category = d.category.clone();
            entry.source = if d.from_rule {
                "Approved deposit rule"
            } else {
                "Confirmed deposit"
            }
            .into();
            entry.note = format!(
                "${:.2} is a refundable deposit; ${:.2} counts as spending.",
                d.amount_cents as f64 / 100.0,
                entry.spending_cents as f64 / 100.0
            );
        }
        let allocated: i64 = data
            .returns
            .iter()
            .filter(|r| {
                r.transaction_id == entry.bank.id
                    && active_ids.contains(&r.deposit_id)
                    && r.amount_cents <= -entry.bank.amount_cents
            })
            .map(|r| r.amount_cents)
            .sum();
        if allocated > 0 && !entry.bank.pending && entry.bank.amount_cents < 0 {
            let remainder = -entry.bank.amount_cents - allocated;
            let review_remainder = entry.kind == Kind::Review && remainder > 0;
            if entry.kind == Kind::Income {
                entry.income_cents = remainder.max(0);
            } else if entry.kind == Kind::Refund {
                entry.spending_cents = -remainder;
            } else {
                entry.spending_cents = 0;
                entry.income_cents = 0;
            }
            entry.kind = Kind::DepositReturn;
            entry.needs_review = review_remainder;
            entry.note = format!(
                "${:.2} returned against a confirmed deposit; excluded from spending and income.",
                allocated as f64 / 100.0
            );
            if review_remainder {
                entry.note.push_str(&format!(" The remaining ${:.2} credit needs review; undo the return allocation and classify the underlying credit before relinking.",remainder as f64/100.0));
            }
        }
    }
    for s in &data.settlements {
        if !active_ids.contains(&s.deposit_id) {
            continue;
        }
        let d = data.deposits.iter().find(|d| d.id == s.deposit_id).unwrap();
        let Some(origin) = txs.get(d.transaction_id.as_str()) else {
            continue;
        };
        if !accounts
            .get(origin.account_id.as_str())
            .is_some_and(|a| a.selected)
        {
            continue;
        }
        let mut bank = (*origin).clone();
        bank.id = format!("settlement:{}", s.id);
        bank.amount_cents = s.amount_cents;
        bank.date = s.date.clone();
        bank.pending = false;
        bank.description = format!(
            "Confirmed retained deposit · original bank charge {}",
            origin.date
        );
        entries.push(LedgerEntry {
            bank,
            kind: Kind::Settlement,
            category: s.category.clone(),
            source: "Confirmed settlement".into(),
            note: "Recognized in the settlement month; the original bank charge remains unchanged."
                .into(),
            spending_cents: s.amount_cents,
            income_cents: 0,
            needs_review: false,
        });
    }
    for e in &mut entries {
        for link in &shared_links {
            if link.active {
                if link.link.purchase_id == e.bank.id { e.spending_cents -= link.link.amount_cents; }
                if link.link.receipt_id == e.bank.id {
                    if link.link.purpose == SharedPurpose::Refund { e.spending_cents += link.link.amount_cents; }
                    else { e.income_cents -= link.link.amount_cents; }
                }
            } else if link.status == "review" && (link.link.purchase_id == e.bank.id || link.link.receipt_id == e.bank.id) {
                e.needs_review = true;
                e.note.push_str(" Linked repayment/refund suspended; review its bank transactions and allocated amounts.");
            }
        }
        if let Some(c) = &e.category {
            if let Some(alias) = data.preferences.category_aliases.get(c) {
                e.category = Some(alias.clone());
            }
        }
    }
    entries.sort_by(|a, b| {
        b.bank
            .date
            .cmp(&a.bank.date)
            .then_with(|| a.bank.id.cmp(&b.bank.id))
    });
    let mut months = BTreeMap::<String, MonthSummary>::new();
    let today = Utc::now()
        .with_timezone(&chrono_tz::America::Chicago)
        .date_naive();
    let mut date = NaiveDate::parse_from_str(&data.preferences.tracking_start, "%Y-%m-%d").unwrap();
    date = date.with_day(1).unwrap();
    while date <= today {
        let month = date.format("%Y-%m").to_string();
        months.insert(
            month.clone(),
            MonthSummary {
                month,
                ..Default::default()
            },
        );
        date = if date.month() == 12 {
            NaiveDate::from_ymd_opt(date.year() + 1, 1, 1).unwrap()
        } else {
            NaiveDate::from_ymd_opt(date.year(), date.month() + 1, 1).unwrap()
        };
    }
    for e in &entries {
        if e.bank.currency != "USD" {
            continue;
        }
        let month = e.bank.date.get(..7).unwrap_or("").to_string();
        let summary = months.entry(month.clone()).or_insert_with(|| MonthSummary {
            month,
            ..Default::default()
        });
        summary.spending_cents += e.spending_cents;
        summary.income_cents += e.income_cents;
        if e.bank.pending && e.kind == Kind::Expense {
            summary.pending_cents += e.bank.amount_cents;
        }
    }
    let tracking_start = data.preferences.tracking_start.clone();
    Snapshot {
        shared_links,
        accounts: data.accounts,
        entries,
        deposits,
        deposit_returns: data.returns,
        settlements: data.settlements,
        corrections: data.corrections,
        user_notes: data.user_notes,
        connections: data.connections,
        rules: data.rules,
        preferences: data.preferences,
        months: months.into_values().rev().collect(),
        credentials_configured,
        tracking_start,
        demo: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    pub fn account(id: &str, kind: &str) -> Account {
        Account {
            subtype: String::new(),
            id: id.into(),
            provider_id: id.into(),
            connection_id: "bank".into(),
            name: id.into(),
            mask: "1234".into(),
            institution: "Bank".into(),
            kind: kind.into(),
            selected: true,
        }
    }
    pub fn tx(id: &str, account: &str, amount: i64, desc: &str) -> BankTransaction {
        BankTransaction {
            id: id.into(),
            account_id: account.into(),
            amount_cents: amount,
            date: "2026-10-10".into(),
            pending: false,
            merchant: desc.into(),
            description: desc.into(),
            currency: "USD".into(),
            primary: String::new(),
            detailed: String::new(),
            confidence: String::new(),
            pending_id: None,
            removed: false,
        }
    }
    fn total(d: DataSet) -> (i64, i64) {
        let s = snapshot(d, false);
        (
            s.entries.iter().map(|e| e.spending_cents).sum(),
            s.entries.iter().map(|e| e.income_cents).sum(),
        )
    }
    fn base() -> DataSet {
        DataSet {
            accounts: vec![account("checking", "depository"), account("card", "credit")],
            preferences: Preferences { tracking_start: "2026-10-01".into(), ..Default::default() },
            ..Default::default()
        }
    }
    #[test]
    fn repayment_is_not_spending_or_income() {
        let mut d = base();
        d.transactions = vec![
            tx("buy", "card", 60000, "Store"),
            tx("pay", "checking", 60000, "CHASE CREDIT CRD"),
            tx("received", "card", -60000, "Payment Thank You"),
        ];
        assert_eq!(total(d), (60000, 0));
    }
    #[test]
    fn one_payment_side_still_excluded() {
        let mut d = base();
        d.transactions = vec![tx("pay", "checking", 60000, "CHASE CREDIT CRD")];
        assert_eq!(total(d), (0, 0));
    }
    #[test]
    fn zelle_wire_and_atm_are_spending_without_category() {
        let mut d = base();
        d.transactions = vec![
            tx("z", "checking", 8000, "Zelle to Alex"),
            tx("w", "checking", 8000, "Outgoing wire"),
            tx("a", "checking", 20000, "ATM withdrawal"),
            tx("i", "checking", -8000, "Incoming wire"),
        ];
        let s = snapshot(d, false);
        assert_eq!(
            s.entries.iter().map(|e| e.spending_cents).sum::<i64>(),
            36000
        );
        assert_eq!(s.entries.iter().map(|e| e.income_cents).sum::<i64>(), 8000);
        for e in &s.entries {
            assert!(e.category.is_none());
        }
    }
    #[test]
    fn holds_removed_and_posted_replacement() {
        let mut d = base();
        let mut hold = tx("hold", "card", 200000, "Hotel");
        hold.pending = true;
        d.transactions = vec![hold.clone()];
        assert_eq!(total(d.clone()), (0, 0));
        hold.removed = true;
        d.transactions = vec![hold, tx("final", "card", 35000, "Hotel")];
        assert_eq!(total(d), (35000, 0));
    }
    #[test]
    fn posted_unknown_deposit_uses_charge_refund_months() {
        let mut d = base();
        let mut r = tx("r", "card", -200000, "Hotel refund");
        r.date = "2026-11-02".into();
        d.transactions = vec![tx("p", "card", 200000, "Hotel"), r];
        let s = snapshot(d, false);
        assert_eq!(
            s.months
                .iter()
                .find(|m| m.month == "2026-10")
                .unwrap()
                .spending_cents,
            200000
        );
        assert_eq!(
            s.months
                .iter()
                .find(|m| m.month == "2026-11")
                .unwrap()
                .spending_cents,
            -200000
        );
    }
    #[test]
    fn confirmed_mixed_deposit_partial_return_and_settlement() {
        let mut d = base();
        d.transactions = vec![
            tx("p", "card", 240000, "Rental"),
            tx("r", "card", -180000, "Rental refund"),
        ];
        d.deposits = vec![Deposit {
            id: "dep".into(),
            transaction_id: "p".into(),
            amount_cents: 200000,
            category: Some("Transportation".into()),
            from_rule: false,
        }];
        d.returns = vec![DepositReturn {
            id: "r1".into(),
            deposit_id: "dep".into(),
            transaction_id: "r".into(),
            amount_cents: 180000,
        }];
        assert_eq!(total(d.clone()), (40000, 0));
        assert_eq!(
            snapshot(d.clone(), false).deposits[0].outstanding_cents,
            20000
        );
        d.settlements.push(Settlement {
            id: "s".into(),
            deposit_id: "dep".into(),
            amount_cents: 20000,
            date: "2026-11-02".into(),
            category: Some("Transportation".into()),
        });
        assert_eq!(total(d.clone()), (60000, 0));
        assert_eq!(snapshot(d.clone(), false).deposits[0].outstanding_cents, 0);
        d.deposits.clear();
        d.returns.clear();
        d.settlements.clear();
        assert_eq!(total(d), (60000, 0));
    }
    #[test]
    fn provider_correction_suspends_invalid_deposit_and_linked_effects() {
        let mut d = base();
        d.transactions = vec![
            tx("p", "card", 35000, "Hotel"),
            tx("r", "card", -200000, "Hotel refund"),
        ];
        d.deposits = vec![Deposit {
            id: "dep".into(),
            transaction_id: "p".into(),
            amount_cents: 200000,
            category: None,
            from_rule: false,
        }];
        d.returns = vec![DepositReturn {
            id: "r1".into(),
            deposit_id: "dep".into(),
            transaction_id: "r".into(),
            amount_cents: 200000,
        }];
        let s = snapshot(d, false);
        assert!(!s.deposits[0].active);
        assert_eq!(
            s.entries.iter().map(|e| e.spending_cents).sum::<i64>(),
            -165000
        );
    }
    #[test]
    fn target_rule_and_manual_override() {
        let a = account("card", "credit");
        let mut t = tx("t", "card", 1200, "Target");
        t.primary = "GENERAL_MERCHANDISE".into();
        assert_eq!(
            classify(&t, &a, None, &[]).category.as_deref(),
            Some("Groceries + Misc")
        );
        let c = Correction {
            category_set: true,
            category: Some("Shopping".into()),
            kind: None,
        };
        assert_eq!(
            classify(&t, &a, Some(&c), &[]).category.as_deref(),
            Some("Shopping")
        );
    }
    #[test]
    fn robinhood_default_and_user_choices() {
        let a = account("checking", "depository");
        let mut t = tx("r", "checking", 6000, "Robinhood Financial");
        t.primary = "GENERAL_MERCHANDISE".into();
        assert_eq!(
            classify(&t, &a, None, &[]).category.as_deref(),
            Some("Robinhood")
        );
        let rule = MerchantRule {
            id: "r".into(),
            merchant: "Robinhood Financial".into(),
            category: Some("Shopping".into()),
            refundable_deposit: false,
        };
        assert_eq!(
            classify(&t, &a, None, &[rule]).category.as_deref(),
            Some("Shopping")
        );
        let c = Correction {
            category_set: true,
            category: Some("Monthly".into()),
            kind: None,
        };
        assert_eq!(
            classify(&t, &a, Some(&c), &[]).category.as_deref(),
            Some("Monthly")
        );
        t.merchant = "Bank ACH".into();
        t.description = "ROBINHOOD FINANCIAL LLC ACH".into();
        assert_eq!(
            classify(&t, &a, None, &[]).category.as_deref(),
            Some("Robinhood")
        );
    }
    #[test]
    fn provider_reduced_credit_suspends_all_overallocated_deposits() {
        let mut d = base();
        d.transactions = vec![
            tx("a", "card", 50000, "Hotel A"),
            tx("b", "card", 50000, "Hotel B"),
            tx("credit", "card", -60000, "Hotel refund"),
        ];
        d.deposits = vec![
            Deposit {
                id: "a".into(),
                transaction_id: "a".into(),
                amount_cents: 50000,
                category: None,
                from_rule: false,
            },
            Deposit {
                id: "b".into(),
                transaction_id: "b".into(),
                amount_cents: 50000,
                category: None,
                from_rule: false,
            },
        ];
        d.returns = vec![
            DepositReturn {
                id: "ra".into(),
                deposit_id: "a".into(),
                transaction_id: "credit".into(),
                amount_cents: 50000,
            },
            DepositReturn {
                id: "rb".into(),
                deposit_id: "b".into(),
                transaction_id: "credit".into(),
                amount_cents: 50000,
            },
        ];
        let s = snapshot(d, false);
        assert!(s.deposits.iter().all(|d| !d.active));
        assert_eq!(
            s.entries.iter().map(|e| e.spending_cents).sum::<i64>(),
            40000
        );
    }
    #[test]
    fn partial_deposit_return_does_not_guess_unknown_remaining_card_credit() {
        let mut d = base();
        d.transactions = vec![
            tx("a", "card", 200000, "Hotel"),
            tx("credit", "card", -210000, "Merchant credit"),
        ];
        d.deposits.push(Deposit {
            id: "a".into(),
            transaction_id: "a".into(),
            amount_cents: 200000,
            category: None,
            from_rule: false,
        });
        d.returns.push(DepositReturn {
            id: "r".into(),
            deposit_id: "a".into(),
            transaction_id: "credit".into(),
            amount_cents: 200000,
        });
        let s = snapshot(d, false);
        let credit = s.entries.iter().find(|e| e.bank.id == "credit").unwrap();
        assert_eq!(credit.spending_cents, 0);
        assert_eq!(credit.income_cents, 0);
        assert!(credit.needs_review);
    }
    #[test]
    fn payment_fees_still_count_and_atm_matching_uses_word_boundaries() {
        let a = account("card", "credit");
        let fee = classify(
            &tx("fee", "card", 2500, "Credit card payment fee"),
            &a,
            None,
            &[],
        );
        assert_eq!(fee.spending_cents, 2500);
        assert_eq!(fee.kind, Kind::Expense);
        let mut movie = tx("movie", "card", 1200, "Batman cinema");
        movie.primary = "ENTERTAINMENT".into();
        assert_eq!(
            classify(&movie, &a, None, &[]).category.as_deref(),
            Some("Entertainment")
        );
    }
    #[test]
    fn grocery_misc_does_not_erase_amount_and_restaurant_refund_negative() {
        let mut d = base();
        d.transactions = vec![tx("a", "card", -5000, "Restaurant refund")];
        assert_eq!(total(d), (-5000, 0));
    }
    #[test]
    fn repayment_does_not_swallow_interest_or_matching_other_payments() {
        let mut d = base();
        d.transactions = vec![
            tx("a", "card", 1000, "Interest charge"),
            tx("b", "checking", 1000, "Zelle to Alex"),
            tx("c", "checking", -1000, "Zelle from Jamie"),
        ];
        assert_eq!(total(d), (2000, 1000));
    }
    #[test]
    fn purchase_posting_date_controls_month_without_timezone_shift() {
        let mut d = base();
        let mut t = tx("a", "card", 2400, "Shop");
        t.date = "2026-11-01".into();
        d.transactions.push(t);
        let s = snapshot(d, false);
        assert_eq!(
            s.months
                .iter()
                .find(|m| m.month == "2026-10")
                .unwrap()
                .spending_cents,
            0
        );
        assert_eq!(
            s.months
                .iter()
                .find(|m| m.month == "2026-11")
                .unwrap()
                .spending_cents,
            2400
        );
    }
}
