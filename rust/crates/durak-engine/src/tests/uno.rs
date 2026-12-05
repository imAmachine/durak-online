use crate::{Status, UnoAction, UnoCard, UnoColor, UnoCommand, UnoRuleError, UnoState, UnoValue};

fn started() -> UnoState {
    let mut game = UnoState::new(vec!["a".into(), "b".into()]);
    game.start(&mut crate::Lcg(7)).unwrap();
    game
}

fn card(color: UnoColor, value: UnoValue) -> UnoCard {
    UnoCard { color: Some(color), value }
}

fn wild(value: UnoValue) -> UnoCard {
    UnoCard { color: None, value }
}

fn cmd(player: &str, action: UnoAction) -> UnoCommand {
    UnoCommand {
        player_id: player.into(),
        action,
    }
}

fn handmade(hand: Vec<UnoCard>, top: Option<UnoCard>) -> UnoState {
    let mut game = UnoState::new(vec!["a".into(), "b".into()]);
    game.status = Status::Playing;
    game.current_player = Some("a".into());
    game.players[0].hand = hand;
    if let Some(top) = top {
        game.current_color = top.color;
        game.discard.push(top);
    }
    game
}

#[test]
fn starts_with_seven_cards_and_an_empty_table() {
    let game = started();
    assert_eq!(game.players.iter().map(|p| p.hand.len()).sum::<usize>(), 14);
    assert!(game.discard.is_empty());
    assert!(game.current_color.is_none());
    assert_eq!(game.current_player.as_deref(), Some("a"));
    assert_eq!(game.deck.len() + game.players.iter().map(|p| p.hand.len()).sum::<usize>(), 108);
}

#[test]
fn first_card_opens_the_discard() {
    let game = started();
    let player = game.current_player.clone().unwrap();
    let card = game.players[0]
        .hand
        .iter()
        .copied()
        .find(|card| matches!(card.value, UnoValue::Number(_)))
        .unwrap();
    let played = game.apply(cmd(&player, UnoAction::Play(card))).unwrap().state;
    assert_eq!(played.discard.len(), 1);
    assert_eq!(played.discard[0].id(), card.id());
    assert_eq!(played.current_color, card.color.or(played.current_color));
    assert_ne!(played.current_player.as_deref(), Some(player.as_str()));
}

#[test]
fn wild_requires_color_before_the_next_turn() {
    let mut game = handmade(vec![wild(UnoValue::Wild), card(UnoColor::Red, UnoValue::Number(1))], None);
    game.players[0].hand.push(card(UnoColor::Blue, UnoValue::Number(2)));
    let played = game.apply(cmd("a", UnoAction::Play(wild(UnoValue::Wild)))).unwrap().state;
    assert!(played.choose_color_pending);
    assert_eq!(played.current_player.as_deref(), Some("a"));
    assert_eq!(played.apply(cmd("a", UnoAction::Draw)), Err(UnoRuleError::ChooseColorRequired));
    let chosen = played.apply(cmd("a", UnoAction::ChooseColor(UnoColor::Blue))).unwrap().state;
    assert!(!chosen.choose_color_pending);
    assert_eq!(chosen.current_color, Some(UnoColor::Blue));
    assert_eq!(chosen.current_player.as_deref(), Some("b"));
}

#[test]
fn playing_with_two_cards_makes_the_player_catchable() {
    let game = handmade(
        vec![card(UnoColor::Red, UnoValue::Number(3)), card(UnoColor::Red, UnoValue::Number(5))],
        Some(card(UnoColor::Red, UnoValue::Number(9))),
    );
    let played = game.apply(cmd("a", UnoAction::Play(card(UnoColor::Red, UnoValue::Number(3))))).unwrap().state;
    assert_eq!(played.players[0].hand.len(), 1);
    assert!(played.players[0].uno_pending);
    assert_eq!(played.current_player.as_deref(), Some("b"));
    assert_eq!(played.catchable("b"), vec!["a".to_owned()]);
    assert!(played.catchable("a").is_empty());
}

