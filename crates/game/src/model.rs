use crate::rng::Rng;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Puzzle {
    Yakuso,
    Tectonic,
    Grecolatin,
    Kakuro,
    Sudoku,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(tag = "type", content = "instance", rename_all = "lowercase")]
pub enum Instance {
    Yakuso(crate::yakuso::Instance),
    Tectonic(crate::tectonic::Instance),
    Grecolatin(crate::grecolatin::Instance),
    Kakuro(crate::kakuro::Instance),
    Sudoku(crate::sudoku::Instance),
}

#[derive(Deserialize)]
pub struct Move {
    pub index: i32,
    pub value: i16,
}

impl Instance {
    /// Validate the shape before indexing a board restored by the browser.
    pub fn check(&self) -> Result<(), String> {
        let rectangle =
            |width: usize, height: usize| width > 0 && height > 0 && width <= 81 && height <= 81;
        let valid = match self {
            Self::Sudoku(p) => p.givens.len() == 81 && p.givens.iter().all(|&d| d <= 9),
            Self::Tectonic(p) => {
                rectangle(p.width, p.height)
                    && p.regions.len() == p.width * p.height
                    && p.givens.len() == p.regions.len()
                    && crate::tectonic::groups(&p.regions).values().all(|group| {
                        group.len() <= 5
                            && group
                                .iter()
                                .all(|&i| usize::from(p.givens[i]) <= group.len())
                    })
            }
            Self::Kakuro(p) => {
                rectangle(p.width, p.height)
                    && p.black.len() == p.width * p.height
                    && p.clues.len() == p.black.len()
            }
            Self::Yakuso(p) => {
                (1..=9).contains(&p.rows)
                    && p.cols == p.rows + 1
                    && p.totals.len() == p.cols
                    && p.clues.len() == p.rows * p.cols
                    && p.clues.iter().flatten().all(|&v| v as usize <= p.rows)
            }
            Self::Grecolatin(p) => {
                matches!(p.n, 3 | 4 | 5 | 7 | 8 | 9)
                    && p.digit_clues.len() == p.n * p.n
                    && p.letter_clues.len() == p.n * p.n
                    && p.digit_clues
                        .iter()
                        .chain(&p.letter_clues)
                        .flatten()
                        .all(|&v| (v as usize) < p.n)
            }
        };
        if valid {
            Ok(())
        } else {
            Err("invalid puzzle data".into())
        }
    }

    pub fn solve(&self, limit: usize) -> Solved {
        match self {
            Self::Yakuso(p) => p.solve(limit),
            Self::Tectonic(p) => p.solve(limit),
            Self::Grecolatin(p) => p.solve(limit),
            Self::Kakuro(p) => p.solve(limit),
            Self::Sudoku(p) => p.solve(limit),
        }
    }

    pub fn hint(&self, cells: &[i16]) -> Option<Hint> {
        match self {
            Self::Yakuso(p) => p.hint(cells),
            Self::Tectonic(p) => p.hint(cells),
            Self::Grecolatin(p) => p.hint(cells),
            Self::Kakuro(p) => p.hint(cells),
            Self::Sudoku(p) => p.hint(cells),
        }
    }

    pub fn rate(&self) -> Band {
        match self {
            Self::Yakuso(p) => p.rate(),
            Self::Tectonic(p) => p.rate(),
            Self::Grecolatin(p) => p.rate(),
            Self::Kakuro(p) => p.rate(),
            Self::Sudoku(p) => p.rate(),
        }
    }

    pub fn invalid(&self, edit: Move) -> Option<String> {
        let i = edit.index as usize;
        let v = edit.value;
        match self {
            Self::Sudoku(p) => match p.givens.get(i) {
                None => Some("index out of range".into()),
                Some(1..) => Some("cell is a given".into()),
                _ if !(0..=9).contains(&v) => Some("value must be 1-9".into()),
                _ => None,
            },
            Self::Kakuro(p) => match p.black.get(i) {
                None => Some("index out of range".into()),
                Some(true) => Some("cell is a wall".into()),
                _ if !(0..=9).contains(&v) => Some("value must be 1-9".into()),
                _ => None,
            },
            Self::Grecolatin(p) => {
                if i >= p.n * p.n {
                    Some("index out of range".into())
                } else if p.digit_clues[i].is_some() && p.letter_clues[i].is_some() {
                    Some("cell is fully given".into())
                } else if v < 0 || v as usize > p.n * p.n {
                    Some("invalid pair".into())
                } else {
                    None
                }
            }
            Self::Tectonic(p) => {
                let Some(&region) = p.regions.get(i) else {
                    return Some("index out of range".into());
                };
                let size = p.regions.iter().filter(|&&r| r == region).count();
                if p.givens[i] != 0 {
                    Some("cell is a given".into())
                } else if v < 0 || v as usize > size {
                    Some(format!("value must be 1-{size}"))
                } else {
                    None
                }
            }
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

impl std::fmt::Display for Band {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str(match self {
            Self::Easy => "easy",
            Self::Medium => "medium",
            Self::Hard => "hard",
            Self::Expert => "expert",
        })
    }
}

pub fn merge(givens: &[u8], cells: &[i16]) -> Vec<u8> {
    givens
        .iter()
        .enumerate()
        .map(|(i, &g)| {
            if g != 0 {
                g
            } else {
                cells.get(i).copied().unwrap_or(0) as u8
            }
        })
        .collect()
}

/// Remove clues as long as there is one solution, then restore clues until
/// the measured band is at most the target. Re-rate after every addition.
pub fn dig(
    rng: &mut Rng,
    solution: &[u8],
    target: Band,
    unique: impl Fn(&mut [u8]) -> bool,
    rate: impl Fn(&[u8]) -> Band,
) -> (Vec<u8>, Band) {
    let mut givens = solution.to_vec();
    for i in rng.order(solution.len()) {
        givens[i] = 0;
        if !unique(&mut givens) {
            givens[i] = solution[i];
        }
    }
    let mut difficulty = rate(&givens);
    if difficulty > target {
        let mut removed: Vec<_> = (0..givens.len()).filter(|&i| givens[i] == 0).collect();
        rng.shuffle(&mut removed);
        for i in removed {
            givens[i] = solution[i];
            difficulty = rate(&givens);
            if difficulty <= target {
                break;
            }
        }
    }
    (givens, difficulty)
}

impl Band {
    pub fn distance(self, other: Self) -> u8 {
        (self as u8).abs_diff(other as u8)
    }
}

#[derive(Serialize, Debug)]
pub struct Generated<I, S = Vec<u8>> {
    pub instance: I,
    pub solution: S,
    pub difficulty: Band,
}

/// A strictly closer candidate wins. Keep the first in a tie because its
/// serialized board is part of the daily link contract.
pub fn closest<I, S>(
    rng: &mut Rng,
    target: Band,
    attempts: usize,
    generate: impl Fn(&mut Rng, Band) -> Result<Generated<I, S>, String>,
) -> Result<Generated<I, S>, String> {
    let mut best: Option<Generated<I, S>> = None;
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
