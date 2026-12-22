//! Each row uses one digit d exactly d times. Hidden totals share the
//! unallocated part of the sum of squares.
use crate::{Band, Generated, Hint, Rng, Solved, model::closest};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Instance {
    pub rows: usize,
    pub cols: usize,
    pub totals: Vec<Option<i32>>,
    pub clues: Vec<Option<u8>>,
}

impl Instance {
    fn budget(&self) -> i32 {
        (1..=self.rows as i32).map(|d| d * d).sum::<i32>()
            - self.totals.iter().flatten().sum::<i32>()
    }

    pub fn caps(&self) -> Vec<i32> {
        let hidden = self.budget();
        self.totals.iter().map(|t| t.unwrap_or(hidden)).collect()
    }

    pub fn satisfied(&self, sums: &[i32]) -> bool {
        let mut hidden = 0;
        for (total, &sum) in self.totals.iter().zip(sums) {
            match total {
                Some(t) if sum != *t => return false,
                None => hidden += sum,
                _ => {}
            }
        }
        sums.len() == self.cols && hidden == self.budget()
    }

    pub fn complete(&self, grid: &[u8]) -> bool {
        if grid.len() != self.rows * self.cols || self.cols == 0 {
            return false;
        }
        let mut used = vec![false; self.rows + 1];
        for row in grid.chunks_exact(self.cols) {
            let d = row.iter().filter(|&&v| v != 0).count();
            if d == 0 || d > self.rows || used[d] || row.iter().any(|&v| v != 0 && v as usize != d)
            {
                return false;
            }
            used[d] = true;
        }
        self.satisfied(&column_sums(grid, self.cols))
    }

    fn search(&self, limit: usize, cap: usize) -> Search<'_> {
        let mut state = Search {
            puzzle: self,
            filled: vec![false; self.rows],
            used: vec![false; self.rows + 1],
            grid: vec![0; self.rows * self.cols],
            sums: vec![0; self.cols],
            caps: self.caps(),
            guesses: 0,
            cap,
            limit,
            result: Solved::default(),
        };
        state.visit(0);
        state
    }

    pub fn solve(&self, limit: usize) -> Solved {
        self.search(limit, usize::MAX).result
    }

    pub fn effort(&self, cap: usize) -> Option<usize> {
        let visit = self.search(1, cap);
        (visit.guesses > cap || visit.result.count > 0).then_some(visit.guesses)
    }

    pub fn rate(&self) -> Band {
        match self.effort(5) {
            Some(0) => Band::Easy,
            Some(1) => Band::Medium,
            Some(2..=4) => Band::Hard,
            _ => Band::Expert,
        }
    }

    pub fn hint(&self, cells: &[i16]) -> Option<Hint> {
        let solution = self.solve(1).solution?;
        let mut cross = None;
        for (i, d) in solution.into_iter().enumerate() {
            if self.clues[i].is_some() || cells.get(i) != Some(&0) {
                continue;
            }
            if d == 0 {
                cross.get_or_insert(i);
            } else {
                return Some(Hint::at(i, format!("Place {d}")));
            }
        }
        cross.map(|i| Hint::at(i, "Cross out"))
    }
}

pub fn column_sums(grid: &[u8], cols: usize) -> Vec<i32> {
    let mut totals = vec![0; cols];
    for (i, &v) in grid.iter().enumerate() {
        totals[i % cols] += i32::from(v);
    }
    totals
}

pub fn combinations(n: usize, k: usize) -> Vec<Vec<usize>> {
    let mut out = vec![];
    choose(&(0..n).collect::<Vec<_>>(), k, &mut vec![], &mut |v| {
        out.push(v.to_vec())
    });
    out
}

fn choose(
    items: &[usize],
    count: usize,
    selection: &mut Vec<usize>,
    emit: &mut impl FnMut(&[usize]),
) {
    if count == 0 {
        emit(selection);
    } else if items.len() >= count {
        for i in 0..=items.len() - count {
            selection.push(items[i]);
            choose(&items[i + 1..], count - 1, selection, emit);
            selection.pop();
        }
    }
}

struct Placement {
    digit: usize,
    columns: Vec<usize>,
}

struct Search<'a> {
    puzzle: &'a Instance,
    filled: Vec<bool>,
    used: Vec<bool>,
    grid: Vec<u8>,
    sums: Vec<i32>,
    caps: Vec<i32>,
    guesses: usize,
    cap: usize,
    limit: usize,
    result: Solved,
}

