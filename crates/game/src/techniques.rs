//! Deduction puzzles share the trace and candidate representation, but
//! each puzzle defines its own order of techniques and difficulty cutoffs.
use crate::Band;
use serde::{Deserialize, Serialize};

#[derive(Default, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Trace {
    pub solved: bool,
    pub hardest_rank: usize,
    pub top_rank_steps: usize,
}

impl Trace {
    pub fn solve<C>(
        mut context: C,
        mut step: impl FnMut(&mut C) -> Option<usize>,
        solved: impl Fn(&C) -> bool,
    ) -> Self {
        let mut trace = Self::default();
        while let Some(rank) = step(&mut context) {
            if rank > trace.hardest_rank {
                trace.hardest_rank = rank;
                trace.top_rank_steps = 0;
            }
            if rank == trace.hardest_rank {
                trace.top_rank_steps += 1;
            }
            if solved(&context) {
                break;
            }
        }
        trace.solved = solved(&context);
        trace
    }

    pub fn band(&self, medium_max: usize, hard_max: usize, threshold: usize) -> Band {
        let r = self.hardest_rank;
        if !self.solved || r > hard_max {
            return Band::Expert;
        }
        if r <= 1 {
            return Band::Easy;
        }
        match (r <= medium_max, self.top_rank_steps > threshold) {
            (true, false) => Band::Medium,
            (false, true) => Band::Expert,
            _ => Band::Hard,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default, Serialize, Deserialize)]
#[serde(from = "Vec<u8>", into = "Vec<u8>")]
pub struct Digits(u16);

impl Digits {
    pub fn union(self, other: Self) -> Self {
        Self(self.0 | other.0)
    }

    pub fn intersection(self, other: Self) -> Self {
        Self(self.0 & other.0)
    }
    pub fn through(max: usize) -> Self {
        Self((2 << max) - 2)
    }
    pub fn one(digit: u8) -> Self {
        Self(1_u16.checked_shl(digit.into()).unwrap_or_default())
    }
    pub fn len(self) -> usize {
        self.0.count_ones() as usize
    }
    pub fn is_empty(self) -> bool {
        self.0 == 0
    }
    pub fn single(self) -> Option<u8> {
        (self.len() == 1).then(|| self.0.trailing_zeros() as u8)
    }
    pub fn contains(self, digit: u8) -> bool {
        self.0 & Self::one(digit).0 != 0
    }
    pub fn remove(&mut self, digit: u8) -> bool {
        self.exclude(Self::one(digit))
    }
    pub fn exclude(&mut self, other: Self) -> bool {
        let before = self.0;
        self.0 &= !other.0;
        self.0 != before
    }

    pub fn iter(self) -> impl Iterator<Item = u8> {
        let mut bits = self.0;
        std::iter::from_fn(move || {
            if bits == 0 {
                return None;
            }
            let d = bits.trailing_zeros() as u8;
            bits &= bits - 1;
            Some(d)
        })
    }
}

impl From<Vec<u8>> for Digits {
    fn from(values: Vec<u8>) -> Self {
        Self(values.into_iter().fold(0, |acc, d| acc | Self::one(d).0))
    }
}
impl From<Digits> for Vec<u8> {
    fn from(value: Digits) -> Self {
        value.iter().collect()
    }
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Position {
    pub grid: Vec<u8>,
    pub cand: Vec<Digits>,
}

impl Position {
    pub fn place(&mut self, i: usize, d: u8, peers: &[usize]) {
        self.grid[i] = d;
        self.cand[i] = Digits::one(d);
        for &peer in peers {
            self.cand[peer].remove(d);
        }
    }
    pub fn solved(&self) -> bool {
        !self.grid.contains(&0)
    }
    pub fn naked_single(&self) -> Option<(usize, u8)> {
        self.grid.iter().enumerate().find_map(|(i, &v)| {
            if v != 0 {
                return None;
            }
            self.cand[i].single().map(|d| (i, d))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_steps_at_the_hardest_rank_can_raise_a_band() {
        let trace = Trace::solve([1, 2, 1, 3, 1, 3, 1].into_iter(), Iterator::next, |it| {
            it.len() == 0
        });
        assert_eq!(
            trace,
            Trace {
                solved: true,
                hardest_rank: 3,
                top_rank_steps: 2
            }
        );
        assert_eq!(trace.band(3, 5, 1), Band::Hard);
        assert_eq!(trace.band(3, 5, 2), Band::Medium);
        assert_eq!(Trace::default().band(3, 5, 1), Band::Expert);
    }
}
