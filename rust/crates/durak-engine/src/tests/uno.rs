use crate::{Lcg, UnoAction, UnoColor, UnoCommand, UnoRuleError, UnoState, UnoValue};

fn started() -> UnoState {
    let mut game = UnoState::new(vec!["a".into(), "b".into()]);
    game.start(&mut Lcg(7)).unwrap();
    game
}

#[test]
fn starts_with_seven_cards_and_a_discard() {
    let game = started();
    assert_eq!(game.players.iter().map(|p| p.hand.len()).sum::<usize>(), 14);
    assert_eq!(game.discard.len(), 1);
    assert_eq!(game.deck.len() + game.discard.len() + game.players.iter().map(|p| p.hand.len()).sum::<usize>(), 108);
}

#[test]
fn wild_requires_color_before_the_next_turn() {
    let mut game = started();
    let player = game.current_player.clone().unwrap();
    let wild = game.players.iter().find_map(|p| p.hand.iter().copied().find(|card| card.value == UnoValue::Wild));
    if let Some(card) = wild {
        game.players.iter_mut().find(|p| p.id == player).unwrap().hand.push(card);
        let played = game.apply(UnoCommand { player_id: player.clone(), action: UnoAction::Play(card) });
        assert!(played.is_ok());
        let game = played.unwrap().state;
        assert!(game.choose_color_pending);
        assert_eq!(game.current_player.as_deref(), Some(player.as_str()));
        assert_eq!(game.apply(UnoCommand { player_id: player.clone(), action: UnoAction::Draw }), Err(UnoRuleError::ChooseColorRequired));
        let chosen = game.apply(UnoCommand { player_id: player, action: UnoAction::ChooseColor(UnoColor::Blue) }).unwrap().state;
        assert!(!chosen.choose_color_pending);
    }
}

#[test]
fn playing_with_two_cards_requires_uno_call() {
    let mut game = started();
    let player = game.current_player.clone().unwrap();
    let card = game.players.iter().find_map(|p| p.hand.iter().copied().find(|card| card.color == game.current_color && matches!(card.value, UnoValue::Number(_))));
    if let Some(card) = card {
        let hand = &mut game.players.iter_mut().find(|p| p.id == player).unwrap().hand;
        hand.truncate(2);
        hand[0] = card;
        assert_eq!(game.apply(UnoCommand { player_id: player.clone(), action: UnoAction::Play(card) }), Err(UnoRuleError::UnoRequired));
        game = game.apply(UnoCommand { player_id: player.clone(), action: UnoAction::CallUno }).unwrap().state;
        let played = game.apply(UnoCommand { player_id: player, action: UnoAction::Play(card) });
        assert!(played.is_ok(), "{played:?}");
    }
}

#[test]
fn draw_two_requires_drawing_before_the_next_action() {
    let mut game = started();
    let player = game.current_player.clone().unwrap();
    let card = game.players.iter().find_map(|p| p.hand.iter().copied().find(|card| card.color == game.current_color && card.value == UnoValue::DrawTwo));
    if let Some(card) = card {
        game.players.iter_mut().find(|p| p.id == player).unwrap().hand.push(card);
        let game = game.apply(UnoCommand { player_id: player, action: UnoAction::Play(card) }).unwrap().state;
        let next_player = game.current_player.clone().unwrap();
        assert_eq!(game.apply(UnoCommand { player_id: next_player.clone(), action: UnoAction::CallUno }), Err(UnoRuleError::DrawRequired));
        assert!(game.apply(UnoCommand { player_id: next_player, action: UnoAction::Draw }).is_ok());
    }
}

#[test]
fn wild_draw_four_still_allows_choosing_the_color() {
    let mut game = started();
    let player = game.current_player.clone().unwrap();
    let card = game.players.iter().find_map(|p| p.hand.iter().copied().find(|card| card.value == UnoValue::WildDrawFour));
    if let Some(card) = card {
        let current = game.current_color;
        let hand = &mut game.players.iter_mut().find(|p| p.id == player).unwrap().hand;
        hand.retain(|item| item.color != current);
        hand.push(card);
        if hand.len() == 2 {
            game = game.apply(UnoCommand { player_id: player.clone(), action: UnoAction::CallUno }).unwrap().state;
        }
        let played = game.apply(UnoCommand { player_id: player.clone(), action: UnoAction::Play(card) }).unwrap().state;
        assert!(played.choose_color_pending);
        assert_eq!(played.draw_pending, 4);
        let chosen = played.apply(UnoCommand { player_id: player.clone(), action: UnoAction::ChooseColor(UnoColor::Green) }).unwrap().state;
        assert!(!chosen.choose_color_pending);
        assert_eq!(chosen.current_color, Some(UnoColor::Green));
        assert_eq!(chosen.draw_pending, 4);
        let next_player = chosen.current_player.clone().unwrap();
        assert_ne!(next_player, player);
        assert!(chosen.apply(UnoCommand { player_id: next_player.clone(), action: UnoAction::Play(card) }).is_err());
        assert!(chosen.apply(UnoCommand { player_id: next_player, action: UnoAction::Draw }).is_ok());
    }
}

#[test]
fn draw_two_and_wild_draw_four_set_penalty() {
    let mut game = started();
    let player = game.current_player.clone().unwrap();
    let card = game.players.iter().find_map(|p| p.hand.iter().copied().find(|card| matches!(card.value, UnoValue::DrawTwo | UnoValue::WildDrawFour)));
    if let Some(card) = card {
        game.players.iter_mut().find(|p| p.id == player).unwrap().hand.push(card);
        let played = game.apply(UnoCommand { player_id: player, action: UnoAction::Play(card) }).unwrap().state;
        assert!(played.draw_pending >= 2);
    }
}
