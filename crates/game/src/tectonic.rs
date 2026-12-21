//! Tectonic. Each region uses 1 through its size. Equal digits cannot
//! touch, including diagonals.
use crate::{
    Band, Generated, Hint, Rng, Solved,
    techniques::{Digits, Position, Trace},
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Instance {
    pub width: usize,
    pub height: usize,
    pub regions: Vec<usize>,
    pub givens: Vec<u8>,
}

pub fn groups(regions: &[usize]) -> BTreeMap<usize, Vec<usize>> {
    let mut groups = BTreeMap::<usize, Vec<_>>::new();
    for (i, &region) in regions.iter().enumerate() {
        groups.entry(region).or_default().push(i);
    }
    groups
}

pub fn king_neighbors(i: usize, width: usize, height: usize) -> Vec<usize> {
    let (r, c) = (i / width, i % width);
    let mut cells = Vec::with_capacity(8);
    for y in r.saturating_sub(1)..height.min(r + 2) {
        for x in c.saturating_sub(1)..width.min(c + 2) {
            let j = y * width + x;
            if j != i {
                cells.push(j);
            }
        }
    }
    cells
}

pub fn regions(width: usize, height: usize, rng: &mut Rng) -> Vec<usize> {
    let mut regions = vec![usize::MAX; width * height];
    let mut next = 0;
    let mut frontier = Vec::with_capacity(20);
    for start in rng.order(regions.len()) {
        if regions[start] != usize::MAX {
            continue;
        }
        let target = 1 + rng.index(5);
        let mut members = vec![start];
        regions[start] = next;
        while members.len() < target {
            frontier.clear();
            // The original distribution weights a free neighbor once for
            // each member it touches. Preserve duplicates and edge order.
            for &m in &members {
                let (r, c) = (m / width, m % width);
                let mut offer = |j| {
                    if regions[j] == usize::MAX {
                        frontier.push(j)
                    }
                };
                if r > 0 {
                    offer(m - width);
                }
                if r + 1 < height {
                    offer(m + width);
                }
                if c > 0 {
                    offer(m - 1);
                }
                if c + 1 < width {
                    offer(m + 1);
                }
            }
            if frontier.is_empty() {
                break;
            }
            let picked = frontier[rng.index(frontier.len())];
            regions[picked] = next;
            members.push(picked);
        }
        next += 1;
    }
    regions
}

pub struct Layout {
    groups: BTreeMap<usize, Vec<usize>>,
    pub sizes: Vec<usize>,
    pub kings: Vec<Vec<usize>>,
    pub peers: Vec<Vec<usize>>,
}

impl Layout {
    pub fn new(inst: &Instance) -> Self {
        let groups = groups(&inst.regions);
        let sizes = inst.regions.iter().map(|r| groups[r].len()).collect();
        let kings: Vec<_> = (0..inst.regions.len())
            .map(|i| king_neighbors(i, inst.width, inst.height))
            .collect();
        let peers = inst
            .regions
            .iter()
            .enumerate()
            .map(|(i, r)| {
                let mut cells = kings[i].clone();
                cells.extend(
                    groups[r]
                        .iter()
                        .copied()
                        .filter(|&j| j != i && !kings[i].contains(&j)),
                );
                cells
            })
            .collect();
        Self {
            groups,
            sizes,
            kings,
            peers,
        }
    }

    fn candidates(&self, grid: &[u8], i: usize) -> Digits {
        let mut candidates = Digits::through(self.sizes[i]);
        for &peer in &self.peers[i] {
            candidates.remove(grid[peer]);
        }
        candidates
    }

    pub fn position(&self, grid: &[u8]) -> Position {
        let cand = grid
            .iter()
            .enumerate()
            .map(|(i, &v)| {
                if v == 0 {
                    self.candidates(grid, i)
                } else {
                    Digits::one(v)
                }
            })
            .collect();
        Position {
            grid: grid.to_vec(),
            cand,
        }
    }

    fn search(&self, grid: &mut [u8], limit: usize, rng: Option<&mut Rng>) -> Solved {
        let mut search = Search {
            layout: self,
            result: Solved::default(),
            limit,
            rng,
        };
        search.visit(grid, 0);
        search.result
    }

    // Numeric region ids define the order of JS Object.values.
    fn hidden_single(&self, pos: &mut Position) -> bool {
        for cells in self.groups.values() {
            for digit in 1..=cells.len() as u8 {
                if cells.iter().any(|&i| pos.grid[i] == digit) {
                    continue;
                }
                let mut spots = cells
                    .iter()
                    .copied()
                    .filter(|&i| pos.grid[i] == 0 && pos.cand[i].contains(digit));
                if let (Some(i), None) = (spots.next(), spots.next()) {
                    pos.place(i, digit, &self.peers[i]);
                    return true;
                }
            }
        }
        false
    }

    fn pair(&self, pos: &mut Position) -> bool {
        for cells in self.groups.values() {
            for (a, &i) in cells.iter().enumerate() {
                let pair = pos.cand[i];
                if pos.grid[i] != 0 || pair.len() != 2 {
                    continue;
                }
                for &j in &cells[a + 1..] {
                    if pos.grid[j] != 0 || pos.cand[j] != pair {
                        continue;
                    }
                    let mut changed = false;
                    for &k in cells {
                        if k != i && k != j && pos.grid[k] == 0 {
                            changed |= pos.cand[k].exclude(pair);
                        }
                    }
                    if changed {
                        return true;
                    }
                }
            }
        }
        false
    }

    fn pointing(&self, pos: &mut Position) -> bool {
        for cells in self.groups.values() {
            for d in 1..=cells.len() as u8 {
                if cells.iter().any(|&i| pos.grid[i] == d) {
                    continue;
                }
                let spots: Vec<_> = cells
                    .iter()
                    .copied()
                    .filter(|&i| pos.grid[i] == 0 && pos.cand[i].contains(d))
                    .collect();
                if spots.len() < 2 {
                    continue;
                }
                let mut changed = false;
                for &k in &self.kings[spots[0]] {
                    if pos.grid[k] == 0 && spots[1..].iter().all(|&s| self.kings[s].contains(&k)) {
                        changed |= pos.cand[k].remove(d);
                    }
                }
                if changed {
                    return true;
                }
            }
        }
        false
    }

    pub fn step(&self, pos: &mut Position, rank: usize) -> bool {
        match rank {
            1 => {
                let Some((i, d)) = pos.naked_single() else {
                    return false;
                };
                pos.place(i, d, &self.peers[i]);
                true
            }
            2 => self.hidden_single(pos),
            3 => self.pair(pos),
            4 => self.pointing(pos),
            _ => false,
        }
    }

    pub fn trace(&self, givens: &[u8]) -> Trace {
        Trace::solve(
            self.position(givens),
            |pos| (1..=4).find(|&rank| self.step(pos, rank)),
            Position::solved,
        )
    }

    fn rate(&self, givens: &[u8]) -> Band {
        self.trace(givens).band(2, 4, 3)
    }
}

struct Search<'a> {
    layout: &'a Layout,
    limit: usize,
    result: Solved,
    rng: Option<&'a mut Rng>,
}

