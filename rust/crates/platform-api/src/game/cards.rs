use durak_engine::{Card, Rank, Suit};
use durak_engine::{UnoCard, UnoColor, UnoValue};
use serde_json::{json, Value};

pub(super) fn card(v: &Value) -> Option<Card> {
    let id = v.as_str().or_else(|| v.get("id").and_then(Value::as_str))?;
    let (pos, _) = id.char_indices().last()?;
    let (rank, suit) = id.split_at(pos);
    Some(Card::new(Rank::from_label(rank)?, Suit::from_label(suit)?))
}

pub(super) fn card_label(c: Card) -> String {
    format!("{}{}", c.rank.label(), c.suit.label())
}

pub(super) fn card_json(c: Card) -> Value {
    json!({"id":card_label(c),"rank":c.rank.label(),"suit":c.suit.label()})
}

pub(super) fn uno_card(v: &Value) -> Option<UnoCard> {
    let id = v.as_str().or_else(|| v.get("id").and_then(Value::as_str))?;
    let mut parts = id.split(':');
    let first = parts.next()?;
    let value = parts.next();
    match (first, value) {
        ("wild", None) => Some(UnoCard { color: None, value: UnoValue::Wild }),
        ("wild-draw-four", None) => Some(UnoCard { color: None, value: UnoValue::WildDrawFour }),
        (color, Some(value)) => {
            let color = UnoColor::from_label(color)?;
            let value = match value {
                "skip" => UnoValue::Skip,
                "reverse" => UnoValue::Reverse,
                "draw-two" => UnoValue::DrawTwo,
                number => UnoValue::Number(number.parse().ok()?),
            };
            Some(UnoCard { color: Some(color), value })
        }
        _ => None,
    }
}

pub(super) fn uno_card_json(card: UnoCard) -> Value {
    json!({"id":card.id(),"color":card.color.map(UnoColor::label),"value":match card.value { UnoValue::Number(value) => value.to_string(), UnoValue::Skip => "skip".into(), UnoValue::Reverse => "reverse".into(), UnoValue::DrawTwo => "draw-two".into(), UnoValue::Wild => "wild".into(), UnoValue::WildDrawFour => "wild-draw-four".into() }})
}

pub(super) fn uno_color_label(color: UnoColor) -> &'static str {
    match color {
        UnoColor::Red => "красный",
        UnoColor::Yellow => "жёлтый",
        UnoColor::Green => "зелёный",
        UnoColor::Blue => "синий",
    }
}

pub(super) fn uno_card_label(card: UnoCard) -> String {
    let value = match card.value {
        UnoValue::Number(number) => number.to_string(),
        UnoValue::Skip => "стоп".into(),
        UnoValue::Reverse => "наоборот".into(),
        UnoValue::DrawTwo => "+2".into(),
        UnoValue::Wild => "смена цвета".into(),
        UnoValue::WildDrawFour => "+4".into(),
    };
    match card.color {
        Some(color) => format!("{} {value}", uno_color_label(color)),
        None => value,
    }
}
