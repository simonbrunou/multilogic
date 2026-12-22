//! Save decisions use the latest slot and the last snapshot seen in this tab.
//! Browser code serializes writers and applies the returned changes to storage.
mod progress;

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

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Update {
    Progress,
    Clock,
    Resume,
    Adopt,
    Win,
}

impl Save {
    pub fn resume(mut data: Value, puzzle: Puzzle, daily: bool) -> Option<Self> {
        repair_duration(&mut data, "elapsedMs", Value::from(0));
        let save: Self = serde_json::from_value(data).ok()?;
        if puzzle != save.puzzle || daily != (save.difficulty == Difficulty::Daily) {
            return None;
        }
        save.progress.check(puzzle, &save.instance)?;
        Some(save)
    }

    fn same_board(&self, other: &Self) -> bool {
        self.puzzle == other.puzzle
            && self.difficulty == other.difficulty
            && self.instance == other.instance
    }

    fn same_position(&self, other: &Self) -> bool {
        self.same_board(other)
            && self.progress == other.progress
            && self.hints_used == other.hints_used
            && self.solved == other.solved
    }

    fn same_play(&self, other: &Self) -> bool {
        self.same_position(other) && self.recorded == other.recorded
    }

    pub fn matches_start(&self, edit: &Self) -> bool {
        !self.solved && !self.recorded && self.same_play(edit)
    }

    /// Only refresh a shared, unfinished board. A timer update alone must
    /// not clear the local undo history.
    pub fn can_follow(&self, latest: &Self) -> bool {
        !self.solved
            && !latest.solved
            && self.recorded == latest.recorded
            && self.same_board(latest)
            && !self.same_play(latest)
    }

    pub fn update_from(&self, latest: &Self) -> Option<Update> {
        if self.can_follow(latest) {
            Some(Update::Progress)
        } else if !self.solved && latest.elapsed_ms > self.elapsed_ms && self.same_play(latest) {
            Some(Update::Clock)
        } else {
            None
        }
    }
}

#[derive(Deserialize)]
pub struct Follow {
    seen: Option<Save>,
    #[serde(default)]
    initial: Option<Save>,
    saved: Save,
    #[serde(default)]
    rejected: Option<Save>,
    #[serde(default)]
    returning: bool,
    #[serde(default)]
    pending: Option<Save>,
}

impl Follow {
    pub fn decide(&self) -> Option<Update> {
        let Self {
            seen,
            initial,
            saved,
            rejected,
            returning,
            pending,
        } = self;
        // A clock update alone leaves a pending edit eligible. If the first
        // save failed, the first stored position belongs to another tab.
        let prior = seen.as_ref().or(initial.as_ref());
        let unchanged = prior.is_some_and(|before| before.same_play(saved));
        let competing = pending.as_ref().filter(|_| !unchanged);
        if let Some(editor) = rejected.as_ref().or(competing) {
            if !editor.same_board(saved) || prior.is_some_and(|before| !before.same_board(saved)) {
                return None;
            }
            // Don't reveal a solution to a player who is still working.
            if saved.solved {
                return editor.solved.then_some(Update::Win);
            }
            // Undo can bring storage back to the last position this tab saw.
            // The rejected edit is still on the screen. Only the save knows
            // whether a win for this board has already counted.
            if !editor.same_position(saved) || !unchanged {
                return Some(Update::Progress);
            }
            // An active edit already restarts its timer. A retry on departure
            // has no such callback. Keep Redo when both tabs undo.
            if *returning && !saved.recorded && pending.is_none() {
                return Some(Update::Resume);
            }
            // If this tab never saved its initial board, a matching Undo
            // gives the next edit a guard even when the clock is equal.
            if seen.is_none() && !saved.recorded && pending.is_none() {
                return Some(prior?.update_from(saved).unwrap_or(Update::Adopt));
            }
        }
        prior?.update_from(saved)
    }
}

#[derive(Debug, Serialize)]
pub struct Write {
    pub save: Save,
    pub count: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub existing: bool,
}

#[derive(Deserialize, Debug, Copy, Clone, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Reason {
    New,
    Join,
    Edit,
    RetryWin,
    Leave,
    Clock,
}

#[derive(Deserialize, Debug)]
pub struct Checkpoint {
    pub seen: Option<Save>,
    pub stored: Option<Save>,
    #[serde(default, rename = "hadSave")]
    pub had_save: bool,
    pub next: Save,
    pub reason: Reason,
}

