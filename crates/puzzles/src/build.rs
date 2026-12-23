// SPDX-License-Identifier: AGPL-3.0-or-later

use crate::{Hint, prove, search::Search};
use rules::{Bus, COLORS, Dir, Outcome, State};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct Generated {
    pub state: State,
    pub fallback: bool,
    pub fingerprint: u32,
}

impl Generated {
    fn new(state: State, fallback: bool) -> Self {
        Self {
            fingerprint: fingerprint(&state),
            state,
            fallback,
        }
    }
}

/// A reproducible stream for both Wasm32 and desktop. No clock, platform
/// entropy, or word-size-dependent arithmetic participates in generation.
struct Random(u32);

impl Random {
    fn next(&mut self) -> u32 {
        self.0 = self.0.wrapping_add(0x9e37_79b9);
        let mut n = self.0;
        n = (n ^ (n >> 16)).wrapping_mul(0x21f0_aaad);
        n = (n ^ (n >> 15)).wrapping_mul(0x735a_2d97);
        n ^ (n >> 15)
    }

    fn index(&mut self, n: usize) -> usize {
        (self.next() as usize) % n
    }

    fn shuffle<T>(&mut self, items: &mut [T]) {
        for i in (1..items.len()).rev() {
            items.swap(i, self.index(i + 1));
        }
    }
}

#[derive(Clone, Copy, Default)]
struct Features {
    large: bool,
    gate: bool,
    pair: bool,
    hidden: bool,
    key: bool,
    signal: bool,
}

impl Features {
    fn choose(rng: &mut Random, tier: u8, tutorial: bool) -> Self {
        // An introduction always isolates the rule being taught. Later
        // rounds can combine that rule with previously learned mechanics.
        let mut included = [false; 6];
        if tier > 0 && tier <= 6 {
            included[tier as usize - 1] = true;
        }
        let mut extras: Vec<_> = (0..tier.saturating_sub(1).min(6) as usize).collect();
        rng.shuffle(&mut extras);
        let count = match tier {
            0 | 1 => 0,
            2..=6 if tutorial => 0,
            2..=6 => 1 + rng.index(extras.len().min(2)),
            7 => 3 + rng.index(2),
            _ => 4 + rng.index(3),
        };
        for &i in extras.iter().take(count) {
            included[i] = true;
        }
        let [large, gate, pair, hidden, key, signal] = included;
        Self {
            large,
            gate,
            pair,
            hidden,
            key,
            signal,
        }
    }
}

#[derive(Clone, Copy)]
struct Spec {
    tier: u8,
    tutorial: bool,
    features: Features,
    width: u8,
    height: u8,
    slots: u8,
    count: usize,
}

impl Spec {
    fn new(rng: &mut Random, tier: u8, tutorial: bool, features: Features) -> Self {
        let (width, height, count) = if tutorial || tier == 0 {
            (6, 5 + rng.index(2) as u8, 7 + rng.index(2))
        } else {
            match tier {
                1..=2 => (6, 6, 8 + rng.index(2)),
                3..=4 => (7, 6, 9 + rng.index(2)),
                5..=6 => (7, 7, 10 + rng.index(3)),
                7 => (7, 7, 12 + rng.index(2)),
                _ => (7, 7, 13 + rng.index(2)),
            }
        };
        let slots = if features.pair && (tutorial || rng.index(5) == 0) {
            3
        } else {
            2
        };
        Self {
            tier,
            tutorial,
            features,
            width,
            height,
            count,
            slots,
        }
    }
}

pub fn generate(seed: u32, tier: u8) -> Generated {
    generate_for(seed, tier, false)
}

pub fn generate_for(seed: u32, tier: u8, tutorial: bool) -> Generated {
    let mut rng = Random(seed);
    let tier = tier.min(8);
    let features = Features::choose(&mut rng, tier, tutorial);
    choose(seed, &mut rng, tier, tutorial, features, 32_000)
}

