//! Kakuro. White runs use distinct digits. A clue gives their sum.
//! Keep horizontal runs before vertical runs for clue and solver order.
use crate::{
    Band, Generated, Hint, Rng, Solved,
    model::closest,
    search,
    techniques::{Digits, Position, Trace},
};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Clue {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub right: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub down: Option<u16>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Instance {
    pub width: usize,
    pub height: usize,
    pub black: Vec<bool>,
    pub clues: Vec<Option<Clue>>,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub enum Direction {
    #[serde(rename = "h")]
    Horizontal,
    #[serde(rename = "v")]
    Vertical,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub cells: Vec<usize>,
    pub clue_index: i32,
    pub dir: Direction,
}

impl Run {
    pub fn target(&self, p: &Instance) -> Option<u16> {
        let clue = p.clues.get(self.clue_index as usize)?.as_ref()?;
        match self.dir {
            Direction::Horizontal => clue.right,
            Direction::Vertical => clue.down,
        }
    }
}

pub fn runs(width: usize, height: usize, black: &[bool], dir: Direction) -> Vec<Run> {
    let (lines, length, advance, stride) = match dir {
        Direction::Horizontal => (height, width, width, 1),
        Direction::Vertical => (width, height, 1, width),
    };
    let mut runs = Vec::new();
    for line in 0..lines {
        let index = |i| line * advance + i * stride;
        let mut i = 0;
        while i < length {
            if black[index(i)] {
                i += 1;
                continue;
            }
            let clue_index = if i == 0 { -1 } else { index(i - 1) as i32 };
            let mut cells = Vec::new();
            while i < length && !black[index(i)] {
                cells.push(index(i));
                i += 1;
            }
            runs.push(Run {
                cells,
                clue_index,
                dir,
            });
        }
    }
    runs
}

impl Instance {
    pub fn runs(&self) -> Vec<Run> {
        [Direction::Horizontal, Direction::Vertical]
            .into_iter()
            .flat_map(|d| runs(self.width, self.height, &self.black, d))
            .collect()
    }
    pub fn derive_clues(&self, solution: &[u8]) -> Vec<Option<Clue>> {
        let mut clues: Vec<_> = self
            .black
            .iter()
            .map(|&wall| wall.then(Clue::default))
            .collect();
        for run in self.runs() {
            let Some(Some(clue)) = clues.get_mut(run.clue_index as usize) else {
                continue;
            };
            let sum = Some(run.cells.iter().map(|&i| u16::from(solution[i])).sum());
            match run.dir {
                Direction::Horizontal => clue.right = sum,
                Direction::Vertical => clue.down = sum,
            }
        }
        clues
    }

    pub fn solve(&self, limit: usize) -> Solved {
        Layout::new(self, true).search(limit, None)
    }

    pub fn fill(&self, rng: &mut Rng) -> Option<Vec<u8>> {
        Layout::new(self, false).search(1, Some(rng)).solution
    }

    pub fn hint(&self, cells: &[i16]) -> Option<Hint> {
        let layout = Layout::new(self, true);
        let grid: Vec<_> = self
            .black
            .iter()
            .enumerate()
            .map(|(i, &wall)| {
                if wall {
                    0
                } else {
                    cells.get(i).copied().unwrap_or(0) as u8
                }
            })
            .collect();
        for (i, &v) in grid.iter().enumerate() {
            if self.black[i] || v != 0 {
                continue;
            }
            let mut values = (1..=9).filter(|&d| layout.permits(&grid, i, d));
            if let (Some(d), None) = (values.next(), values.next()) {
                return Some(Hint::at(i, format!("Forced: place {d}")));
            }
        }
        None
    }

    pub fn rate(&self) -> Band {
        Layout::new(self, true).trace().band(2, 2, usize::MAX)
    }
}

#[derive(Debug, Deserialize)]
pub struct Constraint {
    pub cells: Vec<usize>,
    pub target: Option<u16>,
}

impl Constraint {
    pub fn permits(&self, grid: &[u8], i: usize, d: u8) -> bool {
        let mut sum = 0;
        let mut remaining = 0;
        for &c in &self.cells {
            let val = if c == i { d } else { grid[c] };
            if val == d && c != i {
                return false;
            }
            sum += u16::from(val);
            if val == 0 {
                remaining += 1;
            }
        }
        self.target
            .is_none_or(|t| (sum + remaining..=sum + 9 * remaining).contains(&t))
    }

    fn available(&self, grid: &[u8]) -> (Digits, i32, usize) {
        let mut available = Digits::through(9);
        let mut target = i32::from(self.target.unwrap_or(0));
        let mut count = 0;
        for &i in &self.cells {
            let d = grid[i];
            if d == 0 {
                count += 1;
            } else {
                available.remove(d);
                target -= i32::from(d);
            }
        }
        (available, target, count)
    }

    /// Union and intersection of the remaining distinct-digit combinations.
    pub fn choices(&self, grid: &[u8]) -> (Digits, Digits) {
        let (available, remaining, count) = self.available(grid);
        if self.target.is_none() {
            return (available, Digits::default());
        }
        let mut possible = Digits::default();
        let mut forced: Option<Digits> = None;
        combinations(available, count, remaining, Digits::default(), &mut |set| {
            possible = possible.union(set);
            forced = Some(forced.map_or(set, |prior| prior.intersection(set)));
        });
        (possible, forced.unwrap_or_default())
    }

    fn fits(&self, pos: &Position, i: usize, d: u8) -> bool {
        let (mut available, remaining, _) = self.available(&pos.grid);
        if !available.remove(d) {
            return false;
        }
        if self.target.is_none() {
            return true;
        }
        let others: Vec<_> = self
            .cells
            .iter()
            .copied()
            .filter(|&c| c != i && pos.grid[c] == 0)
            .collect();
        assign(&others, available, remaining - i32::from(d), &pos.cand)
    }
}

fn combinations(
    mut available: Digits,
    count: usize,
    sum: i32,
    chosen: Digits,
    emit: &mut impl FnMut(Digits),
) {
    if count == 0 {
        if sum == 0 {
            emit(chosen);
        }
        return;
    }
    if count > available.len() {
        return;
    }
    for d in available.iter() {
        if i32::from(d) > sum {
            break;
        }
        available.remove(d);
        combinations(
            available,
            count - 1,
            sum - i32::from(d),
            chosen.union(Digits::one(d)),
            emit,
        );
    }
}

fn assign(cells: &[usize], available: Digits, sum: i32, candidates: &[Digits]) -> bool {
    let Some((&cell, rest)) = cells.split_first() else {
        return sum == 0;
    };
    for d in available.intersection(candidates[cell]).iter() {
        if i32::from(d) > sum {
            break;
        }
        let mut next = available;
        next.remove(d);
        if assign(rest, next, sum - i32::from(d), candidates) {
            return true;
        }
    }
    false
}

pub struct Layout {
    pub constraints: Vec<Constraint>,
    cell_runs: Vec<Vec<usize>>,
    sizes: Vec<usize>,
}

impl Layout {
    pub fn new(p: &Instance, use_clues: bool) -> Self {
        let mut cell_runs = vec![Vec::new(); p.black.len()];
        let mut constraints = Vec::new();
        for r in p.runs() {
            for &i in &r.cells {
                cell_runs[i].push(constraints.len());
            }
            let target = if use_clues { r.target(p) } else { None };
            constraints.push(Constraint {
                cells: r.cells,
                target,
            });
        }
        let sizes = p
            .black
            .iter()
            .map(|&wall| if wall { 0 } else { 9 })
            .collect();
        Self {
            constraints,
            cell_runs,
            sizes,
        }
    }

    fn permits(&self, grid: &[u8], i: usize, d: u8) -> bool {
        self.cell_runs[i]
            .iter()
            .all(|&j| self.constraints[j].permits(grid, i, d))
    }

    fn search(&self, limit: usize, rng: Option<&mut Rng>) -> Solved {
        search::ordered(
            &mut vec![0; self.sizes.len()],
            &self.sizes,
            limit,
            rng,
            |g, i, d| self.permits(g, i, d),
        )
    }

    pub fn position(&self) -> Position {
        let mut pos = Position {
            grid: vec![0; self.sizes.len()],
            cand: self.sizes.iter().map(|&n| Digits::through(n)).collect(),
        };
        self.propagate(&mut pos);
        pos
    }

    pub fn solved(&self, pos: &Position) -> bool {
        self.sizes
            .iter()
            .zip(&pos.grid)
            .all(|(&size, &v)| size == 0 || v != 0)
    }

    // The possible digits depend only on placed values. Intersect both
    // runs once per cell and recalculate after the next placement.
    fn propagate(&self, pos: &mut Position) {
        for run in &self.constraints {
            let (possible, _) = run.choices(&pos.grid);
            for &i in &run.cells {
                if pos.grid[i] == 0 {
                    pos.cand[i] = pos.cand[i].intersection(possible);
                }
            }
        }
    }

    fn forced_digit(&self, pos: &mut Position) -> bool {
        for run in &self.constraints {
            let (_, forced) = run.choices(&pos.grid);
            for d in forced.iter() {
                let mut homes = run
                    .cells
                    .iter()
                    .copied()
                    .filter(|&i| pos.grid[i] == 0 && pos.cand[i].contains(d));
                if let (Some(i), None) = (homes.next(), homes.next()) {
                    pos.place(i, d, &[]);
                    return true;
                }
            }
        }
        false
    }

    fn eliminate(&self, pos: &mut Position) -> bool {
        for (i, &v) in pos.grid.iter().enumerate() {
            if v != 0 || self.sizes[i] == 0 {
                continue;
            }
            for d in pos.cand[i].iter() {
                if self.cell_runs[i]
                    .iter()
                    .any(|&r| !self.constraints[r].fits(pos, i, d))
                {
                    return pos.cand[i].remove(d);
                }
            }
        }
        false
    }

    pub fn step(&self, pos: &mut Position, rank: usize) -> bool {
        match rank {
            1 => {
                self.propagate(pos);
                let Some((i, d)) = pos.naked_single() else {
                    return false;
                };
                pos.place(i, d, &[]);
                true
            }
            2 => self.forced_digit(pos),
            3 => self.eliminate(pos),
            _ => false,
        }
    }

    pub fn trace(&self) -> Trace {
        Trace::solve(
            self.position(),
            |pos| (1..=3).find(|&r| self.step(pos, r)),
            |pos| self.solved(pos),
        )
    }
}

fn topology(width: usize, height: usize, rng: &mut Rng) -> Option<Instance> {
    let black = (0..width * height)
        .map(|i| i < width || i % width == 0 || f64::from(rng.word()) / 4294967296.0 < 0.38)
        .collect();
    let mut p = Instance {
        width,
        height,
        black,
        clues: vec![],
    };
    loop {
        let runs = p.runs();
        let mut changed = false;
        for run in &runs {
            if run.cells.len() == 1 {
                p.black[run.cells[0]] = true;
                changed = true;
            }
        }
        if !changed {
            if runs.is_empty() || runs.iter().any(|r| r.cells.len() > 9) {
                return None;
            }
            return Some(p);
        }
    }
}

pub fn candidate(
    rng: &mut Rng,
    (width, height): (usize, usize),
) -> Result<Generated<Instance>, String> {
    for _ in 0..1000 {
        let Some(mut instance) = topology(width, height, rng) else {
            continue;
        };
        let Some(solution) = instance.fill(rng) else {
            continue;
        };
        instance.clues = instance.derive_clues(&solution);
        if instance.solve(2).count == 1 {
            return Ok(Generated {
                difficulty: instance.rate(),
                instance,
                solution,
            });
        }
    }
    Err("kakuro: failed to generate a unique puzzle".into())
}

pub fn generate(rng: &mut Rng, target: Band) -> Result<Generated<Instance>, String> {
    closest(rng, target, 60, |rng, _| candidate(rng, (6, 6)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn run_uses_only_distinct_remaining_digits() {
        let run = Constraint {
            cells: vec![0, 1, 2],
            target: Some(8),
        };
        let (possible, forced) = run.choices(&[1, 0, 0]);
        assert_eq!(Vec::from(possible), [2, 3, 4, 5]);
        assert!(forced.is_empty());
        assert!(!run.permits(&[1, 0, 0], 1, 1));
        assert!(run.permits(&[1, 3, 0], 2, 4));
    }
    #[test]
    fn generated_clues_and_solution_agree() {
        let g = generate(&mut Rng::new("example"), Band::Easy).unwrap();
        let layout = Layout::new(&g.instance, true);
        for run in layout.constraints {
            assert!((2..=9).contains(&run.cells.len()));
            assert_eq!(
                run.target,
                Some(run.cells.iter().map(|&i| u16::from(g.solution[i])).sum())
            );
        }
        assert_eq!(
            g.instance.solve(2),
            Solved {
                count: 1,
                solution: Some(g.solution)
            }
        );
    }
}