impl Search<'_> {
    fn visit(&mut self, grid: &mut [u8], mut i: usize) {
        if self.result.count >= self.limit {
            return;
        }
        while i < grid.len() && grid[i] != 0 {
            i += 1;
        }
        if i == grid.len() {
            self.result.record(grid);
            return;
        }
        // Shuffle every digit before rejecting those already used. Even
        // dead ends consume the original draws when filling a layout.
        let mut digits = [1, 2, 3, 4, 5];
        let values = &mut digits[..self.layout.sizes[i]];
        if let Some(rng) = &mut self.rng {
            rng.shuffle(values);
        }
        let valid = self.layout.candidates(grid, i);
        for &d in values.iter() {
            if !valid.contains(d) {
                continue;
            }
            grid[i] = d;
            self.visit(grid, i + 1);
            grid[i] = 0;
            if self.result.count >= self.limit {
                break;
            }
        }
    }
}

impl Instance {
    pub fn solve(&self, limit: usize) -> Solved {
        Layout::new(self).search(&mut self.givens.clone(), limit, None)
    }
    pub fn fill(&self, rng: &mut Rng) -> Option<Vec<u8>> {
        Layout::new(self)
            .search(&mut vec![0; self.regions.len()], 1, Some(rng))
            .solution
    }
    pub fn rate(&self) -> Band {
        Layout::new(self).rate(&self.givens)
    }
    pub fn hint(&self, cells: &[i16]) -> Option<Hint> {
        let grid = crate::model::merge(&self.givens, cells);
        let (i, d) = Layout::new(self).position(&grid).naked_single()?;
        Some(Hint::at(i, format!("Naked single: place {d}")))
    }
}

pub fn candidate(
    rng: &mut Rng,
    target: Band,
    (width, height): (usize, usize),
) -> Result<Generated<Instance>, String> {
    for _ in 0..=2000 {
        let mut instance = Instance {
            width,
            height,
            regions: regions(width, height, rng),
            givens: vec![0; width * height],
        };
        let layout = Layout::new(&instance);
        let Some(solution) = layout.search(&mut instance.givens, 1, Some(rng)).solution else {
            continue;
        };
        let (givens, difficulty) = crate::model::dig(
            rng,
            &solution,
            target,
            |g| layout.search(g, 2, None).count == 1,
            |g| layout.rate(g),
        );
        instance.givens = givens;
        return Ok(Generated {
            instance,
            solution,
            difficulty,
        });
    }
    Err("tectonic: failed to fill a region layout".into())
}

pub fn generate(rng: &mut Rng, target: Band) -> Result<Generated<Instance>, String> {
    for _ in 0..60 {
        if let Ok(game) = candidate(rng, target, (5, 5))
            && game.difficulty == target
        {
            return Ok(game);
        }
    }
    Err(format!(
        "could not generate tectonic at {target} within 60 attempts"
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn distinguishes_region_and_diagonal_constraints() {
        let p = Instance {
            width: 2,
            height: 2,
            regions: vec![0, 0, 1, 1],
            givens: vec![0; 4],
        };
        assert_eq!(p.solve(2).count, 0);
        let p = Instance {
            width: 5,
            height: 1,
            regions: vec![0; 5],
            givens: vec![0, 0, 0, 0, 1],
        };
        assert_eq!(p.solve(2).count, 2);
        assert!(!Layout::new(&p).candidates(&p.givens, 0).contains(1));
    }

    #[test]
    fn the_first_single_is_the_hint() {
        let p = Instance {
            width: 3,
            height: 1,
            regions: vec![0, 0, 0],
            givens: vec![0, 0, 1],
        };
        assert_eq!(
            p.hint(&[2, 0, 0]),
            Some(Hint::at(1, "Naked single: place 3"))
        );
        assert_eq!(p.hint(&[0; 3]), None);
    }
}
