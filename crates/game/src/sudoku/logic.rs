use super::{LAYOUT, box_of, position};
use crate::{
    Hint,
    techniques::{Position, Trace},
};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Technique {
    NakedSingle,
    HiddenSingle,
    LockedCandidates,
    NakedPair,
    HiddenPair,
    NakedTriple,
    HiddenTriple,
    XWing,
}

use Technique::*;

const ORDER: [Technique; 8] = [
    NakedSingle,
    HiddenSingle,
    LockedCandidates,
    NakedPair,
    HiddenPair,
    NakedTriple,
    HiddenTriple,
    XWing,
];

impl Technique {
    fn rank(self) -> usize {
        match self {
            NakedSingle | HiddenSingle => 1,
            LockedCandidates => 2,
            NakedPair | HiddenPair => 3,
            NakedTriple | HiddenTriple => 4,
            XWing => 5,
        }
    }
}

#[derive(Debug, Serialize)]
struct Change {
    index: usize,
    digit: u8,
}

#[derive(Debug, Serialize)]
pub struct Step {
    technique: Technique,
    placements: Vec<Change>,
    eliminations: Vec<Change>,
}

impl Step {
    fn place(technique: Technique, index: usize, digit: u8) -> Self {
        Self {
            technique,
            placements: vec![Change { index, digit }],
            eliminations: vec![],
        }
    }

    fn remove(technique: Technique, eliminations: Vec<Change>) -> Option<Self> {
        if eliminations.is_empty() {
            return None;
        }
        Some(Self {
            technique,
            placements: vec![],
            eliminations,
        })
    }

    fn apply(self, pos: &mut Position) {
        for Change { index, digit } in self.placements {
            pos.place(index, digit, &LAYOUT.peers[index]);
        }
        for Change { index, digit } in self.eliminations {
            pos.cand[index].remove(digit);
        }
    }
}

fn homes(pos: &Position, unit: &[usize], d: u8) -> Vec<usize> {
    if unit.iter().any(|&i| pos.grid[i] == d) {
        return vec![];
    }
    unit.iter()
        .copied()
        .filter(|&i| pos.grid[i] == 0 && pos.cand[i].contains(d))
        .collect()
}

fn hidden_single(pos: &Position) -> Option<Step> {
    for unit in &LAYOUT.units {
        for d in 1..=9 {
            if let [i] = homes(pos, unit, d).as_slice() {
                return Some(Step::place(HiddenSingle, *i, d));
            }
        }
    }
    None
}

fn outside(pos: &Position, unit: &[usize], keep: &[usize], digits: &[u8]) -> Vec<Change> {
    let mut changes = Vec::new();
    for &index in unit {
        if pos.grid[index] != 0 || keep.contains(&index) {
            continue;
        }
        for &digit in digits {
            if pos.cand[index].contains(digit) {
                changes.push(Change { index, digit });
            }
        }
    }
    changes
}

fn locked(pos: &Position) -> Option<Step> {
    // Pointing (box to line) before claiming (line to box).
    for id in (18..27).chain(0..18) {
        let source = &LAYOUT.units[id];
        for d in 1..=9 {
            let spots = homes(pos, source, d);
            if spots.len() < 2 {
                continue;
            }
            let i = spots[0];
            let target = if id < 18 {
                if !spots.iter().all(|&j| box_of(j) == box_of(i)) {
                    continue;
                }
                18 + box_of(i)
            } else if spots.iter().all(|&j| j / 9 == i / 9) {
                i / 9
            } else if spots.iter().all(|&j| j % 9 == i % 9) {
                9 + i % 9
            } else {
                continue;
            };
            let elim = outside(pos, &LAYOUT.units[target], source, &[d]);
            if !elim.is_empty() {
                return Step::remove(LockedCandidates, elim);
            }
        }
    }
    None
}

fn subset(count: usize, size: usize, check: impl Fn(&[usize]) -> Option<Step>) -> Option<Step> {
    for a in 0..count {
        for b in a + 1..count {
            if size == 2 {
                if let Some(step) = check(&[a, b]) {
                    return Some(step);
                }
            } else {
                for c in b + 1..count {
                    if let Some(step) = check(&[a, b, c]) {
                        return Some(step);
                    }
                }
            }
        }
    }
    None
}

