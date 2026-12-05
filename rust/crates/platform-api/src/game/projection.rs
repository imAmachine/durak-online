use super::{card_json, Account, Room, SNAPSHOT_LOG_LIMIT};
use durak_engine::{Mode, Suit, MAX_PLAYERS, MAX_TABLE_CARDS, MIN_PLAYERS};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

pub(super) fn room_summary(
    r: &Room,
    accounts: &HashMap<String, Account>,
    connected: &HashSet<String>,
) -> Value {
    let players = r
        .seats()
        .into_iter()
        .filter(|(id, left, _)| !left && connected.contains(id))
        .map(|(id, _, cards)| {
            json!({"id":id,"name":accounts.get(&id).map(|a|a.name.clone()).unwrap_or(id),"cards":cards,"connected":true})
        })
        .collect::<Vec<_>>();
    let room_status = status(r.status());
    json!({"id":r.id,"name":r.name,"game":r.game,"mode":if r.mode==Mode::Transfer{"transfer"}else{"classic"},"deckSize":if r.game=="uno"{108}else{r.deck_size.card_count()},"cheat":r.cheat,"bet":r.bet,"status":room_status,"host":accounts.get(&r.host).map(|a| a.name.clone()).unwrap_or_default(),"players":players,"seats":MAX_PLAYERS})
}
pub(super) fn status(s: durak_engine::Status) -> &'static str {
    match s {
        durak_engine::Status::Waiting => "waiting",
        durak_engine::Status::Playing => "playing",
        durak_engine::Status::Finished => "finished",
    }
}
fn uno_snapshot(
    r: &Room,
    id: &str,
    accounts: &std::collections::HashMap<String, Account>,
    connected: &std::collections::HashSet<String>,
) -> Value {
    let Some(game) = r.uno.as_ref() else { return json!({"room":{"id":r.id,"name":r.name,"game":"uno","status":"waiting"},"players":[],"hand":[],"seq":r.seq,"log":[]}); };
    let me = game.players.iter().find(|player| player.id == id);
    let name = |player_id: &str| accounts.get(player_id).map(|account| account.name.clone()).unwrap_or_else(|| player_id.to_owned());
    let hand = me.map(|player| player.hand.iter().copied().map(super::cards::uno_card_json).collect::<Vec<_>>()).unwrap_or_default();
    let playable = game.playable_cards(id).iter().map(|card| card.id()).collect::<Vec<_>>();
    let players = game.players.iter().enumerate().map(|(index, player)| json!({"id":player.id,"name":name(&player.id),"seat":index,"cards":player.hand.len(),"connected":connected.contains(&player.id),"left":player.left,"forgotUno":player.uno_pending,"turn":game.current_player.as_deref() == Some(player.id.as_str())})).collect::<Vec<_>>();
    let top_card = game.discard.last().copied().map(super::cards::uno_card_json);
    let can_start = r.host == id && game.status != durak_engine::Status::Playing && game.players.iter().filter(|player| !player.left && connected.contains(&player.id)).count() >= MIN_PLAYERS;
    let can_act = game.status == durak_engine::Status::Playing && game.current_player.as_deref() == Some(id);
    let can_choose_color = can_act && game.choose_color_pending;
    let can_draw = can_act && !game.choose_color_pending && (game.draw_pending > 0 || game.drawn_card.is_none());
    let can_pass = game.can_pass(id);
    let can_call_uno = me.is_some_and(|player| player.uno_pending)
        || (can_act && !game.choose_color_pending && game.draw_pending == 0 && me.is_some_and(|player| player.hand.len() == 2 && !player.called_uno));
    let catchable = game.catchable(id);
    let uno_pending = game.players.iter().filter(|player| player.uno_pending).map(|player| player.id.clone()).collect::<Vec<_>>();
    let can_play = can_act && !game.choose_color_pending && !playable.is_empty();
    let finished = game.winner_id.as_ref().map(|winner| json!({"winnerId":winner,"winner":name(winner)}));
    json!({"room":{"id":r.id,"name":r.name,"game":"uno","status":status(game.status),"bet":r.bet,"hostId":r.host},"players":players,"you":me.map(|player| json!({"id":player.id,"name":name(&player.id),"hand":hand,"turn":can_act,"canPlay":can_play})),"hand":hand,"playableIds":playable,"topCard":top_card,"discardCount":game.discard.len(),"deck":game.deck.len(),"currentColor":game.current_color.map(|color| color.label()),"currentPlayerId":game.current_player,"direction":game.direction,"drawPending":game.draw_pending,"drawnCardId":game.drawn_card.map(|card| card.id()),"canPlay":can_play,"canDraw":can_draw,"canPass":can_pass,"canChooseColor":can_choose_color,"canCallUno":can_call_uno,"catchable":catchable,"unoPending":uno_pending,"canStart":can_start,"winner":game.winner_id,"finished":finished,"message":r.message,"payout":r.payouts.get(id).copied().unwrap_or(0),"seq":r.seq,"log":r.events.iter().rev().take(SNAPSHOT_LOG_LIMIT).rev().collect::<Vec<_>>()})
}