fn choose(
    seed: u32,
    rng: &mut Random,
    tier: u8,
    tutorial: bool,
    features: Features,
    mut budget: u32,
) -> Generated {
    let mut best = None;
    let mut accepted = 0;
    for _ in 0..24 {
        if budget == 0 {
            break;
        }
        let spec = Spec::new(rng, tier, tutorial, features);
        let Some((state, solution)) = construct(rng, spec) else {
            continue;
        };
        if !state.validate() {
            continue;
        }
        let Some(score) = assess(&state, &solution, spec, &mut budget) else {
            continue;
        };
        if best.as_ref().is_none_or(|(previous, _)| score > *previous) {
            best = Some((score, state));
        }
        // Compare a few genuine candidates without spending the entire
        // budget improving a level that's already safe and playable.
        accepted += 1;
        if accepted >= 3 {
            break;
        }
    }
    best.map(|(_, state)| Generated::new(state, false))
        .unwrap_or_else(|| fallback(seed))
}

/// Build in reverse departure order. A new bus can obstruct a later bus,
/// but must be able to leave when those later buses are the only ones left.
fn construct(rng: &mut Random, spec: Spec) -> Option<(State, Vec<u8>)> {
    let Spec {
        count,
        width,
        height,
        features,
        ..
    } = spec;
    let mut palette = [0, 1, 2, 3, 4, 5];
    rng.shuffle(&mut palette);
    let colors = if spec.tutorial || spec.tier == 0 {
        4
    } else if spec.tier < 5 {
        5
    } else {
        6
    };
    let mut paint: Vec<_> = (0..count).map(|i| palette[i % colors]).collect();
    rng.shuffle(&mut paint);
    let mut capacities = vec![3; count];
    if features.large {
        let n = if spec.tutorial {
            1
        } else {
            2 + rng.index(count / 4)
        };
        capacities[..n].fill(6);
        rng.shuffle(&mut capacities);
    }
    let pair = features.pair.then(|| 1 + rng.index(count - 3));
    let mut buses: Vec<_> = paint
        .iter()
        .enumerate()
        .map(|(i, &color)| Bus::new(0, 0, 0, Dir::Up, color, capacities[i]))
        .collect();
    for i in (0..count).rev() {
        let after = &buses[i + 1..];
        let partner = pair == Some(i);
        let mut best = None;
        for dir in [Dir::Up, Dir::Right, Dir::Down, Dir::Left] {
            let mut candidate = Bus { dir, ..buses[i] };
            let (w, h) = candidate.size();
            let missing = after.iter().all(|other| other.dir != dir);
            for y in 0..=height - h {
                for x in 0..=width - w {
                    candidate.x = x;
                    candidate.y = y;
                    if after.iter().any(|b| b.overlaps(&candidate))
                        || candidate.obstacle(width, height, after).is_some()
                        || (partner
                            && (candidate.crosses(&after[0], width, height)
                                || after[0].obstacle(width, height, &[candidate]).is_some()))
                    {
                        continue;
                    }
                    // Encourage bends and dependencies without creating
                    // a forest of buses all pointing straight at the edge.
                    let blocks = after
                        .iter()
                        .filter(|b| b.obstacle(width, height, &[candidate]).is_some())
                        .count();
                    let score = i32::from(missing) * 55
                        + blocks.min(2) as i32 * (if spec.tutorial { 9 } else { 26 })
                        + rng.index(100) as i32;
                    if best.is_none_or(|(old, _)| score > old) {
                        best = Some((score, candidate));
                    }
                }
            }
        }
        buses[i] = best?.1;
    }
    // Assign visible IDs by geometry, never by the hidden construction path.
    let mut positions: Vec<_> = (0..count).collect();
    positions.sort_by_key(|&i| (buses[i].y, buses[i].x));
    for (number, i) in positions.into_iter().enumerate() {
        buses[i].id = number as u8 + 1;
    }
    if let Some(i) = pair {
        buses[i].pair = Some(buses[i + 1].id);
        buses[i + 1].pair = Some(buses[i].id);
    }
    add_locks(rng, &mut buses, spec, pair)?;
    let (queue, hidden) = passengers(rng, &buses, pair, spec)?;
    let solution = buses
        .iter()
        .enumerate()
        .filter(|(i, _)| *i != pair.map_or(count, |p| p + 1))
        .map(|(_, b)| b.id)
        .collect();
    buses.sort_by_key(|b| b.id);
    Some((
        State::new(width, height, spec.slots, buses, queue, hidden),
        solution,
    ))
}

