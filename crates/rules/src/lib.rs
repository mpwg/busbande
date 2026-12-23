// SPDX-License-Identifier: AGPL-3.0-or-later

//! Deterministic rules shared by play, level construction, proofs and hints.
//! Only a settled State is persisted. View and Event contain no future secrets.

use serde::{Deserialize, Serialize};

pub const COLORS: u8 = 6;
pub const RULE_VERSION: u8 = 1;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Dir {
    Up,
    Right,
    Down,
    Left,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash, Serialize, Deserialize)]
pub struct Bus {
    pub id: u8,
    /// Top left occupied cell, including for a left/up facing bus.
    pub x: u8,
    pub y: u8,
    pub dir: Dir,
    pub color: u8,
    pub capacity: u8,
    /// The other bus in a symmetric pair. The lower ID leaves first.
    pub pair: Option<u8>,
    /// IDs of the buses that release this bus when they leave the yard.
    pub gate: Option<u8>,
    pub key: Option<u8>,
    /// A signal allows this bus to leave while its value equals State::phase.
    pub light: Option<bool>,
}

impl Bus {
    pub fn new(id: u8, x: u8, y: u8, dir: Dir, color: u8, capacity: u8) -> Self {
        Self {
            id,
            x,
            y,
            dir,
            color,
            capacity,
            pair: None,
            gate: None,
            key: None,
            light: None,
        }
    }

    pub fn size(&self) -> (u8, u8) {
        let length = if self.capacity == 6 { 3 } else { 2 };
        match self.dir {
            Dir::Up | Dir::Down => (1, length),
            Dir::Right | Dir::Left => (length, 1),
        }
    }

    fn rect(&self) -> Rect {
        let (w, h) = self.size();
        Rect {
            x: self.x,
            y: self.y,
            right: self.x.saturating_add(w),
            bottom: self.y.saturating_add(h),
        }
    }

    pub fn overlaps(&self, other: &Self) -> bool {
        self.rect().intersects(other.rect())
    }

    fn path(&self, width: u8, height: u8) -> Rect {
        let r = self.rect();
        match self.dir {
            Dir::Up => Rect {
                y: 0,
                bottom: r.y,
                ..r
            },
            Dir::Right => Rect {
                x: r.right,
                right: width,
                ..r
            },
            Dir::Down => Rect {
                y: r.bottom,
                bottom: height,
                ..r
            },
            Dir::Left => Rect {
                x: 0,
                right: r.x,
                ..r
            },
        }
    }

    /// The first obstacle between this bus's nose and the edge, in travel order.
    /// The yard passed here may include the bus itself.
    pub fn obstacle(&self, width: u8, height: u8, yard: &[Bus]) -> Option<u8> {
        let path = self.path(width, height);
        yard.iter()
            .filter(|b| path.intersects(b.rect()))
            .min_by_key(|b| match self.dir {
                Dir::Up => u8::MAX - b.y,
                Dir::Right => b.x,
                Dir::Down => b.y,
                Dir::Left => u8::MAX - b.x,
            })
            .map(|b| b.id)
    }

    pub fn crosses(&self, other: &Self, width: u8, height: u8) -> bool {
        self.path(width, height)
            .intersects(other.path(width, height))
    }
}

/// Half-open cells. A bus already at the edge has an empty exit path.
#[derive(Clone, Copy)]
struct Rect {
    x: u8,
    y: u8,
    right: u8,
    bottom: u8,
}

