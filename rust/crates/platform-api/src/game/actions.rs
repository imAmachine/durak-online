use super::cards::{card, card_label};
use super::{
    auth, broadcast_lobby, commit_room, error, publish_room, push_account, settle, settle_uno, AppState,
    CommitMeta, SecureRandom,
};
use super::cards::uno_card;
use super::cards::{uno_card_label, uno_color_label};
use axum::{extract::State, http::StatusCode, response::IntoResponse, Json};
use durak_engine::{Action, Command, DurakState, UnoAction, UnoCommand, UnoState, UnoColor, UnoValue};
use serde_json::{json, Value};
use std::collections::HashSet;

fn play(
    game: DurakState,
    id: String,
    action: Action,
) -> Result<DurakState, durak_engine::RuleError> {
    let command = |player: &str, action: Action| Command {
        player_id: player.to_owned(),
        action,
    };
    match action {
        Action::Attack(_) => {
            if !game.table.is_empty()
                && !game.take_pending
                && game.defender_id.as_deref() != Some(id.as_str())
                && game.turn_id.as_deref() == game.defender_id.as_deref()
            {
                let mut next = game.clone();
                next.passed_attackers.retain(|p| p != &id);
                next.turn_id = Some(id.clone());
                return next.apply(command(&id, action)).map(|t| t.state);
            }
        }
        Action::Pass
            if game.take_pending
                && game.turn_id.as_deref() != Some(id.as_str())
                && game.defender_id.as_deref() != Some(id.as_str()) =>
        {
            let mut probe = game.clone();
            probe.passed_attackers.retain(|p| p != &id);
            probe.turn_id = Some(id.clone());
            if let Ok(passed) = probe.apply(command(&id, Action::Pass)) {
                return Ok(passed.state);
            }
        }
        _ => {}
    }
    game.apply(command(&id, action)).map(|t| t.state)
}

