//! Greco-Latin squares. A digit and a letter are independent clues.
//! A completed cell also consumes the ordered pair across the entire board.
use crate::{Band, Generated, Hint, Rng, Solved, model::closest};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Instance {
    pub n: usize,
    pub digit_clues: Vec<Option<u8>>,
    pub letter_clues: Vec<Option<u8>>,
}

#[derive(Clone, Copy, Serialize, Debug, PartialEq, Eq)]
pub struct Pair {
    pub a: u8,
    pub b: u8,
}

impl Pair {
    pub fn encode(self, n: usize) -> u8 {
        self.a * n as u8 + self.b + 1
    }
    pub fn decode(cell: u8, n: usize) -> Option<Self> {
        cell.checked_sub(1).map(|v| Self {
            a: v / n as u8,
            b: v % n as u8,
        })
    }
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Suggestion {
    pub index: usize,
    pub a: Option<u8>,
    pub b: Option<u8>,
}

impl Suggestion {
    fn hint(self) -> Hint {
        let mut parts = Vec::new();
        if let Some(b) = self.b {
            parts.push(format!("letter {}", char::from(b'A' + b)));
        }
        if let Some(a) = self.a {
            parts.push(format!("digit {}", a + 1));
        }
        Hint::at(self.index, format!("Place {}", parts.join(", ")))
    }
}

#[derive(Serialize, Debug)]
pub struct Validation {
    pub complete: bool,
    pub valid: bool,
    pub score: f64,
    pub conflicts: Vec<usize>,
}

// Respect the order of the first occurrence of each repeated symbol.
fn duplicates(conflicts: &mut Vec<usize>, cells: impl Iterator<Item = (usize, u8)>) {
    let mut groups = Vec::<(u8, Vec<usize>)>::new();
    for (i, key) in cells {
        if let Some((_, g)) = groups.iter_mut().find(|(k, _)| *k == key) {
            g.push(i);
        } else {
            groups.push((key, vec![i]));
        }
    }
    for (_, group) in groups {
        if group.len() > 1 {
            for i in group {
                if !conflicts.contains(&i) {
                    conflicts.push(i);
                }
            }
        }
    }
}

pub fn validate_grid(n: usize, cells: &[u8]) -> Validation {
    let mut conflicts = Vec::new();
    if !(1..=9).contains(&n) {
        return Validation {
            complete: false,
            valid: false,
            score: 0.0,
            conflicts,
        };
    }
    let cells = &cells[..cells.len().min(n * n)];
    let filled = cells.iter().filter(|&&v| v != 0).count();
    let pairs: Vec<_> = cells.iter().map(|&v| Pair::decode(v, n)).collect();
    for columns in [false, true] {
        for line in 0..n {
            let indices = (0..n).map(|k| if columns { k * n + line } else { line * n + k });
            for letter in [false, true] {
                duplicates(
                    &mut conflicts,
                    indices.clone().filter_map(|i| {
                        let p = pairs.get(i).copied().flatten()?;
                        Some((i, if letter { p.b } else { p.a }))
                    }),
                );
            }
        }
    }
    duplicates(
        &mut conflicts,
        cells.iter().copied().enumerate().filter(|&(_, v)| v != 0),
    );
    Validation {
        complete: filled == n * n,
        valid: conflicts.is_empty(),
        score: filled as f64 / (n * n) as f64,
        conflicts,
    }
}

// Orders up to nine fit in one mask per row, column and digit.
#[derive(Default, Debug)]
struct Projection {
    row: [u16; 9],
    col: [u16; 9],
}

impl Projection {
    fn record(&mut self, r: usize, c: usize, value: u8) -> bool {
        let mask = 1 << value;
        let fresh = (self.row[r] | self.col[c]) & mask == 0;
        self.row[r] |= mask;
        self.col[c] |= mask;
        fresh
    }
    fn choices(&self, n: usize, i: usize, clue: Option<u8>) -> u16 {
        match clue {
            Some(d) => 1 << d,
            None => ((1 << n) - 1) & !(self.row[i / n] | self.col[i % n]),
        }
    }
}

#[derive(Default, Debug)]
struct Analysis {
    digits: Projection,
    letters: Projection,
    pairs: [u16; 9],
    duplicate: bool,
}

impl Analysis {
    fn new(p: &Instance) -> Self {
        let mut used = Self::default();
        for (i, (&a, &b)) in p.digit_clues.iter().zip(&p.letter_clues).enumerate() {
            let (r, c) = (i / p.n, i % p.n);
            if let Some(d) = a {
                used.duplicate |= !used.digits.record(r, c, d);
            }
            if let Some(l) = b {
                used.duplicate |= !used.letters.record(r, c, l);
            }
            if let (Some(d), Some(l)) = (a, b) {
                let set = &mut used.pairs[d as usize];
                used.duplicate |= *set & (1 << l) != 0;
                *set |= 1 << l;
            }
        }
        used
    }

