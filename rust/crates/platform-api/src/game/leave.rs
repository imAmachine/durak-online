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
        .state
        .players
        .iter()
        .position(|p| p.id == id && !p.left)
    else {
        return Ok(());
    };
    let mut accounts = state.accounts.write().await;
    let original_accounts = accounts.clone();
    let mut next_accounts = accounts.clone();
    if room.game == "uno" {
        let active = room.uno.as_ref().map(|game| game.players.iter().filter(|p| !p.left).count()).unwrap_or(0);
        if let Some(game) = room.uno.as_mut() {
            if let Some(player) = game.players.iter_mut().find(|p| p.id == id && !p.left) {
                player.left = true;
            }
            if game.status == durak_engine::Status::Playing && !cancel_duel {
                game.status = durak_engine::Status::Finished;
                game.current_player = None;
            }
        }
        room.state.players[index].left = true;
        if cancel_duel && active <= 2 {
            for player in room.uno.as_ref().into_iter().flat_map(|game| game.players.iter()) {
                if !player.left {
                    if let Some(account) = next_accounts.get_mut(&player.id) {
                        account.balance += room.bet;
                    }
                }
            }
            room.state.status = durak_engine::Status::Waiting;
            room.state.players.remove(index);
            if let Some(game) = room.uno.as_mut() {
                game.status = durak_engine::Status::Waiting;
                game.players.retain(|p| p.id != id);
            }
            room.pot = 0;
            room.message = "Партия отменена: игрок удалён администратором".into();
        } else if room.state.status == durak_engine::Status::Playing {
            room.state.status = durak_engine::Status::Finished;
            room.message = "Игрок покинул партию, игра окончена".into();
            settle(&mut next_accounts, &mut room, Some(id.to_owned()));
        }
    } else if room.state.status == durak_engine::Status::Playing {
        let active = room.state.players.iter().filter(|p| !p.left).count();
        room.state.players[index].left = true;
        if room.host == id {
            let next_host = if room.game == "uno" {
                room.uno.as_ref().and_then(|game| game.players.iter().find(|p| !p.left)).map(|p| p.id.clone())
            } else {
                room.state.players.iter().find(|p| !p.left).map(|p| p.id.clone())
            };
            if let Some(next_host) = next_host {
                room.host = next_host;
            }
        }
        if cancel_duel && active <= 2 {
            for p in &room.state.players {
                if let Some(account) = next_accounts.get_mut(&p.id) {
                    account.balance += room.bet;
                }
            }
            room.state.status = durak_engine::Status::Waiting;
            room.state.players.remove(index);
            room.state.finished = None;
            room.pot = 0;
            room.message = "Партия отменена: игрок удалён администратором".into();
        } else if !room.state.players[index].finished {
            room.state.status = durak_engine::Status::Finished;
            room.state.finished = Some(durak_engine::Finished {
                loser_id: Some(id.to_owned()),
                draw: false,
            });
            room.message = "Игрок покинул партию, игра окончена".into();
            settle(&mut next_accounts, &mut room, Some(id.to_owned()));
        }
    } else {
        room.state.players.remove(index);
        if let Some(game) = room.uno.as_mut().filter(|_| room.game == "uno") {
            game.players.retain(|p| p.id != id);
        }
        if room.host == id {
            let next_host = if room.game == "uno" {
                room.uno.as_ref().and_then(|game| game.players.first()).map(|p| p.id.clone())
            } else {
                room.state.players.first().map(|p| p.id.clone())
            };
            if let Some(next_host) = next_host {
                room.host = next_host;
            }
        }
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
    if room.state.players.is_empty() {
        rooms.remove(rid);
    } else {
        *current = room;
        publish_room(state, current).await;
        let player_ids: Vec<_> = if current.game == "uno" {
            current.uno.as_ref().map(|game| game.players.iter().map(|p| p.id.clone()).collect()).unwrap_or_default()
        } else {
            current.state.players.iter().map(|p| p.id.clone()).collect()
        };
        for player_id in player_ids {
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
        .find(|(_, r)| r.state.players.iter().any(|p| p.id == id && !p.left) || r.uno.as_ref().is_some_and(|game| game.players.iter().any(|p| p.id == id && !p.left)))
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