#[test]
fn catching_a_silent_uno_deals_two_cards() {
    let mut game = handmade(
        vec![card(UnoColor::Red, UnoValue::Number(3)), card(UnoColor::Red, UnoValue::Number(5))],
        Some(card(UnoColor::Red, UnoValue::Number(9))),
    );
    game.deck = vec![
        card(UnoColor::Blue, UnoValue::Number(1)),
        card(UnoColor::Blue, UnoValue::Number(2)),
        card(UnoColor::Blue, UnoValue::Number(3)),
    ];
    let played = game.apply(cmd("a", UnoAction::Play(card(UnoColor::Red, UnoValue::Number(3))))).unwrap().state;
    assert_eq!(played.apply(cmd("a", UnoAction::CatchUno("a".into()))), Err(UnoRuleError::CannotCatch));
    assert_eq!(played.apply(cmd("b", UnoAction::CatchUno("b".into()))), Err(UnoRuleError::CannotCatch));
    let caught = played.apply(cmd("b", UnoAction::CatchUno("a".into()))).unwrap().state;
    assert_eq!(caught.players[0].hand.len(), 3);
    assert!(!caught.players[0].uno_pending);
    assert_eq!(caught.current_player.as_deref(), Some("b"));
    assert_eq!(caught.apply(cmd("b", UnoAction::CatchUno("a".into()))), Err(UnoRuleError::NothingToCatch));
}

#[test]
fn the_silent_player_can_still_shout_uno() {
    let mut game = handmade(
        vec![card(UnoColor::Red, UnoValue::Number(3)), card(UnoColor::Red, UnoValue::Number(5))],
        Some(card(UnoColor::Red, UnoValue::Number(9))),
    );
    game.deck = vec![card(UnoColor::Blue, UnoValue::Number(1)), card(UnoColor::Blue, UnoValue::Number(2))];
    let played = game.apply(cmd("a", UnoAction::Play(card(UnoColor::Red, UnoValue::Number(3))))).unwrap().state;
    let saved = played.apply(cmd("a", UnoAction::CallUno)).unwrap().state;
    assert!(!saved.players[0].uno_pending);
    assert_eq!(saved.players[0].hand.len(), 1);
    assert_eq!(saved.apply(cmd("b", UnoAction::CatchUno("a".into()))), Err(UnoRuleError::NothingToCatch));
}

#[test]
fn a_declared_uno_is_safe_before_the_play() {
    let mut game = handmade(
        vec![card(UnoColor::Red, UnoValue::Number(3)), card(UnoColor::Red, UnoValue::Number(5))],
        Some(card(UnoColor::Red, UnoValue::Number(9))),
    );
    game = game.apply(cmd("a", UnoAction::CallUno)).unwrap().state;
    let played = game.apply(cmd("a", UnoAction::Play(card(UnoColor::Red, UnoValue::Number(3))))).unwrap().state;
    assert!(!played.players[0].uno_pending);
    assert_eq!(played.apply(cmd("b", UnoAction::CatchUno("a".into()))), Err(UnoRuleError::NothingToCatch));
}

#[test]
fn the_catch_window_closes_when_the_turn_returns() {
    let mut game = UnoState::new(vec!["a".into(), "b".into(), "c".into()]);
    game.status = Status::Playing;
    game.current_player = Some("a".into());
    game.players[0].hand = vec![card(UnoColor::Red, UnoValue::Number(3)), card(UnoColor::Red, UnoValue::Number(5))];
    game.players[1].hand = vec![card(UnoColor::Red, UnoValue::Number(1)), card(UnoColor::Red, UnoValue::Number(2))];
    game.players[2].hand = vec![card(UnoColor::Red, UnoValue::Number(4)), card(UnoColor::Red, UnoValue::Number(6))];
    game.discard.push(card(UnoColor::Red, UnoValue::Number(9)));
    game.current_color = Some(UnoColor::Red);
    let played = game.apply(cmd("a", UnoAction::Play(card(UnoColor::Red, UnoValue::Number(3))))).unwrap().state;
    assert!(played.players[0].uno_pending);
    let after_b = played.apply(cmd("b", UnoAction::Play(card(UnoColor::Red, UnoValue::Number(1))))).unwrap().state;
    assert_eq!(after_b.current_player.as_deref(), Some("c"));
    assert!(after_b.players[0].uno_pending);
    let after_c = after_b.apply(cmd("c", UnoAction::Play(card(UnoColor::Red, UnoValue::Number(4))))).unwrap().state;
    assert_eq!(after_c.current_player.as_deref(), Some("a"));
    assert!(!after_c.players[0].uno_pending);
    assert_eq!(after_c.apply(cmd("c", UnoAction::CatchUno("a".into()))), Err(UnoRuleError::NothingToCatch));
}