/// Locks refer to earlier exits. A coupled move counts as exactly one turn.
/// Avoid stacking badges on the same roof, especially on small displays.
fn add_locks(rng: &mut Random, buses: &mut [Bus], spec: Spec, pair: Option<usize>) -> Option<()> {
    let features = spec.features;
    let mut available: Vec<_> = (0..buses.len())
        .filter(|&i| buses[i].pair.is_none())
        .collect();
    rng.shuffle(&mut available);
    for (use_lock, is_key) in [(features.gate, false), (features.key, true)] {
        if !use_lock {
            continue;
        }
        // Prefer a target whose physical lane would be free without the
        // barrier. Otherwise the player might never notice the new rule.
        let (source, target) = available
            .iter()
            .flat_map(|&target| {
                available
                    .iter()
                    .copied()
                    .filter(move |&i| i < target)
                    .map(move |i| (i, target))
            })
            .max_by_key(|&(_, target)| {
                let b = buses[target];
                b.obstacle(spec.width, spec.height, buses).is_none()
            })?;
        available.retain(|&i| i != source && i != target);
        let source = buses[source].id;
        let target = &mut buses[target];
        if is_key {
            target.key = Some(source);
        } else {
            target.gate = Some(source);
        }
    }
    if features.signal {
        let phase = |i: usize| (i - usize::from(pair.is_some_and(|p| i > p))) % 2 == 1;
        let red = available.iter().position(|&i| phase(i))?;
        buses[available.remove(red)].light = Some(true);
        if let Some(&green) = available.iter().find(|&&i| !phase(i)) {
            buses[green].light = Some(false);
        }
    }
    Some(())
}

/// Each batch fits at the stop in its entirety. Weave two colors so that
/// partial loads matter. A mask swap never changes the capacities of a batch.
fn passengers(
    rng: &mut Random,
    buses: &[Bus],
    pair: Option<usize>,
    spec: Spec,
) -> Option<(Vec<u8>, Vec<usize>)> {
    let mut queue = vec![];
    let mut possible_masks = vec![];
    let mut i = 0;
    while i < buses.len() {
        let a = buses[i];
        let must_pair = pair == Some(i);
        let may_pair = i + 1 < buses.len()
            && pair != Some(i + 1)
            && (i > 0 || (!spec.tutorial && spec.tier >= 2));
        if !must_pair && (!may_pair || rng.index(5) == 0) {
            queue.extend(std::iter::repeat_n(a.color, a.capacity as usize));
            i += 1;
            continue;
        }
        let b = buses[i + 1];
        let start = queue.len();
        let mut batch = Vec::new();
        batch.extend(std::iter::repeat_n(a.color, a.capacity as usize));
        batch.extend(std::iter::repeat_n(b.color, b.capacity as usize));
        // Vary stretches of consecutive passengers as well as color changes.
        if rng.index(2) == 0 {
            rng.shuffle(&mut batch);
        } else {
            let cut = 1 + rng.index(usize::from(a.capacity) - 1);
            batch[cut..].rotate_left(usize::from(a.capacity) - cut);
        }
        queue.extend(batch);
        if a.color != b.color {
            let indices = |c: u8| {
                (start.max(1)..queue.len())
                    .filter(|&j| queue[j] == c)
                    .collect::<Vec<_>>()
            };
            let ca = indices(a.color);
            let cb = indices(b.color);
            possible_masks.push(vec![ca[rng.index(ca.len())], cb[rng.index(cb.len())]]);
        }
        i += 2;
    }
    let hidden = if spec.features.hidden {
        if possible_masks.is_empty() {
            return None;
        }
        possible_masks.swap_remove(rng.index(possible_masks.len()))
    } else {
        vec![]
    };
    Some((queue, hidden))
}

