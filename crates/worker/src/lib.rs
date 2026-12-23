// SPDX-License-Identifier: AGPL-3.0-or-later

//! Dedicated Wasm instance for generation and the no-guess proof.
use puzzles::{Hint, fallback, generate_for, hint};
use rules::{RULE_VERSION, State};
use serde_json::json;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn generate(
    mut seed: u32,
    tier: u8,
    tutorial: bool,
    recent: &str,
    simple: bool,
) -> Result<String, JsError> {
    let avoid: Vec<u32> = serde_json::from_str(recent)?;
    for _ in 0..16 {
        let puzzle = if simple {
            fallback(seed)
        } else {
            generate_for(seed, tier, tutorial)
        };
        if !avoid.contains(&puzzle.fingerprint) {
            return Ok(json!({
                "rules":RULE_VERSION, "seed":seed, "tier":tier, "fingerprint":puzzle.fingerprint,
                "fallback":puzzle.fallback, "state":puzzle.state
            })
            .to_string());
        }
        seed = seed.wrapping_add(0x9e3779b9);
    }
    Err(JsError::new("Kein neues Rätsel gefunden"))
}

#[wasm_bindgen]
pub fn advice(state: &str) -> Result<String, JsError> {
    let state: State = serde_json::from_str(state)?;
    if !state.validate() {
        return Err(JsError::new("Ungültige Stellung"));
    }
    Ok(match hint(&state) {
        Hint::Move(id) => id.to_string(),
        Hint::Restart => "restart".into(),
        Hint::Unknown => "unknown".into(),
    })
}
