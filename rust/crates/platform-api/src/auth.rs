use super::{error, game, oauth, password, AppState};
use axum::{
    extract::State,
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;
use std::time::Instant;

pub(super) async fn auth_providers() -> Json<serde_json::Value> {
    Json(json!({"providers": ["temporary"]}))
}

pub(super) async fn temp_login(
    State(state): State<AppState>,
    Json(body): Json<serde_json::Value>,
) -> Response {
    let name = body
        .get("name")
        .and_then(|value| value.as_str())
        .unwrap_or("")
        .trim();
    let password = body
        .get("password")
        .and_then(|value| value.as_str())
        .unwrap_or("");
    if name.is_empty() || name.chars().count() > 20 || !password::is_valid(password) {
        return error(
            StatusCode::BAD_REQUEST,
            "Укажите имя и пароль от 4 до 128 символов",
        );
    }
    if !state
        .throttle
        .lock()
        .map(|mut throttle| throttle.allow_login(name, Instant::now()))
        .unwrap_or(false)
    {
        return error(
            StatusCode::TOO_MANY_REQUESTS,
            "Слишком много попыток входа. Попробуйте позже",
        );
    }
    let repository = match &state.repository {
        Some(repository) => repository,
        None => return error(StatusCode::SERVICE_UNAVAILABLE, "Хранилище недоступно"),
    };
    let by_name = |account: &game::Account| {
        account.name.to_lowercase() == name.to_lowercase() && account.password_hash.is_some()
    };
    let mut candidates: Vec<game::Account> = {
        let accounts = state.accounts.read().await;
        accounts.values().filter(|account| by_name(account)).cloned().collect()
    };
    if candidates.is_empty() {
        candidates = repository
            .lock()
            .await
            .list_accounts()
            .unwrap_or_default()
            .into_iter()
            .filter(by_name)
            .collect();
    }
    let secret = password.to_owned();
    let probe = secret.clone();
    let matched = tokio::task::spawn_blocking(move || {
        candidates.into_iter().find(|account| {
            account
                .password_hash
                .as_deref()
                .is_some_and(|stored| password::verify(&probe, stored))
        })
    })
    .await
    .ok()
    .flatten();
    let Some(stored) = matched else {
        let _ = tokio::task::spawn_blocking(move || password::burn(&secret)).await;
        return error(StatusCode::FORBIDDEN, "Неверное имя или пароль");
    };
    let password_hash = if password::needs_upgrade(stored.password_hash.as_deref().unwrap_or_default())
    {
        let secret = secret.clone();
        match tokio::task::spawn_blocking(move || password::hash(&secret)).await {
            Ok(hash) => hash,
            Err(_) => return error(StatusCode::SERVICE_UNAVAILABLE, "Хранилище недоступно"),
        }
    } else {
        stored.password_hash.clone().unwrap_or_default()
    };
    let account = game::Account {
        password_hash: Some(password_hash.clone()),
        ..stored
    };
    let token = match oauth::random() {
        Ok(token) => oauth::digest(&token),
        Err(response) => return response.into_response(),
    };
    {
        let mut repository = repository.lock().await;
        if repository
            .finish_temp_login(&account.id, &oauth::digest(&token), &password_hash)
            .is_err()
        {
            return error(StatusCode::SERVICE_UNAVAILABLE, "Хранилище недоступно");
        }
        if repository.save_account(&account).is_err() {
            return error(StatusCode::SERVICE_UNAVAILABLE, "Хранилище недоступно");
        }
    }
    state
        .accounts
        .write()
        .await
        .insert(account.id.clone(), account.clone());
    state
        .sessions
        .write()
        .await
        .insert(account.id.clone(), token.clone());
    state.clients.write().await.remove(&account.id);
    if let Ok(mut throttle) = state.throttle.lock() {
        throttle.clear(name);
    }
    Json(json!({"clientId": account.id, "token": token})).into_response()
}