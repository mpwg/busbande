// SPDX-License-Identifier: AGPL-3.0-or-later

//! Puzzle construction, bounded information-state search and hints.
//! All choices use the same Rust rules as the interactive game.

mod search;
pub use search::{Hint, hint, prove};
mod build;
pub use build::{Generated, fallback, fingerprint, generate, generate_for};
