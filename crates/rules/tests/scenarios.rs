// SPDX-License-Identifier: AGPL-3.0-or-later

use rules::{Block, Bus, Dir::*, Event, Outcome, State};
use serde_json::json;

fn lane(id: u8, color: u8) -> Bus {
    Bus::new(id, 0, id, Left, color, 3)
}

fn paired() -> [Bus; 2] {
    let mut a = lane(1, 0);
    let mut b = lane(2, 1);
    a.pair = Some(2);
    b.pair = Some(1);
    [a, b]
}

#[test]
fn same_initial_state_can_lose_or_win() {
    let mut game = State::new(
        4,
        4,
        1,
        vec![lane(1, 0), lane(2, 1)],
        vec![1, 1, 1, 0, 0, 0],
        vec![],
    );
    let mut other = game.clone();
    other.play(1).unwrap();
    assert_eq!(other.outcome(), Outcome::Lost);
    assert_eq!(other.block(2), Some(Block::Slots { needed: 1 }));
    game.play(2).unwrap();
    assert!(game.parked().is_empty());
    assert_eq!(game.outcome(), Outcome::Playing);
    game.play(1).unwrap();
    assert_eq!(game.outcome(), Outcome::Won);
    assert_eq!(game.play(1), Err(Block::Finished));
}

#[test]
fn earliest_arrival_has_priority_even_if_a_lower_slot_is_reused() {
    let mut game = State::new(
        4,
        5,
        3,
        vec![lane(0, 0), lane(1, 1), lane(2, 2), lane(3, 1), lane(4, 3)],
        vec![2, 0, 0, 0, 2, 2, 3, 1, 1, 1, 1, 1, 1, 3, 3],
        vec![],
    );
    game.play(0).unwrap();
    game.play(1).unwrap();
    // Nobody may skip the first person waiting for color 2.
    assert!(game.parked().iter().all(|b| b.filled == 0));
    game.play(2).unwrap();
    game.play(3).unwrap();
    assert_eq!(
        game.parked()
            .iter()
            .map(|b| (b.id, b.slot))
            .collect::<Vec<_>>(),
        [(1, 1), (3, 0)]
    );
    let events = game.play(4).unwrap();
    let departures: Vec<_> = events
        .iter()
        .filter_map(|e| match e {
            Event::Depart { id, .. } => Some(*id),
            _ => None,
        })
        .collect();
    assert_eq!(departures, [1, 3, 4]);
    assert_eq!(game.outcome(), Outcome::Won);
}

#[test]
fn long_bus_occupies_three_cells_and_nearest_obstacle_wins() {
    let b = Bus::new(0, 0, 2, Right, 0, 3);
    let far = Bus::new(1, 6, 1, Up, 1, 3);
    let near = Bus::new(2, 3, 0, Up, 2, 6);
    let queue = vec![2, 2, 2, 2, 2, 2, 1, 1, 1, 0, 0, 0];
    let mut game = State::new(7, 3, 2, vec![b, far, near], queue, vec![]);
    assert!(game.validate());
    assert_eq!(game.play(0), Err(Block::Busy { id: 2 }));
    assert_eq!(game.play(2).unwrap().len(), 8);
    assert_eq!(game.play(0), Err(Block::Busy { id: 1 }));
    game.play(1).unwrap();
    game.play(0).unwrap();
    assert_eq!(game.outcome(), Outcome::Won);
}

#[test]
fn pair_is_atomic_and_deterministic_from_either_tap() {
    let mut buses = paired();
    buses[1].light = Some(false);
    let queue = vec![0, 0, 0, 1, 1, 1];
    let mut one = State::new(4, 3, 1, buses.to_vec(), queue.clone(), vec![]);
    let snapshot = one.clone();
    assert_eq!(one.play(2), Err(Block::Slots { needed: 2 }));
    assert_eq!(one, snapshot);
    let mut game = State::new(4, 3, 2, buses.to_vec(), queue, vec![]);
    let mut other = game.clone();
    assert_eq!(game.legal_moves().collect::<Vec<_>>(), [1]);
    let log = game.play(2).unwrap();
    assert_eq!(other.play(1).unwrap(), log);
    assert_eq!(game, other);
    assert_eq!(
        &log[..2],
        &[
            Event::Exit { id: 1, slot: 0 },
            Event::Exit { id: 2, slot: 1 }
        ]
    );
    assert_eq!(log.last(), Some(&Event::Phase { phase: true }));
    assert_eq!(game.outcome(), Outcome::Won);
}

#[test]
fn pairs_cannot_cross_or_unlock_each_other() {
    let [mut a, mut b] = paired();
    a.dir = Right;
    b.x = 3;
    b.dir = Up;
    let mut game = State::new(4, 4, 2, vec![a, b], vec![1, 0, 0, 1, 0, 1], vec![]);
    assert_eq!(game.play(2), Err(Block::Crossing));
    b.key = Some(1);
    let mut game = State::new(4, 4, 2, vec![a, b], vec![1, 0, 0, 1, 0, 1], vec![]);
    assert_eq!(game.play(1), Err(Block::Key { id: 1 }));
}