impl Rect {
    fn intersects(self, other: Self) -> bool {
        self.x.max(other.x) < self.right.min(other.right)
            && self.y.max(other.y) < self.bottom.min(other.bottom)
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash, Serialize, Deserialize)]
pub struct Parked {
    pub id: u8,
    pub slot: u8,
    pub color: u8,
    pub capacity: u8,
    pub filled: u8,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Outcome {
    Playing,
    Won,
    Lost,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Event {
    Exit { id: u8, slot: u8 },
    Unlock { id: u8 },
    Reveal { color: u8 },
    Board { id: u8, slot: u8, color: u8 },
    Depart { id: u8, slot: u8 },
    Phase { phase: bool },
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Block {
    Busy { id: u8 },
    Gate { id: u8 },
    Key { id: u8 },
    Light { id: u8 },
    Crossing,
    Slots { needed: u8 },
    Missing,
    Finished,
}

#[derive(Clone, Debug, Eq, PartialEq, Hash, Serialize, Deserialize)]
pub struct View {
    pub width: u8,
    pub height: u8,
    pub slots: u8,
    pub buses: Vec<Bus>,
    /// Ordered by arrival time, independently of slot number.
    pub parked: Vec<Parked>,
    /// None means this person's color is still hidden.
    pub queue: Vec<Option<u8>>,
    pub phase: bool,
    pub outcome: Outcome,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct State {
    width: u8,
    height: u8,
    slots: u8,
    buses: Vec<Bus>,
    parked: Vec<Parked>,
    queue: Vec<u8>,
    hidden: Vec<usize>,
    phase: bool,
}

impl State {
    pub fn new(
        width: u8,
        height: u8,
        slots: u8,
        buses: Vec<Bus>,
        queue: Vec<u8>,
        mut hidden: Vec<usize>,
    ) -> Self {
        // The first passenger always reveals before the first decision.
        hidden.retain(|&i| i > 0);
        hidden.sort_unstable();
        hidden.dedup();
        Self {
            width,
            height,
            slots,
            buses,
            parked: Vec::new(),
            queue,
            hidden,
            phase: false,
        }
    }

    pub fn buses(&self) -> &[Bus] {
        &self.buses
    }
    pub fn parked(&self) -> &[Parked] {
        &self.parked
    }
    pub fn front(&self) -> Option<u8> {
        self.queue.first().copied()
    }
    pub fn phase(&self) -> bool {
        self.phase
    }
    pub fn bus(&self, id: u8) -> Option<&Bus> {
        self.buses.iter().find(|b| b.id == id)
    }

    /// Check once at trust boundaries, e.g. after reading an IndexedDB snapshot.
    pub fn validate(&self) -> bool {
        if self.width == 0
            || self.height == 0
            || self.slots == 0
            || self.parked.len() > self.slots as usize
            || self.hidden.iter().any(|&i| i == 0 || i >= self.queue.len())
            || self.hidden.windows(2).any(|p| p[0] >= p[1])
        {
            return false;
        }
        let mut seats = [0usize; COLORS as usize];
        let mut ids = [false; 256];
        for (i, b) in self.buses.iter().enumerate() {
            let (w, h) = b.size();
            if b.color >= COLORS
                || !matches!(b.capacity, 3 | 6)
                || b.x.checked_add(w).is_none_or(|v| v > self.width)
                || b.y.checked_add(h).is_none_or(|v| v > self.height)
                || ids[b.id as usize]
                || self.buses[..i].iter().any(|other| other.overlaps(b))
                || b.pair.is_some_and(|id| {
                    id == b.id || self.bus(id).is_none_or(|other| other.pair != Some(b.id))
                })
                || [b.gate, b.key]
                    .into_iter()
                    .flatten()
                    .any(|id| id == b.id || self.bus(id).is_none())
            {
                return false;
            }
            ids[b.id as usize] = true;
            seats[b.color as usize] += usize::from(b.capacity);
        }
        let mut occupied = [false; 256];
        for b in &self.parked {
            if b.color >= COLORS
                || !matches!(b.capacity, 3 | 6)
                || b.filled >= b.capacity
                || self.front() == Some(b.color)
                || b.slot >= self.slots
                || occupied[b.slot as usize]
                || ids[b.id as usize]
            {
                return false;
            }
            ids[b.id as usize] = true;
            occupied[b.slot as usize] = true;
            seats[b.color as usize] += usize::from(b.capacity - b.filled);
        }
        for &c in &self.queue {
            if c >= COLORS || seats[c as usize] == 0 {
                return false;
            }
            seats[c as usize] -= 1;
        }
        seats == [0; COLORS as usize]
    }

    pub fn view(&self) -> View {
        let mut queue: Vec<_> = self.queue.iter().copied().map(Some).collect();
        for &i in &self.hidden {
            if let Some(person) = queue.get_mut(i) {
                *person = None;
            }
        }
        View {
            width: self.width,
            height: self.height,
            slots: self.slots,
            buses: self.buses.clone(),
            parked: self.parked.clone(),
            queue,
            phase: self.phase,
            outcome: self.outcome(),
        }
    }

    pub fn outcome(&self) -> Outcome {
        if self.queue.is_empty() {
            Outcome::Won
        } else if self.legal_moves().next().is_some() {
            Outcome::Playing
        } else {
            Outcome::Lost
        }
    }

    /// Provide each distinct action once, even though both partners are tappable.
    pub fn legal_moves(&self) -> impl Iterator<Item = u8> + '_ {
        self.buses
            .iter()
            .filter(|b| b.pair.is_none_or(|id| id > b.id) && self.check(b).is_ok())
            .map(|b| b.id)
    }

    pub fn block(&self, id: u8) -> Option<Block> {
        match self.bus(id) {
            Some(b) => self.check(b).err(),
            None => Some(if self.queue.is_empty() {
                Block::Finished
            } else {
                Block::Missing
            }),
        }
    }

    /// Both exits must be available in the *original* state. A pair cannot
    /// unlock its partner or free its second slot while the first bus boards.
    fn check(&self, b: &Bus) -> Result<(), Block> {
        if self.queue.is_empty() {
            return Err(Block::Finished);
        }
        let other = b
            .pair
            .map(|id| {
                self.bus(id)
                    .filter(|partner| id != b.id && partner.pair == Some(b.id))
                    .ok_or(Block::Missing)
            })
            .transpose()?;
        for bus in [Some(b), other].into_iter().flatten() {
            if let Some(id) = bus.gate {
                return Err(Block::Gate { id });
            }
            if let Some(id) = bus.key {
                return Err(Block::Key { id });
            }
            if bus.light.is_some_and(|phase| phase != self.phase) {
                return Err(Block::Light { id: bus.id });
            }
            if let Some(id) = bus.obstacle(self.width, self.height, &self.buses) {
                return Err(Block::Busy { id });
            }
        }
        if other.is_some_and(|p| b.crosses(p, self.width, self.height)) {
            return Err(Block::Crossing);
        }
        let needed = 1 + u8::from(other.is_some());
        if self.parked.len() + usize::from(needed) > usize::from(self.slots) {
            return Err(Block::Slots { needed });
        }
        Ok(())
    }

    /// Return the complete ordered animation log, or reject without mutating.
    pub fn play(&mut self, id: u8) -> Result<Vec<Event>, Block> {
        if let Some(reason) = self.block(id) {
            return Err(reason);
        }
        let pair = self.bus(id).and_then(|b| b.pair);
        let mut leaving = [Some(id), pair];
        if pair.is_some_and(|p| p < id) {
            leaving.swap(0, 1);
        }
        let mut events = Vec::new();
        let has_signals = self.buses.iter().any(|bus| bus.light.is_some());
        for selected in leaving.into_iter().flatten() {
            let index = self
                .buses
                .iter()
                .position(|b| b.id == selected)
                .expect("checked bus");
            let bus = self.buses.remove(index);
            let slot = (0..self.slots)
                .find(|&slot| self.parked.iter().all(|p| p.slot != slot))
                .expect("reserved slot");
            self.parked.push(Parked {
                id: selected,
                slot,
                color: bus.color,
                capacity: bus.capacity,
                filled: 0,
            });
            events.push(Event::Exit { id: selected, slot });
        }
        for bus in &mut self.buses {
            let mut changed = false;
            for lock in [&mut bus.gate, &mut bus.key] {
                if lock.is_some() && leaving.contains(lock) {
                    *lock = None;
                    changed = true;
                }
            }
            if changed {
                events.push(Event::Unlock { id: bus.id });
            }
        }
        self.board(&mut events);
        self.phase = !self.phase;
        if has_signals {
            events.push(Event::Phase { phase: self.phase });
        }
        Ok(events)
    }

    fn board(&mut self, events: &mut Vec<Event>) {
        let mut boarded = 0;
        let mut revealed = 0;
        for &color in &self.queue {
            if self.hidden.get(revealed) == Some(&boarded) {
                events.push(Event::Reveal { color });
                revealed += 1;
            }
            let Some(i) = self.parked.iter().position(|b| b.color == color) else {
                break;
            };
            let b = &mut self.parked[i];
            b.filled += 1;
            boarded += 1;
            events.push(Event::Board {
                id: b.id,
                slot: b.slot,
                color,
            });
            if b.filled == b.capacity {
                events.push(Event::Depart {
                    id: b.id,
                    slot: b.slot,
                });
                self.parked.remove(i);
            }
        }
        self.queue.drain(..boarded);
        self.hidden.drain(..revealed);
        for index in &mut self.hidden {
            *index -= boarded;
        }
    }
}

impl View {
    /// Recover the possible hidden multiset from visible seats. This is the
    /// only information about unknown colors available to the proof search.
    pub fn hidden_colors(&self) -> Option<Vec<u8>> {
        let mut counts = [0usize; COLORS as usize];
        for b in &self.buses {
            *counts.get_mut(b.color as usize)? += usize::from(b.capacity);
        }
        for b in &self.parked {
            *counts.get_mut(b.color as usize)? += usize::from(b.capacity.checked_sub(b.filled)?);
        }
        for &color in self.queue.iter().flatten() {
            let n = counts.get_mut(color as usize)?;
            *n = n.checked_sub(1)?;
        }
        let mut colors = vec![];
        for (i, n) in counts.into_iter().enumerate() {
            colors.extend(std::iter::repeat_n(i as u8, n));
        }
        (colors.len() == self.queue.iter().filter(|c| c.is_none()).count()).then_some(colors)
    }

    /// Construct a possible world without consulting the actual secret order.
    pub fn with_hidden_order(&self, order: &[u8]) -> Option<State> {
        let mut hidden = vec![];
        let mut queue = Vec::with_capacity(self.queue.len());
        for (i, color) in self.queue.iter().enumerate() {
            queue.push(match color {
                Some(c) => *c,
                None => {
                    let c = *order.get(hidden.len())?;
                    hidden.push(i);
                    c
                }
            });
        }
        if order.len() != hidden.len() {
            return None;
        }
        let state = State {
            width: self.width,
            height: self.height,
            slots: self.slots,
            buses: self.buses.clone(),
            parked: self.parked.clone(),
            phase: self.phase,
            queue,
            hidden,
        };
        state.validate().then_some(state)
    }
}