fn naked(pos: &Position, size: usize, technique: Technique) -> Option<Step> {
    for unit in &LAYOUT.units {
        let cells: Vec<_> = unit
            .iter()
            .copied()
            .filter(|&i| pos.grid[i] == 0 && (2..=size).contains(&pos.cand[i].len()))
            .collect();
        let found = subset(cells.len(), size, |indices| {
            let mut keep = Vec::with_capacity(size);
            let mut digits = Vec::with_capacity(size);
            for &k in indices {
                let i = cells[k];
                keep.push(i);
                for d in pos.cand[i].iter() {
                    if !digits.contains(&d) {
                        digits.push(d);
                    }
                }
            }
            if digits.len() != size {
                return None;
            }
            Step::remove(technique, outside(pos, unit, &keep, &digits))
        });
        if found.is_some() {
            return found;
        }
    }
    None
}

fn hidden(pos: &Position, size: usize, technique: Technique) -> Option<Step> {
    for unit in &LAYOUT.units {
        let choices: Vec<_> = (1..=9)
            .map(|d| (d, homes(pos, unit, d)))
            .filter(|(_, v)| (2..=size).contains(&v.len()))
            .collect();
        let found = subset(choices.len(), size, |indices| {
            let mut cells = Vec::with_capacity(size);
            let mut keep = Vec::with_capacity(size);
            for &k in indices {
                let (d, sites) = &choices[k];
                keep.push(*d);
                for &i in sites {
                    if !cells.contains(&i) {
                        cells.push(i);
                    }
                }
            }
            if cells.len() != size {
                return None;
            }
            let mut changes = Vec::new();
            for index in cells {
                for digit in pos.cand[index].iter() {
                    if !keep.contains(&digit) {
                        changes.push(Change { index, digit });
                    }
                }
            }
            Step::remove(technique, changes)
        });
        if found.is_some() {
            return found;
        }
    }
    None
}

fn x_wing(pos: &Position) -> Option<Step> {
    for digit in 1..=9 {
        for columns in [false, true] {
            let lines = if columns { 9..18 } else { 0..9 };
            let mut pairs = Vec::new();
            for (line, unit) in LAYOUT.units[lines].iter().enumerate() {
                let homes = homes(pos, unit, digit);
                let cross = |i: usize| if columns { i / 9 } else { i % 9 };
                if let [a, b] = homes.as_slice() {
                    pairs.push((line, [cross(*a), cross(*b)]));
                }
            }
            for (a, &(first, intersection)) in pairs.iter().enumerate() {
                for &(second, other) in &pairs[a + 1..] {
                    if intersection != other {
                        continue;
                    }
                    let mut elim = Vec::new();
                    for k in intersection {
                        let cross = if columns { k } else { 9 + k };
                        for (line, &index) in LAYOUT.units[cross].iter().enumerate() {
                            if line != first
                                && line != second
                                && pos.grid[index] == 0
                                && pos.cand[index].contains(digit)
                            {
                                elim.push(Change { index, digit });
                            }
                        }
                    }
                    if !elim.is_empty() {
                        return Step::remove(XWing, elim);
                    }
                }
            }
        }
    }
    None
}

pub fn step(pos: &Position, technique: Technique) -> Option<Step> {
    match technique {
        NakedSingle => pos
            .naked_single()
            .map(|(i, d)| Step::place(NakedSingle, i, d)),
        HiddenSingle => hidden_single(pos),
        LockedCandidates => locked(pos),
        NakedPair => naked(pos, 2, technique),
        HiddenPair => hidden(pos, 2, technique),
        NakedTriple => naked(pos, 3, technique),
        HiddenTriple => hidden(pos, 3, technique),
        XWing => x_wing(pos),
    }
}

pub fn trace(grid: &[u8]) -> Trace {
    Trace::solve(
        position(grid),
        |pos| {
            let s = ORDER.iter().find_map(|&t| step(pos, t))?;
            let rank = s.technique.rank();
            s.apply(pos);
            Some(rank)
        },
        Position::solved,
    )
}

pub fn hint(grid: &[u8]) -> Option<Hint> {
    let pos = position(grid);
    let s = ORDER[..4].iter().find_map(|&t| step(&pos, t))?;
    let label = match s.technique {
        NakedSingle => "Naked single",
        HiddenSingle => "Hidden single",
        LockedCandidates => "Locked candidates",
        NakedPair => "Naked pair",
        _ => return None,
    };
    if let Some(p) = s.placements.first() {
        return Some(Hint::at(p.index, format!("{label}: place {}", p.digit)));
    }
    Some(Hint {
        cells: s.eliminations.iter().map(|e| e.index).collect(),
        text: format!("{label}: removes candidates"),
    })
}
