use crate::{model::*, secrets};
use serde_json::{json, Value};
use std::time::Duration;

#[derive(Debug)]
pub struct Failure {
    pub code: String,
    pub message: String,
}
impl std::fmt::Display for Failure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.message)
    }
}
impl From<String> for Failure {
    fn from(message: String) -> Self {
        Self {
            code: "LOCAL_ERROR".into(),
            message,
        }
    }
}

#[derive(Clone)]
pub struct Plaid {
    http: reqwest::Client,
    env: String,
}
impl Plaid {
    pub fn new(env: &str) -> Result<Self, String> {
        if !["production", "sandbox"].contains(&env) {
            return Err("Choose production or sandbox.".into());
        }
        Ok(Self {
            http: reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(90))
                .build()
                .map_err(|_| "Cannot initialize bank connection client.".to_string())?,
            env: env.into(),
        })
    }
    pub async fn call(&self, endpoint: &str, mut body: Value) -> Result<Value, Failure> {
        let client = secrets::get(&format!("plaid:{}:client-id", self.env))?
            .ok_or_else(|| "Add your Plaid client ID in Connections.".to_string())?;
        let secret = secrets::get(&format!("plaid:{}:secret", self.env))?
            .ok_or_else(|| "Add your Plaid secret in Connections.".to_string())?;
        body["client_id"] = json!(client);
        body["secret"] = json!(secret);
        let res=self.http.post(format!("https://{}.plaid.com{}",self.env,endpoint)).header("Plaid-Version","2020-09-14").json(&body).send().await.map_err(|e|Failure{code:if e.is_timeout(){"TIMEOUT"}else{"NETWORK"}.into(),message:if e.is_timeout(){"The bank request timed out. Existing data is preserved; the app will retry."}else{"Bank connection could not be reached. Check your connection; the app will retry."}.into()})?;
        let success = res.status().is_success();
        let value: Value = res.json().await.map_err(|_| Failure {
            code: "INVALID_RESPONSE".into(),
            message: "The provider returned an unreadable response. Existing data is preserved."
                .into(),
        })?;
        if !success {
            let code = value["error_code"]
                .as_str()
                .unwrap_or("PROVIDER_ERROR")
                .to_string();
            let help=match code.as_str(){
                "ITEM_LOGIN_REQUIRED"|"ACCESS_NOT_GRANTED"|"ITEM_NOT_SUPPORTED"=>"Reconnect this bank to restore access.",
                "INVALID_API_KEYS"=>"Check your client ID, secret, and selected Plaid environment.",
                "PRODUCT_NOT_READY"=>"Initial bank history is still loading; the app will retry.",
                "PRODUCT_NOT_ENABLED"|"ADDITIONAL_CONSENT_REQUIRED"=>"Check that Transactions and its consent are enabled on your free Trial. No paid service was enabled by the app.",
                "INSTITUTION_DOWN"|"INSTITUTION_NOT_RESPONDING"=>"The bank is temporarily unavailable; existing data is preserved.",
                "RATE_LIMIT_EXCEEDED"=>"The provider rate limit was reached; wait before retrying.",
                _=>"Review your Plaid dashboard or retry. Existing data is preserved.",
            };
            return Err(Failure {
                message: format!("{code}: {help}"),
                code,
            });
        }
        Ok(value)
    }
    pub async fn create_link(
        &self,
        reconnect_token: Option<&str>,
        client_user_id: &str,
    ) -> Result<Value, Failure> {
        let mut body = json!({"client_name":"Spending","country_codes":["US"],"language":"en","user":{"client_user_id":client_user_id},"hosted_link":{"is_mobile_app":false}});
        if let Some(token) = reconnect_token {
            body["access_token"] = json!(token);
        } else {
            let days = 90;
            body["products"] = json!(["transactions"]);
            body["transactions"] = json!({"days_requested":days});
        }
        self.call("/link/token/create", body).await
    }
    pub async fn link_status(&self, token: &str) -> Result<Value, Failure> {
        self.call("/link/token/get", json!({"link_token":token}))
            .await
    }
    pub async fn exchange(&self, token: &str) -> Result<Value, Failure> {
        self.call("/item/public_token/exchange", json!({"public_token":token}))
            .await
    }
    pub async fn accounts(&self, token: &str) -> Result<Value, Failure> {
        self.call("/accounts/get", json!({"access_token":token}))
            .await
    }
    pub async fn item(&self, token: &str) -> Result<Value, Failure> {
        self.call("/item/get", json!({"access_token":token})).await
    }
    pub async fn refresh(&self, token: &str) -> Result<Value, Failure> {
        self.call("/transactions/refresh", json!({"access_token":token}))
            .await
    }
    pub async fn remove(&self, token: &str) -> Result<Value, Failure> {
        self.call("/item/remove", json!({"access_token":token}))
            .await
    }
    pub async fn sync(&self, token: &str, cursor: Option<&str>) -> Result<Value, Failure> {
        let mut body = json!({"access_token":token,"count":500,"options":{"include_original_description":true,"personal_finance_category_version":"v2"}});
        if let Some(cursor) = cursor {
            body["cursor"] = json!(cursor);
        }
        self.call("/transactions/sync", body).await
    }
}

