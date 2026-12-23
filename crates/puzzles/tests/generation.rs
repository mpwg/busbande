// SPDX-License-Identifier: AGPL-3.0-or-later

use puzzles::{Generated, Hint, fallback, fingerprint, generate, generate_for, hint, prove};
use rules::{Outcome, State};
use std::collections::BTreeSet;

fn verify(mut game: State, seed: u32) {
    let mut trace = Vec::new();
    let start = game.view();
    while game.outcome() == Outcome::Playing {
        assert!(game.validate(), "seed {seed}, trace {trace:?}");
        let Hint::Move(id) = hint(&game) else {
            panic!("No safe move in {start:?}, seed {seed}, trace {trace:?}");
        };
        trace.push(id);
        game.play(id).unwrap();
    }
    assert_eq!(game.outcome(), Outcome::Won, "seed {seed}, trace {trace:?}");
    assert!(game.validate());
    assert!(game.buses().is_empty() && game.parked().is_empty());
}

fn mechanics(game: &State) -> [bool; 6] {
    let buses = game.buses();
    [
        buses.iter().any(|b| b.capacity == 6),
        buses.iter().any(|b| b.gate.is_some()),
        buses.iter().any(|b| b.pair.is_some()),
        game.view().queue.contains(&None),
        buses.iter().any(|b| b.key.is_some()),
        buses.iter().any(|b| b.light.is_some()),
    ]
}

#[test]
fn more_than_a_hundred_consecutive_puzzles_can_be_played_to_completion() {
    let mut fingerprints = BTreeSet::new();
    for seed in 0..135 {
        let tier = (seed % 9) as u8;
        let level = generate(seed, tier);
        let view = level.state.view();
        assert!(
            !level.fallback,
            "unexpected fallback for seed={seed}, tier={tier}"
        );
        assert!(view.width <= 7 && view.height <= 7 && view.slots >= 2 && view.slots <= 3);
        assert!(fingerprints.insert(level.fingerprint));
        assert_eq!(fingerprint(&level.state), level.fingerprint);
        let features = mechanics(&level.state);
        if tier < 7 {
            assert!(features[tier as usize..].iter().all(|f| !f));
            if tier > 0 {
                assert!(features[tier as usize - 1]);
            }
        }
        let restored: Generated =
            serde_json::from_str(&serde_json::to_string(&level).unwrap()).unwrap();
        assert_eq!(level, restored);
        verify(level.state, seed);
    }
}

#[test]
fn introductions_isolate_exactly_one_new_rule() {
    for tier in 0..=6 {
        for seed in [0, 1, 2, 60, u32::MAX] {
            let game = generate_for(seed, tier, true);
            assert!(!game.fallback);
            assert_eq!(
                mechanics(&game.state),
                std::array::from_fn(|i| i + 1 == tier as usize)
            );
            assert!((7..=8).contains(&game.state.buses().len()));
            let directions: BTreeSet<_> = game.state.buses().iter().map(|b| b.dir as u8).collect();
            assert_eq!(directions.len(), 4);
            assert!(game.state.legal_moves().count() >= 2);
            assert!(
                game.state
                    .buses()
                    .iter()
                    .any(|b| game.state.block(b.id).is_some())
            );
            assert!(
                game.state
                    .legal_moves()
                    .any(|id| Some(game.state.bus(id).unwrap().color) == game.state.front())
            );
            verify(game.state, seed);
        }
    }
}

#[test]
fn repeated_requests_match_across_process_hash_seeds_and_palette_swaps() {
    for tier in [0, 4, 8] {
        let game = generate(0xcafe, tier);
        assert_eq!(game, generate(0xcafe, tier));
        let mut view = game.state.view();
        for b in &mut view.buses {
            b.color = (b.color + 4) % 6;
        }
        for c in view.queue.iter_mut().flatten() {
            *c = (*c + 4) % 6;
        }
        let recolored = view
            .with_hidden_order(&view.hidden_colors().unwrap())
            .unwrap();
        assert_eq!(game.fingerprint, fingerprint(&recolored));
    }
}

#[test]
fn no_check_can_expire_into_a_positive_result() {
    let mut seen = BTreeSet::new();
    for seed in 0..20 {
        let level = fallback(seed);
        assert!(level.fallback);
        assert!(seen.insert(level.fingerprint));
        assert_eq!(prove(&level.state, 0), Hint::Unknown);
        verify(level.state, seed);
    }
}
