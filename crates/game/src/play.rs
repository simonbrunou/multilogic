//! Synchronous game transitions. The browser keeps an opaque serialized
//! history between calls. It saves only the current cells and pencil marks.
mod conflicts;
pub mod greco;
mod history;
mod zeros;

use crate::{Instance, Move};
pub use history::History;
use serde::{Deserialize, Serialize};
use zeros::{AUTO_ZERO, MARKED_ZERO};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Cell(pub i16, pub Vec<i16>);

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Action {
    Start,
    Restore {
        cells: Vec<i16>,
        notes: Vec<(usize, Vec<i16>)>,
    },
    Input {
        index: usize,
        value: i16,
    },
    Erase {
        index: usize,
    },
    Note {
        index: usize,
        value: i16,
    },
    Undo,
    Redo,
    Hint,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub history: History<Cell>,
    pub fixed: Vec<bool>,
    pub conflicts: Vec<usize>,
    pub solved: bool,
    pub progress: bool,
    pub max_digit: usize,
    pub accepted: bool,
    pub hint: Option<usize>,
}

struct Board<'a> {
    puzzle: &'a Instance,
    initial: Vec<Option<u8>>,
    max_digit: usize,
}

impl<'a> Board<'a> {
    fn new(puzzle: &'a Instance) -> Result<Self, String> {
        let (initial, max_digit) = match puzzle {
            Instance::Sudoku(p) => (fixed_numbers(&p.givens), 9),
            Instance::Tectonic(p) => {
                let max = crate::tectonic::groups(&p.regions)
                    .values()
                    .map(Vec::len)
                    .max()
                    .unwrap_or(0);
                (fixed_numbers(&p.givens), max)
            }
            Instance::Kakuro(p) => (p.black.iter().map(|&wall| wall.then_some(0)).collect(), 9),
            Instance::Yakuso(p) => (p.clues.clone(), p.rows),
            Instance::Grecolatin(_) => return Err("use the two-dimensional board".into()),
        };
        Ok(Self {
            puzzle,
            initial,
            max_digit,
        })
    }

    fn start(&self) -> Vec<Cell> {
        let mut cells: Vec<_> = self
            .initial
            .iter()
            .map(|v| Cell(i16::from(v.unwrap_or(0)), vec![]))
            .collect();
        self.reconcile(&mut cells);
        cells
    }

    fn reconcile(&self, cells: &mut [Cell]) {
        if let Instance::Yakuso(p) = self.puzzle {
            zeros::reconcile(p, cells);
        }
    }

    fn yakuso(&self) -> bool {
        matches!(self.puzzle, Instance::Yakuso(_))
    }

    fn restore(
        &self,
        values: Vec<i16>,
        notes: Vec<(usize, Vec<i16>)>,
    ) -> Result<Vec<Cell>, String> {
        if values.len() != self.initial.len() {
            return Err("invalid cell count".into());
        }
        let mut cells = Vec::with_capacity(values.len());
        for (i, v) in values.into_iter().enumerate() {
            if self.initial[i].is_some_and(|given| i16::from(given) != v)
                || !(if self.yakuso() { AUTO_ZERO } else { 0 }..=self.max_digit as i16).contains(&v)
            {
                return Err("invalid saved cell".into());
            }
            cells.push(Cell(v, Vec::new()));
        }
        for (i, digits) in notes {
            if let Some(cell) = cells.get_mut(i) {
                cell.1.clear();
                for digit in digits {
                    if !cell.1.contains(&digit) {
                        cell.1.push(digit);
                    }
                }
            }
        }
        self.reconcile(&mut cells);
        Ok(cells)
    }

    fn editable(&self, cells: &[Cell], i: usize) -> bool {
        self.initial.get(i) == Some(&None) && cells[i].0 != AUTO_ZERO
    }

    fn edit(&self, history: &mut History<Cell>, i: usize, value: i16, note: bool) -> bool {
        if !self.editable(&history.cells, i) {
            return false;
        }
        let mut next = history.cells.clone();
        if note {
            if next[i].0 != 0 || !(1..=self.max_digit as i16).contains(&value) {
                return false;
            }
            let marks = &mut next[i].1;
            if let Some(at) = marks.iter().position(|&d| d == value) {
                marks.remove(at);
            } else {
                marks.push(value);
            }
        } else {
            let manual = self.yakuso() && value == MARKED_ZERO;
            if !manual
                && self
                    .puzzle
                    .invalid(Move {
                        index: i as i32,
                        value,
                    })
                    .is_some()
            {
                return false;
            }
            next[i] = Cell(value, Vec::new());
            self.reconcile(&mut next);
        }
        history.commit(next);
        true
    }

