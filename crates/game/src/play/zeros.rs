//! A zero can be a blank, a Kakuro wall or a Yakuso clue. Version 3
//! saves also distinguish manual and automatic Yakuso crosses.
use super::Cell;
use crate::yakuso::Instance;

pub const MARKED_ZERO: i16 = -1;
pub const AUTO_ZERO: i16 = -2;

#[derive(Clone, Copy)]
pub enum Zero<'a> {
    Blank,
    Wall,
    Cross(&'a Instance),
}

impl Zero<'_> {
    pub fn input(self, value: i16) -> i16 {
        match (self, value) {
            (Self::Cross(_), 0) => MARKED_ZERO,
            _ => value,
        }
    }

    pub fn accepts_mark(self, value: i16) -> bool {
        matches!(self, Self::Cross(_)) && value == MARKED_ZERO
    }

    pub fn minimum_saved(self) -> i16 {
        match self {
            Self::Cross(_) => AUTO_ZERO,
            _ => 0,
        }
    }

    pub fn reconcile(self, cells: &mut [Cell]) {
        if let Self::Cross(p) = self {
            reconcile(p, cells);
        }
    }

    pub fn correct(self, fixed: bool, value: i16, expected: u8) -> bool {
        match self {
            Self::Wall if fixed => true,
            Self::Cross(_) if !fixed && value == 0 => false,
            Self::Cross(_) => digit(value) == i16::from(expected),
            _ => value == i16::from(expected),
        }
    }
}

fn digit(v: i16) -> i16 {
    if v == MARKED_ZERO || v == AUTO_ZERO {
        0
    } else {
        v
    }
}

fn numbers(cells: &[Cell], cols: usize, r: usize) -> Vec<usize> {
    (r * cols..(r + 1) * cols)
        .filter(|&i| digit(cells[i].0) != 0)
        .collect()
}

fn owner(cells: &[Cell], filled: &[usize]) -> Option<i16> {
    let v = cells[*filled.first()?].0;
    filled.iter().all(|&i| cells[i].0 == v).then_some(v)
}

fn reconcile(p: &Instance, cells: &mut [Cell]) {
    for r in 0..p.rows {
        let filled = numbers(cells, p.cols, r);
        let complete = owner(cells, &filled) == Some(filled.len() as i16);
        let start = r * p.cols;
        for (j, cell) in cells[start..start + p.cols].iter_mut().enumerate() {
            if p.clues[start + j].is_some() {
                continue;
            }
            if complete && cell.0 == 0 {
                cell.0 = AUTO_ZERO;
            }
            if !complete && cell.0 == AUTO_ZERO {
                cell.0 = 0;
            }
        }
    }
}

pub fn conflicts(p: &Instance, cells: &[Cell], bad: &mut [bool]) {
    let mut owned = vec![Vec::<usize>::new(); p.rows + 1];
    for r in 0..p.rows {
        let filled = numbers(cells, p.cols, r);
        if let Some(d) = owner(cells, &filled) {
            if filled.len() > d as usize {
                for &i in &filled {
                    bad[i] = true;
                }
            }
            owned[d as usize].push(r);
        } else {
            for i in filled {
                bad[i] = true;
            }
        }
    }
    for rows in owned.iter().filter(|rs| rs.len() > 1) {
        for &r in rows {
            for i in numbers(cells, p.cols, r) {
                bad[i] = true;
            }
        }
    }
    for (column, cap) in p.caps().into_iter().enumerate() {
        let mut filled = Vec::new();
        let mut sum = 0;
        for r in 0..p.rows {
            let i = r * p.cols + column;
            let v = digit(cells[i].0);
            if v != 0 {
                sum += i32::from(v);
                filled.push(i);
            }
        }
        if sum > cap {
            for i in filled {
                bad[i] = true;
            }
        }
    }
}
