use super::{
    auth, broadcast_lobby, commit_room, error, publish_room, push_account, settle, AppState,
    CommitMeta, Room,
};
use axum::{extract::State, http::StatusCode, response::IntoResponse, Json};
use serde_json::{json, Value};
use std::collections::HashMap;

pub(super) async fn leave_inner(
    state: &AppState,
    rooms: &mut HashMap<String, Room>,
    rid: &str,
    id: &str,
    cancel_duel: bool,
) -> Result<(), ()> {
    let Some(current) = rooms.get_mut(rid) else {
        return Ok(());
    };
    let mut room = current.clone();
    let Some(index) = room
        .seats()
        .iter()
        .position(|(player, left, _)| player == id && !left)
    else {
        return Ok(());
    };
    let mut accounts = state.accounts.write().await;
    let original_accounts = accounts.clone();
    let mut next_accounts = accounts.clone();
    let active = room.active_ids();
    let playing = room.status() == durak_engine::Status::Playing;
    for player in room.state.players.iter_mut().filter(|p| p.id == id) {
        player.left = true;
    }
    if let Some(game) = room.uno.as_mut() {
        for player in game.players.iter_mut().filter(|p| p.id == id) {
            player.left = true;
        }
    }
    if playing && cancel_duel && active.len() <= 2 {
        for player_id in active.iter().filter(|player| *player != id) {
            if let Some(account) = next_accounts.get_mut(player_id) {
                account.balance += room.bet;
            }
        }
        room.state.status = durak_engine::Status::Waiting;
        room.state.finished = None;
        room.state.players.retain(|player| player.id != id);
        if let Some(game) = room.uno.as_mut() {
            game.status = durak_engine::Status::Waiting;
            game.players.retain(|player| player.id != id);
        }
        room.pot = 0;
        room.message = "Партия отменена: игрок удалён администратором".into();
    } else if playing && (room.is_uno() || !room.state.players[index].finished) {
        room.state.status = durak_engine::Status::Finished;
        if room.is_uno() {
            if let Some(game) = room.uno.as_mut() {
                game.status = durak_engine::Status::Finished;
                game.current_player = None;
            }
        } else {
            room.state.finished = Some(durak_engine::Finished {
                loser_id: Some(id.to_owned()),
                draw: false,
            });
        }
        room.message = "Игрок покинул партию, игра окончена".into();
        settle(&mut next_accounts, &mut room, Some(id.to_owned()));
    } else if !playing {
        room.state.players.retain(|player| player.id != id);
        if let Some(game) = room.uno.as_mut() {
            game.players.retain(|player| player.id != id);
        }
    }
    if room.host == id {
        room.host = room.active_ids().first().cloned().unwrap_or_default();
    }
    let leave_body = json!({});
    commit_room(
        state,
        &mut room,
        &original_accounts,
        &next_accounts,
        CommitMeta {
            actor: id,
            action: "leave",
            data: &leave_body,
        },
        false,
    )
    .await?;
    *accounts = next_accounts;
    drop(accounts);
    if room.seats().is_empty() {
        rooms.remove(rid);
        if let Some(repository) = &state.repository {
            let _ = repository.lock().await.delete_transition(rid);
        }
        state.event_hub.forget(rid).await;
    } else {
        *current = room;
        publish_room(state, current).await;
        for player_id in current.ids() {
            push_account(state, &player_id).await;
        }
    }
    push_account(state, id).await;
    Ok(())
}
pub async fn leave(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> axum::response::Response {
    let id = match auth(&state, &body).await {
        Ok(x) => x,
        Err(e) => return *e,
    };
    let mut rooms = state.rooms.write().await;
    let rid = rooms
        .iter()
        .find(|(_, r)| r.has_active(&id))
        .map(|(id, _)| id.clone());
    if let Some(rid) = rid {
        if leave_inner(&state, &mut rooms, &rid, &id, false)
            .await
            .is_err()
        {
            return error(StatusCode::SERVICE_UNAVAILABLE, "Хранилище недоступно");
        }
    }
    broadcast_lobby(&state, &rooms).await;
    if let Some(c) = state.clients.read().await.get(&id) {
        c.send(axum::response::sse::Event::default().data(json!({"type":"noroom"}).to_string()));
    }
    (StatusCode::OK, Json(json!({"ok":true}))).into_response()
}