impl Checkpoint {
    pub fn decide(self) -> Option<Write> {
        let Self {
            seen,
            stored,
            had_save,
            mut next,
            reason,
        } = self;
        // The last edit may still be returning, or another tab may have
        // undone it. Leaving can extend the clock but never replay the edit.
        if reason == Reason::Leave {
            let prior = seen?;
            let mut save = stored?;
            if prior.solved
                || prior.recorded
                || save.solved
                || save.recorded
                || next.recorded
                || !prior.same_board(&save)
                || !next.same_board(&save)
                || next.elapsed_ms <= save.elapsed_ms
            {
                return None;
            }
            save.progress.check(save.puzzle, &save.instance)?;
            save.elapsed_ms = next.elapsed_ms;
            return Some(Write {
                save,
                count: false,
                existing: false,
            });
        }
        // A clock correction can wait behind a second edit that this tab
        // has already received. Never copy the first edit back over it.
        if reason == Reason::Clock && (next.solved || !stored.as_ref()?.same_play(&next)) {
            return None;
        }
        if reason == Reason::RetryWin && !next.solved {
            return None;
        }
        // Never overwrite progress this tab did not see, or recreate a slot
        // pruned elsewhere. A different elapsed time alone is safe to merge.
        match (&seen, &stored) {
            // Seeing a peer's save ends the first-write window, even
            // when the player kept working without loading the solution.
            (None, None) if !had_save && reason != Reason::Join => {}
            (Some(prior), Some(latest)) if prior.same_play(latest) => {
                if reason != Reason::New {
                    if !latest.same_board(&next) {
                        return None;
                    }
                    // Undo and replay don't change the time already counted.
                    next.elapsed_ms = if latest.recorded {
                        latest.elapsed_ms
                    } else if reason == Reason::RetryWin {
                        // The player finished before a later clock-only write.
                        // Keep the time of the first attempt, even after Undo.
                        next.elapsed_ms.max(prior.elapsed_ms)
                    } else {
                        next.elapsed_ms.max(latest.elapsed_ms)
                    };
                }
            }
            _ => return None,
        }
        let recorded = reason != Reason::New && seen.is_some_and(|s| s.recorded);
        let count = next.solved && !recorded;
        next.recorded = recorded || count;
        // A retry can find the initial position already saved by another
        // tab. Accept that match as the guard for later edits and departure.
        // A longer clock or a pending move still needs a write.
        let existing = reason == Reason::Join && stored.as_ref() == Some(&next);
        // A restart can reproduce the exact bytes of the old game. Return
        // an accepted checkpoint so the editor can finish replacing it.
        if !matches!(reason, Reason::New | Reason::Join)
            && stored.as_ref().is_some_and(|latest| {
                next == *latest || (reason == Reason::Edit && next.same_play(latest))
            })
        {
            return None;
        }
        Some(Write {
            save: next,
            count,
            existing,
        })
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
        let solution = crate::sudoku::full_grid(&mut crate::Rng::new("save"));
        Save::resume(
            json!({
                "type": "sudoku", "difficulty": "hard", "instance": "0".repeat(81),
                "solution": crate::model::digits(&solution, ""), "cells": vec![0; 81], "notes": [],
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
            had_save: true,
            next,
            reason,
        }
        .decide()
    }

    #[test]
    fn a_missing_slot_can_be_created_only_until_the_tab_observes_a_save() {
        let mut daily = game();
        daily.difficulty = Difficulty::Daily;
        daily.solved = true;
        for reason in ["new", "edit", "retrywin"] {
            let finish = |had_save: bool| {
                serde_json::from_value::<Checkpoint>(json!({
                    "seen": null, "stored": null, "next": daily,
                    "reason": reason, "hadSave": had_save
                }))
                .unwrap()
                .decide()
            };
            assert!(finish(false).unwrap().count);
            assert!(finish(true).is_none());
        }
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
    fn a_counted_game_keeps_its_finish_time_through_undo_leave_and_replay() {
        let start = game();
        let mut solved = game();
        solved.solved = true;
        let first = write(&start, &start, solved.clone(), Reason::Edit).unwrap();
        let won = first.save;
        let mut undo = start.clone();
        undo.elapsed_ms += 1000;
        let open = write(&won, &won, undo.clone(), Reason::Edit).unwrap().save;
        assert!(open.recorded && !open.solved);
        assert_eq!(open.elapsed_ms, won.elapsed_ms);
        assert!(write(&open, &open, undo, Reason::Leave).is_none());
        solved.elapsed_ms += 2000;
        let second = write(&open, &open, solved.clone(), Reason::Edit).unwrap();
        assert_eq!(second.save, won);
        assert!(!second.count);
        let fresh = write(&open, &open, solved, Reason::New).unwrap();
        assert_eq!(fresh.save.elapsed_ms, start.elapsed_ms + 2000);
    }

    #[test]
    fn a_restart_can_match_the_original_but_cannot_replace_unseen_progress() {
        let start = game();
        let restart = write(&start, &start, start.clone(), Reason::New).unwrap();
        assert_eq!(restart.save, start);
        assert!(!restart.count);
        assert!(write(&start, &start, start.clone(), Reason::Edit).is_none());
        let mut moved = start.clone();
        moved.hints_used += 1;
        assert!(write(&start, &moved, start.clone(), Reason::New).is_none());
        assert!(write(&start, &moved, moved.clone(), Reason::New).is_none());
    }

    #[test]
    fn joining_a_first_save_accepts_a_match_and_rechecks_later_changes() {
        let initial = game();
        let mut later = initial.clone();
        later.elapsed_ms = 30000;
        let join = |stored: &Save, next: Save| write(&initial, stored, next, Reason::Join);
        let matched = join(&later, initial.clone()).unwrap();
        assert!(matched.existing && !matched.count);
        assert_eq!(matched.save, later);
        let correction = join(&initial, later.clone()).unwrap();
        assert!(!correction.existing && !correction.count);
        assert_eq!(correction.save, later);
        let mut moved = initial.clone();
        moved.hints_used += 1;
        let edit = join(&later, moved.clone()).unwrap();
        assert!(!edit.existing && !edit.count);
        assert_eq!(edit.save.elapsed_ms, later.elapsed_ms);
        assert_eq!(edit.save.hints_used, moved.hints_used);
        assert!(join(&moved, moved.clone()).is_none());
        later.recorded = true;
        assert!(join(&later, initial.clone()).is_none());
    }

    #[test]
    fn retrying_a_finish_keeps_its_time_but_rechecks_the_position() {
        let start = game();
        let mut finish = start.clone();
        finish.solved = true;
        finish.elapsed_ms = 10000;
        let mut later = start.clone();
        later.elapsed_ms = 30000;
        let fresh = write(&start, &later, finish.clone(), Reason::Edit).unwrap();
        assert_eq!(fresh.save.elapsed_ms, 30000);
        let win = write(&start, &start, finish, Reason::Edit).unwrap().save;
        let retry = |stored: &Save| write(&start, stored, win.clone(), Reason::RetryWin);
        let recovered = retry(&later).unwrap();
        assert_eq!(recovered.save, win);
        assert!(recovered.count);
        assert!(retry(&win).is_none());
        let mut changed = later.clone();
        changed.hints_used += 1;
        assert!(retry(&changed).is_none());
        changed = later.clone();
        changed.recorded = true;
        assert!(retry(&changed).is_none());
        changed = later.clone();
        changed.instance = "replacement".into();
        assert!(retry(&changed).is_none());
        assert!(write(&start, &later, later.clone(), Reason::RetryWin).is_none());
    }

    #[test]
    fn a_daily_with_no_prior_save_only_shares_the_result_with_a_finisher() {
        let mut winner = game();
        winner.difficulty = Difficulty::Daily;
        winner.solved = true;
        winner.recorded = true;
        winner.elapsed_ms = 30000;
        let mut editor = winner.clone();
        editor.elapsed_ms = 10000;
        let follow = |pending: &Save| {
            serde_json::from_value::<Follow>(json!({
                "seen": null, "saved": winner, "pending": pending
            }))
            .unwrap()
            .decide()
        };
        assert_eq!(follow(&editor), Some(Update::Win));
        editor.solved = false;
        editor.recorded = false;
        assert_eq!(follow(&editor), None);
        editor.solved = true;
        editor.instance = "replacement".into();
        assert_eq!(follow(&editor), None);
    }

    #[test]
    fn a_failed_finish_can_follow_a_competing_win_and_its_undo() {
        let mut finish = game();
        finish.solved = true;
        let mut state = Follow {
            seen: Some(game()),
            initial: None,
            saved: game(),
            rejected: None,
            returning: false,
            pending: Some(finish),
        };
        assert_eq!(state.decide(), None);
        state.saved.elapsed_ms += 1000;
        assert_eq!(state.decide(), Some(Update::Clock));
        state.saved.recorded = true;
        state.saved.solved = true;
        assert_eq!(state.decide(), Some(Update::Win));
        state.pending = Some(game());
        assert_eq!(state.decide(), None);
        state.saved.solved = false;
        assert_eq!(state.decide(), Some(Update::Progress));
        state.seen = Some(state.saved.clone());
        state.pending.as_mut().unwrap().solved = true;
        assert_eq!(state.decide(), None);
    }

    #[test]
    fn a_rejected_edit_compares_the_visible_position_with_the_latest_save() {
        let mut editor = game();
        editor.solved = true;
        let mut state = Follow {
            seen: Some(game()),
            initial: None,
            saved: game(),
            rejected: Some(editor),
            returning: false,
            pending: None,
        };
        assert_eq!(state.decide(), Some(Update::Progress));
        state.saved.recorded = true;
        assert_eq!(state.decide(), Some(Update::Progress));
        state.saved.solved = true;
        assert_eq!(state.decide(), Some(Update::Win));
        state.saved.instance = "replacement".into();
        assert_eq!(state.decide(), None);
        state.saved.instance = state.seen.as_ref().unwrap().instance.clone();
        state.rejected = Some(game());
        assert_eq!(state.decide(), None);
        state.saved.solved = false;
        assert_eq!(state.decide(), Some(Update::Progress));
        state.seen = Some(state.saved.clone());
        assert_eq!(state.decide(), None);
    }

    #[test]
    fn matching_undos_after_rejection_resume_only_an_uncounted_board() {
        let mut state = Follow {
            seen: Some(game()),
            initial: None,
            saved: game(),
            rejected: Some(game()),
            returning: true,
            pending: None,
        };
        assert_eq!(state.decide(), Some(Update::Resume));
        state.saved.elapsed_ms += 1000;
        assert_eq!(state.decide(), Some(Update::Resume));
        state.pending = Some(game());
        assert_eq!(state.decide(), Some(Update::Clock));
        state.pending = None;
        state.rejected = None;
        assert_eq!(state.decide(), Some(Update::Clock));
        state.saved.recorded = true;
        state.seen = Some(state.saved.clone());
        state.rejected = Some(game());
        assert_eq!(state.decide(), None);
    }

    #[test]
    fn a_rejected_undo_in_the_active_editor_only_follows_a_longer_clock() {
        let mut saved = game();
        let decision = |saved: &Save| {
            serde_json::from_value::<Follow>(json!({
                "seen": game(), "saved": saved, "rejected": game()
            }))
            .unwrap()
            .decide()
        };
        assert_eq!(decision(&saved), None);
        saved.elapsed_ms += 1000;
        assert_eq!(decision(&saved), Some(Update::Clock));
    }

    #[test]
    fn only_a_return_to_the_uncounted_start_can_guard_a_pending_edit() {
        let start = game();
        let same = |initial: &Save, edit: &Save| {
            let input = json!({"op":"matchesStart", "args":[initial, edit]});
            crate::dispatch(input.to_string().as_bytes()).unwrap() == "true"
        };
        let mut undo = start.clone();
        undo.elapsed_ms += 1;
        assert!(same(&start, &undo));
        undo.hints_used += 1;
        assert!(!same(&start, &undo));
        let mut counted = start.clone();
        counted.recorded = true;
        assert!(!same(&start, &counted));
        assert!(!same(&counted, &counted));
        let mut solved = start.clone();
        solved.solved = true;
        assert!(!same(&solved, &solved));
        let mut other = start.clone();
        other.instance = "replacement".into();
        assert!(!same(&start, &other));
    }

    #[test]
    fn matching_an_initial_board_establishes_a_guard_after_active_undo() {
        let decide = |saved: &Save| {
            let comparison: Follow = serde_json::from_value(json!({
                "seen": null, "initial": game(), "saved": saved, "rejected": game()
            }))
            .unwrap();
            serde_json::to_value(comparison.decide()).unwrap()
        };
        let mut saved = game();
        assert_eq!(decide(&saved), json!("adopt"));
        saved.elapsed_ms += 1;
        assert_eq!(decide(&saved), json!("clock"));
        saved.recorded = true;
        assert_eq!(decide(&saved), json!("progress"));
        saved.solved = true;
        assert_eq!(decide(&saved), json!(null));
        let mut edit = game();
        edit.hints_used += 1;
        assert_eq!(decide(&edit), json!("progress"));
        edit.instance = "replacement".into();
        assert_eq!(decide(&edit), json!(null));
    }

    #[test]
    fn leaving_and_late_generation_do_not_replace_more_recent_progress() {
        let start = game();
        let mut newer = game();
        newer.hints_used += 1;
        assert!(start.can_follow(&newer));
        assert!(write(&start, &newer, game(), Reason::Edit).is_none());
        assert!(write(&start, &newer, game(), Reason::Leave).is_none());
        assert!(write(&start, &newer, game(), Reason::New).is_none());
        newer.instance = "replacement".into();
        assert!(!start.can_follow(&newer));
        assert!(write(&start, &newer, game(), Reason::Edit).is_none());
        let fresh = write(&start, &start, newer, Reason::New).unwrap();
        assert!(!fresh.save.recorded && !fresh.count);
    }

    #[test]
    fn leaving_only_advances_the_latest_unfinished_board() {
        let start = game();
        let mut edited = start.clone();
        edited.hints_used += 1;
        let mut leaving = start.clone();
        leaving.elapsed_ms += 1000;
        for solved in [false, true] {
            leaving.solved = solved;
            for latest in [&start, &edited] {
                let saved = write(&start, latest, leaving.clone(), Reason::Leave).unwrap();
                let mut expected = latest.clone();
                expected.elapsed_ms = leaving.elapsed_ms;
                assert_eq!(saved.save, expected);
                assert!(!saved.count);
            }
        }
        let mut blocked = edited.clone();
        blocked.recorded = true;
        assert!(write(&start, &blocked, leaving.clone(), Reason::Leave).is_none());
        blocked.solved = true;
        assert!(write(&start, &blocked, leaving.clone(), Reason::Leave).is_none());
        blocked.recorded = false;
        assert!(write(&start, &blocked, leaving.clone(), Reason::Leave).is_none());
        blocked = edited.clone();
        if let Progress::Numbers { cells, .. } = &mut blocked.progress {
            cells.pop();
        }
        assert!(write(&start, &blocked, leaving.clone(), Reason::Leave).is_none());
        blocked = edited.clone();
        blocked.difficulty = Difficulty::Free(Band::Easy);
        assert!(write(&start, &blocked, leaving.clone(), Reason::Leave).is_none());
        blocked = edited.clone();
        blocked.instance = "replacement".into();
        assert!(write(&start, &blocked, leaving.clone(), Reason::Leave).is_none());
        blocked.elapsed_ms = leaving.elapsed_ms;
        assert!(write(&start, &edited, blocked, Reason::Leave).is_none());
        assert!(
            Checkpoint {
                seen: Some(start),
                stored: None,
                had_save: true,
                next: leaving,
                reason: Reason::Leave
            }
            .decide()
            .is_none()
        );
    }

    #[test]
    fn closing_a_tab_keeps_undo_in_the_other_tab_and_cannot_rewind_its_timer() {
        let start = game();
        let mut later = game();
        later.elapsed_ms += 1000;
        assert!(!start.can_follow(&later));
        assert!(write(&start, &start, later.clone(), Reason::Edit).is_none());
        assert!(write(&start, &later, start.clone(), Reason::Leave).is_none());
        let mut edit = game();
        edit.hints_used += 1;
        let saved = write(&start, &later, edit, Reason::Edit).unwrap();
        assert_eq!(saved.save.elapsed_ms, later.elapsed_ms);
        assert!(start.can_follow(&saved.save));
    }

    #[test]
    fn clock_corrections_only_extend_the_same_unfinished_position() {
        let start = game();
        let mut later = start.clone();
        later.elapsed_ms = 30000;
        let saved = write(&start, &start, later.clone(), Reason::Clock).unwrap();
        assert!(!saved.count);
        assert_eq!(saved.save, later);
        assert_eq!(start.update_from(&later), Some(Update::Clock));
        assert_eq!(later.update_from(&start), None);
        assert!(write(&later, &later, start.clone(), Reason::Clock).is_none());
        let mut edited = start.clone();
        edited.hints_used += 1;
        assert_eq!(start.update_from(&edited), Some(Update::Progress));
        assert!(write(&edited, &edited, later.clone(), Reason::Clock).is_none());
        let mut finished = start;
        finished.solved = true;
        later.solved = true;
        assert_eq!(finished.update_from(&later), None);
        assert!(write(&finished, &finished, later, Reason::Clock).is_none());
    }

    #[test]
    fn separate_dimensions_and_requested_band_survive_a_round_trip() {
        let instance = json!({
            "n": 3, "digitClues": vec![Value::Null; 9], "letterClues": vec![Value::Null; 9]
        });
        let s = json!({
            "type": "grecolatin", "difficulty": "daily", "instance": instance.to_string(),
            "digits": [0,-1,-1,-1,-1,-1,-1,-1,-1], "letters": [-1,2,-1,-1,-1,-1,-1,-1,-1],
            "elapsedMs": 30, "hintsUsed": 1,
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