pub(super) fn snapshot(
    r: &Room,
    id: &str,
    accounts: &std::collections::HashMap<String, Account>,
    connected: &std::collections::HashSet<String>,
) -> Value {
    if r.is_uno() {
        return uno_snapshot(r, id, accounts, connected);
    }
    let game = &r.state;
    let me = game.players.iter().find(|p| p.id == id);
    let name = |id: Option<&str>| {
        id.and_then(|id| game.players.iter().find(|p| p.id == id))
            .map(|p| {
                accounts
                    .get(&p.id)
                    .map(|a| a.name.clone())
                    .unwrap_or_else(|| p.id.clone())
            })
            .unwrap_or_default()
    };
    let role = |id: &str| {
        if game.attacker_id.as_deref() == Some(id) {
            "attacker"
        } else if game.defender_id.as_deref() == Some(id) {
            "defender"
        } else {
            "idle"
        }
    };
    let hand: Vec<Value> = me
        .map(|p| p.hand.iter().copied().map(card_json).collect())
        .unwrap_or_default();
    let playing = game.status == durak_engine::Status::Playing;
    let active = me.is_some_and(|p| !p.finished && !p.left);
    let eligible = active && me.is_some_and(|p| !p.hand.is_empty());
    let defending = game.defender_id.as_deref() == Some(id) && me.is_some();
    let unbeaten = game
        .table
        .iter()
        .filter(|row| row.defense.is_none())
        .count();
    let defender = game
        .defender_id
        .as_ref()
        .and_then(|id| game.players.iter().find(|p| &p.id == id));
    let matches_rank = me.is_some_and(|p| {
        p.hand.iter().any(|c| {
            game.table.iter().any(|row| {
                row.attack.rank == c.rank || row.defense.is_some_and(|d| d.rank == c.rank)
            })
        })
    });
    let turn = game.turn_id.as_deref() == Some(id);
    let already_passed = game.passed_attackers.iter().any(|player| player == id);
    let can_attack = eligible
        && playing
        && !defending
        && !already_passed
        && (turn
            || (!game.table.is_empty()
                && !game.take_pending
                && game.defender_id.as_deref() != Some(id)
                && game.turn_id.as_deref() == game.defender_id.as_deref()))
        && (game.cheat || defender.is_some_and(|p| p.hand.len() > unbeaten))
        && game.table.len() < MAX_TABLE_CARDS
        && (game.cheat || game.table.is_empty() || matches_rank);
    let can_defend = me.is_some() && playing && defending && !game.take_pending && unbeaten > 0;
    let can_take = can_defend && !game.table.is_empty();
    let can_pass = active
        && playing
        && !defending
        && !already_passed
        && !game.table.is_empty()
        && (game.take_pending || (turn && unbeaten == 0));
    let next = me
        .and_then(|p| game.players.iter().position(|x| x.id == p.id))
        .and_then(|i| {
            (1..=game.players.len())
                .map(|n| &game.players[(i + n) % game.players.len()])
                .find(|p| !p.finished && !p.left)
        });
    let can_transfer = eligible
        && playing
        && game.mode == Mode::Transfer
        && defending
        && !game.take_pending
        && !game.table.is_empty()
        && game.table.len() < MAX_TABLE_CARDS
        && next.is_some_and(|p| p.id != id)
        && (game.cheat
            || (unbeaten == game.table.len()
                && game
                    .table
                    .iter()
                    .all(|row| row.attack.rank == game.table[0].attack.rank)
                && next.is_some_and(|p| p.hand.len() > game.table.len())
                && me.is_some_and(|p| p.hand.iter().any(|c| c.rank == game.table[0].attack.rank))));
    let can_play = can_attack || can_defend || can_transfer || can_pass;
    let can_start = me.is_some_and(|p| !p.left)
        && r.host == id
        && !playing
        && game
            .players
            .iter()
            .filter(|p| !p.left && connected.contains(&p.id))
            .count()
            >= MIN_PLAYERS;
    let finished = game.finished.as_ref().map(|f| json!({"loser":f.loser_id.as_deref().map(|id| name(Some(id))).unwrap_or_else(|| "—".into()),"loserId":f.loser_id,"draw":f.draw}));
    json!({
        "room":{"id":r.id,"name":r.name,"mode":if r.mode==Mode::Transfer{"transfer"}else{"classic"},"cheat":r.cheat,"deckSize":r.deck_size.card_count(),"bet":r.bet,"status":status(game.status),"hostId":r.host},
        "cheat":r.cheat,
        "players":game.players.iter().enumerate().map(|(i,p)|json!({"id":p.id,"name":name(Some(&p.id)),"seat":i,"cards":p.hand.len(),"connected":connected.contains(&p.id),"finished":p.finished,"left":p.left,"role":role(&p.id)})).collect::<Vec<_>>(),
        "you":me.map(|p|json!({"id":p.id,"name":name(Some(&p.id)),"finished":p.finished,"left":p.left,"role":role(&p.id),"turn":can_play,"canPlay":can_play,"hand":hand})),
        "hand":hand,"trump":game.trump.map(|s|match s {Suit::Spades=>"♠",Suit::Hearts=>"♥",Suit::Diamonds=>"♦",Suit::Clubs=>"♣"}),"trumpCard":game.trump_card.map(card_json),"deck":game.deck.len(),
        "table":game.table.iter().map(|row|json!({"attack":card_json(row.attack),"defense":row.defense.map(card_json)})).collect::<Vec<_>>(),
        "attackerId":game.attacker_id,"defenderId":game.defender_id,"turnId":game.turn_id,"attackerName":name(game.attacker_id.as_deref()),"defenderName":name(game.defender_id.as_deref()),"turnName":name(game.turn_id.as_deref()),
        "message":r.message,"canAttack":can_attack,"canDefend":can_defend,"canTransfer":can_transfer,"canPass":can_pass,"canTake":can_take,"takePending":game.take_pending,"canStart":can_start,"payout":r.payouts.get(id).copied().unwrap_or(0),"finished":finished,"seq":r.seq,"log":r.events.iter().rev().take(SNAPSHOT_LOG_LIMIT).rev().collect::<Vec<_>>()
    })
}
