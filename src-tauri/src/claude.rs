//! Reads claude.ai usage for accounts the person signed in to inside Didebaan.
//!
//! Each account gets its own WebKit data store (keyed by the account's UUID), so several accounts
//! stay signed in side by side. A reading opens that account's store in a hidden window for a few
//! seconds, runs `claude.js` on claude.ai and closes again. Windows are opened one at a time with a
//! pause in between, and the Billing page (renewal date) is visited at most about once a day per
//! account, so claude.ai sees no more traffic than a person checking their usage page now and then.

use std::{
    collections::HashMap,
    fs,
    sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc, Mutex,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde_json::{json, Value};
use tauri::{webview::NewWindowResponse, AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindowBuilder};

/// Host of the URL `claude.js` navigates to with its result; the navigation is intercepted, never loaded.
const RESULT_HOST: &str = "didebaan.result";
/// Safari's user agent: some sign-in providers refuse the bare embedded-webview one.
const USER_AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15";
const SCRIPT: &str = include_str!("claude.js");
/// How often accounts are read unless the settings say otherwise.
const DEFAULT_EVERY_MINUTES: u64 = 30;
/// Hidden windows run their timers slowly, so a reading gets generous time; more when it also visits Billing.
const POLL_TIMEOUT: Duration = Duration::from_secs(45);
/// Extra time for the renewal date once the numbers are in.
const BILLING_TIMEOUT: Duration = Duration::from_secs(20);
/// The renewal date rarely changes; look it up this often at most.
const BILLING_EVERY_MS: u64 = 20 * 60 * 60 * 1000;

#[derive(Default)]
pub struct ClaudeState {
    /// Latest reading per account id: `{ data | error, at }`.
    results: Mutex<HashMap<String, Value>>,
    /// Held while a hidden window is open, so readings run one at a time.
    polling: Mutex<()>,
    /// When each account's Billing page was last visited.
    billing_at: Mutex<HashMap<String, u64>>,
}

static POPUPS: AtomicUsize = AtomicUsize::new(0);

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// The account's UUID as the 16 bytes that name its data store.
fn store_id(account_id: &str) -> Result<[u8; 16], String> {
    let hex: String = account_id.chars().filter(|c| *c != '-').collect();
    if hex.len() != 32 || !hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("invalid account id".into());
    }
    let mut out = [0u8; 16];
    for (i, byte) in out.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).map_err(|e| e.to_string())?;
    }
    Ok(out)
}

/// A claude.ai window on the account's own data store that reports what `claude.js` read.
fn claude_window<'a>(
    app: &'a AppHandle,
    label: &str,
    account_id: &str,
    mode: &str,
    path: &str,
    on_result: impl Fn(String) + Send + 'static,
) -> Result<WebviewWindowBuilder<'a, tauri::Wry, AppHandle>, String> {
    let url = Url::parse(&format!("https://claude.ai{path}")).map_err(|e| e.to_string())?;
    Ok(WebviewWindowBuilder::new(app, label, WebviewUrl::External(url))
        .data_store_identifier(store_id(account_id)?)
        .user_agent(USER_AGENT)
        .initialization_script(SCRIPT.replace("__MODE__", mode))
        .on_navigation(move |url| {
            if url.host_str() != Some(RESULT_HOST) {
                return true;
            }
            on_result(url.fragment().unwrap_or_default().to_string());
            false
        }))
}

fn remember(app: &AppHandle, account_id: &str, reading: Value) {
    if let Ok(mut results) = app.state::<ClaudeState>().results.lock() {
        results.insert(account_id.to_string(), reading);
    }
}

/// Waits for the page's next message. Hidden pages run their own timers very slowly, so the page is
/// nudged from here every second to check its deadlines (see `__didebaanTick` in claude.js).
fn wait_for(rx: &mpsc::Receiver<String>, window: &tauri::WebviewWindow, total: Duration) -> Option<String> {
    let end = Instant::now() + total;
    loop {
        match rx.recv_timeout(Duration::from_secs(1)) {
            Ok(data) => return Some(data),
            Err(mpsc::RecvTimeoutError::Disconnected) => return None,
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if Instant::now() >= end {
                    return None;
                }
                let _ = window.eval("window.__didebaanTick && window.__didebaanTick()");
            }
        }
    }
}