pub fn parse_accounts(value: &Value, connection: &Connection) -> Vec<Account> {
    value["accounts"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter(|a| matches!(a["type"].as_str(), Some("credit" | "depository")))
                .filter_map(|a| {
                    let id = a["account_id"].as_str()?;
                    Some(Account {
                        subtype: a["subtype"].as_str().unwrap_or("").into(),
                        id: format!("{}:{id}", connection.id),
                        provider_id: id.into(),
                        connection_id: connection.id.clone(),
                        name: a["name"].as_str().unwrap_or("Account").into(),
                        mask: a["mask"].as_str().unwrap_or("").into(),
                        institution: connection.institution.clone(),
                        kind: a["type"].as_str().unwrap_or("depository").into(),
                        selected: true,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}
pub fn parse_transaction(value: &Value, connection_id: &str) -> Result<BankTransaction, String> {
    let id = value["transaction_id"]
        .as_str()
        .ok_or("Transaction ID is missing.")?;
    let account = value["account_id"]
        .as_str()
        .ok_or("Account ID is missing.")?;
    let amount = value["amount"]
        .as_f64()
        .ok_or("Transaction amount is missing.")?;
    if !amount.is_finite() || amount.abs() > 1e12 {
        return Err("Invalid transaction amount.".into());
    }
    let date = value["date"].as_str().ok_or("Posting date is missing.")?;
    chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d")
        .map_err(|_| "Invalid bank posting date.".to_string())?;
    Ok(BankTransaction {
        id: format!("{connection_id}:{id}"),
        account_id: format!("{connection_id}:{account}"),
        amount_cents: (amount * 100.0).round() as i64,
        date: date.into(),
        pending: value["pending"].as_bool().unwrap_or(false),
        merchant: value["merchant_name"]
            .as_str()
            .or_else(|| value["name"].as_str())
            .unwrap_or("Unknown merchant")
            .into(),
        description: value["original_description"]
            .as_str()
            .or_else(|| value["name"].as_str())
            .unwrap_or("")
            .into(),
        currency: value["iso_currency_code"]
            .as_str()
            .unwrap_or("UNKNOWN")
            .into(),
        primary: value["personal_finance_category"]["primary"]
            .as_str()
            .unwrap_or("")
            .into(),
        detailed: value["personal_finance_category"]["detailed"]
            .as_str()
            .unwrap_or("")
            .into(),
        confidence: value["personal_finance_category"]["confidence_level"]
            .as_str()
            .unwrap_or("UNKNOWN")
            .into(),
        pending_id: value["pending_transaction_id"]
            .as_str()
            .map(|id| format!("{connection_id}:{id}")),
        removed: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn converts_minor_units_and_preserves_posted_calendar_date() {
        let t=parse_transaction(&json!({"transaction_id":"t","account_id":"a","date":"2026-11-01","amount":19.99,"pending":false,"merchant_name":"Target","iso_currency_code":"USD"}),"c").unwrap();
        assert_eq!(t.amount_cents, 1999);
        assert_eq!(t.date, "2026-11-01");
        assert_eq!(t.id, "c:t");
    }
    #[test]
    fn rejects_invalid_transaction_date() {
        assert!(parse_transaction(
            &json!({"transaction_id":"t","account_id":"a","date":"not-a-date","amount":10}),
            "c"
        )
        .is_err());
    }
}
