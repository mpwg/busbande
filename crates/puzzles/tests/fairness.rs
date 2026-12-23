// SPDX-License-Identifier: AGPL-3.0-or-later

use puzzles::{Hint, hint, prove};
use rules::{Bus, Dir, Outcome, State};

fn yard() -> Vec<Bus> {
    vec![
        Bus::new(1, 0, 0, Dir::Up, 0, 3),
        Bus::new(2, 0, 2, Dir::Up, 2, 3),
        Bus::new(3, 2, 0, Dir::Up, 4, 3),
        Bus::new(4, 2, 2, Dir::Up, 2, 3),
    ]
}

#[test]
fn third_blue_before_the_question_marks_creates_a_shared_strategy() {
    for (a, b) in [(0, 4), (4, 0)] {
        let queue = vec![2, 2, 2, a, b, 0, 0, 4, 4, 2, 2, 2];
        let mut game = State::new(3, 4, 2, yard(), queue, vec![3, 4]);
        assert_eq!(prove(&game, 0), Hint::Unknown);
        assert_eq!(prove(&game, 2), Hint::Unknown);
        assert_eq!(hint(&game), Hint::Move(1));
        game.play(1).unwrap();
        assert_eq!(hint(&game), Hint::Move(2));
        game.play(2).unwrap();
        assert_eq!(hint(&game), Hint::Move(3));
        game.play(3).unwrap();
        game.play(4).unwrap();
        assert_eq!(game.outcome(), Outcome::Won);
    }
}

#[test]
fn one_blue_too_late_requires_clairvoyance() {
    for (a, b) in [(0, 4), (4, 0)] {
        let queue = vec![2, 2, a, 2, b, 0, 0, 4, 4, 2, 2, 2];
        let game = State::new(3, 4, 2, yard(), queue.clone(), vec![2, 4]);
        assert_eq!(hint(&game), Hint::Restart);
        let visible = State::new(3, 4, 2, yard(), queue, vec![]);
        assert_eq!(hint(&visible), Hint::Move(if a == 0 { 1 } else { 3 }));
    }
}

// Independent, exhaustive test over concrete worlds. No memoization, no
// reconstruction from seat counts. Split only when observations diverge.
fn brute_force(worlds: &[State]) -> bool {
    if worlds[0].outcome() == Outcome::Won {
        return true;
    }
    worlds[0].legal_moves().any(|id| {
        let mut groups: Vec<Vec<State>> = Vec::new();
        for mut next in worlds.iter().cloned() {
            if next.play(id).is_err() {
                return false;
            }
            if let Some(group) = groups.iter_mut().find(|g| g[0].view() == next.view()) {
                group.push(next);
            } else {
                groups.push(vec![next]);
            }
        }
        groups.iter().all(|group| brute_force(group))
    })
}

#[test]
fn compare_all_pairs_of_masks_on_small_boards_with_an_independent_search() {
    for slots in 1..=3 {
        for mut queue in [
            vec![2, 2, 2, 0, 4, 0, 0, 4, 4, 2, 2, 2],
            vec![2, 2, 0, 2, 4, 0, 0, 4, 4, 2, 2, 2],
            vec![0, 4, 4, 4, 0, 2, 0, 2, 2, 2, 2, 2],
        ] {
            for i in 1..queue.len() {
                for j in i + 1..queue.len() {
                    let a = State::new(3, 4, slots, yard(), queue.clone(), vec![i, j]);
                    queue.swap(i, j);
                    let b = State::new(3, 4, slots, yard(), queue.clone(), vec![i, j]);
                    queue.swap(i, j);
                    assert_eq!(a.view(), b.view());
                    assert_eq!(hint(&a), hint(&b));
                    let expected = brute_force(&[a.clone(), b]);
                    assert_eq!(
                        matches!(hint(&a), Hint::Move(_)),
                        expected,
                        "queue={queue:?} masks={i},{j} slots={slots}"
                    );
                }
            }
        }
    }
}
