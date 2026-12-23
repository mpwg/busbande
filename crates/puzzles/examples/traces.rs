// SPDX-License-Identifier: AGPL-3.0-or-later

//! Native reference for tests/wasm.test.mjs. Each JSON line records a full
//! round, including the private state (test data only), view and animations.
use puzzles::{Hint, generate, hint};
use rules::{Bus, Dir, Outcome, State};
use serde_json::json;

fn trace(seed: Option<u32>, tier: u8, start: State) {
    let mut state = start.clone();
    let mut steps = vec![];
    while let Hint::Move(id) = hint(&state) {
        let events = state.play(id).unwrap();
        steps.push(json!({ "id": id, "events": events, "state": state, "view": state.view() }));
    }
    assert_eq!(state.outcome(), Outcome::Won, "seed={seed:?}, tier={tier}");
    println!(
        "{}",
        json!({
            "seed": seed, "tier": tier, "tutorial": false, "start": start, "steps": steps
        })
    );
}

fn main() {
    for tier in 0..=8 {
        let seed = u32::from(tier);
        trace(Some(seed), tier, generate(seed, tier).state);
    }

    let buses = vec![
        Bus::new(1, 0, 0, Dir::Left, 2, 3),
        Bus::new(2, 0, 1, Dir::Right, 0, 3),
    ];
    trace(
        None,
        0,
        State::new(2, 2, 1, buses, vec![2, 2, 2, 0, 0, 0], vec![]),
    );
}