/// Replay the construction, then independently search for a strategy with no
/// private information. Compare challenge using actual safe choices, queue
/// pressure, and initial blockers. Difficulty never depends on level number.
fn assess(state: &State, solution: &[u8], spec: Spec, budget: &mut u32) -> Option<i32> {
    let mut replay = state.clone();
    let mut peak = 0;
    let mut masks = 0;
    for b in state.buses() {
        masks |= 1u8 << (b.dir as u8);
    }
    if masks.count_ones() < 3 || (spec.tutorial && masks.count_ones() < 4) {
        return None;
    }
    let mut decisions = 0;
    let mut lookahead = 0;
    for &id in solution {
        if replay.legal_moves().nth(1).is_some() {
            decisions += 1;
            // If no matching bus can leave now, several available exits
            // compete for a free slot. Reward these planning opportunities
            // at higher skills and make them rarer during introductions.
            if !replay.legal_moves().any(|id| {
                let b = replay.bus(id).unwrap();
                Some(b.color) == replay.front()
                    || b.pair.and_then(|p| replay.bus(p)).map(|p| p.color) == replay.front()
            }) {
                lookahead += 1;
            }
        }
        replay.play(id).ok()?;
        peak = peak.max(replay.parked().len());
    }
    let legal = state.legal_moves().count();
    let blocked = solution.len() - legal;
    if replay.outcome() != Outcome::Won || decisions == 0 || blocked == 0 {
        return None;
    }
    if spec.tutorial && legal < 2 {
        return None;
    }
    let limit = (*budget).min(4_000);
    let mut search = Search::new(limit);
    let proof = search.check(state);
    if !matches!(proof, Hint::Move(_)) {
        *budget -= search.spent(limit);
        return None;
    }
    let options = search.choices(state);
    *budget -= search.spent(limit);
    let visual = 10 * masks.count_ones() as i32;
    let freedom = options.map_or(0, |(_, safe)| safe as i32);
    let forks = options.map_or(0, |(total, safe)| (total - safe) as i32);
    let score = if spec.tutorial {
        visual + 4 * freedom + blocked.min(3) as i32 - 3 * forks - 5 * lookahead
    } else {
        let target = i32::from(spec.tier) / 2;
        visual + 2 * blocked as i32 + 3 * forks + decisions + 2 * peak as i32
            - 7 * (lookahead - target).abs()
    };
    Some(score)
}

/// A freshly randomized arrangement of straight, outward-facing lanes. Each
/// group fills its chosen bus exactly, so the stop is clear before each move.
pub fn fallback(seed: u32) -> Generated {
    let mut rng = Random(seed);
    let mut lanes = [0, 1, 2, 3, 4, 5];
    rng.shuffle(&mut lanes);
    let mut palette = [0, 1, 2, 3, 4, 5];
    rng.shuffle(&mut palette);
    let mut buses = vec![];
    let mut queue = vec![];
    for (i, &x) in lanes.iter().enumerate() {
        let dir = if rng.index(2) == 0 {
            Dir::Up
        } else {
            Dir::Down
        };
        let color = palette[i];
        buses.push(Bus::new(i as u8 + 1, x, rng.index(4) as u8, dir, color, 3));
        queue.extend([color; 3]);
    }
    buses.sort_by_key(|b| (b.y, b.x));
    for (i, bus) in buses.iter_mut().enumerate() {
        bus.id = i as u8 + 1;
    }
    let state = State::new(6, 5, 2, buses, queue, vec![]);
    let mut confirmed = state.clone();
    while let Some(color) = confirmed.front() {
        let id = confirmed
            .buses()
            .iter()
            .find(|b| b.color == color)
            .unwrap()
            .id;
        confirmed.play(id).expect("independent lanes");
    }
    assert_eq!(confirmed.outcome(), Outcome::Won);
    assert!(matches!(prove(&state, 128), Hint::Move(_)));
    Generated::new(state, true)
}

