//! Save decisions use the latest slot and the last snapshot seen in this tab.
//! Browser code serializes writers and applies the returned changes to storage.
use crate::{Band, Puzzle};
use serde::{Deserialize, Serialize};
use serde_json::Value;

// Older clients used wall-clock differences and could store negative times.
// Repair only those fields so the rest of the version 3 payload still loads.
fn repair_duration(data: &mut Value, key: &str, replacement: Value) {
    if let Some(value) = data.get_mut(key)
        && value.as_i64().is_some_and(|n| n < 0)
    {
        *value = replacement;
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    pub solved: u64,
    pub best_ms: Option<u64>,
    pub total_ms: u64,
}

impl Stats {
    pub fn from_stored(mut data: Value) -> Self {
        repair_duration(&mut data, "bestMs", Value::Null);
        repair_duration(&mut data, "totalMs", Value::from(0));
        serde_json::from_value(data).unwrap_or_default()
    }

    pub fn record(&mut self, ms: u64) {
        self.solved = self.solved.saturating_add(1);
        self.total_ms = self.total_ms.saturating_add(ms);
        self.best_ms = Some(self.best_ms.map_or(ms, |best| best.min(ms)));
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Difficulty {
    Daily,
    #[serde(untagged)]
    Free(Band),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Progress {
    Numbers {
        solution: String,
        cells: Vec<i16>,
        notes: Vec<(usize, Vec<i16>)>,
    },
    Symbols {
        digits: Vec<i16>,
        letters: Vec<i16>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Save {
    #[serde(rename = "type")]
    pub puzzle: Puzzle,
    pub difficulty: Difficulty,
    pub instance: String,
    #[serde(flatten)]
    pub progress: Progress,
    pub elapsed_ms: u64,
    pub hints_used: u32,
    pub solved: bool,
    pub recorded: bool,
}

impl Save {
    /// Check the version 3 payload. The play modules validate each clue and
    /// the size of the restored board against its deserialized instance.
    pub fn resume(mut data: Value, puzzle: Puzzle, daily: bool) -> Option<Self> {
        repair_duration(&mut data, "elapsedMs", Value::from(0));
        let save: Self = serde_json::from_value(data).ok()?;
        let symbols = matches!(save.progress, Progress::Symbols { .. });
        (puzzle == save.puzzle
            && daily == (save.difficulty == Difficulty::Daily)
            && !save.instance.is_empty()
            && symbols == (puzzle == Puzzle::Grecolatin))
            .then_some(save)
    }

    fn same_board(&self, other: &Self) -> bool {
        self.puzzle == other.puzzle
            && self.difficulty == other.difficulty
            && self.instance == other.instance
    }
}

#[derive(Debug, Serialize)]
pub struct Write {
    pub save: Save,
    pub count: bool,
}

#[derive(Deserialize, Debug, Copy, Clone, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Reason {
    New,
    Edit,
    Leave,
}

#[derive(Deserialize, Debug)]
pub struct Checkpoint {
    pub seen: Option<Save>,
    pub stored: Option<Save>,
    pub next: Save,
    pub reason: Reason,
}

impl Checkpoint {
    pub fn decide(self) -> Option<Write> {
        let Self {
            seen,
            stored,
            mut next,
            reason,
        } = self;
        // A late worker or a closing tab must not replace another tab's edits.
        if reason != Reason::Edit && stored != seen {
            return None;
        }
        if reason != Reason::New {
            if let Some(latest) = &stored {
                if !latest.same_board(&next)
                    || (latest.recorded && !seen.as_ref().is_some_and(|s| s.recorded))
                    || (latest.solved && stored != seen)
                {
                    return None;
                }
            } else if seen.is_some() {
                // A daily pruned elsewhere must not reappear on navigation.
                return None;
            }
        }
        let recorded = reason != Reason::New && seen.is_some_and(|s| s.recorded);
        let count = next.solved && !recorded;
        next.recorded = recorded || count;
        if Some(&next) == stored.as_ref() {
            return None;
        }
        Some(Write { save: next, count })
    }
}

/// The browser checks the schema version before passing a daily slot here.
/// Prune a solved daily only when its date is outside the retained set.
pub fn stale(slot: &str, keep: &[String], data: &Value) -> bool {
    let Some(rest) = slot.strip_prefix("daily:") else {
        return false;
    };
    let Some((_, date)) = rest.split_once(':') else {
        return false;
    };
    !keep.iter().any(|d| d == date) && data.get("solved") == Some(&Value::Bool(true))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn game() -> Save {
        Save::resume(
            json!({
                "type": "sudoku", "difficulty": "hard", "instance": "a",
                "solution": "b", "cells": [0], "notes": [],
                "elapsedMs": 42, "hintsUsed": 2, "recorded": false, "solved": false
            }),
            Puzzle::Sudoku,
            false,
        )
        .unwrap()
    }

    fn write(seen: &Save, stored: &Save, next: Save, reason: Reason) -> Option<Write> {
        Checkpoint {
            seen: Some(seen.clone()),
            stored: Some(stored.clone()),
            next,
            reason,
        }
        .decide()
    }

    #[test]
    fn one_tab_can_undo_its_win_while_an_older_tab_cannot_erase_or_recount_it() {
        let start = game();
        let mut end = start.clone();
        end.solved = true;
        let win = write(&start, &start, end.clone(), Reason::Edit).unwrap();
        assert!(win.count && win.save.recorded);
        let done = win.save;
        assert!(write(&start, &done, start.clone(), Reason::Edit).is_none());
        assert!(write(&start, &done, end.clone(), Reason::Edit).is_none());
        let undo = write(&done, &done, start.clone(), Reason::Edit).unwrap();
        assert!(!undo.count && undo.save.recorded);
        assert!(write(&start, &undo.save, end.clone(), Reason::Edit).is_none());
        let again = write(&undo.save, &undo.save, end, Reason::Edit).unwrap();
        assert!(!again.count && again.save.recorded);
    }

    #[test]
    fn leaving_and_late_generation_do_not_replace_more_recent_progress() {
        let start = game();
        let mut newer = game();
        newer.hints_used += 1;
        assert!(write(&start, &newer, game(), Reason::Leave).is_none());
        assert!(write(&start, &newer, game(), Reason::New).is_none());
        newer.instance = "replacement".into();
        assert!(write(&start, &newer, game(), Reason::Edit).is_none());
        let fresh = write(&start, &start, newer, Reason::New).unwrap();
        assert!(!fresh.save.recorded && !fresh.count);
    }

    #[test]
    fn separate_dimensions_and_requested_band_survive_a_round_trip() {
        let s = json!({
            "type": "grecolatin", "difficulty": "daily", "instance": "i",
            "digits": [0,-1], "letters": [-1,2], "elapsedMs": 30, "hintsUsed": 1,
            "solved": false, "recorded": false
        });
        let save = Save::resume(s.clone(), Puzzle::Grecolatin, true).unwrap();
        assert_eq!(serde_json::to_value(save).unwrap(), s);
        assert!(Save::resume(s.clone(), Puzzle::Grecolatin, false).is_none());
        assert!(Save::resume(s, Puzzle::Tectonic, true).is_none());
        assert_eq!(game().difficulty, Difficulty::Free(Band::Hard));
    }

    #[test]
    fn statistics_keep_the_minimum_and_accumulate_elapsed_time() {
        let mut stats = Stats::default();
        for ms in [2500, 1000, 3000] {
            stats.record(ms);
        }
        assert_eq!(
            stats,
            Stats {
                solved: 3,
                total_ms: 6500,
                best_ms: Some(1000)
            }
        );
    }
}