#[test]
fn drawing_a_playable_card_keeps_the_turn() {
    let mut game = handmade(
        vec![card(UnoColor::Blue, UnoValue::Number(1)), card(UnoColor::Blue, UnoValue::Number(2))],
        Some(card(UnoColor::Red, UnoValue::Number(9))),
    );
    game.deck = vec![card(UnoColor::Red, UnoValue::Number(4))];
    let drawn = game.apply(cmd("a", UnoAction::Draw)).unwrap().state;
    assert_eq!(drawn.current_player.as_deref(), Some("a"));
    assert_eq!(drawn.drawn_card.map(|card| card.id()), Some("red:4".into()));
    assert!(drawn.can_pass("a"));
    assert_eq!(drawn.players[0].hand.len(), 3);
    assert_eq!(drawn.apply(cmd("a", UnoAction::Draw)), Err(UnoRuleError::CardNotPlayable));
    assert_eq!(
        drawn.apply(cmd("a", UnoAction::Play(card(UnoColor::Blue, UnoValue::Number(1))))),
        Err(UnoRuleError::CardNotPlayable)
    );
    let played = drawn.apply(cmd("a", UnoAction::Play(card(UnoColor::Red, UnoValue::Number(4))))).unwrap().state;
    assert_eq!(played.discard.last().map(|card| card.id()), Some("red:4".into()));
    assert_eq!(played.current_player.as_deref(), Some("b"));
    assert!(played.drawn_card.is_none());
}

#[test]
fn drawn_playable_card_can_be_declined() {
    let mut game = handmade(vec![], Some(card(UnoColor::Red, UnoValue::Number(9))));
    game.deck = vec![card(UnoColor::Red, UnoValue::Number(2))];
    let drawn = game.apply(cmd("a", UnoAction::Draw)).unwrap().state;
    let passed = drawn.apply(cmd("a", UnoAction::Pass)).unwrap().state;
    assert_eq!(passed.current_player.as_deref(), Some("b"));
    assert!(passed.drawn_card.is_none());
    assert_eq!(passed.players[0].hand.len(), 1);
}

#[test]
fn drawing_an_unplayable_card_passes_the_turn() {
    let mut game = handmade(vec![], Some(card(UnoColor::Red, UnoValue::Number(9))));
    game.deck = vec![card(UnoColor::Green, UnoValue::Number(4))];
    let drawn = game.apply(cmd("a", UnoAction::Draw)).unwrap().state;
    assert_eq!(drawn.current_player.as_deref(), Some("b"));
    assert!(drawn.drawn_card.is_none());
    assert_eq!(drawn.players[0].hand.len(), 1);
}

#[test]
fn pass_without_a_drawn_card_is_rejected() {
    let game = handmade(vec![card(UnoColor::Red, UnoValue::Number(1))], Some(card(UnoColor::Blue, UnoValue::Number(9))));
    assert_eq!(game.apply(cmd("a", UnoAction::Pass)), Err(UnoRuleError::CannotPass));
}