/// Opens the account's session in a hidden window, waits for the numbers and closes it.
fn read_account(app: &AppHandle, account_id: &str, with_billing: bool) -> Value {
    let state = app.state::<ClaudeState>();
    let _one_at_a_time = state.polling.lock();
    let billing_due = with_billing
        || state.billing_at.lock().map(|b| now_ms().saturating_sub(b.get(account_id).copied().unwrap_or(0)) > BILLING_EVERY_MS).unwrap_or(false);
    let mode = if billing_due { "poll-billing" } else { "poll" };
    let _ = app.emit("claude-progress", json!({ "accountId": account_id, "reading": true }));
    let label = format!("claude-poll-{account_id}");
    if let Some(stale) = app.get_webview_window(&label) {
        let _ = stale.destroy();
    }
    let (tx, rx) = mpsc::channel::<String>();
    let built = claude_window(app, &label, account_id, mode, "/settings/usage", move |data| {
        let _ = tx.send(data);
    })
    .and_then(|b| {
        b.title("Didebaan")
            .inner_size(900.0, 700.0)
            .visible(false)
            .focused(false)
            .skip_taskbar(true)
            .build()
            .map_err(|e| e.to_string())
    });
    let reading = match built {
        Err(e) => json!({ "error": e, "at": now_ms() }),
        Ok(window) => {
            let reading = match wait_for(&rx, &window, POLL_TIMEOUT) {
                Some(data) if billing_due => {
                    // Tried once is enough for today, whether or not the page showed a date.
                    if let Ok(mut b) = state.billing_at.lock() {
                        b.insert(account_id.to_string(), now_ms());
                    }
                    match wait_for(&rx, &window, BILLING_TIMEOUT) {
                        Some(billing) => json!({ "data": data, "billing": billing, "at": now_ms() }),
                        None => json!({ "data": data, "at": now_ms() }),
                    }
                }
                Some(data) => json!({ "data": data, "at": now_ms() }),
                // Where the page was stuck tells a sign-in redirect from a slow or blocked page.
                None => {
                    let at = window.url().map(|u| format!("{}{}", u.host_str().unwrap_or(""), u.path())).unwrap_or_default();
                    json!({ "error": format!("timeout @ {at}"), "at": now_ms() })
                }
            };
            let _ = window.destroy();
            reading
        }
    };
    remember(app, account_id, reading.clone());
    let _ = app.emit("claude-progress", json!({ "accountId": account_id, "reading": false }));
    reading
}

fn saved_db(app: &AppHandle) -> Option<Value> {
    let path = crate::db_path(app).ok()?;
    serde_json::from_str(&fs::read_to_string(path).ok()?).ok()
}

