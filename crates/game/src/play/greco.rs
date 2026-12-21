//! Each half of a Greco-Latin cell is editable unless it is a clue.
//! Hints use both halves independently. Validation counts complete pairs.
use super::History;
use crate::grecolatin::{Instance, Validation, validate_grid};
use serde::{Deserialize, Serialize};

pub type Cell = (Option<u8>, Option<u8>);

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Action {
    Start,
    Restore { digits: Vec<i16>, letters: Vec<i16> },
    Digit { index: usize, value: u8 },
    Letter { index: usize, value: u8 },
    Clear { index: usize },
    Hint,
    Undo,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub history: History<Cell>,
    pub cells: Vec<u8>,
    pub result: Validation,
    pub can_undo: bool,
    pub hint: Option<usize>,
}

fn read(value: i16, clue: Option<u8>, n: usize) -> Result<Option<u8>, String> {
    let v = match value {
        -1 => None,
        d if (0..n as i16).contains(&d) => Some(d as u8),
        _ => return Err("invalid symbol".into()),
    };
    if clue.is_some() && v != clue {
        return Err("saved symbol differs from the clue".into());
    }
    Ok(v)
}

pub(crate) fn restore(p: &Instance, digits: &[i16], letters: &[i16]) -> Result<Vec<Cell>, String> {
    if digits.len() != p.digit_clues.len() || letters.len() != p.letter_clues.len() {
        return Err("invalid number of digits or letters".into());
    }
    let mut cells = Vec::with_capacity(digits.len());
    for i in 0..digits.len() {
        cells.push((
            read(digits[i], p.digit_clues[i], p.n)?,
            read(letters[i], p.letter_clues[i], p.n)?,
        ));
    }
    Ok(cells)
}

fn placed(n: usize, cells: &[Cell]) -> Instance {
    let (digit_clues, letter_clues) = cells.iter().copied().unzip();
    Instance {
        n,
        digit_clues,
        letter_clues,
    }
}

fn toggle(slot: &mut Option<u8>, value: u8) {
    *slot = (*slot != Some(value)).then_some(value);
}

fn edit(
    p: &Instance,
    history: &mut History<Cell>,
    action: Action,
) -> Result<Option<usize>, String> {
    let mut next = history.cells.clone();
    let mut hint = None;
    match action {
        Action::Start => return Ok(None),
        Action::Undo => {
            history.undo();
            return Ok(None);
        }
        Action::Restore { digits, letters } => {
            *history = History::new(restore(p, &digits, &letters)?);
            return Ok(None);
        }
        Action::Digit { index, value }
            if (value as usize) < p.n && p.digit_clues.get(index) == Some(&None) =>
        {
            toggle(&mut next[index].0, value);
        }
        Action::Letter { index, value }
            if (value as usize) < p.n && p.letter_clues.get(index) == Some(&None) =>
        {
            toggle(&mut next[index].1, value);
        }
        Action::Clear { index } if index < next.len() => {
            next[index] = (p.digit_clues[index], p.letter_clues[index]);
        }
        Action::Hint => {
            if let Some(s) = placed(p.n, &next).suggest() {
                let (d, l) = &mut next[s.index];
                *d = d.or(s.a);
                *l = l.or(s.b);
                hint = Some(s.index);
            }
        }
        _ => return Ok(None),
    }
    if history.cells == next {
        return Ok(None);
    }
    history.commit(next);
    Ok(hint)
}

pub fn apply(p: &Instance, prior: Option<History<Cell>>, action: Action) -> Result<View, String> {
    crate::Instance::Grecolatin(p.clone()).check()?;
    let mut history = prior.unwrap_or_else(|| {
        History::new(
            p.digit_clues
                .iter()
                .copied()
                .zip(p.letter_clues.iter().copied())
                .collect(),
        )
    });
    if history.cells.len() != p.n * p.n {
        return Err("invalid board length".into());
    }
    let hint = edit(p, &mut history, action)?;
    let cells = placed(p.n, &history.cells).cells();
    Ok(View {
        result: validate_grid(p.n, &cells),
        can_undo: history.can_undo(),
        history,
        cells,
        hint,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Band, Rng, grecolatin::generate};

    #[test]
    fn hints_fill_new_symbols_until_the_square_is_complete() {
        let board = generate(
            &mut Rng::new("grecolatin|daily|2026-12-20"),
            Band::Medium,
            5,
        )
        .unwrap()
        .instance;
        let mut view = apply(&board, None, Action::Start).unwrap();
        for _ in 0..50 {
            if view.result.complete {
                break;
            }
            let old = view.history.cells.clone();
            view = apply(&board, Some(view.history), Action::Hint).unwrap();
            let cell = view.hint.expect("a new placement");
            assert_ne!(view.history.cells[cell], old[cell]);
            assert!(view.result.valid && view.can_undo);
        }
        assert!(view.result.complete);
        let done = apply(&board, Some(view.history), Action::Hint).unwrap();
        assert_eq!(done.hint, None);
        let undone = apply(&board, Some(done.history), Action::Undo).unwrap();
        assert!(!undone.result.complete);
    }

    #[test]
    fn saves_keep_half_filled_cells_and_cannot_change_a_clue() {
        let mut p = Instance {
            n: 3,
            digit_clues: vec![None; 9],
            letter_clues: vec![None; 9],
        };
        p.letter_clues[0] = Some(2);
        let mut letters = vec![-1; 9];
        let mut digits = vec![-1; 9];
        digits[3] = 0;
        let restore = |letters| {
            apply(
                &p,
                None,
                Action::Restore {
                    digits: digits.clone(),
                    letters,
                },
            )
        };
        assert!(restore(letters.clone()).is_err());
        letters[0] = 2;
        let resumed = restore(letters).unwrap();
        assert_eq!(resumed.history.cells[3], (Some(0), None));
        assert_eq!(resumed.cells, [0; 9]);
        assert!(!resumed.can_undo);
        let typed = apply(
            &p,
            Some(resumed.history),
            Action::Digit { index: 0, value: 1 },
        )
        .unwrap();
        assert_eq!(typed.cells[0], 6);
        let clear = apply(&p, Some(typed.history), Action::Clear { index: 0 }).unwrap();
        assert_eq!(clear.history.cells[0], (None, Some(2)));
    }
}