    fn candidates(&self, p: &Instance, i: usize) -> Vec<Pair> {
        let mut digits = self.digits.choices(p.n, i, p.digit_clues[i]);
        let letters = self.letters.choices(p.n, i, p.letter_clues[i]);
        let mut pairs = Vec::new();
        while digits != 0 {
            let a = digits.trailing_zeros() as u8;
            digits &= digits - 1;
            let mut possible = letters & !self.pairs[a as usize];
            while possible != 0 {
                let b = possible.trailing_zeros() as u8;
                possible &= possible - 1;
                pairs.push(Pair { a, b });
            }
        }
        pairs
    }
}

struct Search {
    limit: usize,
    remaining: usize,
    count: usize,
    completion: Option<Instance>,
}

impl Search {
    fn visit(&mut self, p: &mut Instance) {
        if self.remaining == 0 || self.count >= self.limit {
            return;
        }
        self.remaining -= 1;
        let analysis = Analysis::new(p);
        let mut best: Option<(usize, Vec<Pair>)> = None;
        for i in p.open() {
            let candidates = analysis.candidates(p, i);
            if candidates.is_empty() {
                return;
            }
            if best
                .as_ref()
                .is_none_or(|(_, v)| candidates.len() < v.len())
            {
                let single = candidates.len() == 1;
                best = Some((i, candidates));
                if single {
                    break;
                }
            }
        }
        let Some((i, choices)) = best else {
            self.count += 1;
            if self.limit == 1 {
                self.completion = Some(p.clone());
            }
            return;
        };
        let prior = (p.digit_clues[i], p.letter_clues[i]);
        for Pair { a, b } in choices {
            p.digit_clues[i] = Some(a);
            p.letter_clues[i] = Some(b);
            self.visit(p);
            if self.count >= self.limit || self.remaining == 0 {
                break;
            }
        }
        (p.digit_clues[i], p.letter_clues[i]) = prior;
    }
}

impl Instance {
    fn open(&self) -> impl Iterator<Item = usize> + '_ {
        (0..self.n * self.n)
            .filter(|&i| self.digit_clues[i].is_none() || self.letter_clues[i].is_none())
    }

    pub fn candidates(&self) -> Vec<Vec<Pair>> {
        let used = Analysis::new(self);
        (0..self.n * self.n)
            .map(|i| used.candidates(self, i))
            .collect()
    }

    pub fn solve(&self, limit: usize) -> Solved {
        let mut search = Search {
            limit,
            remaining: usize::MAX,
            count: 0,
            completion: None,
        };
        if !Analysis::new(self).duplicate {
            search.visit(&mut self.clone());
        }
        Solved {
            count: search.count,
            solution: None,
        }
    }

    pub fn merge(&self, cells: &[i16]) -> Self {
        let mut p = self.clone();
        for (i, &v) in cells.iter().take(self.n * self.n).enumerate() {
            if let Some(pair) = Pair::decode(v as u8, self.n) {
                p.digit_clues[i].get_or_insert(pair.a);
                p.letter_clues[i].get_or_insert(pair.b);
            }
        }
        p
    }

    pub fn cells(&self) -> Vec<u8> {
        self.digit_clues
            .iter()
            .zip(&self.letter_clues)
            .map(|(&a, &b)| a.zip(b).map_or(0, |(a, b)| Pair { a, b }.encode(self.n)))
            .collect()
    }

    fn forced(&self) -> Option<Suggestion> {
        let analysis = Analysis::new(self);
        for index in self.open() {
            let choices = analysis.candidates(self, index);
            let Some(&Pair { a, b }) = choices.first() else {
                continue;
            };
            if self.digit_clues[index].is_none() && choices.iter().all(|v| v.a == a) {
                return Some(Suggestion {
                    index,
                    a: Some(a),
                    b: None,
                });
            }
            if self.letter_clues[index].is_none() && choices.iter().all(|v| v.b == b) {
                return Some(Suggestion {
                    index,
                    a: None,
                    b: Some(b),
                });
            }
        }
        None
    }

    pub fn suggest(&self) -> Option<Suggestion> {
        if let Some(hint) = self.forced() {
            return Some(hint);
        }
        let index = self.open().next()?;
        let mut search = Search {
            limit: 1,
            remaining: 8000,
            count: 0,
            completion: None,
        };
        search.visit(&mut self.clone());
        let done = search.completion?;
        Some(Suggestion {
            index,
            a: done.digit_clues[index].filter(|_| self.digit_clues[index].is_none()),
            b: done.letter_clues[index].filter(|_| self.letter_clues[index].is_none()),
        })
    }

    pub fn hint(&self, cells: &[i16]) -> Option<Hint> {
        self.merge(cells).suggest().map(Suggestion::hint)
    }

