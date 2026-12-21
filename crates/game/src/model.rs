use crate::rng::Rng;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Puzzle {
    Yakuso,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(tag = "type", content = "instance", rename_all = "lowercase")]
pub enum Instance {
    Yakuso(crate::yakuso::Instance),
}

#[derive(Deserialize)]
pub struct Move {
    pub index: i32,
    pub value: i16,
}

impl Instance {
    pub fn solve(&self, limit: usize) -> Solved {
        match self {
            Self::Yakuso(p) => p.solve(limit),
        }
    }

    pub fn hint(&self, cells: &[i16]) -> Option<Hint> {
        match self {
            Self::Yakuso(p) => p.hint(cells),
        }
    }

    pub fn rate(&self) -> Band {
        match self {
            Self::Yakuso(p) => p.rate(),
        }
    }

    pub fn invalid(&self, edit: Move) -> Option<String> {
        let i = edit.index as usize;
        let v = edit.value;
        match self {
            Self::Yakuso(p) => match p.clues.get(i) {
                None => Some("index out of range".into()),
                Some(Some(_)) => Some("cell is a given".into()),
                _ if v < 0 || v as usize > p.rows => Some(format!("value must be 0-{}", p.rows)),
                _ => None,
            },
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Band {
    Easy,
    Medium,
    Hard,
    Expert,
}

impl Band {
    pub fn distance(self, other: Self) -> u8 {
        (self as u8).abs_diff(other as u8)
    }
}

#[derive(Serialize, Debug)]
pub struct Generated<I> {
    pub instance: I,
    pub solution: Vec<u8>,
    pub difficulty: Band,
}

/// A strictly closer candidate wins. Keep the first in a tie because its
/// serialized board is part of the daily link contract.
pub fn closest<I>(
    rng: &mut Rng,
    target: Band,
    attempts: usize,
    generate: fn(&mut Rng, Band) -> Result<Generated<I>, String>,
) -> Result<Generated<I>, String> {
    let mut best: Option<Generated<I>> = None;
    for _ in 0..attempts {
        let Ok(next) = generate(rng, target) else {
            continue;
        };
        let distance = next.difficulty.distance(target);
        if distance == 0 {
            return Ok(next);
        }
        if best
            .as_ref()
            .is_none_or(|b| distance < b.difficulty.distance(target))
        {
            best = Some(next);
        }
    }
    best.map_or_else(|| generate(rng, target), Ok)
}

#[derive(Serialize, Deserialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Board {
    pub instance: String,
    pub solution: String,
    pub achieved_difficulty: Band,
}

impl<I: Serialize> Generated<I> {
    pub fn board(self, separator: &str) -> Result<Board, String> {
        Ok(Board {
            instance: crate::encode(&self.instance)?,
            solution: digits(&self.solution, separator),
            achieved_difficulty: self.difficulty,
        })
    }
}

pub fn digits(cells: &[u8], separator: &str) -> String {
    cells
        .iter()
        .map(u8::to_string)
        .collect::<Vec<_>>()
        .join(separator)
}

#[derive(Serialize, Debug, Default, PartialEq, Eq)]
pub struct Solved {
    pub count: usize,
    pub solution: Option<Vec<u8>>,
}

impl Solved {
    pub fn record(&mut self, cells: &[u8]) {
        self.count += 1;
        if self.solution.is_none() {
            self.solution = Some(cells.to_vec());
        }
    }
}

#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct Hint {
    pub cells: Vec<usize>,
    pub text: String,
}

impl Hint {
    pub fn at(index: usize, text: impl Into<String>) -> Self {
        Self {
            cells: vec![index],
            text: text.into(),
        }
    }
}
