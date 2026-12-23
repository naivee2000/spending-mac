use crate::{accounting, model::*, plaid, secrets, store::Store};
use chrono::{DateTime, Datelike, Duration, TimeZone, Utc};
use serde::{Deserialize, Serialize};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tauri::{Emitter, Manager};
use tauri_plugin_autostart::ManagerExt;

pub(crate) struct AppState {
    db: Mutex<Result<Store, String>>,
    path: PathBuf,
    sync_gate: tokio::sync::Mutex<()>,
    link: Mutex<Option<LinkProgress>>,
}
#[derive(Clone, Serialize, Deserialize)]
struct LinkProgress {
    id: String,
    status: String,
    message: String,
}
#[derive(Clone, Serialize, Deserialize)]
struct PendingLink {
    id: String,
    environment: String,
    reconnect_id: Option<String>,
    expires: String,
}
impl AppState {
    fn with_db<T>(&self, f: impl FnOnce(&mut Store) -> Result<T, String>) -> Result<T, String> {
        let mut guard = self.db.lock().map_err(|_| "Storage is busy.".to_string())?;
        match guard.as_mut() {
            Ok(db) => f(db),
            Err(e) => Err(e.clone()),
        }
    }
    fn data(&self) -> Result<DataSet, String> {
        self.with_db(|db| db.data())
    }
}
fn open_store(path: &std::path::Path) -> Result<Store, String> {
    let exists = path.exists();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|_| "Cannot open Application Support storage.".to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(parent, std::fs::Permissions::from_mode(0o700))
                .map_err(|_| "Cannot secure storage permissions.".to_string())?;
        }
    }
    Store::open(path, &secrets::database_key(exists)?)
}
fn changed(app: &tauri::AppHandle) {
    let _ = app.emit("ledger-changed", ());
}
#[tauri::command]
fn get_export_snapshot(state: tauri::State<'_, Arc<AppState>>) -> Result<Snapshot, String> {
    let mut data = state.data()?;
    let accounts = data.accounts.clone();
    for a in &mut data.accounts { a.selected = true; }
    let mut snapshot = accounting::snapshot(data, false);
    snapshot.accounts = accounts;
    Ok(snapshot)
}
#[tauri::command]
async fn save_csv_export(app: tauri::AppHandle, filename: String, contents: String) -> Result<Option<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let result = (|| {
            use objc2_app_kit::{NSSavePanel, NSModalResponseOK};
            use objc2_foundation::NSString;
            let mtm = objc2::MainThreadMarker::new().ok_or("Cannot open Save dialog.")?;
            let panel = NSSavePanel::savePanel(mtm);
            panel.setNameFieldStringValue(&NSString::from_str(&filename));
            if panel.runModal() != NSModalResponseOK { return Ok(None); }
            let path = panel.URL().and_then(|u| u.to_file_path()).ok_or("Choose a local file destination.")?;
            std::fs::write(&path, contents.as_bytes()).map_err(|_| "Could not write CSV. Choose a writable destination.".to_string())?;
            Ok(Some(path.to_string_lossy().into_owned()))
        })();
        let _ = tx.send(result);
    }).map_err(|e|e.to_string())?;
    rx.await.map_err(|_|"Save dialog closed unexpectedly.".to_string())?
}
#[tauri::command]
fn open_resource(resource: String) -> Result<(), String> {
    let url=match resource.as_str(){"keys"=>"https://dashboard.plaid.com/developers/keys","signup"=>"https://dashboard.plaid.com/signup","trial"=>"https://support.plaid.com/hc/en-us/articles/39994173227159-What-is-the-Plaid-Trial-plan","simplefin"=>"https://beta-bridge.simplefin.org/","pricing"=>"https://plaid.com/pricing/",_=>return Err("Unknown help resource.".into())};
    open::that_detached(url).map_err(|_| "Could not open your browser.".into())
}
#[tauri::command]
fn get_snapshot(state: tauri::State<'_, Arc<AppState>>) -> Result<Snapshot, String> {
    let data = state.data()?;
    let configured = secrets::configured(&data.preferences.environment);
    Ok(accounting::snapshot(data, configured))
}
#[tauri::command]
fn retry_unlock(state: tauri::State<'_, Arc<AppState>>) -> Result<(), String> {
    let opened = open_store(&state.path);
    let result = opened.as_ref().map(|_| ()).map_err(Clone::clone);
    *state.db.lock().map_err(|_| "Storage is busy.")? = opened;
    result
}
#[tauri::command]
fn save_credentials(
    state: tauri::State<'_, Arc<AppState>>,
    client_id: String,
    secret: String,
    environment: String,
) -> Result<(), String> {
    if !["sandbox", "production"].contains(&environment.as_str()) {
        return Err("Choose production or sandbox.".into());
    }
    if client_id.trim().is_empty() || secret.trim().is_empty() {
        return Err("Enter your Plaid client ID and secret.".into());
    }
    secrets::set(&format!("plaid:{environment}:client-id"), client_id.trim())?;
    secrets::set(&format!("plaid:{environment}:secret"), secret.trim())?;
    state.with_db(|db| {
        db.mutate(|d| {
            d.preferences.environment = environment;
            Ok(())
        })
    })
}
#[tauri::command]
fn save_transaction_details(app: tauri::AppHandle, state: tauri::State<'_, Arc<AppState>>, transaction_id: String, expected: String, note: Option<String>, correction: Option<Correction>, reset: bool, mut rule: Option<MerchantRule>) -> Result<(), String> {
    if let Some(r) = &mut rule { if r.id.is_empty() {r.id = uuid::Uuid::new_v4().to_string();} }
    state.with_db(|db| db.save_transaction_details(&transaction_id, &expected, note, correction, reset, rule))?;
    changed(&app); Ok(())
}
#[tauri::command]
fn set_correction(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    transaction_id: String,
    correction: Correction,
) -> Result<(), String> {
    state.with_db(|db| db.correct(&transaction_id, correction))?;
    changed(&app);
    Ok(())
}
#[tauri::command]
fn save_shared_link(app: tauri::AppHandle, state: tauri::State<'_, Arc<AppState>>, mut link: SharedLink, credit_kind: Option<Kind>) -> Result<(), String> {
    if link.id.is_empty() { link.id = uuid::Uuid::new_v4().to_string(); }
    state.with_db(|db| db.save_shared_link_with_kind(link, credit_kind))?;
    changed(&app); Ok(())
}
#[tauri::command]
fn remove_shared_link(app: tauri::AppHandle, state: tauri::State<'_, Arc<AppState>>, id: String) -> Result<(), String> {
    state.with_db(|db| db.remove_shared_link(&id))?;
    changed(&app); Ok(())
}
#[tauri::command]
fn set_note(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    transaction_id: String,
    note: String,
) -> Result<(), String> {
    state.with_db(|db| db.set_note(&transaction_id, &note))?;
    changed(&app);
    Ok(())
}
#[tauri::command]
fn save_merchant_rule(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    mut rule: MerchantRule,
) -> Result<(), String> {
    if rule.id.is_empty() {
        rule.id = uuid::Uuid::new_v4().to_string();
    }
    state.with_db(|db| db.save_rule(rule))?;
    changed(&app);
    Ok(())
}
#[tauri::command]
fn delete_merchant_rule(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    state.with_db(|db| db.delete_rule(&id))?;
    changed(&app);
    Ok(())
}
#[tauri::command]
fn save_deposit(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    mut deposit: Deposit,
) -> Result<(), String> {
    if deposit.id.is_empty() {
        deposit.id = uuid::Uuid::new_v4().to_string();
    }
    state.with_db(|db| db.save_deposit(deposit))?;
    changed(&app);
    Ok(())
}
#[tauri::command]
fn remove_deposit(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    state.with_db(|db| db.remove_deposit(&id))?;
    changed(&app);
    Ok(())
}
#[tauri::command]
fn save_deposit_return(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    mut allocation: DepositReturn,
) -> Result<(), String> {
    if allocation.id.is_empty() {
        allocation.id = uuid::Uuid::new_v4().to_string();
    }
    state.with_db(|db| db.save_return(allocation))?;
    changed(&app);
    Ok(())
}
#[tauri::command]
fn save_settlement(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    mut settlement: Settlement,
) -> Result<(), String> {
    if settlement.id.is_empty() {
        settlement.id = uuid::Uuid::new_v4().to_string();
    }
    state.with_db(|db| db.save_settlement(settlement))?;
    changed(&app);
    Ok(())
}
#[tauri::command]
fn remove_allocation(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    state.with_db(|db| db.remove_allocation(&id))?;
    changed(&app);
    Ok(())
}
#[tauri::command]
fn set_account_selected(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    id: String,
    selected: bool,
) -> Result<(), String> {
    state.with_db(|db| {
        db.mutate(|d| {
            d.accounts
                .iter_mut()
                .find(|a| a.id == id)
                .ok_or("Account not found.")?
                .selected = selected;
            Ok(())
        })
    })?;
    changed(&app);
    Ok(())
}
#[tauri::command]
fn add_category(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    name: String,
) -> Result<(), String> {
    state.with_db(|db| {
        db.mutate(|d| {
            let name = name.trim();
            if name.is_empty()
                || name.len() > 48
                || d.preferences
                    .categories
                    .iter()
                    .any(|c| c.eq_ignore_ascii_case(name))
            {
                return Err("Choose a unique category name (1–48 characters).".into());
            }
            d.preferences.categories.push(name.into());
            Ok(())
        })
    })?;
    changed(&app);
    Ok(())
}
#[tauri::command]
fn rename_category(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    old: String,
    new: String,
) -> Result<(), String> {
    state.with_db(|db| {
        db.mutate(|d| {
            let new = new.trim().to_string();
            if new.is_empty()
                || new.len() > 48
                || d.preferences
                    .categories
                    .iter()
                    .any(|c| c.eq_ignore_ascii_case(&new) && c != &old)
            {
                return Err("Choose a unique category name (1–48 characters).".into());
            }
            *d.preferences
                .categories
                .iter_mut()
                .find(|c| **c == old)
                .ok_or("Category not found.")? = new.clone();
            for alias in d.preferences.category_aliases.values_mut() {
                if *alias == old {
                    *alias = new.clone();
                }
            }
            d.preferences
                .category_aliases
                .insert(old.clone(), new.clone());
            for c in d.corrections.values_mut() {
                if c.category.as_ref() == Some(&old) {
                    c.category = Some(new.clone());
                }
            }
            for r in &mut d.rules {
                if r.category.as_ref() == Some(&old) {
                    r.category = Some(new.clone());
                }
            }
            for p in &mut d.deposits {
                if p.category.as_ref() == Some(&old) {
                    p.category = Some(new.clone());
                }
            }
            for s in &mut d.settlements {
                if s.category.as_ref() == Some(&old) {
                    s.category = Some(new.clone());
                }
            }
            Ok(())
        })
    })?;
    changed(&app);
    Ok(())
}
#[tauri::command]
fn set_preferences(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    launch_at_login: bool,
    always_on_top: bool,
    home_parking_description: Option<String>,
) -> Result<(), String> {
    if launch_at_login {
        app.autolaunch().enable().map_err(|_|"Could not enable launch at login. Install the packaged app in a stable location first.".to_string())?;
    } else {
        app.autolaunch()
            .disable()
            .map_err(|_| "Could not disable launch at login.".to_string())?;
    }
    if let Some(w) = app.get_webview_window("main") {
        w.set_always_on_top(always_on_top)
            .map_err(|e| e.to_string())?;
    }
    state.with_db(|db| {
        db.mutate(|d| {
            d.preferences.launch_at_login = launch_at_login;
            d.preferences.always_on_top = always_on_top;
            if let Some(value) = home_parking_description { d.preferences.home_parking_description = value.trim().to_string(); }
            Ok(())
        })
    })?;
    changed(&app);
    Ok(())
}
#[tauri::command]
fn get_link_progress(
    state: tauri::State<'_, Arc<AppState>>,
) -> Result<Option<LinkProgress>, String> {
    state
        .link
        .lock()
        .map(|s| s.clone())
        .map_err(|_| "Connection is busy.".into())
}

