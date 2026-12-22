//! Store only the changed cells for each edit. A single move can affect
//! several cells, for example when Yakuso completes an entire row.
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;

type Patch<T> = Vec<(usize, T)>;

#[derive(Debug, Serialize, Deserialize)]
pub struct History<T> {
    pub cells: Vec<T>,
    undo: VecDeque<Patch<T>>,
    redo: Vec<Patch<T>>,
}

impl<T: PartialEq> History<T> {
    pub fn new(cells: Vec<T>) -> Self {
        Self {
            cells,
            undo: VecDeque::new(),
            redo: Vec::new(),
        }
    }

    pub fn commit(&mut self, next: Vec<T>) {
        let prior = std::mem::replace(&mut self.cells, next);
        let patch = prior
            .into_iter()
            .enumerate()
            .filter(|(i, old)| old != &self.cells[*i])
            .collect();
        self.undo.push_back(patch);
        if self.undo.len() > 100 {
            self.undo.pop_front();
        }
        self.redo.clear();
    }

    fn exchange(&mut self, mut patch: Patch<T>) -> Patch<T> {
        for (i, cell) in &mut patch {
            std::mem::swap(cell, &mut self.cells[*i]);
        }
        patch
    }

    pub fn undo(&mut self) -> bool {
        let Some(patch) = self.undo.pop_back() else {
            return false;
        };
        let reversed = self.exchange(patch);
        self.redo.push(reversed);
        true
    }

    pub fn redo(&mut self) -> bool {
        let Some(patch) = self.redo.pop() else {
            return false;
        };
        let reversed = self.exchange(patch);
        self.undo.push_back(reversed);
        true
    }

    pub fn can_undo(&self) -> bool {
        !self.undo.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn keeps_a_hundred_edits() {
        let mut history = History::new(vec![0]);
        for i in 1..=104 {
            history.commit(vec![i]);
        }
        for _ in 0..100 {
            assert!(history.undo());
        }
        assert!(!history.undo());
        assert_eq!(history.cells, [4]);
        history.redo();
        assert_eq!(history.cells, [5]);
        history.commit(vec![0]);
        assert!(!history.redo());
    }
}
