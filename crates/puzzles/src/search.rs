// SPDX-License-Identifier: AGPL-3.0-or-later

use std::collections::HashMap;

use rules::{Outcome, State, View};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub enum Hint {
    Move(u8),
    Restart,
    Unknown,
}

/// A possible first move of a winning strategy based only on what is visible.
/// No move is suggested for an already won round.
pub fn hint(state: &State) -> Hint {
    prove(state, 40_000)
}

/// Work is counted in simulated exits across all worlds. The result is
/// independent of processor speed and of the real order behind question marks.
pub fn prove(state: &State, budget: u32) -> Hint {
    if !state.validate() {
        return Hint::Unknown;
    }
    Search::new(budget).check(state)
}

/// A mask conceals individual people. Knowing seat totals lets players infer
/// the remaining *multiset* of colors, never the order. Enumerate each unique
/// ordering once in canonical order, including for hints on a replay.
fn next_order(values: &mut [u8]) -> bool {
    let Some(i) = values.windows(2).rposition(|pair| pair[0] < pair[1]) else {
        return false;
    };
    let j = values.iter().rposition(|v| *v > values[i]).unwrap();
    values.swap(i, j);
    values[i + 1..].reverse();
    true
}

#[derive(Debug)]
struct Unproven;

pub(crate) struct Search {
    remaining: u32,
    answers: HashMap<View, Hint>,
}

impl Search {
    pub(crate) fn new(remaining: u32) -> Self {
        Self {
            remaining,
            answers: HashMap::new(),
        }
    }

    pub(crate) fn check(&mut self, state: &State) -> Hint {
        self.solve(state.view()).unwrap_or(Hint::Unknown)
    }

    pub(crate) fn spent(&self, budget: u32) -> u32 {
        budget - self.remaining
    }

    /// The public state is a complete key. Nothing selects among unseen
    /// suffixes except seat totals. Any permutation of such a suffix gives
    /// exactly the same history right up to the next reveal.
    fn solve(&mut self, view: View) -> Result<Hint, Unproven> {
        if let Some(result) = self.answers.get(&view) {
            return Ok(*result);
        }
        match view.outcome {
            Outcome::Lost => return Ok(Hint::Restart),
            Outcome::Won => return Ok(Hint::Unknown),
            Outcome::Playing => (),
        }
        let world = self.canonical_world(&view)?;
        let mut moves: Vec<_> = world.legal_moves().collect();
        // Prefer useful moves, but still try a blocker before rejecting.
        moves.sort_by_key(|&id| {
            let bus = world.bus(id).unwrap();
            let matches = Some(bus.color) == world.front()
                || bus.pair.and_then(|p| world.bus(p)).map(|b| b.color) == world.front();
            (!matches, id)
        });
        let mut result = Hint::Restart;
        for id in moves {
            if self.safe_after(&view, &world, id)? {
                result = Hint::Move(id);
                break;
            }
        }
        self.answers.insert(view, result);
        Ok(result)
    }

    fn canonical_world(&self, view: &View) -> Result<State, Unproven> {
        if self.remaining == 0 {
            return Err(Unproven);
        }
        let colors = view.hidden_colors().ok_or(Unproven)?;
        view.with_hidden_order(&colors).ok_or(Unproven)
    }

    /// An action is safe only when *every* possible observation after it has
    /// a winning continuation. Memoization reuses a proof for indistinguishable
    /// observations, so the chosen continuation cannot consult a hidden color.
    fn safe_after(&mut self, view: &View, canonical: &State, id: u8) -> Result<bool, Unproven> {
        let mut order = view.hidden_colors().ok_or(Unproven)?;
        let mut world = canonical.clone();
        loop {
            self.remaining = self.remaining.checked_sub(1).ok_or(Unproven)?;
            world.play(id).map_err(|_| Unproven)?;
            let next = world.view();
            if next.outcome != Outcome::Won && !matches!(self.solve(next)?, Hint::Move(_)) {
                return Ok(false);
            }
            if !next_order(&mut order) {
                return Ok(true);
            }
            world = view.with_hidden_order(&order).ok_or(Unproven)?;
        }
    }

    /// Count *proven* options for difficulty estimation. An unfinished
    /// measurement must not be interpreted as a lack of alternative moves.
    pub(crate) fn choices(&mut self, state: &State) -> Option<(usize, usize)> {
        let view = state.view();
        let canonical = self.canonical_world(&view).ok()?;
        let (mut legal, mut safe) = (0, 0);
        for id in canonical.legal_moves() {
            legal += 1;
            safe += usize::from(self.safe_after(&view, &canonical, id).ok()?);
        }
        Some((legal, safe))
    }
}