impl Search<'_> {
    fn placements(&self, r: usize) -> Vec<Placement> {
        let p = self.puzzle;
        let clues = &p.clues[r * p.cols..(r + 1) * p.cols];
        let mut out = Vec::new();
        for digit in 1..=p.rows {
            if self.used[digit] {
                continue;
            }
            let mut forced = Vec::new();
            let mut free = Vec::new();
            let feasible = clues.iter().enumerate().all(|(c, clue)| {
                let fits = self.sums[c] + digit as i32 <= self.caps[c];
                match clue {
                    Some(0) => {}
                    Some(n) if *n as usize == digit && fits => forced.push(c),
                    Some(_) => return false,
                    None if fits => free.push(c),
                    None => {}
                }
                true
            });
            if feasible && forced.len() <= digit {
                choose(&free, digit - forced.len(), &mut forced, &mut |columns| {
                    out.push(Placement {
                        digit,
                        columns: columns.to_vec(),
                    })
                });
            }
        }
        out
    }

    // The first row wins a tie. The effort rating counts each attempted
    // branch in traversal order, including failed guesses.
    fn pick_row(&self) -> Option<(usize, Vec<Placement>)> {
        let mut best: Option<(usize, Vec<Placement>)> = None;
        for r in 0..self.puzzle.rows {
            if self.filled[r] {
                continue;
            }
            let placements = self.placements(r);
            if placements.is_empty() {
                return None;
            }
            if best
                .as_ref()
                .is_none_or(|(_, prior)| placements.len() < prior.len())
            {
                best = Some((r, placements));
            }
        }
        best
    }

    fn visit(&mut self, depth: usize) {
        if depth == self.puzzle.rows {
            if self.puzzle.satisfied(&self.sums) {
                self.result.record(&self.grid);
            }
            return;
        }
        let Some((r, choices)) = self.pick_row() else {
            return;
        };
        let branched = choices.len() > 1;
        self.filled[r] = true;
        for Placement { digit, columns } in choices {
            if self.result.count >= self.limit || self.guesses > self.cap {
                break;
            }
            if branched {
                self.guesses += 1;
                if self.guesses > self.cap {
                    break;
                }
            }
            self.used[digit] = true;
            for &c in &columns {
                self.sums[c] += digit as i32;
                self.grid[r * self.puzzle.cols + c] = digit as u8;
            }
            self.visit(depth + 1);
            for c in columns {
                self.sums[c] -= digit as i32;
                self.grid[r * self.puzzle.cols + c] = 0;
            }
            self.used[digit] = false;
        }
        self.filled[r] = false;
    }
}

pub fn candidate(rng: &mut Rng, target: Band) -> Result<Generated<Instance>, String> {
    let rows = target as usize + 3;
    let cols = rows + 1;
    for _ in 0..50 {
        let mut solution = vec![0; rows * cols];
        for (r, d) in rng.order(rows).into_iter().enumerate() {
            for c in rng.order(cols).into_iter().take(d + 1) {
                solution[r * cols + c] = (d + 1) as u8;
            }
        }
        let mut totals: Vec<_> = column_sums(&solution, cols).into_iter().map(Some).collect();
        if target == Band::Expert {
            for &c in &rng.order(cols)[..2] {
                totals[c] = None;
            }
        } else {
            totals[rng.index(cols)] = None;
        }
        let mut instance = Instance {
            rows,
            cols,
            totals,
            clues: solution.iter().copied().map(Some).collect(),
        };
        if instance.solve(2).count != 1 {
            continue;
        }
        for i in rng.order(rows * cols) {
            instance.clues[i] = None;
            if instance.solve(2).count != 1 || instance.rate() > target {
                instance.clues[i] = Some(solution[i]);
            }
        }
        return Ok(Generated {
            difficulty: instance.rate(),
            instance,
            solution,
        });
    }
    Err("yakuso: failed to generate a unique puzzle".into())
}

pub fn generate(rng: &mut Rng, target: Band) -> Result<Generated<Instance>, String> {
    closest(rng, target, 12, candidate)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn verify_generated_solutions_and_hints() {
        for band in [Band::Easy, Band::Medium, Band::Hard, Band::Expert] {
            let g = generate(&mut Rng::new("example"), band).unwrap();
            let i = &g.instance;
            assert!(i.complete(&g.solution));
            assert_eq!(i.rate(), g.difficulty);
            assert_eq!(
                i.solve(2),
                Solved {
                    count: 1,
                    solution: Some(g.solution)
                }
            );
            let cells: Vec<i16> = i.clues.iter().map(|c| i16::from(c.unwrap_or(0))).collect();
            let hint = i.hint(&cells).unwrap();
            assert!(i.clues[hint.cells[0]].is_none());
        }
    }
}