fn fail_link(app: &tauri::AppHandle, state: &AppState, id: &str, message: String) {
    if let Ok(mut l) = state.link.lock() {
        *l = Some(LinkProgress {
            id: id.into(),
            status: "error".into(),
            message,
        });
    }
    let _ = state.with_db(|db| db.set_metadata("pending-link", ""));
    secrets::delete(&format!("link:{id}"));
    changed(app);
}
fn finish_link(app: &tauri::AppHandle, state: &AppState, id: &str) {
    let _ = state.with_db(|db| db.set_metadata("pending-link", ""));
    secrets::delete(&format!("link:{id}"));
    if let Ok(mut l) = state.link.lock() {
        *l = Some(LinkProgress {
            id: id.into(),
            status: "complete".into(),
            message: "Bank connected. Importing transactions…".into(),
        });
    }
    changed(app);
}
#[tauri::command]
fn cancel_link(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let id = state
        .link
        .lock()
        .map_err(|_| "Connection is busy.")?
        .as_ref()
        .map(|l| l.id.clone())
        .unwrap_or_default();
    fail_link(
        &app,
        &state,
        &id,
        "Connection cancelled. Existing accounts are unchanged.".into(),
    );
    Ok(())
}
#[tauri::command]
async fn begin_link(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    reconnect_id: Option<String>,
) -> Result<LinkProgress, String> {
    let state = state.inner().clone();
    {
        let mut l = state.link.lock().map_err(|_| "Connection is busy.")?;
        if l.as_ref().is_some_and(|l| l.status == "waiting") {
            return Err("A bank connection is open. Complete authorization in your browser, or cancel it first.".into());
        }
        *l = Some(LinkProgress {
            id: String::new(),
            status: "waiting".into(),
            message: "Opening bank authorization…".into(),
        });
    }
    match prepare_link(&state, reconnect_id).await {
        Ok((pending, token)) => {
            let p=LinkProgress{id:pending.id.clone(),status:"waiting".into(),message:"Complete authorization in your browser. The app picks up the result automatically.".into()};
            *state.link.lock().map_err(|_| "Connection is busy.")? = Some(p.clone());
            tauri::async_runtime::spawn(async move {
                poll_link(app, state, pending, token).await;
            });
            Ok(p)
        }
        Err(e) => {
            fail_link(&app, &state, "", e.clone());
            Err(e)
        }
    }
}
async fn prepare_link(
    state: &Arc<AppState>,
    reconnect_id: Option<String>,
) -> Result<(PendingLink, String), String> {
    let data = state.data()?;
    let environment = if let Some(id) = &reconnect_id {
        data.connections
            .iter()
            .find(|c| &c.id == id)
            .ok_or("Connection not found.")?
            .environment
            .clone()
    } else {
        data.preferences.environment.clone()
    };
    let client = plaid::Plaid::new(&environment)?;
    let access = if let Some(id) = &reconnect_id {
        Some(
            secrets::get(&format!("access:{id}"))?
                .ok_or("Connection token is missing. Restore Keychain before reconnecting.")?,
        )
    } else {
        None
    };
    let user_id = state.with_db(|db| {
        if let Some(v) = db.metadata("user-id")? {
            Ok(v)
        } else {
            let v = uuid::Uuid::new_v4().to_string();
            db.set_metadata("user-id", &v)?;
            Ok(v)
        }
    })?;
    let response = client
        .create_link(access.as_deref(), &user_id)
        .await
        .map_err(|e| e.message)?;
    let token = response["link_token"]
        .as_str()
        .ok_or("Provider omitted the connection token.")?
        .to_string();
    let url = response["hosted_link_url"]
        .as_str()
        .ok_or("Provider omitted the bank authorization link.")?;
    let parsed = reqwest::Url::parse(url).map_err(|_| "Invalid authorization URL.")?;
    if parsed.scheme() != "https" || parsed.host_str() != Some("secure.plaid.com") {
        return Err("Unexpected authorization URL; connection was not opened.".into());
    }
    let pending = PendingLink {
        id: uuid::Uuid::new_v4().to_string(),
        environment,
        reconnect_id,
        expires: response["expiration"]
            .as_str()
            .map(str::to_string)
            .unwrap_or_else(|| (Utc::now() + Duration::minutes(30)).to_rfc3339()),
    };
    secrets::set(&format!("link:{}", pending.id), &token)?;
    state.with_db(|db| {
        db.set_metadata(
            "pending-link",
            &serde_json::to_string(&pending).map_err(|e| e.to_string())?,
        )
    })?;
    open::that_detached(url).map_err(|_| "Could not open your default browser.".to_string())?;
    Ok((pending, token))
}
async fn poll_link(
    app: tauri::AppHandle,
    state: Arc<AppState>,
    pending: PendingLink,
    token: String,
) {
    let Ok(client) = plaid::Plaid::new(&pending.environment) else {
        return;
    };
    loop {
        if !state
            .link
            .lock()
            .ok()
            .and_then(|l| l.clone())
            .is_some_and(|l| l.id == pending.id && l.status == "waiting")
        {
            return;
        }
        match client.link_status(&token).await {
            Ok(v) => {
                for session in v["link_sessions"].as_array().cloned().unwrap_or_default() {
                    let results = session["results"]["item_add_results"]
                        .as_array()
                        .cloned()
                        .unwrap_or_default();
                    let public = results
                        .iter()
                        .find_map(|r| r["public_token"].as_str())
                        .or_else(|| session["on_success"]["public_token"].as_str());
                    let finished = session["finished_at"].as_str().is_some();
                    if pending.reconnect_id.is_some() && finished && !session["on_exit"].is_object()
                    {
                        let id = pending.reconnect_id.as_ref().unwrap();
                        let access = secrets::get(&format!("access:{id}")).ok().flatten();
                        let healthy = if let Some(access) = access {
                            client
                                .item(&access)
                                .await
                                .is_ok_and(|v| !v["item"]["error"].is_object())
                        } else {
                            false
                        };
                        if healthy {
                            let _ = state.with_db(|db| {
                                db.mutate(|d| {
                                    if let Some(c) = d.connections.iter_mut().find(|c| &c.id == id)
                                    {
                                        c.last_error = None;
                                        c.retry_at = None;
                                        c.disconnected = false;
                                    }
                                    Ok(())
                                })
                            });
                            finish_link(&app, &state, &pending.id);
                            let _ = sync_all(&app, &state, true).await;
                            return;
                        }
                        fail_link(&app,&state,&pending.id,"Bank authorization ended, but access is still unavailable. Check the connection and retry Reconnect.".into());
                        return;
                    }
                    if let Some(public) = public {
                        match register_item(&state, &client, &pending, public, &session).await {
                            Ok(()) => {
                                finish_link(&app, &state, &pending.id);
                                let _ = sync_all(&app, &state, true).await;
                                return;
                            }
                            Err(e) => {
                                fail_link(&app, &state, &pending.id, e);
                                return;
                            }
                        }
                    }
                    if finished && session["on_exit"].is_object() {
                        fail_link(
                            &app,
                            &state,
                            &pending.id,
                            "Authorization was closed. You can try again.".into(),
                        );
                        return;
                    }
                }
            }
            Err(e) if ["NETWORK", "TIMEOUT", "RATE_LIMIT_EXCEEDED"].contains(&e.code.as_str()) => {}
            Err(e) => {
                fail_link(&app, &state, &pending.id, e.message);
                return;
            }
        }
        if DateTime::parse_from_rfc3339(&pending.expires).is_ok_and(|t| Utc::now() > t) {
            fail_link(
                &app,
                &state,
                &pending.id,
                "Bank authorization expired. Start a new connection when ready.".into(),
            );
            return;
        }
        tokio::time::sleep(std::time::Duration::from_secs(3)).await;
    }
}
async fn register_item(
    state: &AppState,
    client: &plaid::Plaid,
    pending: &PendingLink,
    public: &str,
    session: &serde_json::Value,
) -> Result<(), String> {
    let exchange = client.exchange(public).await.map_err(|e| e.message)?;
    let token = exchange["access_token"]
        .as_str()
        .ok_or("Provider omitted the access token.")?;
    let item = exchange["item_id"]
        .as_str()
        .ok_or("Provider omitted the bank item ID.")?;
    let id = format!("{}:{item}", pending.environment);
    secrets::set(&format!("access:{id}"), token)?;
    let institution = session["results"]["item_add_results"]
        .as_array()
        .and_then(|r| r.first())
        .map(|r| &r["institution"])
        .unwrap_or(&session["on_success"]["institution"]);
    let c = Connection {
        id: id.clone(),
        institution_id: institution["institution_id"].as_str().unwrap_or("").into(),
        institution: institution["name"]
            .as_str()
            .unwrap_or("Connected bank")
            .into(),
        environment: pending.environment.clone(),
        last_sync: None,
        bank_updated_at: None,
        last_error: None,
        readiness: "NOT_READY".into(),
        refresh_available: true,
        retry_count: 0,
        retry_at: None,
        disconnected: false,
    };
    // Persist before account discovery: a network failure must not orphan an exchanged token.
    state.with_db(|db| {
        db.mutate(|d| {
            if !d.connections.iter().any(|old| old.id == id) {
                d.connections.push(c.clone());
            }
            Ok(())
        })
    })?;
    if let Ok(value) = client.accounts(token).await {
        let accounts = plaid::parse_accounts(&value, &c);
        let data = state.data()?;
        let duplicate = data.connections.iter().any(|old| {
            old.id != c.id
                && !old.disconnected
                && old.environment == c.environment
                && old.institution_id == c.institution_id
                && !old.institution_id.is_empty()
                && accounts.iter().any(|new| {
                    !new.mask.is_empty()
                        && data.accounts.iter().any(|a| {
                            a.connection_id == old.id && a.mask == new.mask && a.kind == new.kind
                        })
                })
        });
        if duplicate {
            let _ = client.remove(token).await;
            secrets::delete(&format!("access:{id}"));
            state.with_db(|db| {
                db.mutate(|d| {
                    d.connections.retain(|old| old.id != id);
                    Ok(())
                })
            })?;
            return Err("This account is already linked. Use Reconnect on the existing connection. Plaid may count duplicates toward its lifetime limit.".into());
        }
        state.with_db(|db| {
            db.mutate(|d| {
                for a in accounts {
                    if !d.accounts.iter().any(|old| old.id == a.id) {
                        d.accounts.push(a);
                    }
                }
                Ok(())
            })
        })?;
    }
    Ok(())
}

