use super::cmd;
use crate::{Action, Card, DeckSize, DurakState, Mode, Rank, RuleError, Status, Suit, TableRow};

fn card(rank: Rank, suit: Suit) -> Card {
    Card::new(rank, suit)
}

fn strict(ids: Vec<&str>) -> DurakState {
    let mut game = DurakState::new(
        ids.into_iter().map(str::to_owned).collect(),
        Mode::Classic,
        DeckSize::ThirtySix,
    );
    game.status = Status::Playing;
    game.trump = Some(Suit::Spades);
    game.attacker_id = Some("a".into());
    game.defender_id = Some("b".into());
    game.turn_id = Some("a".into());
    game.table = vec![TableRow {
        attack: card(Rank::Six, Suit::Hearts),
        defense: None,
    }];
    game
}

fn cheat(ids: Vec<&str>) -> DurakState {
    let mut game = strict(ids);
    game.cheat = true;
    game
}

#[test]
fn a_cheat_table_takes_any_throw_in_rank() {
    let attack = card(Rank::King, Suit::Clubs);
    let mut game = strict(vec!["a", "b"]);
    game.players[0].hand = vec![attack];
    game.players[1].hand = vec![card(Rank::Nine, Suit::Spades); 2];
    assert_eq!(
        game.apply(cmd("a", Action::Attack(attack))),
        Err(RuleError::RankMismatch)
    );
    let mut game = cheat(vec!["a", "b"]);
    game.players[0].hand = vec![attack];
    let next = game.apply(cmd("a", Action::Attack(attack))).unwrap().state;
    assert_eq!(next.table.len(), 2);
}

#[test]
fn a_cheat_table_accepts_a_defense_that_does_not_beat() {
    let defense = card(Rank::Six, Suit::Diamonds);
    let mut game = strict(vec!["a", "b"]);
    game.players[1].hand = vec![defense];
    let attack = card(Rank::Six, Suit::Hearts);
    assert_eq!(
        game.apply(cmd(
            "b",
            Action::Defend {
                card: defense,
                target: Some(attack)
            }
        )),
        Err(RuleError::CannotBeat)
    );
    let mut game = cheat(vec!["a", "b"]);
    game.players[1].hand = vec![defense];
    let next = game
        .apply(cmd(
            "b",
            Action::Defend {
                card: defense,
                target: Some(attack),
            },
        ))
        .unwrap()
        .state;
    assert_eq!(next.table[0].defense, Some(defense));
}

#[test]
fn a_cheat_table_ignores_the_defender_capacity() {
    let attack = card(Rank::Seven, Suit::Hearts);
    let mut game = strict(vec!["a", "b"]);
    game.players[0].hand = vec![attack];
    game.players[1].hand.clear();
    assert_eq!(
        game.apply(cmd("a", Action::Attack(attack))),
        Err(RuleError::InsufficientCapacity)
    );
    let mut game = cheat(vec!["a", "b"]);
    game.players[0].hand = vec![attack];
    game.players[1].hand.clear();
    assert!(game.apply(cmd("a", Action::Attack(attack))).is_ok());
}

#[test]
fn a_cheat_table_transfers_with_any_card() {
    let transfer = card(Rank::King, Suit::Clubs);
    let mut game = strict(vec!["a", "b", "c"]);
    game.mode = Mode::Transfer;
    game.players[1].hand = vec![transfer];
    game.players[2].hand = vec![card(Rank::Nine, Suit::Spades); 3];
    assert_eq!(
        game.apply(cmd("b", Action::Transfer(transfer))),
        Err(RuleError::RankMismatch)
    );
    let mut game = cheat(vec!["a", "b", "c"]);
    game.mode = Mode::Transfer;
    game.players[1].hand = vec![transfer];
    game.players[2].hand = vec![card(Rank::Nine, Suit::Spades); 3];
    let next = game.apply(cmd("b", Action::Transfer(transfer))).unwrap().state;
    assert_eq!(next.defender_id.as_deref(), Some("c"));
    assert_eq!(next.attacker_id.as_deref(), Some("b"));
}

#[test]
fn a_cheat_table_still_keeps_turns_and_table_limits() {
    let mut game = cheat(vec!["a", "b"]);
    game.players[0].hand = vec![card(Rank::Seven, Suit::Hearts)];
    assert_eq!(
        game.apply(cmd("b", Action::Attack(card(Rank::Seven, Suit::Hearts)))),
        Err(RuleError::WrongTurn)
    );
    game.table = vec![
        TableRow {
            attack: card(Rank::Six, Suit::Hearts),
            defense: None,
        };
        6
    ];
    assert_eq!(
        game.apply(cmd("a", Action::Attack(card(Rank::Seven, Suit::Hearts)))),
        Err(RuleError::TableFull)
    );
}