pub async fn action(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> axum::response::Response {
    let id = match auth(&state, &body).await {
        Ok(x) => x,
        Err(e) => return *e,
    };
    if !state.clients.read().await.contains_key(&id) {
        return error(StatusCode::BAD_REQUEST, "Нет соединения с сервером");
    };
    let mut rooms = state.rooms.write().await;
    let Some(r) = rooms
        .values_mut()
        .find(|r| r.has_active(&id))
    else {
        return error(StatusCode::BAD_REQUEST, "Вы не находитесь в лобби");
    };
    let mut next_room = r.clone();
    let mut accounts_guard = state.accounts.write().await;
    let mut next_accounts = accounts_guard.clone();
    let a = body.get("action").and_then(Value::as_str).unwrap_or("");
    if a == "start" {
        if next_room.host != id {
            return error(StatusCode::BAD_REQUEST, "Игру начинает создатель лобби");
        }
        if next_room.status() == durak_engine::Status::Playing {
            return error(StatusCode::BAD_REQUEST, "Партия уже идёт");
        }
        let connected: HashSet<_> = state.clients.read().await.keys().cloned().collect();
        let ready = next_room.online_ids(&connected);
        if ready.len() < 2 {
            return error(StatusCode::BAD_REQUEST, "Нужно минимум два игрока");
        }
        if ready.iter().any(|id| {
            next_accounts
                .get(id)
                .is_none_or(|a| a.balance < next_room.bet)
        }) {
            return error(StatusCode::BAD_REQUEST, "Недостаточно фишек");
        }
        if next_room.is_uno() {
            let mut game = UnoState::new(ready.clone());
            if game.start(&mut SecureRandom).is_err() {
                return error(StatusCode::BAD_REQUEST, "Не удалось начать игру");
            }
            next_room.uno = Some(game);
            next_room.state.status = durak_engine::Status::Playing;
            next_room.state.players = ready.iter().map(|player| durak_engine::Player { id: player.clone(), hand: vec![], finished: false, left: false }).collect();
        } else {
            let mut game = DurakState::new(ready.clone(), next_room.mode, next_room.deck_size);
            game.cheat = next_room.cheat;
            if game.start(&mut SecureRandom).is_err() {
                return error(StatusCode::BAD_REQUEST, "Не удалось начать игру");
            }
            next_room.state = game;
        }
        for id in &ready {
            if let Some(account) = next_accounts.get_mut(id) {
                account.balance -= next_room.bet;
            }
        }
        next_room.pot = next_room.bet * ready.len() as i64;
        next_room.payouts.clear();
        next_room.message = "Партия началась".into();
    } else if next_room.is_uno() {
        let Some(game) = next_room.uno.clone() else {
            return error(StatusCode::BAD_REQUEST, "Партия UNO не подготовлена");
        };
        let command = match a {
            "play" => body.get("cardId").and_then(uno_card).map(UnoAction::Play),
            "draw" => Some(UnoAction::Draw),
            "callUno" => Some(UnoAction::CallUno),
            "catchUno" => body.get("target").and_then(Value::as_str).map(|target| UnoAction::CatchUno(target.to_owned())),
            "pass" => Some(UnoAction::Pass),
            "chooseColor" => body.get("color").and_then(Value::as_str).and_then(UnoColor::from_label).map(UnoAction::ChooseColor),
            _ => None,
        };
        let Some(action) = command else {
            return error(StatusCode::BAD_REQUEST, "Недопустимое действие UNO");
        };
        let forced_draw = game.draw_pending;
        let transition = match game.apply(UnoCommand { player_id: id.clone(), action }) {
            Ok(transition) => transition,
            Err(rule) => {
                let message = match rule {
                    durak_engine::UnoRuleError::AlreadyPlaying => "Партия уже завершена",
                    durak_engine::UnoRuleError::WrongTurn => "Сейчас ход другого игрока",
                    durak_engine::UnoRuleError::CardNotInHand => "Этой карты нет в руке",
                    durak_engine::UnoRuleError::CardNotPlayable => "Эта карта не подходит",
                    durak_engine::UnoRuleError::NothingToCatch => "Этого игрока уже нельзя поймать",
                    durak_engine::UnoRuleError::CannotCatch => "Нельзя поймать самого себя",
                    durak_engine::UnoRuleError::ChooseColorRequired => "Сначала выберите цвет",
                    durak_engine::UnoRuleError::CannotChooseColor => "Нельзя выбрать цвет сейчас",
                    durak_engine::UnoRuleError::CannotPass => "Пропускать нечего: сначала возьмите карту",
                    durak_engine::UnoRuleError::NothingToDraw => "Нечего брать из колоды",
                    durak_engine::UnoRuleError::InactivePlayer => "Игрок больше не участвует в партии",
                    _ => "Недопустимое действие UNO",
                };
                return error(StatusCode::BAD_REQUEST, message);
            }
        };
        let actor_name = next_accounts
            .get(&id)
            .map(|a| a.name.clone())
            .unwrap_or_else(|| id.clone());
        let played_card = body.get("cardId").and_then(uno_card);
        let picked_color = body.get("color").and_then(Value::as_str).and_then(UnoColor::from_label);
        let drew_playable = transition.state.drawn_card.is_some();
        let forgot_uno = transition.state.players.iter().any(|player| player.id == id && player.uno_pending);
        let winner = transition.state.winner_id.clone();
        let target_name = body
            .get("target")
            .and_then(Value::as_str)
            .and_then(|target| next_accounts.get(target))
            .map(|account| account.name.clone())
            .unwrap_or_default();
        next_room.uno = Some(transition.state);
        next_room.message = match (winner.as_deref(), a) {
            (Some(_), _) => format!("{actor_name} выигрывает UNO"),
            (None, "play") => {
                let text = match played_card {
                    Some(card) => {
                        let label = uno_card_label(card);
                        match card.value {
                            UnoValue::Skip => format!("{actor_name} кладёт {label} — следующий пропускает ход"),
                            UnoValue::Reverse => format!("{actor_name} кладёт {label} — ход разворачивается"),
                            UnoValue::DrawTwo => format!("{actor_name} кладёт {label} — следующий берёт две карты"),
                            UnoValue::WildDrawFour => format!("{actor_name} кладёт {label} и меняет цвет"),
                            _ => format!("{actor_name} кладёт {label}"),
                        }
                    }
                    None => format!("{actor_name} кладёт карту"),
                };
                if forgot_uno { format!("{text} — UNO не объявлен!") } else { text }
            },
            (None, "draw") if drew_playable => format!("{actor_name} берёт карту и может сыграть её"),
            (None, "draw") if forced_draw > 1 => format!("{actor_name} берёт {forced_draw} карты"),
            (None, "draw") => format!("{actor_name} берёт карту"),
            (None, "chooseColor") => match picked_color {
                Some(color) => format!("{actor_name} выбирает {} цвет", uno_color_label(color)),
                None => format!("{actor_name} выбирает цвет"),
            },
            (None, "callUno") => format!("{actor_name} объявляет UNO!"),
            (None, "catchUno") => format!("{actor_name} ловит {target_name} — штраф две карты"),
            (None, "pass") => format!("{actor_name} пропускает ход"),
            (None, _) => next_room.message.clone(),
        };
        if let Some(winner) = winner {
            next_room.state.status = durak_engine::Status::Finished;
            settle_uno(&mut next_accounts, &mut next_room, &winner);
        }
    } else {
        let c = body.get("cardId").and_then(card);
        let action = match a {
            "attack" => c.map(Action::Attack),
            "defend" => c.map(|x| Action::Defend {
                card: x,
                target: body.get("targetCardId").and_then(card),
            }),
            "transfer" => c.map(Action::Transfer),
            "take" => Some(Action::Take),
            "pass" => Some(Action::Pass),
            _ => None,
        };
        let result = action
            .ok_or(durak_engine::RuleError::CardNotInHand)
            .and_then(|x| {
                let throw_in = matches!(x, Action::Attack(_)) && !next_room.state.table.is_empty();
                if throw_in && next_room.state.take_pending {
                    next_room.state.passed_attackers.retain(|p| {
                        p != &id && p != &next_room.state.turn_id.clone().unwrap_or_default()
                    });
                }
                play(next_room.state.clone(), id.clone(), x)
            });
        let next = match result {
            Ok(next) => next,
            Err(_) => return error(StatusCode::BAD_REQUEST, "Недопустимое действие"),
        };
        let actor_name = next_accounts
            .get(&id)
            .map(|a| a.name.clone())
            .unwrap_or_else(|| id.clone());
        let card_text = |key: &str| {
            body.get(key)
                .and_then(card)
                .map(card_label)
                .unwrap_or_default()
        };
        next_room.state = next;
        let next_name = next_room
            .state
            .turn_id
            .as_ref()
            .and_then(|turn| next_accounts.get(turn))
            .map(|a| a.name.clone())
            .unwrap_or_default();
        next_room.message = match a {
            "attack" if next_room.state.table.len() > 1 => {
                format!("{actor_name} подкидывает {}", card_text("cardId"))
            }
            "attack" => format!("{actor_name} кладёт {}", card_text("cardId")),
            "defend" => format!("{actor_name} отбивает {}", card_text("cardId")),
            "transfer" => format!("{actor_name} переводит ход на {next_name}"),
            "take" => format!("{actor_name} забирает карты со стола"),
            "pass" if next_name.is_empty() => "Бито".to_owned(),
            "pass" => format!("Бито. Ход у {next_name}"),
            _ => next_room.message.clone(),
        };
        if next_room.state.status == durak_engine::Status::Finished {
            let loser = next_room
                .state
                .finished
                .as_ref()
                .and_then(|f| f.loser_id.clone());
            let loser_name = loser
                .as_ref()
                .and_then(|loser| next_accounts.get(loser))
                .map(|a| a.name.clone());
            settle(&mut next_accounts, &mut next_room, loser);
            next_room.message = match loser_name {
                Some(name) => format!("{name} — дурак, партия окончена"),
                None => "Ничья. Ставки возвращены".to_owned(),
            };
        }
    }
    if commit_room(
        &state,
        &mut next_room,
        &accounts_guard,
        &next_accounts,
        CommitMeta {
            actor: &id,
            action: a,
            data: &body,
        },
        false,
    )
    .await
    .is_err()
    {
        return error(StatusCode::SERVICE_UNAVAILABLE, "Хранилище недоступно");
    }
    *r = next_room;
    *accounts_guard = next_accounts;
    drop(accounts_guard);
    publish_room(&state, r).await;
    for player_id in r.ids() {
        push_account(&state, &player_id).await;
    }
    broadcast_lobby(&state, &rooms).await;
    (StatusCode::OK, Json(json!({"ok":true}))).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use durak_engine::{Card, DeckSize, Mode, Rank, Status, Suit, TableRow};

    #[test]
    fn out_of_turn_pass_preserves_remaining_thrower_and_completes_take() {
        let mut game = DurakState::new(
            vec!["a".into(), "b".into(), "c".into()],
            Mode::Classic,
            DeckSize::ThirtySix,
        );
        game.start(&mut durak_engine::Lcg(7)).unwrap();
        game.status = Status::Playing;
        game.attacker_id = Some("a".into());
        game.defender_id = Some("b".into());
        game.turn_id = Some("a".into());
        game.take_pending = true;
        game.table = vec![TableRow {
            attack: Card::new(Rank::Six, Suit::Hearts),
            defense: None,
        }];
        let game = play(game, "c".into(), Action::Pass).unwrap();
        assert_eq!(game.turn_id.as_deref(), Some("a"));
        assert_eq!(game.passed_attackers, vec!["c"]);
        let game = play(game, "a".into(), Action::Pass).unwrap();
        assert!(!game.take_pending);
        assert!(game.table.is_empty());
    }
}
