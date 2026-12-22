//! Sudoku uses exact cover for uniqueness and a separate human-style
//! deduction sequence to rate the puzzle and choose hints.
mod logic;
pub use logic::{Step, Technique, step, trace};

use crate::{
    Band, Generated, Hint, Rng, Solved,
    dlx::Dlx,
    model,
    techniques::{Digits, Position},
};
use serde::{Deserialize, Serialize};
use std::sync::LazyLock;

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Instance {
    pub givens: Vec<u8>,
}

pub fn box_of(cell: usize) -> usize {
    cell / 27 * 3 + (cell % 9) / 3
}

pub fn columns(cell: usize, digit: u8) -> [usize; 4] {
    let d = digit as usize - 1;
    [
        cell,
        81 + cell / 9 * 9 + d,
        162 + cell % 9 * 9 + d,
        243 + box_of(cell) * 9 + d,
    ]
}

pub fn row_id(cell: usize, digit: u8) -> usize {
    cell * 9 + digit as usize - 1
}

pub fn from_solution(rows: &[usize]) -> Vec<u8> {
    let mut grid = vec![0; 81];
    for &id in rows {
        grid[id / 9] = (id % 9 + 1) as u8;
    }
    grid
}

fn matrix(givens: &[u8], mut rng: Option<&mut Rng>) -> Dlx {
    let mut cover = Dlx::new(324);
    for (cell, &given) in givens.iter().enumerate() {
        let mut digits = [1, 2, 3, 4, 5, 6, 7, 8, 9];
        if let Some(random) = &mut rng {
            random.shuffle(&mut digits);
        }
        let values = if given == 0 {
            &digits[..]
        } else {
            std::slice::from_ref(&given)
        };
        for &d in values {
            cover
                .add_row(row_id(cell, d), &columns(cell, d))
                .expect("Sudoku columns");
        }
    }
    cover
}

pub fn full_grid(rng: &mut Rng) -> Vec<u8> {
    let rows = matrix(&[0; 81], Some(rng)).solve(1);
    from_solution(&rows[0])
}

fn solve(givens: &[u8], limit: usize) -> Solved {
    if givens.len() != 81 || givens.iter().any(|&v| v > 9) {
        return Solved::default();
    }
    let rows = matrix(givens, None).solve(limit);
    Solved {
        count: rows.len(),
        solution: rows.first().map(|ids| from_solution(ids)),
    }
}

#[derive(Serialize)]
pub struct Layout {
    pub units: Vec<Vec<usize>>,
    pub peers: Vec<Vec<usize>>,
}

pub static LAYOUT: LazyLock<Layout> = LazyLock::new(|| {
    let mut units: Vec<_> = (0..27).map(|_| Vec::with_capacity(9)).collect();
    for i in 0..81 {
        units[i / 9].push(i);
        units[9 + i % 9].push(i);
        units[18 + box_of(i)].push(i);
    }
    let peers = (0..81)
        .map(|i| {
            let mut cells = Vec::with_capacity(20);
            for id in [i / 9, 9 + i % 9, 18 + box_of(i)] {
                for &j in &units[id] {
                    if i != j && !cells.contains(&j) {
                        cells.push(j);
                    }
                }
            }
            cells
        })
        .collect();
    Layout { units, peers }
});

pub fn position(grid: &[u8]) -> Position {
    let cand = grid
        .iter()
        .enumerate()
        .map(|(i, &v)| {
            if v != 0 {
                return Digits::one(v);
            }
            let mut possible = Digits::through(9);
            for &j in &LAYOUT.peers[i] {
                possible.remove(grid[j]);
            }
            possible
        })
        .collect();
    Position {
        grid: grid.to_vec(),
        cand,
    }
}

fn rate(grid: &[u8]) -> Band {
    trace(grid).band(3, 5, 1)
}

impl Instance {
    pub fn solve(&self, limit: usize) -> Solved {
        solve(&self.givens, limit)
    }
    pub fn rate(&self) -> Band {
        rate(&self.givens)
    }
    pub fn hint(&self, cells: &[i16]) -> Option<Hint> {
        logic::hint(&model::merge(&self.givens, cells))
    }
}

pub fn candidate(rng: &mut Rng, target: Band) -> Generated<Instance> {
    let solution = full_grid(rng);
    let (givens, difficulty) = model::dig(rng, &solution, target, |g| solve(g, 2).count == 1, rate);
    Generated {
        instance: Instance { givens },
        solution,
        difficulty,
    }
}

pub fn generate(rng: &mut Rng, target: Band) -> Result<Generated<Instance>, String> {
    for _ in 0..60 {
        let game = candidate(rng, target);
        if game.difficulty == target {
            return Ok(game);
        }
    }
    Err(format!(
        "could not generate sudoku at {target} within 60 attempts"
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn solution_count_distinguishes_invalid_and_ambiguous_boards() {
        let mut cells = vec![0; 81];
        assert_eq!(solve(&cells, 2).count, 2);
        cells[..2].fill(5);
        assert_eq!(solve(&cells, 2).count, 0);
    }
    #[test]
    fn all_units_and_peers() {
        assert_eq!(LAYOUT.units.len(), 27);
        assert!(LAYOUT.units.iter().all(|u| u.len() == 9));
        assert!(LAYOUT.peers.iter().all(|p| p.len() == 20));
    }
}