fn due_at(now: DateTime<Utc>) -> DateTime<Utc> {
    let local = now.with_timezone(&chrono_tz::America::Chicago);
    let today = local.date_naive();
    let slot = chrono_tz::America::Chicago
        .with_ymd_and_hms(today.year(), today.month(), today.day(), 9, 0, 0)
        .single()
        .unwrap();
    if now < slot {
        let p = today.pred_opt().unwrap();
        chrono_tz::America::Chicago
            .with_ymd_and_hms(p.year(), p.month(), p.day(), 9, 0, 0)
            .single()
            .unwrap()
            .with_timezone(&Utc)
    } else {
        slot.with_timezone(&Utc)
    }
}
fn is_due(c: &Connection, now: DateTime<Utc>) -> bool {
    if c.disconnected
        || c.retry_at
            .as_ref()
            .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
            .is_some_and(|t| t > now)
    {
        return false;
    }
    c.readiness != "HISTORICAL_UPDATE_COMPLETE"
        || c.last_sync
            .as_ref()
            .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
            .is_none_or(|last| last < due_at(now))
}
async fn sync_one(state: &AppState, mut c: Connection, force: bool) -> Result<(), String> {
    let client = plaid::Plaid::new(&c.environment)?;
    let token = secrets::get(&format!("access:{}", c.id))?
        .ok_or("Bank token is missing from Keychain. Restore your Keychain or reconnect.")?;
    let mut warning = None;
    let refresh_due = force
        || c.last_sync
            .as_ref()
            .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
            .is_none_or(|last| last < due_at(Utc::now()));
    if c.refresh_available && refresh_due {
        if let Err(e) = client.refresh(&token).await {
            if [
                "PRODUCT_NOT_ENABLED",
                "PRODUCT_NOT_SUPPORTED",
                "INVALID_PRODUCT",
                "TRANSACTIONS_REFRESH_NOT_SUPPORTED",
            ]
            .contains(&e.code.as_str())
            {
                c.refresh_available = false;
                warning=Some("On-demand refresh is unavailable. Importing the provider’s regularly updated data; check its freshness.".into());
            } else {
                return Err(e.message);
            }
        }
    }
    let accounts =
        plaid::parse_accounts(&client.accounts(&token).await.map_err(|e| e.message)?, &c);
    let original_cursor = state.with_db(|db| db.metadata(&format!("cursor:{}", c.id)))?;
    let mut attempts = 0;
    loop {
        let mut cursor = original_cursor.clone();
        let mut changes = Vec::new();
        let mut removed = Vec::new();
        let mut readiness = "NOT_READY".to_string();
        let result: Result<(), plaid::Failure> = async {
            loop {
                let v = client.sync(&token, cursor.as_deref()).await?;
                for field in ["added", "modified"] {
                    if let Some(txs) = v[field].as_array() {
                        for t in txs {
                            changes.push(plaid::parse_transaction(t, &c.id)?);
                        }
                    }
                }
                if let Some(txs) = v["removed"].as_array() {
                    for t in txs {
                        if let Some(id) = t["transaction_id"].as_str() {
                            removed.push(format!("{}:{id}", c.id));
                        }
                    }
                }
                cursor = Some(
                    v["next_cursor"]
                        .as_str()
                        .ok_or_else(|| "Provider omitted the sync cursor.".to_string())?
                        .into(),
                );
                readiness = v["transactions_update_status"]
                    .as_str()
                    .unwrap_or("TRANSACTIONS_UPDATE_STATUS_UNKNOWN")
                    .into();
                if !v["has_more"].as_bool().unwrap_or(false) {
                    break;
                }
            }
            Ok(())
        }
        .await;
        match result {
            Err(e) if e.code == "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION" && attempts < 2 => {
                attempts += 1;
                continue;
            }
            Err(e) => return Err(e.message),
            Ok(()) => {}
        }
        let item = client.item(&token).await.map_err(|e| e.message)?;
        if item["item"]["error"].is_object() {
            warning = Some(format!(
                "{}: this bank may need reconnecting.",
                item["item"]["error"]["error_code"]
                    .as_str()
                    .unwrap_or("BANK_ERROR")
            ));
        }
        c.bank_updated_at = item["status"]["transactions"]["last_successful_update"]
            .as_str()
            .map(str::to_string);
        c.last_sync = Some(Utc::now().to_rfc3339());
        c.readiness = readiness;
        c.last_error = warning;
        c.retry_count = 0;
        c.retry_at = if c.readiness == "HISTORICAL_UPDATE_COMPLETE" {
            None
        } else {
            Some((Utc::now() + Duration::minutes(1)).to_rfc3339())
        };
        state.with_db(|db| {
            db.apply_sync(
                c.clone(),
                accounts,
                changes,
                removed,
                cursor.as_deref().unwrap_or(""),
            )
        })?;
        return Ok(());
    }
}
async fn sync_all(
    app: &tauri::AppHandle,
    state: &Arc<AppState>,
    force: bool,
) -> Result<String, String> {
    let Ok(_guard) = state.sync_gate.try_lock() else {
        return Ok("A bank update is already running.".into());
    };
    let connections = state.data()?.connections;
    if connections.iter().all(|c| c.disconnected) {
        return Ok("Connect a bank to start importing transactions.".into());
    }
    let mut success = 0;
    let mut failed = 0;
    for c in connections
        .into_iter()
        .filter(|c| !c.disconnected && (force || is_due(c, Utc::now())))
    {
        if let Err(message) = sync_one(state, c.clone(), force).await {
            failed += 1;
            let _ = state.with_db(|db| {
                db.mutate(|d| {
                    if let Some(old) = d.connections.iter_mut().find(|old| old.id == c.id) {
                        old.last_error = Some(message);
                        old.retry_count = old.retry_count.saturating_add(1);
                        old.retry_at = Some(
                            (Utc::now()
                                + Duration::seconds(
                                    (30i64 * 2i64.pow(old.retry_count.min(6))).min(1800),
                                ))
                            .to_rfc3339(),
                        );
                    }
                    Ok(())
                })
            });
        } else {
            success += 1;
        }
        changed(app);
    }
    Ok(format!(
        "Updated {success} bank connection(s). {}",
        if failed > 0 {
            format!("{failed} need attention; check Connections.")
        } else {
            String::new()
        }
    ))
}
#[tauri::command]
async fn sync_now(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
) -> Result<String, String> {
    sync_all(&app, &state.inner().clone(), true).await
}
fn show_window(app: &tauri::AppHandle, expanded: Option<bool>) {
    if let Some(w) = app.get_webview_window("main") {
        if let Some(e) = expanded {
            let _ = w.set_size(tauri::LogicalSize::new(
                if e { 1120.0 } else { 640.0 },
                if e { 760.0 } else { 380.0 },
            ));
            let _ = app.emit("view-changed", e);
        }
        let _ = w.show();
        let _ = w.set_focus();
    }
}
fn spawn_due(app: tauri::AppHandle, state: Arc<AppState>, force: bool) {
    tauri::async_runtime::spawn(async move {
        let _ = sync_all(&app, &state, force).await;
    });
}
#[cfg(target_os = "macos")]
fn observe_wake(app: tauri::AppHandle, state: Arc<AppState>) {
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{NSNotification, NSString};
    let block = block2::RcBlock::new(move |_: std::ptr::NonNull<NSNotification>| {
        spawn_due(app.clone(), state.clone(), false);
    });
    let name = NSString::from_str("NSWorkspaceDidWakeNotification");
    let observer = unsafe {
        NSWorkspace::sharedWorkspace()
            .notificationCenter()
            .addObserverForName_object_queue_usingBlock(Some(&name), None, None, &block)
    };
    std::mem::forget(observer);
}
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show_window(app, None)
        }))
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::POSITION
                        | tauri_plugin_window_state::StateFlags::SIZE,
                )
                .build(),
        )
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .macos_launcher(tauri_plugin_autostart::MacosLauncher::LaunchAgent)
                .args(["--hidden"])
                .build(),
        )
        .setup(|app| {
            let path = app.path().app_data_dir()?.join("spending.db");
            let state = Arc::new(AppState {
                db: Mutex::new(open_store(&path)),
                path,
                sync_gate: tokio::sync::Mutex::new(()),
                link: Mutex::new(None),
            });
            app.manage(state.clone());
            if let Ok(d) = state.data() {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.set_always_on_top(d.preferences.always_on_top);
                }
            }
            if std::env::args().any(|a| a == "--hidden") {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.hide();
                }
            }
            use tauri::{
                menu::{Menu, MenuItem},
                tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
            };
            let quick = MenuItem::with_id(app, "quick", "Quick view", true, None::<&str>)?;
            let dashboard = MenuItem::with_id(app, "dashboard", "Dashboard", true, None::<&str>)?;
            let refresh = MenuItem::with_id(app, "refresh", "Refresh banks", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Spending", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&quick, &dashboard, &refresh, &quit])?;
            let mut pixels = vec![0u8; 18 * 18 * 4];
            for (x0, y0, h) in [(2, 9, 7), (7, 5, 11), (12, 2, 14)] {
                for x in x0..x0 + 3 {
                    for y in y0..y0 + h {
                        pixels[(y * 18 + x) * 4 + 3] = 255;
                    }
                }
            }
            TrayIconBuilder::new()
                .icon(tauri::image::Image::new_owned(pixels, 18, 18))
                .icon_as_template(true)
                .tooltip("Spending")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, event| {
                    if matches!(
                        event,
                        TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        }
                    ) {
                        show_window(tray.app_handle(), None);
                    }
                })
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "quick" => show_window(app, Some(false)),
                    "dashboard" => show_window(app, Some(true)),
                    "refresh" => {
                        if let Some(s) = app.try_state::<Arc<AppState>>() {
                            spawn_due(app.clone(), s.inner().clone(), true);
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;
            let handle = app.handle().clone();
            #[cfg(target_os = "macos")]
            observe_wake(handle.clone(), state.clone());
            if let Ok(Some(raw)) = state.with_db(|db| db.metadata("pending-link")) {
                if let Ok(p) = serde_json::from_str::<PendingLink>(&raw) {
                    if let Ok(Some(token)) = secrets::get(&format!("link:{}", p.id)) {
                        *state.link.lock().unwrap() = Some(LinkProgress {
                            id: p.id.clone(),
                            status: "waiting".into(),
                            message: "Waiting for browser authorization.".into(),
                        });
                        let h = handle.clone();
                        let s = state.clone();
                        tauri::async_runtime::spawn(async move {
                            poll_link(h, s, p, token).await;
                        });
                    }
                }
            }
            tauri::async_runtime::spawn(async move {
                let mut interval = tokio::time::interval(std::time::Duration::from_secs(30));
                interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
                loop {
                    interval.tick().await;
                    let _ = sync_all(&handle, &state, false).await;
                }
            });
            Ok(())
        })
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                let _ = window.hide();
            }
            tauri::WindowEvent::Focused(true) => {
                let app = window.app_handle().clone();
                if let Some(s) = app.try_state::<Arc<AppState>>() {
                    spawn_due(app.clone(), s.inner().clone(), false);
                }
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            open_resource,
            get_snapshot,
            get_export_snapshot,
            save_csv_export,
            retry_unlock,
            save_credentials,
            set_correction,
            save_transaction_details,
            set_note,
            save_shared_link,
            remove_shared_link,
            save_merchant_rule,
            delete_merchant_rule,
            save_deposit,
            remove_deposit,
            save_deposit_return,
            save_settlement,
            remove_allocation,
            set_account_selected,
            add_category,
            rename_category,
            set_preferences,
            get_link_progress,
            begin_link,
            cancel_link,
            sync_now
        ])
        .run(tauri::generate_context!())
        .expect("Spending could not start");
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn chicago_schedule_handles_dst() {
        for (input, expected) in [
            ("2026-11-02T16:00:00Z", "2026-11-02T15:00:00+00:00"),
            ("2026-10-16T15:00:00Z", "2026-10-16T14:00:00+00:00"),
            ("2026-10-16T12:00:00Z", "2026-10-15T14:00:00+00:00"),
        ] {
            assert_eq!(
                due_at(
                    DateTime::parse_from_rfc3339(input)
                        .unwrap()
                        .with_timezone(&Utc)
                )
                .to_rfc3339(),
                expected
            );
        }
    }
}