    fn solved(&self, cells: &[Cell], solution: &[u8]) -> bool {
        cells
            .iter()
            .zip(solution)
            .enumerate()
            .all(|(i, (cell, &expected))| {
                if self.yakuso() {
                    if self.initial[i].is_none() && cell.0 == 0 {
                        return false;
                    }
                    zeros::digit(cell.0) == i16::from(expected)
                } else if matches!(self.puzzle, Instance::Kakuro(_)) && self.initial[i].is_some() {
                    true
                } else {
                    cell.0 == i16::from(expected)
                }
            })
    }
}

fn fixed_numbers(givens: &[u8]) -> Vec<Option<u8>> {
    givens.iter().map(|&v| (v != 0).then_some(v)).collect()
}

pub fn apply(
    puzzle: &Instance,
    solution: &[u8],
    prior: Option<History<Cell>>,
    action: Action,
) -> Result<View, String> {
    puzzle.check()?;
    let board = Board::new(puzzle)?;
    let mut history = prior.unwrap_or_else(|| History::new(board.start()));
    if solution.len() != board.initial.len() || history.cells.len() != board.initial.len() {
        return Err("invalid board length".into());
    }
    let mut hint = None;
    let accepted = match action {
        Action::Start => true,
        Action::Restore { cells, notes } => {
            history = History::new(board.restore(cells, notes)?);
            true
        }
        Action::Input { index, value } => {
            let v = if board.yakuso() && value == 0 {
                MARKED_ZERO
            } else {
                value
            };
            board.edit(&mut history, index, v, false)
        }
        Action::Erase { index } => board.edit(&mut history, index, 0, false),
        Action::Note { index, value } => board.edit(&mut history, index, value, true),
        Action::Undo => history.undo(),
        Action::Redo => history.redo(),
        Action::Hint => {
            let cells: Vec<_> = history.cells.iter().map(|c| c.0).collect();
            hint = puzzle.hint(&cells).and_then(|h| h.cells.first().copied());
            hint.is_some()
        }
    };
    let conflicts = conflicts::conflicts(puzzle, &history.cells);
    let solved = board.solved(&history.cells, solution);
    let fixed: Vec<_> = board.initial.iter().map(Option::is_some).collect();
    let progress =
        history.cells.iter().zip(&fixed).any(|(cell, &given)| {
            (!given && !matches!(cell.0, 0 | AUTO_ZERO)) || !cell.1.is_empty()
        });
    Ok(View {
        history,
        fixed,
        conflicts,
        solved,
        progress,
        max_digit: board.max_digit,
        accepted,
        hint,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Rng, sudoku};

    #[test]
    fn only_a_players_digits_crosses_or_notes_count_as_progress() {
        let puzzle = Instance::Yakuso(crate::yakuso::Instance {
            rows: 2,
            cols: 3,
            clues: vec![Some(1), None, None, None, None, None],
            totals: vec![Some(1), Some(2), Some(2)],
        });
        let play = |state, action| apply(&puzzle, &[1, 0, 0, 0, 2, 2], state, action).unwrap();
        let start = play(None, Action::Start);
        assert_eq!(start.history.cells[1].0, AUTO_ZERO);
        assert!(!start.progress);
        for action in [
            Action::Input { index: 3, value: 0 },
            Action::Input { index: 4, value: 2 },
            Action::Note { index: 4, value: 2 },
        ] {
            let edited = play(None, action);
            assert!(edited.progress);
            assert!(!play(Some(edited.history), Action::Undo).progress);
        }
    }

    #[test]
    fn solve_the_last_cell_and_resume_without_history() {
        let solution = sudoku::full_grid(&mut Rng::new("one missing digit"));
        let mut givens = solution.clone();
        givens[12] = 0;
        let board = Instance::Sudoku(sudoku::Instance { givens });
        let play = |state, action| apply(&board, &solution, state, action).unwrap();
        let start = play(None, Action::Start);
        assert!(!start.solved && !start.progress);
        let hint = play(Some(start.history), Action::Hint);
        assert_eq!(hint.hint, Some(12));
        let done = play(
            Some(hint.history),
            Action::Input {
                index: 12,
                value: solution[12].into(),
            },
        );
        assert!(done.solved && done.progress && done.history.can_undo());
        let restored = play(
            None,
            Action::Restore {
                cells: solution.iter().copied().map(i16::from).collect(),
                notes: vec![],
            },
        );
        assert!(restored.solved && !restored.history.can_undo());
    }

    #[test]
    fn rejects_a_truncated_board_or_a_save_that_replaces_a_given() {
        let solution = sudoku::full_grid(&mut Rng::new("clues"));
        let puzzle = Instance::Sudoku(sudoku::Instance {
            givens: solution.clone(),
        });
        for cells in [vec![0; 80], vec![0; 81]] {
            assert!(
                apply(
                    &puzzle,
                    &solution,
                    None,
                    Action::Restore {
                        cells,
                        notes: vec![]
                    }
                )
                .is_err()
            );
        }
        let truncated = Instance::Sudoku(sudoku::Instance {
            givens: vec![0; 80],
        });
        assert!(apply(&truncated, &solution, None, Action::Start).is_err());
    }
}