#[test]
fn locks_are_released_by_exit_even_when_bus_is_not_full() {
    let mut b = lane(2, 1);
    b.gate = Some(1);
    let mut c = lane(3, 2);
    c.key = Some(2);
    let mut game = State::new(
        5,
        4,
        2,
        vec![lane(1, 0), b, c],
        vec![1, 0, 0, 0, 2, 1, 2, 2, 1],
        vec![],
    );
    assert_eq!(game.play(2), Err(Block::Gate { id: 1 }));
    assert_eq!(game.play(3), Err(Block::Key { id: 2 }));
    assert!(game.play(1).unwrap().contains(&Event::Unlock { id: 2 }));
    assert!(game.play(2).unwrap().contains(&Event::Unlock { id: 3 }));
    assert_eq!(game.outcome(), Outcome::Playing);
    game.play(3).unwrap();
    assert_eq!(game.outcome(), Outcome::Won);
}

#[test]
fn a_failed_tap_never_changes_the_signal_or_hidden_queue() {
    let mut b = lane(2, 1);
    b.light = Some(true);
    let mut game = State::new(
        5,
        4,
        2,
        vec![lane(1, 0), b],
        vec![0, 0, 0, 1, 1, 1],
        vec![0, 2, 3, 5],
    );
    let snapshot = game.clone();
    assert_eq!(game.play(2), Err(Block::Light { id: 2 }));
    assert_eq!(game.play(99), Err(Block::Missing));
    assert_eq!(game, snapshot);
    let view = game.view();
    assert_eq!(
        serde_json::to_value(&view).unwrap()["queue"],
        json!([0, 0, null, null, 1, null])
    );
    assert_eq!(view.hidden_colors().unwrap(), [0, 1, 1]);
    assert_eq!(view.with_hidden_order(&[0, 1, 1]), Some(game.clone()));
    assert_eq!(view.with_hidden_order(&[1, 1, 1]), None);
    assert_eq!(view.with_hidden_order(&[1, 0, 1]).unwrap().view(), view);
    let events = game.play(1).unwrap();
    assert!(game.phase());
    assert_eq!(events[6], Event::Reveal { color: 1 });
    assert_eq!(game.view().queue, [Some(1), Some(1), None]);
    assert_eq!(
        serde_json::from_str::<State>(&serde_json::to_string(&game).unwrap()).unwrap(),
        game
    );
    assert!(game.validate());
    game.play(2).unwrap();
    assert_eq!(game.outcome(), Outcome::Won);
}

#[test]
fn signal_can_cause_real_deadlock_even_with_rooms_to_spare() {
    let mut b = lane(2, 1);
    b.light = Some(false);
    let mut game = State::new(5, 4, 2, vec![lane(1, 0), b], vec![0, 0, 0, 1, 1, 1], vec![]);
    game.play(1).unwrap();
    assert_eq!(game.outcome(), Outcome::Lost);
    assert_eq!(game.block(2), Some(Block::Light { id: 2 }));
}

#[test]
fn malformed_saves_are_rejected() {
    let valid = State::new(
        4,
        4,
        2,
        vec![lane(1, 0), lane(2, 1)],
        vec![0, 0, 0, 1, 1, 1],
        vec![1],
    );
    assert!(valid.validate());
    for (field, value) in [
        ("width", json!(1)),
        ("slots", json!(0)),
        ("hidden", json!([6])),
        ("hidden", json!([4, 3])),
        ("queue", json!([0, 0, 0, 1, 1, 0])),
    ] {
        let mut save = serde_json::to_value(&valid).unwrap();
        save[field] = value;
        assert!(!serde_json::from_value::<State>(save).unwrap().validate());
    }
    for (field, value) in [
        ("x", json!(255)),
        ("color", json!(7)),
        ("pair", json!(2)),
        ("gate", json!(3)),
        ("capacity", json!(255)),
        ("y", json!(2)),
        ("id", json!(2)),
    ] {
        let mut save = serde_json::to_value(&valid).unwrap();
        save["buses"][0][field] = value;
        assert!(!serde_json::from_value::<State>(save).unwrap().validate());
    }
}

#[test]
fn malformed_pair_references_are_rejected_before_reserving_slots() {
    for partner in [1, 2, 99] {
        let mut first = lane(1, 0);
        first.pair = Some(partner);
        let mut game = State::new(
            4,
            4,
            2,
            vec![first, lane(2, 1)],
            vec![0, 0, 0, 1, 1, 1],
            vec![],
        );
        assert!(!game.validate());
        let snapshot = game.clone();
        assert_eq!(game.play(1), Err(Block::Missing));
        assert_eq!(game, snapshot);
    }
}
