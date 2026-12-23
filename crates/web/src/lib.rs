// SPDX-License-Identifier: AGPL-3.0-or-later

//! Saved sessions own the hidden queue. Only project() goes to UI and rendering.
//! Successful moves always settle completely before a snapshot can be taken.
use rules::{Outcome, RULE_VERSION, State};
use serde::{Deserialize, Serialize};
use serde_json::json;
use wasm_bindgen::prelude::*;

const FORMAT: u8 = 1;
const MAX_TIER: u8 = 8;
const HISTORY: usize = 12;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct Skill {
    tier: u8,
    introduced: u16,
    results: Vec<bool>,
}

impl Skill {
    fn record(&mut self, direct: bool) {
        self.results.push(direct);
        if self.results.len() == 5 {
            match self.results.iter().filter(|&&success| success).count() {
                4.. => self.tier = (self.tier + 1).min(MAX_TIER),
                0..=1 => self.tier = self.tier.saturating_sub(1),
                _ => {}
            }
            self.results.clear();
        }
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct Settings {
    symbols: bool,
    sound: bool,
    reduce: Option<bool>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            symbols: true,
            sound: true,
            reduce: None,
        }
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct Candidate {
    rules: u8,
    seed: u32,
    tier: u8,
    fingerprint: u32,
    fallback: bool,
    state: State,
}

#[derive(Debug, Serialize, Deserialize)]
struct Round {
    puzzle: Candidate,
    state: State,
    moves: Vec<u8>,
    intro: bool,
    losses: u32,
    repeated: bool,
    assisted: bool,
}

impl Round {
    fn valid(&self) -> bool {
        let start = &self.puzzle.state;
        if self.puzzle.rules != RULE_VERSION
            || self.puzzle.tier > MAX_TIER
            || !start.validate()
            || !start.parked().is_empty()
            || start.outcome() != Outcome::Playing
            || self.moves.len() > start.buses().len()
        {
            return false;
        }
        let mut replay = start.clone();
        self.moves.iter().all(|&id| replay.play(id).is_ok()) && replay == self.state
    }
}

#[wasm_bindgen]
#[derive(Debug, Serialize, Deserialize)]
pub struct Game {
    format: u8,
    rules: u8,
    wins: u32,
    number: u32,
    skill: Skill,
    recent: Vec<u32>,
    settings: Settings,
    round: Option<Round>,
}

impl Game {
    fn empty() -> Self {
        Self {
            format: FORMAT,
            rules: RULE_VERSION,
            wins: 0,
            number: 0,
            skill: Skill::default(),
            recent: Vec::new(),
            settings: Settings::default(),
            round: None,
        }
    }

    fn restore(saved: &str) -> Option<Self> {
        let g: Self = serde_json::from_str(saved).ok()?;
        (g.format == FORMAT
            && g.rules == RULE_VERSION
            && g.skill.tier <= MAX_TIER
            && g.skill.results.len() < 5
            && g.wins <= g.number
            && g.recent.len() <= HISTORY
            && g.round
                .as_ref()
                .is_some_and(|r| r.valid() && g.recent.last() == Some(&r.puzzle.fingerprint)))
        .then_some(g)
    }

    fn accept(&mut self, puzzle: Candidate, skip: bool) -> bool {
        if puzzle.rules != RULE_VERSION
            || puzzle.tier != self.skill.tier
            || self.recent.contains(&puzzle.fingerprint)
            || self
                .round
                .as_ref()
                .is_some_and(|r| !skip && r.state.outcome() != Outcome::Won)
            || !puzzle.state.validate()
            || puzzle.state.outcome() != Outcome::Playing
            || !puzzle.state.parked().is_empty()
        {
            return false;
        }
        let bit = 1 << puzzle.tier;
        let intro = !puzzle.fallback && puzzle.tier <= 6 && self.skill.introduced & bit == 0;
        if intro {
            self.skill.introduced |= bit;
        }
        self.recent.push(puzzle.fingerprint);
        if self.recent.len() > HISTORY {
            self.recent.remove(0);
        }
        self.number = self.number.saturating_add(1);
        self.round = Some(Round {
            state: puzzle.state.clone(),
            puzzle,
            moves: vec![],
            intro,
            losses: 0,
            repeated: false,
            assisted: false,
        });
        true
    }
}

#[wasm_bindgen]
impl Game {
    #[wasm_bindgen(constructor)]
    pub fn new(saved: &str) -> Result<Game, JsError> {
        if saved.is_empty() {
            return Ok(Self::empty());
        }
        Self::restore(saved).ok_or_else(|| JsError::new("Ungültiger oder inkompatibler Spielstand"))
    }

    pub fn save(&self) -> String {
        serde_json::to_string(self).unwrap()
    }

    pub fn install(&mut self, candidate: &str, skip: bool) -> bool {
        serde_json::from_str(candidate).is_ok_and(|p| self.accept(p, skip))
    }

    pub fn project(&self) -> String {
        let mut data = json!({
            "wins": self.wins, "number": self.number, "tier": self.skill.tier,
            "tutorial": self.skill.tier <= 6 && self.skill.introduced & (1 << self.skill.tier) == 0,
            "settings": self.settings, "rules": self.rules, "recent": self.recent
        });
        if let Some(r) = &self.round {
            let blocks = r
                .state
                .buses()
                .iter()
                .filter_map(|b| r.state.block(b.id).map(|why| (b.id.to_string(), why)))
                .collect::<std::collections::BTreeMap<_, _>>();
            data["blocks"] = json!(blocks);
            data["view"] = json!(r.state.view());
            data["turn"] = json!(r.moves.len());
            data["losses"] = json!(r.losses);
            data["intro"] = json!(r.intro);
            data["level"] = json!(r.puzzle.tier);
        }
        data.to_string()
    }

    pub fn select(&mut self, number: u32, turn: usize, id: u8) -> String {
        let Some(r) = &mut self.round else {
            return "null".into();
        };
        if number != self.number || r.moves.len() != turn {
            return "null".into();
        }
        match r.state.play(id) {
            Err(why) => json!({"block":why}).to_string(),
            Ok(events) => {
                r.moves.push(id);
                match r.state.outcome() {
                    Outcome::Won => {
                        self.wins = self.wins.saturating_add(1);
                        if !r.intro && !r.puzzle.fallback {
                            self.skill
                                .record(!r.repeated && !r.assisted && r.losses == 0);
                        }
                    }
                    Outcome::Lost => r.losses = r.losses.saturating_add(1),
                    Outcome::Playing => {}
                }
                json!({"events":events}).to_string()
            }
        }
    }

    pub fn restart(&mut self) -> bool {
        let Some(r) = &mut self.round else {
            return false;
        };
        if r.state.outcome() == Outcome::Won {
            return false;
        }
        r.repeated |= !r.moves.is_empty();
        r.state = r.puzzle.state.clone();
        r.moves.clear();
        true
    }

    /// This opaque payload is only sent to the solver worker.
    pub fn request_hint(&mut self) -> Option<String> {
        let r = self.round.as_mut()?;
        if r.losses < 2 || r.state.outcome() != Outcome::Playing {
            return None;
        }
        r.assisted = true;
        serde_json::to_string(&r.state).ok()
    }

    pub fn configure(&mut self, symbols: bool, sound: bool, reduce: Option<bool>) {
        self.settings = Settings {
            symbols,
            sound,
            reduce,
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rules::{Bus, Dir};

    fn two(fingerprint: u32) -> Candidate {
        let buses = vec![
            Bus::new(1, 0, 0, Dir::Left, 2, 3),
            Bus::new(2, 0, 1, Dir::Right, 0, 3),
        ];
        Candidate {
            rules: RULE_VERSION,
            seed: 1,
            tier: 0,
            fingerprint,
            fallback: false,
            state: State::new(2, 2, 1, buses, vec![2, 2, 2, 0, 0, 0], vec![]),
        }
    }

    #[test]
    fn one_bay_restart_tips_and_exactly_one_win() {
        let mut g = Game::empty();
        assert!(g.accept(two(1), false));
        for _ in 0..2 {
            assert!(g.request_hint().is_none());
            g.select(1, 0, 2);
            assert_eq!(g.round.as_ref().unwrap().state.outcome(), Outcome::Lost);
            g = Game::restore(&g.save()).unwrap();
            assert!(g.restart());
        }
        assert!(g.request_hint().is_some());
        assert_eq!(g.select(1, 1, 1), "null");
        g.select(1, 0, 1);
        g = Game::restore(&g.save()).unwrap();
        g.select(1, 1, 2);
        g = Game::restore(&g.save()).unwrap();
        g.select(1, 2, 2);
        assert!(!g.restart());
        assert_eq!(g.wins, 1);
        assert!(g.skill.results.is_empty()); // tutorial
        assert!(g.accept(two(2), false));
        assert!(g.accept(two(3), true));
        assert_eq!(g.wins, 1);
        assert!(!g.accept(two(2), true));
    }

    #[test]
    fn blocked_bus_and_corrupt_state() {
        let mut g = Game::empty();
        let mut p = two(4);
        p.state = State::new(
            2,
            3,
            1,
            vec![
                Bus::new(1, 0, 0, Dir::Left, 0, 3),
                Bus::new(2, 0, 1, Dir::Up, 1, 3),
            ],
            vec![0, 0, 0, 1, 1, 1],
            vec![],
        );
        assert!(g.accept(p, false));
        let before = g.save();
        assert!(g.select(1, 0, 2).contains("busy"));
        assert_eq!(g.save(), before);
        g.round.as_mut().unwrap().moves.push(2);
        assert!(Game::restore(&g.save()).is_none());
        assert!(Game::restore(&before.replace("\"format\":1", "\"format\":9")).is_none());
    }

    #[test]
    fn adjust_in_batches_and_reject_stale_candidates() {
        let mut g = Game::empty();
        g.number = 8888;
        g.skill.introduced = 1;
        for i in 1..=5 {
            assert!(g.accept(two(i), false));
            if i == 1 {
                for _ in 0..4 {
                    g.select(g.number, 0, 2);
                    g.restart();
                }
            }
            g.select(g.number, 0, 1);
            g.select(g.number, 1, 2);
            assert_eq!(g.skill.tier, u8::from(i == 5));
        }
        assert!(!g.accept(two(6), false));
        for _ in 0..5 {
            g.skill.record(false);
        }
        assert_eq!(g.skill.tier, 0);
    }
}