    pub fn residual(&self) -> f64 {
        let initial = self
            .digit_clues
            .iter()
            .chain(&self.letter_clues)
            .filter(|clue| clue.is_none())
            .count();
        if initial == 0 {
            return 0.0;
        }
        let mut remaining = initial;
        let mut p = self.clone();
        while let Some(Suggestion { index, a, b }) = p.forced() {
            if a.is_some() {
                p.digit_clues[index] = a;
            }
            if b.is_some() {
                p.letter_clues[index] = b;
            }
            remaining -= 1;
        }
        remaining as f64 / initial as f64
    }

    pub fn rate(&self) -> Band {
        let ratio = self.residual();
        if ratio <= 0.05 {
            Band::Easy
        } else if ratio <= 0.73 {
            Band::Medium
        } else if ratio <= 0.97 {
            Band::Hard
        } else {
            Band::Expert
        }
    }
}

// For the even orders use two distinct non-zero multipliers, 2 and 3,
// with the original field polynomials for order 4 and 8.
fn base_pair(n: usize, r: usize, c: usize) -> (usize, usize) {
    if n % 2 == 1 {
        return ((r + c) % n, (r + 2 * c) % n);
    }
    let doubled = (r << 1)
        ^ if r < n / 2 {
            0
        } else if n == 4 {
            7
        } else {
            11
        };
    (doubled ^ c, doubled ^ r ^ c)
}

pub fn square(n: usize, rng: &mut Rng) -> Option<Vec<u8>> {
    if !matches!(n, 3 | 4 | 5 | 7 | 8 | 9) {
        return None;
    }
    let rows = rng.order(n);
    let columns = rng.order(n);
    let digits = rng.order(n);
    let letters = rng.order(n);
    let mut out = Vec::with_capacity(n * n);
    for r in rows {
        for &c in &columns {
            let (a, b) = base_pair(n, r, c);
            out.push(
                Pair {
                    a: digits[a] as u8,
                    b: letters[b] as u8,
                }
                .encode(n),
            );
        }
    }
    Some(out)
}

fn reveal_unique(n: usize, cells: &[u8], target: Band, rng: &mut Rng) -> Instance {
    let (count, partial_quarters) = match target {
        Band::Easy => (12, 0),
        Band::Medium => (10, 2),
        Band::Hard => (12, 3),
        Band::Expert => (6, 2),
    };
    let mut p = Instance {
        n,
        digit_clues: vec![None; n * n],
        letter_clues: vec![None; n * n],
    };
    let order = rng.order(n * n);
    for (m, i) in order.into_iter().enumerate() {
        let Pair { a, b } = Pair::decode(cells[i], n).expect("a full square");
        // Later reveals are full and consume no random draws.
        if m >= count {
            if p.solve(2).count == 1 {
                break;
            }
        } else if rng.index(4) < partial_quarters {
            if rng.index(2) == 0 {
                p.digit_clues[i] = Some(a);
            } else {
                p.letter_clues[i] = Some(b);
            }
            continue;
        }
        p.digit_clues[i] = Some(a);
        p.letter_clues[i] = Some(b);
    }
    p
}

pub fn generate(rng: &mut Rng, target: Band, n: usize) -> Result<Generated<Instance, ()>, String> {
    if !matches!(n, 3 | 4 | 5 | 7 | 8 | 9) {
        return Err(format!("grecolatin: failed to build a square of order {n}"));
    }
    closest(rng, target, 80, |rng, target| {
        let sol = square(n, rng).expect("supported order");
        let instance = reveal_unique(n, &sol, target, rng);
        Ok(Generated {
            difficulty: instance.rate(),
            instance,
            solution: (),
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn empty_state_before_the_board_loads() {
        let result = validate_grid(5, &[]);
        assert!(result.valid && !result.complete && result.conflicts.is_empty());
        assert_eq!(result.score, 0.0);
    }

    #[test]
    fn supported_orders_are_orthogonal_squares() {
        for n in [3, 4, 5, 7, 8, 9] {
            let cells = square(n, &mut Rng::new("example")).unwrap();
            let check = validate_grid(n, &cells);
            assert!(check.complete && check.valid);
        }
        assert!(square(6, &mut Rng::new("example")).is_none());
    }
    #[test]
    fn clues_have_one_completion_and_no_fixed_solution_payload() {
        let generated = generate(&mut Rng::new("example"), Band::Hard, 5).unwrap();
        assert_eq!(
            generated.instance.solve(2),
            Solved {
                count: 1,
                solution: None
            }
        );
        let p = generated.instance;
        let hint = p.suggest().unwrap();
        assert!(hint.a.is_some() || hint.b.is_some());
        assert!(hint.a.is_none() || p.digit_clues[hint.index].is_none());
        assert!(hint.b.is_none() || p.letter_clues[hint.index].is_none());
    }
}
