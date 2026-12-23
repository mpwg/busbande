// SPDX-License-Identifier: AGPL-3.0-or-later

//! Reproducible native workload, independent of browser timing.
//! cargo test --release -p puzzles --test series -- --ignored --nocapture
use puzzles::{Hint, generate_for, hint};
use rules::{Outcome, State};
use std::collections::BTreeSet;
use std::time::{Duration, Instant};

/// A deliberately shortsighted player. Prefer a bus matching the head of the
/// queue, otherwise pick the first open exit in reading order.
fn greedy(mut game: State) -> bool {
    while game.outcome() == Outcome::Playing {
        let id = game
            .legal_moves()
            .min_by_key(|&id| Some(game.bus(id).unwrap().color) != game.front())
            .unwrap();
        game.play(id).unwrap();
    }
    game.outcome() == Outcome::Won
}

#[test]
#[ignore = "extended native workload"]
fn series() {
    for profile in 0u8..=9 {
        let tier = profile.saturating_sub(1);
        let mut durations = Vec::new();
        let mut counts = [0; 6];
        let mut fingerprints = BTreeSet::new();
        let mut worst = (Duration::ZERO, 0);
        const N: u32 = 1_000;
        for seed in 0..N {
            let start = Instant::now();
            let level = generate_for(seed, tier, profile == 0);
            let elapsed = start.elapsed();
            worst = worst.max((elapsed, seed));
            durations.push(elapsed);
            let mut state = level.state;
            counts[0] += usize::from(level.fallback);
            counts[1] += usize::from(!fingerprints.insert(level.fingerprint));
            counts[2] += usize::from(greedy(state.clone()));
            counts[3] += usize::from(state.legal_moves().count() == 1);
            counts[4] += usize::from(state.legal_moves().count() == state.buses().len());
            counts[5] += usize::from(state.view().queue.contains(&None));
            let mut trace = Vec::new();
            while state.outcome() == Outcome::Playing {
                let Hint::Move(id) = hint(&state) else {
                    panic!("no safe move, profile {profile}, seed {seed}, trace {trace:?}");
                };
                trace.push(id);
                state.play(id).unwrap();
            }
            assert_eq!(
                state.outcome(),
                Outcome::Won,
                "profile {profile} seed {seed}, trace {trace:?}"
            );
        }
        durations.sort();
        println!(
            "tier={tier} tutorial={} count={N}, fallback={}, repeats={}, greedy wins={}, forced openings={}, no blocker={}, masked={}, p95={:?} worst={:?} at seed={}",
            profile == 0,
            counts[0],
            counts[1],
            counts[2],
            counts[3],
            counts[4],
            counts[5],
            durations[N as usize * 95 / 100 - 1],
            worst.0,
            worst.1
        );
    }
}
