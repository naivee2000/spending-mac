use serde::{Deserialize, Serialize};

pub fn default_tracking_start() -> String {
    (chrono::Utc::now().date_naive() - chrono::Duration::days(90)).to_string()
}
pub const DEFAULT_CATEGORIES: &[&str] = &[
    "Groceries + Misc",
    "Monthly",
    "Shopping",
    "Transportation",
    "Entertainment",
    "Dining",
    "Robinhood",
    "Other",
];

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Account {
    #[serde(default)]
    pub subtype: String,
    pub id: String,
    pub provider_id: String,
    pub connection_id: String,
    pub name: String,
    pub mask: String,
    pub institution: String,
    pub kind: String,
    pub selected: bool,
}

/// Plaid convention: positive is a debit/purchase, negative is money coming in.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct BankTransaction {
    pub id: String,
    pub account_id: String,
    pub amount_cents: i64,
    pub date: String,
    pub pending: bool,
    pub merchant: String,
    pub description: String,
    pub currency: String,
    pub primary: String,
    pub detailed: String,
    pub confidence: String,
    pub pending_id: Option<String>,
    pub removed: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Expense,
    Income,
    Refund,
    Transfer,
    CardPayment,
    Deposit,
    DepositReturn,
    Settlement,
    Review,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Correction {
    pub category_set: bool,
    pub category: Option<String>,
    pub kind: Option<Kind>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct MerchantRule {
    pub id: String,
    pub merchant: String,
    pub category: Option<String>,
    pub refundable_deposit: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Deposit {
    pub id: String,
    pub transaction_id: String,
    pub amount_cents: i64,
    pub category: Option<String>,
    pub from_rule: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DepositReturn {
    pub id: String,
    pub deposit_id: String,
    pub transaction_id: String,
    pub amount_cents: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Settlement {
    pub id: String,
    pub deposit_id: String,
    pub amount_cents: i64,
    pub date: String,
    pub category: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Connection {
    pub id: String,
    pub institution_id: String,
    pub institution: String,
    pub environment: String,
    pub last_sync: Option<String>,
    pub bank_updated_at: Option<String>,
    pub last_error: Option<String>,
    pub readiness: String,
    pub refresh_available: bool,
    pub retry_count: u32,
    pub retry_at: Option<String>,
    pub disconnected: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Preferences {
    #[serde(default = "default_tracking_start")]
    pub tracking_start: String,
    #[serde(default)]
    pub home_parking_description: String,
    pub environment: String,
    pub launch_at_login: bool,
    pub always_on_top: bool,
    pub categories: Vec<String>,
    #[serde(default)]
    pub category_aliases: std::collections::HashMap<String, String>,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            tracking_start: default_tracking_start(),
            home_parking_description: String::new(),
            environment: "production".into(),
            launch_at_login: false,
            always_on_top: false,
            categories: DEFAULT_CATEGORIES.iter().map(|s| s.to_string()).collect(),
            category_aliases: Default::default(),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct LedgerEntry {
    #[serde(flatten)]
    pub bank: BankTransaction,
    pub kind: Kind,
    pub category: Option<String>,
    pub source: String,
    pub note: String,
    pub spending_cents: i64,
    pub income_cents: i64,
    pub needs_review: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DepositView {
    #[serde(flatten)]
    pub deposit: Deposit,
    pub merchant: String,
    pub date: String,
    pub account_id: String,
    pub returned_cents: i64,
    pub retained_cents: i64,
    pub outstanding_cents: i64,
    pub active: bool,
    pub warning: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct MonthSummary {
    pub month: String,
    pub spending_cents: i64,
    pub income_cents: i64,
    pub pending_cents: i64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct DataSet {
    pub shared_links: Vec<SharedLink>,
    pub accounts: Vec<Account>,
    pub transactions: Vec<BankTransaction>,
    pub corrections: std::collections::HashMap<String, Correction>,
    pub user_notes: std::collections::HashMap<String, String>,
    pub rules: Vec<MerchantRule>,
    pub deposits: Vec<Deposit>,
    pub returns: Vec<DepositReturn>,
    pub settlements: Vec<Settlement>,
    pub connections: Vec<Connection>,
    pub preferences: Preferences,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Snapshot {
    pub shared_links: Vec<SharedLinkView>,
    pub accounts: Vec<Account>,
    pub entries: Vec<LedgerEntry>,
    pub deposits: Vec<DepositView>,
    pub deposit_returns: Vec<DepositReturn>,
    pub settlements: Vec<Settlement>,
    pub corrections: std::collections::HashMap<String, Correction>,
    pub user_notes: std::collections::HashMap<String, String>,
    pub connections: Vec<Connection>,
    pub rules: Vec<MerchantRule>,
    pub preferences: Preferences,
    pub months: Vec<MonthSummary>,
    pub credentials_configured: bool,
    pub tracking_start: String,
    pub demo: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SharedPurpose { Repayment, Refund }
impl Default for SharedPurpose { fn default() -> Self { Self::Repayment } }

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SharedLink {
    pub id: String,
    pub purchase_id: String,
    pub receipt_id: String,
    #[serde(default)]
    pub purpose: SharedPurpose,
    pub amount_cents: i64,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SharedLinkView {
    #[serde(flatten)]
    pub link: SharedLink,
    pub status: String,
    pub purchase: Option<BankTransaction>,
    pub receipt: Option<BankTransaction>,
    pub active: bool,
    pub warning: Option<String>,
}