/// A color rename cannot make a repeat look new. IDs on generated boards
/// always follow row-major position.
pub fn fingerprint(state: &State) -> u32 {
    let view = state.view();
    let mut next = 0;
    let mut mapping = [None; COLORS as usize];
    let mut color = |c: u8| {
        *mapping[c as usize].get_or_insert_with(|| {
            next += 1;
            next
        })
    };
    let mut hash = 0x811c_9dc5u32;
    let mut add = |b: u8| hash = (hash ^ u32::from(b)).wrapping_mul(0x0100_0193);
    for v in [view.width, view.height, view.slots] {
        add(v);
    }
    for bus in view.buses {
        for v in [
            bus.x,
            bus.y,
            bus.dir as u8,
            bus.capacity,
            color(bus.color),
            bus.pair.unwrap_or(0),
            bus.gate.unwrap_or(0),
            bus.key.unwrap_or(0),
            bus.light.map_or(0, |p| 1 + u8::from(p)),
        ] {
            add(v);
        }
    }
    for person in view.queue {
        add(person.map_or(0, &mut color));
    }
    hash
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hint;

    #[test]
    fn exhausting_the_generation_budget_yields_a_checked_replacement() {
        let mut rng = Random(53);
        let all = Features::choose(&mut rng, 8, false);
        assert_eq!(choose(53, &mut rng, 8, false, all, 0), fallback(53));
    }

    #[test]
    fn all_fifteen_pairs_of_rules_are_playable() {
        for a in 0..6 {
            for b in a + 1..6 {
                let enabled = |i| a == i || b == i;
                let features = Features {
                    large: enabled(0),
                    gate: enabled(1),
                    pair: enabled(2),
                    hidden: enabled(3),
                    key: enabled(4),
                    signal: enabled(5),
                };
                let seed = 19 * a + b;
                let level = choose(seed, &mut Random(seed), 6, false, features, 32000);
                assert!(!level.fallback, "{a} + {b}");
                let mut game = level.state;
                let buses = game.buses();
                assert_eq!(buses.iter().any(|b| b.capacity == 6), features.large);
                assert_eq!(buses.iter().any(|b| b.gate.is_some()), features.gate);
                assert_eq!(buses.iter().any(|b| b.pair.is_some()), features.pair);
                assert_eq!(game.view().queue.contains(&None), features.hidden);
                assert_eq!(buses.iter().any(|b| b.key.is_some()), features.key);
                assert_eq!(buses.iter().any(|b| b.light.is_some()), features.signal);
                while let Hint::Move(id) = hint(&game) {
                    game.play(id).unwrap();
                }
                assert_eq!(game.outcome(), Outcome::Won, "{a} + {b}");
            }
        }
    }

    #[test]
    fn paired_exits_with_hidden_passengers_are_safe_in_both_orders() {
        let features = Features {
            pair: true,
            hidden: true,
            ..Features::default()
        };
        for seed in 0..100 {
            let level = choose(seed, &mut Random(seed), 7, false, features, 32000);
            assert!(!level.fallback, "seed={seed}");
            let view = level.state.view();
            let mut hidden = view.hidden_colors().unwrap();
            assert_eq!(hidden.len(), 2);
            assert_ne!(hidden[0], hidden[1]);
            for _ in 0..2 {
                let mut game = view.with_hidden_order(&hidden).unwrap();
                while let Hint::Move(id) = hint(&game) {
                    game.play(id).unwrap();
                }
                assert_eq!(game.outcome(), Outcome::Won, "seed={seed}");
                hidden.reverse();
            }
        }
    }
}
