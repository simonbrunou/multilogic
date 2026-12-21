//! Check the version 3 position before sharing either its moves or its time.
use super::Progress;
use crate::{Instance, Puzzle, play, sudoku};

fn grid(text: &str) -> Option<Vec<u8>> {
    let text = text.trim();
    if text.len() != 81 {
        return None;
    }
    text.bytes()
        .map(|b| match b {
            b'.' => Some(0),
            b'0'..=b'9' => Some(b - b'0'),
            _ => None,
        })
        .collect()
}

fn board(puzzle: Puzzle, text: &str) -> Option<Instance> {
    let bytes = text.as_bytes();
    Some(match puzzle {
        Puzzle::Sudoku => Instance::Sudoku(sudoku::Instance {
            givens: grid(text)?,
        }),
        Puzzle::Grecolatin => Instance::Grecolatin(serde_json::from_slice(bytes).ok()?),
        Puzzle::Kakuro => Instance::Kakuro(serde_json::from_slice(bytes).ok()?),
        Puzzle::Tectonic => Instance::Tectonic(serde_json::from_slice(bytes).ok()?),
        Puzzle::Yakuso => Instance::Yakuso(serde_json::from_slice(bytes).ok()?),
    })
}

impl Progress {
    pub(super) fn check(&self, puzzle: Puzzle, text: &str) -> Option<()> {
        let board = board(puzzle, text)?;
        board.check().ok()?;
        match (self, &board) {
            (Self::Symbols { digits, letters }, Instance::Grecolatin(p)) => {
                play::greco::restore(p, digits, letters).ok()?;
            }
            (
                Self::Numbers {
                    cells, solution, ..
                },
                _,
            ) => {
                play::check_saved(&board, cells).ok()?;
                if puzzle == Puzzle::Sudoku {
                    grid(solution)?;
                } else if solution.split(',').count() != cells.len()
                    || solution.split(',').any(|s| s.trim().parse::<u8>().is_err())
                {
                    return None;
                }
            }
            _ => return None,
        }
        Some(())
    }
}