/// Ids of the active accounts that are signed in here, read from the saved database so this keeps
/// working while the dashboard window is closed.
fn linked_accounts(db: &Value) -> Vec<String> {
    db["accounts"]
        .as_array()
        .map(|accounts| {
            accounts
                .iter()
                .filter(|a| a["active"].as_bool().unwrap_or(false) && a["direct"].is_object())
                .filter_map(|a| a["id"].as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

/// Minutes between automatic readings, from the settings; `None` when automatic reading is off.
fn every_minutes(db: &Value) -> Option<u64> {
    match db["settings"]["directEveryMinutes"].as_u64() {
        Some(0) => None,
        Some(minutes) => Some(minutes.clamp(15, 24 * 60)),
        None => Some(DEFAULT_EVERY_MINUTES),
    }
}

/// Reads every signed-in account shortly after launch and then at the interval chosen in the
/// settings (half an hour by default), one account at a time with an uneven pause of 20 to 40
/// seconds between them. The settings are looked at again every half minute, so a change applies
/// without restarting.
pub fn spawn_polling(app: AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(20));
        let mut last_run: Option<Instant> = None;
        let mut jitter = Duration::ZERO;
        loop {
            if let Some(db) = saved_db(&app) {
                let due = every_minutes(&db)
                    .is_some_and(|minutes| last_run.is_none_or(|at| at.elapsed() >= Duration::from_secs(minutes * 60) + jitter));
                if due {
                    for (i, id) in linked_accounts(&db).iter().enumerate() {
                        if i > 0 {
                            std::thread::sleep(Duration::from_millis(20_000 + now_ms() % 20_000));
                        }
                        read_account(&app, id, false);
                        let _ = app.emit("claude-updated", ());
                    }
                    last_run = Some(Instant::now());
                    jitter = Duration::from_millis(now_ms() % 120_000);
                }
            }
            std::thread::sleep(Duration::from_secs(30));
        }
    });
}

/// Shows claude.ai's sign-in for one account. Once signed in, the first reading is sent to the
/// dashboard as a `claude-login` event and the window closes itself.
#[tauri::command(async)]
pub fn claude_login(app: AppHandle, account_id: String) -> Result<(), String> {
    let label = format!("claude-login-{account_id}");
    if let Some(open) = app.get_webview_window(&label) {
        let _ = open.show();
        let _ = open.set_focus();
        return Ok(());
    }
    let on_result = {
        let (app, label, account_id) = (app.clone(), label.clone(), account_id.clone());
        move |data: String| {
            let reading = json!({ "data": data, "at": now_ms() });
            remember(&app, &account_id, reading.clone());
            let _ = app.emit("claude-login", json!({ "accountId": account_id, "reading": reading }));
            if let Some(window) = app.get_webview_window(&label) {
                let _ = window.destroy();
            }
        }
    };
    let popup_app = app.clone();
    claude_window(&app, &label, &account_id, "login", "/login", on_result)?
        .title("ورود به claude.ai")
        .inner_size(560.0, 780.0)
        // "Continue with Google" and similar open a pop-up; give it a real window on the same store.
        .on_new_window(move |url, features| {
            let label = format!("claude-popup-{}", POPUPS.fetch_add(1, Ordering::Relaxed));
            let Ok(blank) = Url::parse("about:blank") else { return NewWindowResponse::Deny };
            match WebviewWindowBuilder::new(&popup_app, label, WebviewUrl::External(blank))
                .window_features(features)
                .user_agent(USER_AGENT)
                .title(url.host_str().unwrap_or("claude.ai"))
                .build()
            {
                Ok(window) => NewWindowResponse::Create { window },
                Err(_) => NewWindowResponse::Deny,
            }
        })
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Reads one account now and returns `{ data | error, at }`.
#[tauri::command(async)]
pub fn claude_poll(app: AppHandle, account_id: String, billing: bool) -> Value {
    read_account(&app, &account_id, billing)
}

/// The latest reading of every account, including ones taken while the dashboard was closed.
#[tauri::command]
pub fn claude_results(app: AppHandle) -> Value {
    app.state::<ClaudeState>().results.lock().map(|r| json!(*r)).unwrap_or_else(|_| json!({}))
}

/// Signs the account out of Didebaan by deleting its data store.
#[tauri::command]
pub async fn claude_forget(app: AppHandle, account_id: String) -> Result<(), String> {
    for prefix in ["claude-login-", "claude-poll-"] {
        if let Some(window) = app.get_webview_window(&format!("{prefix}{account_id}")) {
            let _ = window.destroy();
        }
    }
    if let Ok(mut results) = app.state::<ClaudeState>().results.lock() {
        results.remove(&account_id);
    }
    if let Ok(mut billing) = app.state::<ClaudeState>().billing_at.lock() {
        billing.remove(&account_id);
    }
    let id = store_id(&account_id)?;
    #[cfg(target_vendor = "apple")]
    {
        // The store can still be in use for a moment after its window closes; try once more.
        if app.remove_data_store(id).await.is_err() {
            std::thread::sleep(Duration::from_secs(1));
            app.remove_data_store(id).await.map_err(|e| e.to_string())?;
        }
    }
    #[cfg(not(target_vendor = "apple"))]
    let _ = id;
    Ok(())
}