#[test]
fn draw_two_requires_drawing_before_the_next_action() {
    let mut game = handmade(
        vec![card(UnoColor::Red, UnoValue::DrawTwo), card(UnoColor::Red, UnoValue::Number(1)), card(UnoColor::Red, UnoValue::Number(3))],
        Some(card(UnoColor::Red, UnoValue::Number(9))),
    );
    game.deck = vec![card(UnoColor::Green, UnoValue::Number(2)), card(UnoColor::Green, UnoValue::Number(3))];
    let played = game.apply(cmd("a", UnoAction::Play(card(UnoColor::Red, UnoValue::DrawTwo)))).unwrap().state;
    assert_eq!(played.current_player.as_deref(), Some("b"));
    assert_eq!(played.draw_pending, 2);
    assert_eq!(played.apply(cmd("b", UnoAction::CallUno)), Err(UnoRuleError::DrawRequired));
    assert_eq!(played.apply(cmd("b", UnoAction::Pass)), Err(UnoRuleError::DrawRequired));
    let drawn = played.apply(cmd("b", UnoAction::Draw)).unwrap().state;
    assert_eq!(drawn.current_player.as_deref(), Some("a"));
    assert_eq!(drawn.players[1].hand.len(), 2);
}

#[test]
fn wild_draw_four_still_allows_choosing_the_color() {
    let mut game = handmade(
        vec![wild(UnoValue::WildDrawFour), card(UnoColor::Blue, UnoValue::Number(1))],
        Some(card(UnoColor::Red, UnoValue::Number(9))),
    );
    game.deck = vec![card(UnoColor::Green, UnoValue::Number(2)), card(UnoColor::Green, UnoValue::Number(3)), card(UnoColor::Green, UnoValue::Number(4)), card(UnoColor::Green, UnoValue::Number(5))];
    let played = game.apply(cmd("a", UnoAction::Play(wild(UnoValue::WildDrawFour)))).unwrap().state;
    assert!(played.choose_color_pending);
    assert_eq!(played.draw_pending, 4);
    let chosen = played.apply(cmd("a", UnoAction::ChooseColor(UnoColor::Green))).unwrap().state;
    assert!(!chosen.choose_color_pending);
    assert_eq!(chosen.current_color, Some(UnoColor::Green));
    assert_eq!(chosen.draw_pending, 4);
    assert_eq!(chosen.current_player.as_deref(), Some("b"));
    assert_eq!(chosen.apply(cmd("b", UnoAction::Play(card(UnoColor::Green, UnoValue::Number(2))))), Err(UnoRuleError::DrawRequired));
    assert!(chosen.apply(cmd("b", UnoAction::Draw)).is_ok());
}

#[test]
fn playable_cards_follow_the_active_color() {
    let mut game = handmade(
        vec![
            card(UnoColor::Blue, UnoValue::Number(1)),
            card(UnoColor::Red, UnoValue::Number(4)),
            card(UnoColor::Green, UnoValue::Skip),
            wild(UnoValue::Wild),
        ],
        Some(card(UnoColor::Red, UnoValue::Skip)),
    );
    let mut ids: Vec<_> = game.playable_cards("a").into_iter().map(|card| card.id()).collect();
    ids.sort();
    assert_eq!(ids, vec!["green:skip", "red:4", "wild"]);
    game.current_color = None;
    game.discard.clear();
    assert_eq!(game.playable_cards("a").len(), 4);
}

#[test]
fn winner_is_only_declared_with_an_empty_hand() {
    let mut game = UnoState::new(vec!["a".into(), "b".into()]);
    game.status = Status::Playing;
    game.current_player = Some("a".into());
    game.discard.push(card(UnoColor::Red, UnoValue::Number(9)));
    game.current_color = Some(UnoColor::Red);
    game.players[0].hand = vec![card(UnoColor::Red, UnoValue::Number(4))];
    let won = game.apply(cmd("a", UnoAction::Play(card(UnoColor::Red, UnoValue::Number(4))))).unwrap().state;
    assert_eq!(won.winner_id.as_deref(), Some("a"));
    assert_eq!(won.status, Status::Finished);
    assert_eq!(won.current_player, None);
}

