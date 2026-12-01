use crate::cards::RandomSource;
use crate::state::Status;

#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize, serde::Deserialize)]
pub enum UnoColor {
    Red,
    Yellow,
    Green,
    Blue,
}

impl UnoColor {
    pub fn label(self) -> &'static str {
        match self {
            Self::Red => "red",
            Self::Yellow => "yellow",
            Self::Green => "green",
            Self::Blue => "blue",
        }
    }
    pub fn from_label(value: &str) -> Option<Self> {
        match value {
            "red" => Some(Self::Red),
            "yellow" => Some(Self::Yellow),
            "green" => Some(Self::Green),
            "blue" => Some(Self::Blue),
            _ => None,
        }
    }
    const ALL: [Self; 4] = [Self::Red, Self::Yellow, Self::Green, Self::Blue];
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize, serde::Deserialize)]
pub enum UnoValue {
    Number(u8),
    Skip,
    Reverse,
    DrawTwo,
    Wild,
    WildDrawFour,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct UnoCard {
    pub color: Option<UnoColor>,
    pub value: UnoValue,
}

impl UnoCard {
    pub fn id(self) -> String {
        match (self.color, self.value) {
            (Some(color), UnoValue::Number(number)) => format!("{}:{}", color.label(), number),
            (Some(color), UnoValue::Skip) => format!("{}:skip", color.label()),
            (Some(color), UnoValue::Reverse) => format!("{}:reverse", color.label()),
            (Some(color), UnoValue::DrawTwo) => format!("{}:draw-two", color.label()),
            (None, UnoValue::Wild) => "wild".into(),
            (None, UnoValue::WildDrawFour) => "wild-draw-four".into(),
            _ => String::new(),
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct UnoPlayer {
    pub id: String,
    pub hand: Vec<UnoCard>,
    pub left: bool,
    pub called_uno: bool,
}

#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct UnoState {
    pub status: Status,
    pub players: Vec<UnoPlayer>,
    pub deck: Vec<UnoCard>,
    pub discard: Vec<UnoCard>,
    pub current_color: Option<UnoColor>,
    pub current_player: Option<String>,
    pub direction: i8,
    pub draw_pending: u8,
    #[serde(default)]
    pub choose_color_pending: bool,
    #[serde(default)]
    pub drawn_card: Option<UnoCard>,
    pub winner_id: Option<String>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum UnoAction {
    Play(UnoCard),
    Draw,
    ChooseColor(UnoColor),
    CallUno,
    Pass,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct UnoCommand {
    pub player_id: String,
    pub action: UnoAction,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum UnoRuleError {
    AlreadyPlaying,
    NeedTwoPlayers,
    TooManyPlayers,
    WrongTurn,
    CardNotInHand,
    CardNotPlayable,
    UnoRequired,
    DrawRequired,
    ChooseColorRequired,
    CannotChooseColor,
    CannotPass,
    NothingToDraw,
    UnknownPlayer,
    InactivePlayer,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct UnoTransition {
    pub state: UnoState,
    pub event: String,
}

pub trait UnoRandomSource {
    fn next_usize(&mut self, upper: usize) -> usize;
}

fn deck() -> Vec<UnoCard> {
    let mut cards = Vec::with_capacity(108);
    for color in UnoColor::ALL {
        for number in 0..=9 {
            cards.push(UnoCard { color: Some(color), value: UnoValue::Number(number) });
            if number > 0 {
                cards.push(UnoCard { color: Some(color), value: UnoValue::Number(number) });
            }
        }
        for value in [UnoValue::Skip, UnoValue::Reverse, UnoValue::DrawTwo] {
            cards.push(UnoCard { color: Some(color), value });
            cards.push(UnoCard { color: Some(color), value });
        }
    }
    for _ in 0..4 {
        cards.push(UnoCard { color: None, value: UnoValue::Wild });
        cards.push(UnoCard { color: None, value: UnoValue::WildDrawFour });
    }
    cards
}

impl UnoState {
    pub fn new(ids: Vec<String>) -> Self {
        Self { status: Status::Waiting, players: ids.into_iter().map(|id| UnoPlayer { id, hand: Vec::new(), left: false, called_uno: false }).collect(), deck: Vec::new(), discard: Vec::new(), current_color: None, current_player: None, direction: 1, draw_pending: 0, choose_color_pending: false, drawn_card: None, winner_id: None }
    }
    pub fn start<R: UnoRandomSource>(&mut self, rng: &mut R) -> Result<UnoTransition, UnoRuleError> {
        if self.status == Status::Playing { return Err(UnoRuleError::AlreadyPlaying); }
        if self.players.len() < 2 { return Err(UnoRuleError::NeedTwoPlayers); }
        if self.players.len() > 6 { return Err(UnoRuleError::TooManyPlayers); }
        self.deck = deck();
        for index in (1..self.deck.len()).rev() { self.deck.swap(index, rng.next_usize(index + 1)); }
        self.discard.clear();
        self.winner_id = None;
        self.direction = 1;
        self.draw_pending = 0;
        self.choose_color_pending = false;
        self.drawn_card = None;
        self.current_color = None;
        for player in &mut self.players { player.hand.clear(); player.left = false; player.called_uno = false; }
        for _ in 0..7 { for player in &mut self.players { if let Some(card) = self.deck.pop() { player.hand.push(card); } } }
        self.status = Status::Playing;
        self.current_player = self.players.first().map(|player| player.id.clone());
        Ok(UnoTransition { state: self.clone(), event: "start".into() })
    }
    pub fn apply(&self, command: UnoCommand) -> Result<UnoTransition, UnoRuleError> {
        let mut next = self.clone();
        let index = next.players.iter().position(|player| player.id == command.player_id).ok_or(UnoRuleError::UnknownPlayer)?;
        if next.status != Status::Playing { return Err(UnoRuleError::AlreadyPlaying); }
        if next.players[index].left { return Err(UnoRuleError::InactivePlayer); }
        if next.current_player.as_deref() != Some(command.player_id.as_str()) { return Err(UnoRuleError::WrongTurn); }
        if next.choose_color_pending {
            if !matches!(command.action, UnoAction::ChooseColor(_)) { return Err(UnoRuleError::ChooseColorRequired); }
        } else if next.draw_pending > 0 && !matches!(command.action, UnoAction::Draw) {
            return Err(UnoRuleError::DrawRequired);
        } else if let Some(drawn) = next.drawn_card {
            let allowed = match command.action {
                UnoAction::Play(card) => card.id() == drawn.id(),
                UnoAction::Pass | UnoAction::CallUno => true,
                _ => false,
            };
            if !allowed { return Err(UnoRuleError::CardNotPlayable); }
        }
        match command.action {
            UnoAction::Play(card) => next.play(index, card)?,
            UnoAction::Draw => next.draw(index)?,
            UnoAction::ChooseColor(color) => next.choose_color(index, color)?,
            UnoAction::CallUno => {
                if next.players[index].hand.len() > 2 {
                    return Err(UnoRuleError::CardNotPlayable);
                }
                next.players[index].called_uno = true;
            }
            UnoAction::Pass => next.pass()?,
        }
        Ok(UnoTransition { state: next, event: "action".into() })
    }
    fn playable(&self, card: UnoCard) -> bool {
        if self.discard.is_empty() { return true; }
        let top = self.discard.last().copied();
        card.color.is_none() || card.color == self.current_color || Some(card.value) == top.map(|item| item.value)
    }
    pub fn playable_cards(&self, player_id: &str) -> Vec<UnoCard> {
        if self.status != Status::Playing || self.choose_color_pending || self.draw_pending > 0 { return Vec::new(); }
        if self.current_player.as_deref() != Some(player_id) { return Vec::new(); }
        let Some(player) = self.players.iter().find(|player| player.id == player_id && !player.left) else { return Vec::new(); };
        let has_current_color = self.current_color.is_some() && player.hand.iter().any(|card| card.color == self.current_color);
        let allowed = |card: &UnoCard| {
            if card.value == UnoValue::WildDrawFour && has_current_color { return false; }
            self.playable(*card)
        };
        match self.drawn_card {
            Some(drawn) => player.hand.iter().filter(|card| card.id() == drawn.id() && allowed(card)).copied().collect(),
            None => player.hand.iter().filter(|card| allowed(card)).copied().collect(),
        }
    }
    pub fn can_pass(&self, player_id: &str) -> bool {
        self.status == Status::Playing
            && self.current_player.as_deref() == Some(player_id)
            && !self.choose_color_pending
            && self.draw_pending == 0
            && self.drawn_card.is_some()
    }
    fn pass(&mut self) -> Result<(), UnoRuleError> {
        if self.drawn_card.is_none() { return Err(UnoRuleError::CannotPass); }
        self.drawn_card = None;
        self.advance();
        Ok(())
    }
    fn play(&mut self, index: usize, card: UnoCard) -> Result<(), UnoRuleError> {
        if card.value == UnoValue::WildDrawFour && self.current_color.is_some() && self.players[index].hand.iter().any(|item| item.color == self.current_color) { return Err(UnoRuleError::CardNotPlayable); }
        if !self.playable(card) { return Err(UnoRuleError::CardNotPlayable); }
        let hand_index = self.players[index].hand.iter().position(|item| item.id() == card.id()).ok_or(UnoRuleError::CardNotInHand)?;
        if self.players[index].hand.len() == 2 && !self.players[index].called_uno { return Err(UnoRuleError::UnoRequired); }
        self.players[index].hand.remove(hand_index);
        self.discard.push(card);
        self.current_color = card.color.or(self.current_color);
        self.drawn_card = None;
        self.players[index].called_uno = false;
        if self.players[index].hand.is_empty() { self.winner_id = Some(self.players[index].id.clone()); self.status = Status::Finished; self.current_player = None; return Ok(()); }
        self.draw_pending = match card.value { UnoValue::DrawTwo => 2, UnoValue::WildDrawFour => 4, _ => 0 };
        self.choose_color_pending = matches!(card.value, UnoValue::Wild | UnoValue::WildDrawFour);
        let two_players = self.players.len() == 2;
        if matches!(card.value, UnoValue::Reverse) { self.direction *= -1; }
        if matches!(card.value, UnoValue::Skip) || matches!(card.value, UnoValue::Reverse) && two_players { self.advance(); }
        if !self.choose_color_pending { self.advance(); }
        Ok(())
    }
    fn draw(&mut self, index: usize) -> Result<(), UnoRuleError> {
        let count = self.draw_pending.max(1);
        let penalty = self.draw_pending > 0;
        let mut drawn = None;
        for _ in 0..count {
            if self.deck.is_empty() {
                let top = self.discard.pop().ok_or(UnoRuleError::NothingToDraw)?;
                self.deck.extend(self.discard.drain(..).rev());
                self.discard.push(top);
            }
            let card = self.deck.pop().ok_or(UnoRuleError::NothingToDraw)?;
            self.players[index].hand.push(card);
            drawn = Some(card);
        }
        self.draw_pending = 0;
        if !penalty {
            if let Some(card) = drawn.filter(|card| self.playable(*card)) {
                self.drawn_card = Some(card);
                return Ok(());
            }
        }
        self.advance();
        Ok(())
    }
    fn choose_color(&mut self, index: usize, color: UnoColor) -> Result<(), UnoRuleError> {
        if self.current_player.as_deref() != Some(self.players[index].id.as_str()) || self.discard.last().is_none_or(|card| !matches!(card.value, UnoValue::Wild | UnoValue::WildDrawFour)) { return Err(UnoRuleError::CannotChooseColor); }
        if !self.choose_color_pending { return Err(UnoRuleError::CannotChooseColor); }
        self.current_color = Some(color);
        self.choose_color_pending = false;
        self.advance();
        Ok(())
    }
    fn advance(&mut self) {
        let current = self.current_player.as_ref().and_then(|id| self.players.iter().position(|player| &player.id == id)).unwrap_or(0);
        let next = (current as isize + self.direction as isize).rem_euclid(self.players.len() as isize) as usize;
        self.current_player = Some(self.players[next].id.clone());
    }
}

impl<T: RandomSource> UnoRandomSource for T {
    fn next_usize(&mut self, upper: usize) -> usize { RandomSource::next_usize(self, upper) }
}
