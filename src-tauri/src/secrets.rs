use keyring::Entry;
const SERVICE: &str = "local.spending.dashboard";
pub fn get(name: &str) -> Result<Option<String>, String> {
    match Entry::new(SERVICE, name)
        .map_err(|_| "Cannot access macOS Keychain.".to_string())?
        .get_password()
    {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err(
            "macOS Keychain is unavailable or locked. Unlock your login keychain and retry.".into(),
        ),
    }
}
pub fn set(name: &str, value: &str) -> Result<(), String> {
    Entry::new(SERVICE, name)
        .map_err(|_| "Cannot access Keychain.".to_string())?
        .set_password(value)
        .map_err(|_| "Could not save the secret in macOS Keychain.".into())
}
pub fn delete(name: &str) {
    if let Ok(e) = Entry::new(SERVICE, name) {
        let _ = e.delete_credential();
    }
}
pub fn configured(env: &str) -> bool {
    get(&format!("plaid:{env}:client-id"))
        .ok()
        .flatten()
        .is_some()
        && get(&format!("plaid:{env}:secret")).ok().flatten().is_some()
}
pub fn database_key(existing: bool) -> Result<String, String> {
    match get("database-key")? {
        Some(key)=>Ok(key),
        None if existing=>Err("The encrypted database exists, but its Keychain key is missing. Restore the original Keychain key to unlock it; your database has not been replaced.".into()),
        None=>{let bytes:[u8;32]=rand::random();let key=bytes.iter().map(|b|format!("{b:02x}")).collect::<String>();set("database-key",&key)?;Ok(key)}
    }
}