#[test]
fn reverse_turns_the_other_way_and_acts_as_skip_for_two_players() {
    let mut duel = handmade(
        vec![card(UnoColor::Red, UnoValue::Reverse), card(UnoColor::Red, UnoValue::Number(1)), card(UnoColor::Red, UnoValue::Number(3)), card(UnoColor::Red, UnoValue::Number(5))],
        Some(card(UnoColor::Red, UnoValue::Number(9))),
    );
    let played = duel.apply(cmd("a", UnoAction::Play(card(UnoColor::Red, UnoValue::Reverse)))).unwrap().state;
    assert_eq!(played.direction, -1);
    assert_eq!(played.current_player.as_deref(), Some("a"));
    duel = played;
    assert!(duel.apply(cmd("a", UnoAction::Play(card(UnoColor::Red, UnoValue::Number(1))))).is_ok());

    let mut table = UnoState::new(vec!["a".into(), "b".into(), "c".into()]);
    table.status = Status::Playing;
    table.current_player = Some("b".into());
    table.players[1].hand = vec![card(UnoColor::Red, UnoValue::Reverse), card(UnoColor::Red, UnoValue::Number(1)), card(UnoColor::Red, UnoValue::Number(3))];
    table.discard.push(card(UnoColor::Red, UnoValue::Number(9)));
    table.current_color = Some(UnoColor::Red);
    let played = table.apply(cmd("b", UnoAction::Play(card(UnoColor::Red, UnoValue::Reverse)))).unwrap().state;
    assert_eq!(played.direction, -1);
    assert_eq!(played.current_player.as_deref(), Some("a"));
}

#[test]
fn skip_moves_the_turn_past_the_next_player() {
    let mut table = UnoState::new(vec!["a".into(), "b".into(), "c".into()]);
    table.status = Status::Playing;
    table.current_player = Some("a".into());
    table.players[0].hand = vec![card(UnoColor::Red, UnoValue::Skip), card(UnoColor::Red, UnoValue::Number(1)), card(UnoColor::Red, UnoValue::Number(3))];
    table.discard.push(card(UnoColor::Red, UnoValue::Number(9)));
    table.current_color = Some(UnoColor::Red);
    let played = table.apply(cmd("a", UnoAction::Play(card(UnoColor::Red, UnoValue::Skip)))).unwrap().state;
    assert_eq!(played.current_player.as_deref(), Some("c"));
    assert_eq!(played.direction, 1);
}

#[test]
fn two_silent_players_can_be_caught_independently() {
    let mut game = UnoState::new(vec!["a".into(), "b".into(), "c".into()]);
    game.status = Status::Playing;
    game.current_player = Some("a".into());
    game.players[0].hand = vec![card(UnoColor::Red, UnoValue::Number(3)), card(UnoColor::Red, UnoValue::Number(5))];
    game.players[1].hand = vec![card(UnoColor::Red, UnoValue::Number(1)), card(UnoColor::Red, UnoValue::Number(2))];
    game.players[2].hand = vec![card(UnoColor::Red, UnoValue::Number(4)), card(UnoColor::Red, UnoValue::Number(6))];
    game.discard.push(card(UnoColor::Red, UnoValue::Number(9)));
    game.current_color = Some(UnoColor::Red);
    game.deck = vec![
        card(UnoColor::Blue, UnoValue::Number(1)),
        card(UnoColor::Blue, UnoValue::Number(2)),
        card(UnoColor::Blue, UnoValue::Number(3)),
        card(UnoColor::Blue, UnoValue::Number(4)),
    ];
    let played = game.apply(cmd("a", UnoAction::Play(card(UnoColor::Red, UnoValue::Number(3))))).unwrap().state;
    let played = played.apply(cmd("b", UnoAction::Play(card(UnoColor::Red, UnoValue::Number(1))))).unwrap().state;
    assert_eq!(played.current_player.as_deref(), Some("c"));
    assert_eq!(played.catchable("c"), vec!["a".to_owned(), "b".to_owned()]);
    let caught = played.apply(cmd("c", UnoAction::CatchUno("a".into()))).unwrap().state;
    assert_eq!(caught.players[0].hand.len(), 3);
    assert!(caught.players[1].uno_pending);
    let caught = caught.apply(cmd("c", UnoAction::CatchUno("b".into()))).unwrap().state;
    assert_eq!(caught.players[1].hand.len(), 3);
    assert!(caught.catchable("c").is_empty());
    assert_eq!(caught.current_player.as_deref(), Some("c"));
}
