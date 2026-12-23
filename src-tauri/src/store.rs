use crate::{accounting, model::*};
use rusqlite::{params, Connection as SqlConnection};
use serde::{de::DeserializeOwned, Serialize};
use std::{collections::HashMap, path::Path};

pub struct Store {
    db: SqlConnection,
}
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

impl Store {
    pub fn open(path: &Path, key: &str) -> Result<Self, String> {
        if key.len() != 64 || !key.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("Invalid database key.".into());
        }
        let db = SqlConnection::open(path).map_err(err)?;
        db.execute_batch(&format!("PRAGMA key = \"x'{key}'\"; PRAGMA cipher_memory_security = ON; PRAGMA secure_delete = ON;")).map_err(err)?;
        let cipher: String = db
            .query_row("PRAGMA cipher_version", [], |r| r.get(0))
            .map_err(|_| "Encrypted database support is unavailable.".to_string())?;
        if cipher.is_empty() {
            return Err("SQLCipher is required.".into());
        }
        db.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS records(kind TEXT NOT NULL,id TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(kind,id)); CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);").map_err(|_|"Cannot unlock the existing encrypted database. Your existing data has been preserved.".to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600)).map_err(err)?;
        }
        let mut store = Self { db };
        store.initialize_settings(path)?;
        store.migrate_robinhood_category()?;
        Ok(store)
    }
    fn initialize_settings(&mut self, path: &Path) -> Result<(), String> {
        if self.metadata("migration:portable-settings")?.is_some() { return Ok(()); }
        let mut data = self.data()?;
        let legacy = path.with_file_name("legacy-settings.json");
        if legacy.exists() {
            let value: serde_json::Value = serde_json::from_slice(&std::fs::read(&legacy).map_err(err)?).map_err(err)?;
            if let Some(date) = value["tracking_start"].as_str() {
                chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").map_err(err)?;
                data.preferences.tracking_start = date.into();
            }
            if let Some(description) = value["home_parking_description"].as_str() {
                data.preferences.home_parking_description = description.into();
            }
        } else if let Some(first) = data.transactions.iter().map(|t| t.date.clone()).min() {
            data.preferences.tracking_start = first;
        }
        self.write(&data, Some(("migration:portable-settings", "1")))
    }
    #[cfg(test)]
    pub fn memory() -> Self {
        let db = SqlConnection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE records(kind TEXT,id TEXT,payload TEXT,PRIMARY KEY(kind,id)); CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT);").unwrap();
        let mut store = Self { db };
        store.mutate(|data| { data.preferences.tracking_start = "2026-10-01".into(); Ok(()) }).unwrap();
        store
    }
    fn read<T: DeserializeOwned>(&self, kind: &str) -> Result<Vec<(String, T)>, String> {
        let mut stmt = self
            .db
            .prepare("SELECT id,payload FROM records WHERE kind=? ORDER BY id")
            .map_err(err)?;
        let rows = stmt
            .query_map([kind], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })
            .map_err(err)?;
        rows.map(|r| {
            let (id, payload) = r.map_err(err)?;
            Ok((id, serde_json::from_str(&payload).map_err(err)?))
        })
        .collect()
    }
    pub fn data(&self) -> Result<DataSet, String> {
        fn values<T>(v: Vec<(String, T)>) -> Vec<T> {
            v.into_iter().map(|(_, v)| v).collect()
        }
        Ok(DataSet {
            shared_links: values(self.read("shared_link")?),
            accounts: values(self.read("account")?),
            transactions: values(self.read("transaction")?),
            corrections: self.read("correction")?.into_iter().collect(),
            user_notes: self.read("user_note")?.into_iter().collect(),
            rules: values(self.read("rule")?),
            deposits: values(self.read("deposit")?),
            returns: values(self.read("return")?),
            settlements: values(self.read("settlement")?),
            connections: values(self.read("connection")?),
            preferences: self
                .read::<Preferences>("preferences")?
                .into_iter()
                .next()
                .map(|(_, p)| p)
                .unwrap_or_default(),
        })
    }
    pub fn metadata(&self, key: &str) -> Result<Option<String>, String> {
        use rusqlite::OptionalExtension;
        self.db
            .query_row("SELECT value FROM metadata WHERE key=?", [key], |r| {
                r.get(0)
            })
            .optional()
            .map_err(err)
    }
    pub fn set_metadata(&self, key: &str, value: &str) -> Result<(), String> {
        self.db.execute("INSERT INTO metadata(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",params![key,value]).map_err(err)?;
        Ok(())
    }
    fn migrate_robinhood_category(&mut self) -> Result<(), String> {
        const KEY: &str = "migration:robinhood-category";
        if self.metadata(KEY)?.as_deref() == Some("1") {
            return Ok(());
        }
        let mut data = self.data()?;
        if !data
            .preferences
            .categories
            .iter()
            .any(|category| category.eq_ignore_ascii_case("Robinhood"))
        {
            data.preferences.categories.push("Robinhood".into());
        }
        self.write(&data, Some((KEY, "1")))
    }
    fn write(&mut self, data: &DataSet, meta: Option<(&str, &str)>) -> Result<(), String> {
        let txn = self.db.transaction().map_err(err)?;
        txn.execute("DELETE FROM records", []).map_err(err)?;
        fn put<T: Serialize>(
            tx: &rusqlite::Transaction,
            kind: &str,
            id: &str,
            value: &T,
        ) -> Result<(), String> {
            tx.execute(
                "INSERT INTO records(kind,id,payload) VALUES(?,?,?)",
                params![kind, id, serde_json::to_string(value).map_err(err)?],
            )
            .map_err(err)?;
            Ok(())
        }
        for link in &data.shared_links {
            put(&txn, "shared_link", &link.id, link)?;
        }
        for a in &data.accounts {
            put(&txn, "account", &a.id, a)?;
        }
        for t in &data.transactions {
            put(&txn, "transaction", &t.id, t)?;
        }
        for (id, c) in &data.corrections {
            put(&txn, "correction", id, c)?;
        }
        for (id, note) in &data.user_notes {
            put(&txn, "user_note", id, note)?;
        }
        for r in &data.rules {
            put(&txn, "rule", &r.id, r)?;
        }
        for d in &data.deposits {
            put(&txn, "deposit", &d.id, d)?;
        }
        for r in &data.returns {
            put(&txn, "return", &r.id, r)?;
        }
        for s in &data.settlements {
            put(&txn, "settlement", &s.id, s)?;
        }
        for c in &data.connections {
            put(&txn, "connection", &c.id, c)?;
        }
        put(&txn, "preferences", "main", &data.preferences)?;
        if let Some((key, value)) = meta {
            txn.execute("INSERT INTO metadata(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",params![key,value]).map_err(err)?;
        }
        txn.commit().map_err(err)
    }
    pub fn mutate<F>(&mut self, change: F) -> Result<(), String>
    where
        F: FnOnce(&mut DataSet) -> Result<(), String>,
    {
        let mut data = self.data()?;
        change(&mut data)?;
        self.write(&data, None)
    }
    fn validate(data: &DataSet) -> Result<(), String> {
        for d in &data.deposits {
            let original = data
                .transactions
                .iter()
                .find(|t| t.id == d.transaction_id)
                .ok_or("Original deposit charge is missing.")?;
            // Provider corrections can suspend an existing allocation. Only active allocations reserve returns.
            if original.removed || original.amount_cents < d.amount_cents {
                continue;
            }
            if d.amount_cents <= 0 || original.pending || original.currency != "USD" {
                return Err("Use a positive, posted USD charge for a deposit.".into());
            }
            let mut total = 0;
            for r in data.returns.iter().filter(|r| r.deposit_id == d.id) {
                let credit = data
                    .transactions
                    .iter()
                    .find(|t| t.id == r.transaction_id)
                    .ok_or("Return transaction not found.")?;
                if credit.removed {
                    continue;
                }
                if credit.pending
                    || credit.amount_cents >= 0
                    || credit.currency != "USD"
                    || r.amount_cents <= 0
                {
                    return Err("Select a posted USD credit as the deposit return.".into());
                }
                total += r.amount_cents;
            }
            total += data
                .settlements
                .iter()
                .filter(|s| s.deposit_id == d.id)
                .map(|s| s.amount_cents)
                .sum::<i64>();
            if total > d.amount_cents {
                return Err("Returns and retained amounts exceed this deposit. Reduce the allocations first.".into());
            }
        }
        let mut allocations = HashMap::<&str, i64>::new();
        for r in &data.returns {
            *allocations.entry(&r.transaction_id).or_default() += r.amount_cents;
        }
        for (id, amount) in allocations {
            let t = data
                .transactions
                .iter()
                .find(|t| t.id == id)
                .ok_or("Return transaction missing.")?;
            if !t.removed && amount > -t.amount_cents {
                return Err("Allocated returns exceed the credit transaction amount.".into());
            }
        }
        Ok(())
    }
    fn materialize_deposit_rules(data: &mut DataSet) {
        for t in &data.transactions {
            if t.removed
                || t.pending
                || t.amount_cents <= 0
                || t.currency != "USD"
                || t.date.as_str() < data.preferences.tracking_start.as_str()
                || data.deposits.iter().any(|d| d.transaction_id == t.id)
                || data
                    .corrections
                    .get(&t.id)
                    .is_some_and(|c| c.kind.is_some())
            {
                continue;
            }
            if let Some(rule) = data.rules.iter().find(|r| {
                r.refundable_deposit
                    && accounting::normalized(&r.merchant) == accounting::normalized(&t.merchant)
            }) {
                data.deposits.push(Deposit {
                    id: t.id.clone(),
                    transaction_id: t.id.clone(),
                    amount_cents: t.amount_cents,
                    category: rule.category.clone(),
                    from_rule: true,
                });
            }
        }
    }
    pub fn apply_sync(
        &mut self,
        connection: Connection,
        accounts: Vec<Account>,
        changed: Vec<BankTransaction>,
        removed: Vec<String>,
        cursor: &str,
    ) -> Result<(), String> {
        let mut data = self.data()?;
        for account in accounts {
            if let Some(old) = data.accounts.iter_mut().find(|a| a.id == account.id) {
                let selected = old.selected;
                *old = account;
                old.selected = selected;
            } else {
                data.accounts.push(account);
            }
        }
        for t in changed {
            if let Some(pending_id) = t.pending_id.as_ref().filter(|_| !t.pending) {
                // Provider identity is authoritative; never match on amount or merchant.
                if data.transactions.iter().find(|old| &old.id == pending_id).is_some_and(|old| old.account_id == t.account_id && old.currency == t.currency && old.amount_cents.signum() == t.amount_cents.signum()) {
                    for link in &mut data.shared_links {
                        if &link.purchase_id == pending_id { link.purchase_id = t.id.clone(); }
                        if &link.receipt_id == pending_id { link.receipt_id = t.id.clone(); }
                    }
                    if let Some(old) = data.transactions.iter_mut().find(|old| &old.id == pending_id) { old.removed = true; }
                }
                if !data.corrections.contains_key(&t.id) {
                    if let Some(c) = data.corrections.get(pending_id).cloned() {
                        data.corrections.insert(t.id.clone(), c);
                    }
                }
                if !data.user_notes.contains_key(&t.id) {
                    if let Some(note) = data.user_notes.get(pending_id).cloned() {
                        data.user_notes.insert(t.id.clone(), note);
                    }
                }
            }
            if let Some(old) = data.transactions.iter_mut().find(|old| old.id == t.id) {
                *old = t;
            } else {
                data.transactions.push(t);
            }
        }
        for id in removed {
            if let Some(t) = data.transactions.iter_mut().find(|t| t.id == id) {
                t.removed = true;
            }
        }
        Self::materialize_deposit_rules(&mut data);
        if let Some(old) = data.connections.iter_mut().find(|c| c.id == connection.id) {
            *old = connection.clone();
        } else {
            data.connections.push(connection.clone());
        }
        self.write(&data, Some((&format!("cursor:{}", connection.id), cursor)))
    }
    pub fn save_transaction_details(&mut self, id: &str, expected: &str, note: Option<String>, correction: Option<Correction>, reset: bool, rule: Option<MerchantRule>) -> Result<(), String> {
        self.mutate(|d| {
            let t = d.transactions.iter().find(|t| t.id == id && !t.removed);
            if let Some(t) = t {
                let version = format!("{}:{}:{}:{}", t.amount_cents, t.date, t.pending, t.currency);
                if version != expected { return Err("The bank updated this transaction. Reopen it to review the latest details before saving.".into()); }
            } else if !id.strip_prefix("settlement:").is_some_and(|sid| d.settlements.iter().any(|s| s.id == sid)) {
                return Err("This transaction is no longer available. Your edits have not been saved.".into());
            }
            if let Some(note) = note { Self::apply_set_note(d, id, &note)?; }
            if reset { Self::apply_correct(d, id, Correction {category_set:false, category:None, kind:None})?; }
            else if let Some(c) = correction { Self::apply_correct(d, id, c)?; }
            if let Some(r) = rule { Self::apply_save_rule(d, r)?; }
            Ok(())
        })
    }
    pub fn correct(&mut self, id: &str, correction: Correction) -> Result<(), String> {
        self.mutate(|d| Self::apply_correct(d, id, correction))
    }
    fn apply_correct(d: &mut DataSet, id: &str, correction: Correction) -> Result<(), String> {


            let t = d
                .transactions
                .iter()
                .find(|t| t.id == id)
                .ok_or("Transaction not found.")?;
            if let Some(kind) = &correction.kind {
                if matches!(kind, Kind::Deposit | Kind::DepositReturn | Kind::Settlement) {
                    return Err("Manage deposits in the deposit section.".into());
                }
                if matches!(kind, Kind::Income | Kind::Refund) && t.amount_cents >= 0 {
                    return Err("Income and refunds require an incoming credit.".into());
                }
                if *kind == Kind::Expense && t.amount_cents < 0 {
                    return Err("Use Refund for a credit that reduces spending.".into());
                }
            }
            if correction.category_set
                && correction
                    .category
                    .as_ref()
                    .is_some_and(|c| !d.preferences.categories.contains(c))
            {
                return Err("Choose an existing category.".into());
            }
            if correction.category_set || correction.kind.is_some() {
                d.corrections.insert(id.into(), correction);
            } else {
                d.corrections.remove(id);
            }
            if d.shared_links.iter().any(|l| l.purchase_id == id || l.receipt_id == id) {
                let views = crate::shared::evaluate(d);
                if views.iter().any(|l| l.status == "review" && (l.link.purchase_id == id || l.link.receipt_id == id)) {
                    return Err("Unlink shared-cost repayments before changing this transaction type.".into());
                }
            }
            Ok(())

    }
    #[cfg(test)]
    pub fn save_shared_link(&mut self, link: SharedLink) -> Result<(), String> { self.save_shared_link_with_kind(link, None) }
    pub fn save_shared_link_with_kind(&mut self, link: SharedLink, credit_kind: Option<Kind>) -> Result<(), String> {
        self.mutate(|d| {
            d.shared_links.retain(|l| l.id != link.id);
            if let Some(kind) = credit_kind {
                if !matches!(kind, Kind::Income | Kind::Refund) { return Err("Choose Money received or Refund for an incoming credit.".into()); }
                let t = d.transactions.iter().find(|t| t.id == link.receipt_id && !t.removed).ok_or("Credit transaction is missing.")?;
                let account = d.accounts.iter().find(|a| a.id == t.account_id).ok_or("Account is missing.")?;
                let before = accounting::classify(t, account, d.corrections.get(&t.id), &d.rules);
                if !matches!(before.kind, Kind::Income | Kind::Refund) { return Err("Reclassify transfers, card repayments, deposits or unreviewed credits before linking.".into()); }
                let mut correction = d.corrections.get(&link.receipt_id).cloned().unwrap_or_default();
                correction.kind = Some(kind);
                Self::apply_correct(d, &link.receipt_id, correction)?;
            }
            let id = link.id.clone();
            d.shared_links.push(link);
            let views = crate::shared::evaluate(d);
            if views.iter().any(|l| l.link.id == id && l.status == "review") {
                return Err("Link exceeds the available amount or uses an ineligible transaction. Edit the amount or choose another transaction.".into());
            }
            if !views.iter().any(|l| l.link.id == id) { return Err("Link not found.".into()); }
            Ok(())
        })
    }
    pub fn remove_shared_link(&mut self, id: &str) -> Result<(), String> {
        self.mutate(|d| { d.shared_links.retain(|l| l.id != id); Ok(()) })
    }
    pub fn set_note(&mut self, id: &str, note: &str) -> Result<(), String> {
        self.mutate(|d| Self::apply_set_note(d, id, note))
    }
    fn apply_set_note(data: &mut DataSet, id: &str, note: &str) -> Result<(), String> {

        let note = note.trim();
        if note.chars().count() > 1000 {
            return Err("Keep your note under 1,000 characters.".into());
        }

            let is_transaction = data.transactions.iter().any(|t| t.id == id);
            let is_settlement = id
                .strip_prefix("settlement:")
                .is_some_and(|settlement_id| data.settlements.iter().any(|s| s.id == settlement_id));
            if !is_transaction && !is_settlement {
                return Err("Transaction not found.".into());
            }
            if note.is_empty() {
                data.user_notes.remove(id);
            } else {
                data.user_notes.insert(id.into(), note.into());
            }
            Ok(())

    }
    pub fn save_rule(&mut self, rule: MerchantRule) -> Result<(), String> {
        self.mutate(|d| Self::apply_save_rule(d, rule))
    }
    fn apply_save_rule(d: &mut DataSet, rule: MerchantRule) -> Result<(), String> {


            if rule.merchant.trim().is_empty() {
                return Err("Enter the exact merchant name.".into());
            }
            if rule
                .category
                .as_ref()
                .is_some_and(|c| !d.preferences.categories.contains(c))
            {
                return Err("Unknown category.".into());
            }
            d.rules.retain(|r| {
                r.id != rule.id
                    && accounting::normalized(&r.merchant) != accounting::normalized(&rule.merchant)
            });
            d.rules.push(rule);
            Self::materialize_deposit_rules(d);
            Ok(())

    }
    pub fn delete_rule(&mut self, id: &str) -> Result<(), String> {
        self.mutate(|d| {
            d.rules.retain(|r| r.id != id);
            Ok(())
        })
    }
    pub fn save_deposit(&mut self, deposit: Deposit) -> Result<(), String> {
        self.mutate(|d| {
            if d.shared_links.iter().any(|l| l.purchase_id == deposit.transaction_id) {
                return Err("Unlink shared-cost repayments before marking this charge as a deposit.".into());
            }
            let t = d
                .transactions
                .iter()
                .find(|t| t.id == deposit.transaction_id && !t.removed)
                .ok_or("Deposit charge not found.")?;
            if deposit.amount_cents <= 0
                || deposit.amount_cents > t.amount_cents
                || t.pending
                || t.currency != "USD"
            {
                return Err("Deposit must be within a posted positive USD charge.".into());
            }
            if d.deposits
                .iter()
                .any(|p| p.transaction_id == deposit.transaction_id && p.id != deposit.id)
            {
                return Err("This charge already has a deposit allocation.".into());
            }
            d.deposits.retain(|p| p.id != deposit.id);
            d.deposits.push(deposit);
            Self::validate(d)
        })
    }
    pub fn remove_deposit(&mut self, id: &str) -> Result<(), String> {
        self.mutate(|d| {
            d.deposits.retain(|p| p.id != id);
            d.returns.retain(|r| r.deposit_id != id);
            d.settlements.retain(|s| s.deposit_id != id);
            Ok(())
        })
    }
    pub fn save_return(&mut self, r: DepositReturn) -> Result<(), String> {
        self.mutate(|d| {
            if d.shared_links.iter().any(|l| l.receipt_id == r.transaction_id) {
                return Err("Unlink shared-cost repayments before using this credit as a deposit return.".into());
            }
            if !d.deposits.iter().any(|p| p.id == r.deposit_id) {
                return Err("Deposit not found.".into());
            }
            d.returns.retain(|p| p.id != r.id);
            d.returns.push(r);
            Self::validate(d)
        })
    }
    pub fn save_settlement(&mut self, s: Settlement) -> Result<(), String> {
        self.mutate(|d| {
            if s.amount_cents <= 0
                || chrono::NaiveDate::parse_from_str(&s.date, "%Y-%m-%d").is_err()
                || s.date.as_str() < d.preferences.tracking_start.as_str()
            {
                return Err("Enter a positive retained amount and valid settlement date.".into());
            }
            let dep = d
                .deposits
                .iter()
                .find(|p| p.id == s.deposit_id)
                .ok_or("Deposit not found.")?;
            let t = d
                .transactions
                .iter()
                .find(|t| t.id == dep.transaction_id)
                .ok_or("Deposit charge not found.")?;
            if s.date < t.date {
                return Err("Settlement cannot precede the original posted deposit.".into());
            }
            let today = chrono::Utc::now()
                .with_timezone(&chrono_tz::America::Chicago)
                .date_naive()
                .to_string();
            if s.date > today {
                return Err("Settlement date cannot be in the future.".into());
            }
            if s.category
                .as_ref()
                .is_some_and(|c| !d.preferences.categories.contains(c))
            {
                return Err("Unknown expense category.".into());
            }
            d.settlements.retain(|p| p.id != s.id);
            d.settlements.push(s);
            Self::validate(d)
        })
    }
    pub fn remove_allocation(&mut self, id: &str) -> Result<(), String> {
        self.mutate(|d| {
            d.returns.retain(|r| r.id != id);
            d.settlements.retain(|s| s.id != id);
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn portable_settings_are_persisted_and_private_upgrade_is_atomic() {
        let folder = std::env::temp_dir().join(format!("spending-upgrade-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&folder).unwrap();
        let path = folder.join("sample.db");
        let key = "56".repeat(32);
        let mut original = Store::memory();
        original.mutate(|d| { d.accounts.push(account()); d.transactions.push(tx("fixture", 1000)); d.user_notes.insert("fixture".into(), "Synthetic note".into()); Ok(()) }).unwrap();
        { let db = SqlConnection::open(&path).unwrap();
          db.execute_batch(&format!("PRAGMA key = \"x'{}'\"; CREATE TABLE records(kind TEXT,id TEXT,payload TEXT,PRIMARY KEY(kind,id)); CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT);", key)).unwrap();
          let mut disk = Store { db }; disk.write(&original.data().unwrap(), None).unwrap(); }
        std::fs::write(folder.join("legacy-settings.json"), r#"{"tracking_start":"2026-10-01","home_parking_description":"SAMPLE GARAGE"}"#).unwrap();
        { let disk = Store::open(&path, &key).unwrap(); let d = disk.data().unwrap();
          assert_eq!(d.preferences.tracking_start, "2026-10-01");
          assert_eq!(d.preferences.home_parking_description, "SAMPLE GARAGE");
          assert_eq!(d.user_notes["fixture"], "Synthetic note"); assert_eq!(d.transactions.len(), 1); }
        std::fs::write(folder.join("legacy-settings.json"), "invalid JSON").unwrap();
        assert!(Store::open(&path, &key).is_ok());
        std::fs::remove_dir_all(folder).unwrap();
    }
    #[test]
    fn new_install_persists_ninety_day_start_without_personal_rules() {
        let path = std::env::temp_dir().join(format!("spending-new-{}.db", uuid::Uuid::new_v4()));
        let key = "78".repeat(32);
        let first = { let disk = Store::open(&path, &key).unwrap(); let d = disk.data().unwrap();
          assert_eq!(d.preferences.tracking_start, default_tracking_start());
          assert!(d.preferences.home_parking_description.is_empty()); assert!(d.connections.is_empty());
          d.preferences.tracking_start };
        assert_eq!(Store::open(&path, &key).unwrap().data().unwrap().preferences.tracking_start, first);
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn existing_preferences_gain_robinhood_once() {
        let mut s = Store::memory();
        s.mutate(|d| {
            d.preferences.categories.retain(|c| c != "Robinhood");
            Ok(())
        })
        .unwrap();
        s.migrate_robinhood_category().unwrap();
        assert_eq!(
            s.data()
                .unwrap()
                .preferences
                .categories
                .iter()
                .filter(|c| c.as_str() == "Robinhood")
                .count(),
            1
        );
        s.mutate(|d| {
            *d.preferences
                .categories
                .iter_mut()
                .find(|c| c.as_str() == "Robinhood")
                .unwrap() = "Investing".into();
            Ok(())
        })
        .unwrap();
        s.migrate_robinhood_category().unwrap();
        assert!(!s.data().unwrap().preferences.categories.contains(&"Robinhood".into()));
    }
    fn connection() -> Connection {
        Connection {
            id: "c".into(),
            institution_id: "i".into(),
            institution: "BoA".into(),
            environment: "sandbox".into(),
            last_sync: None,
            bank_updated_at: None,
            last_error: None,
            readiness: "HISTORICAL_UPDATE_COMPLETE".into(),
            refresh_available: true,
            retry_count: 0,
            retry_at: None,
            disconnected: false,
        }
    }
    fn account() -> Account {
        Account {
            subtype: String::new(),
            id: "a".into(),
            provider_id: "a".into(),
            connection_id: "c".into(),
            name: "Card".into(),
            mask: "1234".into(),
            institution: "BoA".into(),
            kind: "credit".into(),
            selected: true,
        }
    }
    fn tx(id: &str, amount: i64) -> BankTransaction {
        BankTransaction {
            id: id.into(),
            account_id: "a".into(),
            amount_cents: amount,
            date: "2026-10-10".into(),
            pending: false,
            merchant: "Hotel".into(),
            description: "Hotel".into(),
            currency: "USD".into(),
            primary: "TRAVEL".into(),
            detailed: "TRAVEL_LODGING".into(),
            confidence: "HIGH".into(),
            pending_id: None,
            removed: false,
        }
    }
    #[test]
    fn import_is_idempotent_atomic_and_preserves_corrections() {
        let mut s = Store::memory();
        s.apply_sync(
            connection(),
            vec![account()],
            vec![tx("t", 10000)],
            vec![],
            "1",
        )
        .unwrap();
        s.correct(
            "t",
            Correction {
                category_set: true,
                category: Some("Monthly".into()),
                kind: None,
            },
        )
        .unwrap();
        s.set_note("t", "Household item").unwrap();
        s.apply_sync(
            connection(),
            vec![account()],
            vec![tx("t", 12000)],
            vec![],
            "2",
        )
        .unwrap();
        assert_eq!(s.data().unwrap().transactions.len(), 1);
        assert_eq!(
            s.data().unwrap().corrections["t"].category.as_deref(),
            Some("Monthly")
        );
        assert_eq!(s.data().unwrap().user_notes["t"], "Household item");
        assert_eq!(s.metadata("cursor:c").unwrap().as_deref(), Some("2"));
    }
    #[test]
    fn pending_correction_moves_to_new_posted_id() {
        let mut s = Store::memory();
        let mut pending = tx("pending", 2000);
        pending.pending = true;
        s.apply_sync(connection(), vec![account()], vec![pending], vec![], "1")
            .unwrap();
        s.correct(
            "pending",
            Correction {
                category_set: true,
                category: Some("Dining".into()),
                kind: None,
            },
        )
        .unwrap();
        s.set_note("pending", "Dinner with friends").unwrap();
        let mut posted = tx("posted", 2400);
        posted.pending_id = Some("pending".into());
        s.apply_sync(
            connection(),
            vec![],
            vec![posted],
            vec!["pending".into()],
            "2",
        )
        .unwrap();
        let snap = accounting::snapshot(s.data().unwrap(), false);
        assert_eq!(snap.entries.len(), 1);
        assert_eq!(snap.entries[0].category.as_deref(), Some("Dining"));
        assert_eq!(snap.user_notes["posted"], "Dinner with friends");
        assert_eq!(
            snap.months
                .iter()
                .find(|m| m.month == "2026-10")
                .unwrap()
                .spending_cents,
            2400
        );
    }
    #[test]
    fn note_is_independent_of_category_correction_and_can_be_cleared() {
        let mut s = Store::memory();
        s.apply_sync(connection(), vec![account()], vec![tx("t", 3000)], vec![], "1")
            .unwrap();
        s.set_note("t", "  New shoes  ").unwrap();
        s.correct("t", Correction::default()).unwrap();
        assert_eq!(s.data().unwrap().user_notes["t"], "New shoes");
        s.set_note("t", " ").unwrap();
        assert!(!s.data().unwrap().user_notes.contains_key("t"));
    }
    #[test]
    fn allocation_limits_and_undo_are_atomic() {
        let mut s = Store::memory();
        s.apply_sync(
            connection(),
            vec![account()],
            vec![tx("charge", 200000), tx("credit", -180000)],
            vec![],
            "1",
        )
        .unwrap();
        s.save_deposit(Deposit {
            id: "d".into(),
            transaction_id: "charge".into(),
            amount_cents: 200000,
            category: Some("Entertainment".into()),
            from_rule: false,
        })
        .unwrap();
        s.save_return(DepositReturn {
            id: "r".into(),
            deposit_id: "d".into(),
            transaction_id: "credit".into(),
            amount_cents: 180000,
        })
        .unwrap();
        assert!(s
            .save_settlement(Settlement {
                id: "x".into(),
                deposit_id: "d".into(),
                amount_cents: 30000,
                date: "2026-10-12".into(),
                category: None
            })
            .is_err());
        assert!(s.data().unwrap().settlements.is_empty());
        s.remove_deposit("d").unwrap();
        let d = s.data().unwrap();
        assert!(d.returns.is_empty());
        assert!(d.deposits.is_empty());
    }
    #[test]
    fn detail_save_is_atomic_and_note_only_preserves_classification() {
        let mut s = Store::memory();
        s.apply_sync(connection(), vec![account()], vec![tx("t", 3000)], vec![], "1").unwrap();
        let t = s.data().unwrap().transactions[0].clone();
        let version = format!("{}:{}:{}:{}",t.amount_cents,t.date,t.pending,t.currency);
        let bad = MerchantRule {id:"bad".into(),merchant:"".into(),category:None,refundable_deposit:false};
        assert!(s.save_transaction_details("t", &version, Some("must rollback".into()), Some(Correction {category_set:true,category:Some("Dining".into()),kind:None}), false, Some(bad)).is_err());
        let d=s.data().unwrap(); assert!(!d.user_notes.contains_key("t")); assert!(!d.corrections.contains_key("t")); assert!(d.rules.is_empty());
        s.save_transaction_details("t", &version, Some("Dinner".into()), None, false, None).unwrap();
        assert_eq!(s.data().unwrap().user_notes["t"], "Dinner"); assert!(!s.data().unwrap().corrections.contains_key("t"));
        assert!(s.save_transaction_details("t", "stale", Some("bad".into()), None, false, None).is_err());
        assert_eq!(s.data().unwrap().user_notes["t"], "Dinner");
        s.save_transaction_details("t", &version, None, Some(Correction {category_set:true,category:Some("Dining".into()),kind:None}), false, None).unwrap();
        s.save_transaction_details("t", &version, None, None, true, None).unwrap();
        assert!(!s.data().unwrap().corrections.contains_key("t")); assert_eq!(s.data().unwrap().user_notes["t"], "Dinner");
    }
    fn pending_pair(purchase_pending: bool, receipt_pending: bool) -> Store {
        let mut s=Store::memory();
        let mut p=tx("p",30000); p.pending=purchase_pending;
        let mut r=tx("r",-10000); r.pending=receipt_pending; r.date="2026-11-03".into();
        s.apply_sync(connection(),vec![account()],vec![p,r],vec![],"1").unwrap();
        s.correct("r",Correction{kind:Some(Kind::Income),..Default::default()}).unwrap();
        s.correct("p",Correction{category_set:true,category:Some("Dining".into()),kind:None}).unwrap();
        s.set_note("p","Keep this note").unwrap(); s
    }
    fn pending_link(id: &str, amount: i64, purpose: SharedPurpose) -> SharedLink {
        SharedLink{id:id.into(),purchase_id:"p".into(),receipt_id:"r".into(),amount_cents:amount,purpose}
    }
    fn entry_spending(s: &Store,id: &str) -> i64 { accounting::snapshot(s.data().unwrap(),false).entries.iter().find(|e|e.bank.id==id).unwrap().spending_cents }
    #[test]
    fn pending_links_wait_and_migrate_in_either_posting_order() {
        for order in [true,false] {
            let mut s=pending_pair(true,true);
            s.save_shared_link(pending_link("l",10000,SharedPurpose::Repayment)).unwrap();
            assert_eq!(crate::shared::evaluate(&s.data().unwrap())[0].status,"waiting");
            assert_eq!(entry_spending(&s,"p"),0);
            for purchase in [order,!order] {
                let old_id=if purchase {"p"} else {"r"};
                let new_id=if purchase {"posted-p"} else {"posted-r"};
                let old=s.data().unwrap().transactions.into_iter().find(|t|t.id==old_id).unwrap();
                let mut posted=old.clone();posted.id=new_id.into();posted.pending=false;posted.pending_id=Some(old_id.into());
                if purchase {posted.amount_cents=32000;}
                s.apply_sync(connection(),vec![],vec![posted.clone()],vec![old_id.into()],new_id).unwrap();
                // Repeating the update must not duplicate the link or its effects.
                s.apply_sync(connection(),vec![],vec![posted],vec![old_id.into()],new_id).unwrap();
            }
            let d=s.data().unwrap();let v=crate::shared::evaluate(&d);
            assert_eq!(v.len(),1);assert_eq!(v[0].status,"applied");assert_eq!(v[0].link.amount_cents,10000);
            assert_eq!(v[0].link.purchase_id,"posted-p");assert_eq!(v[0].link.receipt_id,"posted-r");
            assert_eq!(entry_spending(&s,"posted-p"),22000);assert_eq!(d.user_notes["posted-p"],"Keep this note");
            assert_eq!(d.corrections["posted-p"].category.as_deref(),Some("Dining"));
        }
    }
    #[test]
    fn pending_combinations_do_not_apply_early() {
        for (p,r) in [(true,false),(false,true),(true,true),(false,false)] {
            let mut s=pending_pair(p,r);s.save_shared_link(pending_link("l",10000,SharedPurpose::Repayment)).unwrap();
            let snap=accounting::snapshot(s.data().unwrap(),false);let link=&snap.shared_links[0];
            assert_eq!(link.active,!p && !r);
            assert_eq!(entry_spending(&s,"p"),if p {0} else if r {30000} else {20000});
            assert_eq!(snap.entries.iter().find(|e|e.bank.id=="r").unwrap().income_cents,if !r && p {10000} else {0});
            assert!(!snap.entries.iter().any(|e|e.needs_review));
        }
    }
    #[test]
    fn linked_refund_moves_only_allocated_credit_to_original_month() {
        let mut s=pending_pair(false,false);
        let mut r=tx("r",-15000);r.date="2026-11-03".into();
        s.apply_sync(connection(),vec![],vec![r],vec![],"2").unwrap();
        s.save_shared_link_with_kind(pending_link("refund",10000,SharedPurpose::Refund),Some(Kind::Refund)).unwrap();
        assert_eq!(entry_spending(&s,"p"),20000);assert_eq!(entry_spending(&s,"r"),-5000);
        let snap=accounting::snapshot(s.data().unwrap(),false);
        assert_eq!(snap.months.iter().find(|m|m.month=="2026-10").unwrap().spending_cents,20000);
        assert_eq!(snap.months.iter().find(|m|m.month=="2026-11").unwrap().spending_cents,-5000);
        s.remove_shared_link("refund").unwrap();assert_eq!(entry_spending(&s,"p"),30000);assert_eq!(entry_spending(&s,"r"),-15000);
    }
    #[test]
    fn changed_final_amount_suspends_and_keeps_reservations() {
        let mut s=pending_pair(false,true);s.save_shared_link(pending_link("l",10000,SharedPurpose::Repayment)).unwrap();
        let mut posted=tx("posted-r",-9000);posted.pending_id=Some("r".into());
        s.apply_sync(connection(),vec![],vec![posted],vec!["r".into()],"2").unwrap();
        let snap=accounting::snapshot(s.data().unwrap(),false);assert_eq!(snap.shared_links[0].status,"review");assert_eq!(entry_spending(&s,"p"),30000);
        assert!(snap.entries.iter().find(|e|e.bank.id=="p").unwrap().needs_review);
        let mut replacement=pending_link("second",1,SharedPurpose::Repayment);replacement.receipt_id="posted-r".into();assert!(s.save_shared_link(replacement).is_err());
        let mut edit=s.data().unwrap().shared_links[0].clone();edit.amount_cents=9000;s.save_shared_link(edit).unwrap();assert_eq!(entry_spending(&s,"p"),21000);
    }
    #[test]
    fn disappearing_pending_link_is_visible_and_manual_replacement_resolves() {
        let mut s=pending_pair(true,true);s.save_shared_link(pending_link("l",10000,SharedPurpose::Repayment)).unwrap();
        s.apply_sync(connection(),vec![],vec![],vec!["p".into(),"r".into()],"2").unwrap();
        let snap=accounting::snapshot(s.data().unwrap(),false);assert!(snap.entries.is_empty());assert_eq!(snap.shared_links[0].status,"review");assert!(snap.shared_links[0].purchase.is_some());
        // Same amount and merchant without the provider reference must never auto-match.
        let p=tx("new-p",30000);let r=tx("new-r",-10000);
        s.apply_sync(connection(),vec![],vec![p,r],vec![],"3").unwrap();
        assert_eq!(s.data().unwrap().shared_links[0].purchase_id,"p");
        s.correct("new-r",Correction{kind:Some(Kind::Income),..Default::default()}).unwrap();
        let mut edit=s.data().unwrap().shared_links[0].clone();edit.purchase_id="new-p".into();edit.receipt_id="new-r".into();s.save_shared_link(edit).unwrap();assert_eq!(entry_spending(&s,"new-p"),20000);
    }
    #[test]
    fn waiting_links_reserve_limits_and_failed_credit_change_is_atomic() {
        let mut s=pending_pair(true,true);s.save_shared_link(pending_link("l",8000,SharedPurpose::Repayment)).unwrap();
        assert!(s.save_shared_link(pending_link("over",2001,SharedPurpose::Repayment)).is_err());
        assert!(s.save_shared_link_with_kind(pending_link("refund",2000,SharedPurpose::Refund),Some(Kind::Refund)).is_err());
        let d=s.data().unwrap();assert_eq!(d.shared_links.len(),1);assert_eq!(d.corrections["r"].kind,Some(Kind::Income));assert_eq!(crate::shared::evaluate(&d)[0].status,"waiting");
        assert!(s.correct("p",Correction{kind:Some(Kind::Transfer),..Default::default()}).is_err());
        assert_eq!(d.user_notes["p"],"Keep this note");
    }
    #[test]
    fn pending_refund_posts_without_double_count_and_links_survive_restart() {
        let mut s=pending_pair(false,true);
        s.save_shared_link_with_kind(pending_link("l",10000,SharedPurpose::Refund),Some(Kind::Refund)).unwrap();
        assert_eq!(entry_spending(&s,"p"),30000);
        let path=std::env::temp_dir().join(format!("pending-links-{}.db",uuid::Uuid::new_v4()));let key="56".repeat(32);
        {let mut disk=Store::open(&path,&key).unwrap();disk.write(&s.data().unwrap(),None).unwrap();}
        let mut disk=Store::open(&path,&key).unwrap();assert_eq!(crate::shared::evaluate(&disk.data().unwrap())[0].status,"waiting");
        let mut posted=tx("posted-r",-10000);posted.date="2026-11-15".into();posted.pending_id=Some("r".into());
        disk.apply_sync(connection(),vec![],vec![posted],vec!["r".into()],"2").unwrap();assert_eq!(entry_spending(&disk,"p"),20000);assert_eq!(entry_spending(&disk,"posted-r"),0);
        drop(disk);let disk=Store::open(&path,&key).unwrap();assert_eq!(entry_spending(&disk,"p"),20000);drop(disk);std::fs::remove_file(path).unwrap();
        let legacy:SharedLink=serde_json::from_str(r#"{"id":"old","purchase_id":"p","receipt_id":"r","amount_cents":100}"#).unwrap();assert_eq!(legacy.purpose,SharedPurpose::Repayment);
    }
    fn shared_example() -> Store {
        let mut s = Store::memory();
        let mut a = tx("a", -10000); a.date = "2026-11-02".into();
        let mut b = tx("b", -8000); b.date = "2026-11-03".into();
        s.apply_sync(connection(), vec![account()], vec![tx("purchase",30000), a, b], vec![], "1").unwrap();
        for id in ["a", "b"] { s.correct(id, Correction { kind:Some(Kind::Income), ..Default::default() }).unwrap(); }
        for (id, receipt, amount) in [("l1","a",10000), ("l2","b",8000)] {
            s.save_shared_link(SharedLink { purpose:SharedPurpose::Repayment, id:id.into(), purchase_id:"purchase".into(), receipt_id:receipt.into(), amount_cents:amount }).unwrap();
        }
        s
    }
    #[test]
    fn shared_cost_uses_original_month_and_keeps_bank_facts() {
        let s = shared_example();
        let snap = accounting::snapshot(s.data().unwrap(), false);
        let purchase = snap.entries.iter().find(|e| e.bank.id == "purchase").unwrap();
        assert_eq!(purchase.bank.amount_cents,30000);
        assert_eq!(purchase.spending_cents,12000);
        assert_eq!(snap.entries.iter().map(|e| e.income_cents).sum::<i64>(),0);
        assert_eq!(snap.months.iter().find(|m| m.month == "2026-10").unwrap().spending_cents,12000);
        assert_eq!(snap.months.iter().find(|m| m.month == "2026-11").unwrap().income_cents,0);
    }
    #[test]
    fn shared_limits_edits_unlink_and_manual_type_guard() {
        let mut s = shared_example();
        assert!(s.save_shared_link(SharedLink { purpose:SharedPurpose::Repayment, id:"bad".into(),purchase_id:"purchase".into(),receipt_id:"a".into(),amount_cents:1 }).is_err());
        assert_eq!(s.data().unwrap().shared_links.len(),2);
        assert!(s.correct("purchase",Correction { kind:Some(Kind::Transfer), ..Default::default() }).is_err());
        s.save_shared_link(SharedLink { purpose:SharedPurpose::Repayment, id:"l1".into(),purchase_id:"purchase".into(),receipt_id:"a".into(),amount_cents:5000 }).unwrap();
        let snap = accounting::snapshot(s.data().unwrap(),false);
        assert_eq!(snap.entries.iter().find(|e| e.bank.id=="purchase").unwrap().spending_cents,17000);
        assert_eq!(snap.entries.iter().find(|e| e.bank.id=="a").unwrap().income_cents,5000);
        s.remove_shared_link("l1").unwrap();
        assert_eq!(accounting::snapshot(s.data().unwrap(),false).entries.iter().find(|e| e.bank.id=="purchase").unwrap().spending_cents,22000);
    }
    #[test]
    fn shared_sync_removal_suspends_without_losing_links() {
        let mut s = shared_example();
        s.apply_sync(connection(),vec![],vec![],vec!["a".into()],"2").unwrap();
        let snap=accounting::snapshot(s.data().unwrap(),false);
        assert_eq!(snap.shared_links.len(),2);
        assert!(!snap.shared_links.iter().find(|l| l.link.id=="l1").unwrap().active);
        let purchase=snap.entries.iter().find(|e| e.bank.id=="purchase").unwrap();
        assert!(purchase.needs_review);
        assert_eq!(purchase.spending_cents,22000);
    }
    #[test]
    fn shared_full_repayment_split_and_deposit_conflict() {
        let mut s = shared_example();
        s.apply_sync(connection(),vec![],vec![tx("second",5000)],vec![],"2").unwrap();
        s.save_shared_link(SharedLink { purpose:SharedPurpose::Repayment, id:"l1".into(),purchase_id:"purchase".into(),receipt_id:"a".into(),amount_cents:5000 }).unwrap();
        s.save_shared_link(SharedLink { purpose:SharedPurpose::Repayment, id:"split".into(),purchase_id:"second".into(),receipt_id:"a".into(),amount_cents:5000 }).unwrap();
        let snap=accounting::snapshot(s.data().unwrap(),false);
        assert_eq!(snap.entries.iter().find(|e|e.bank.id=="second").unwrap().spending_cents,0);
        assert!(s.save_deposit(Deposit {id:"d".into(),transaction_id:"second".into(),amount_cents:5000,category:None,from_rule:false}).is_err());
        assert_eq!(snap.entries.iter().find(|e|e.bank.id=="a").unwrap().income_cents,0);
    }
    #[test]
    fn shared_persists_encrypted_and_resolves_before_account_visibility() {
        let data=shared_example().data().unwrap();
        let path=std::env::temp_dir().join(format!("shared-test-{}.db",uuid::Uuid::new_v4()));
        let key="34".repeat(32);
        { let mut s=Store::open(&path,&key).unwrap(); s.write(&data,None).unwrap(); }
        let mut s=Store::open(&path,&key).unwrap();
        assert_eq!(accounting::snapshot(s.data().unwrap(),false).entries.iter().find(|e|e.bank.id=="purchase").unwrap().spending_cents,12000);
        s.mutate(|d| { let mut hidden=account(); hidden.id="hidden".into(); hidden.selected=false; d.accounts.push(hidden); for t in &mut d.transactions {if t.amount_cents<0 {t.account_id="hidden".into();}} Ok(()) }).unwrap();
        let snap=accounting::snapshot(s.data().unwrap(),false);
        assert_eq!(snap.entries.len(),1);
        assert_eq!(snap.entries[0].spending_cents,12000);
        drop(s); std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn cipher_database_reopens_and_plaintext_cannot_read() {
        let path = std::env::temp_dir().join(format!("spending-test-{}.db", uuid::Uuid::new_v4()));
        let key = "12".repeat(32);
        {
            let mut s = Store::open(&path, &key).unwrap();
            s.mutate(|d| {
                d.accounts.push(account());
                Ok(())
            })
            .unwrap();
        }
        assert_eq!(
            Store::open(&path, &key)
                .unwrap()
                .data()
                .unwrap()
                .accounts
                .len(),
            1
        );
        let plain = SqlConnection::open(&path).unwrap();
        assert!(plain
            .query_row("SELECT count(*) FROM records", [], |r| r.get::<_, i64>(0))
            .is_err());
        drop(plain);
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn provider_changes_do_not_block_status_updates_or_manual_recovery() {
        let mut s = Store::memory();
        s.apply_sync(
            connection(),
            vec![account()],
            vec![tx("charge", 200000), tx("credit", -180000)],
            vec![],
            "1",
        )
        .unwrap();
        s.save_deposit(Deposit {
            id: "d".into(),
            transaction_id: "charge".into(),
            amount_cents: 200000,
            category: None,
            from_rule: false,
        })
        .unwrap();
        s.save_return(DepositReturn {
            id: "r".into(),
            deposit_id: "d".into(),
            transaction_id: "credit".into(),
            amount_cents: 180000,
        })
        .unwrap();
        s.apply_sync(
            connection(),
            vec![],
            vec![tx("credit", -150000)],
            vec![],
            "2",
        )
        .unwrap();
        s.mutate(|d| {
            d.connections[0].last_error = Some("Temporary network outage".into());
            Ok(())
        })
        .unwrap();
        assert!(!accounting::snapshot(s.data().unwrap(), false).deposits[0].active);
        s.remove_allocation("r").unwrap();
        assert!(accounting::snapshot(s.data().unwrap(), false).deposits[0].active);
        assert_eq!(s.metadata("cursor:c").unwrap().as_deref(), Some("2"));
    }
}
