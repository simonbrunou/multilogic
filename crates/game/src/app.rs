//! Player-facing identifiers and selection rules. The browser supplies the UTC
//! date, clock and source of entropy. It also owns translation and the clipboard.
use crate::Band;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Debug, PartialEq, Eq)]
pub struct Link {
    #[serde(rename = "type")]
    pub puzzle: String,
    pub date: String,
}

#[derive(Serialize)]
pub struct Daily {
    pub slot: String,
    pub seed: String,
    pub hash: String,
}

impl Link {
    pub fn daily(&self) -> Daily {
        let Self { puzzle, date } = self;
        Daily {
            slot: format!("daily:{puzzle}:{date}"),
            seed: format!("{puzzle}|daily|{date}"),
            hash: format!("#{puzzle}:{date}"),
        }
    }

    /// Keep the original URL grammar, including links passed without '#'.
    pub fn decode(hash: &str) -> Option<Self> {
        let (puzzle, date) = hash.strip_prefix('#').unwrap_or(hash).split_once(':')?;
        if puzzle.is_empty()
            || !puzzle.bytes().all(|c| c.is_ascii_lowercase())
            || date.len() != 10
            || !date.bytes().enumerate().all(|(i, b)| match i {
                4 | 7 => b == b'-',
                _ => b.is_ascii_digit(),
            })
        {
            return None;
        }
        Some(Self {
            puzzle: puzzle.into(),
            date: date.into(),
        })
    }
}

/// Pick an index so the bundle's serialized boards stay in browser memory.
/// Equal distances retain their original bundle order, even across bands.
pub fn fallback(
    entries: &[(String, Band)],
    puzzle: &str,
    target: Band,
    seed: &[u16],
) -> Option<usize> {
    let mut best = u8::MAX;
    let mut choices = Vec::new();
    for (i, (kind, achieved)) in entries.iter().enumerate() {
        if kind != puzzle {
            continue;
        }
        let distance = target.distance(*achieved);
        if distance < best {
            choices.clear();
            best = distance;
        }
        if distance == best {
            choices.push(i);
        }
    }
    let hash = seed
        .iter()
        .fold(0_u32, |h, &c| h.wrapping_mul(31).wrapping_add(c.into()));
    (!choices.is_empty()).then(|| choices[hash as usize % choices.len()])
}

pub fn elapsed(ms: u64) -> String {
    let s = ms / 1_000;
    format!("{}:{:02}", s / 60, s % 60)
}

/// Left and right follow reading order. Up and down stay in one column.
/// An edge keeps focus on the current cell. A stale selection re-enters at
/// the first available button.
pub fn navigate(
    selected: Option<usize>,
    cols: usize,
    buttons: &[bool],
    key: &str,
) -> Option<usize> {
    let (forward, step) = match key {
        "ArrowLeft" => (false, 1),
        "ArrowRight" => (true, 1),
        "ArrowUp" if cols > 0 => (false, cols),
        "ArrowDown" if cols > 0 => (true, cols),
        _ => return None,
    };
    let Some(current) = selected.filter(|&i| buttons.get(i) == Some(&true)) else {
        return buttons.iter().position(|&button| button);
    };
    let mut i = current;
    loop {
        let next = if forward {
            i.checked_add(step)
        } else {
            i.checked_sub(step)
        };
        let Some(next) = next.filter(|&j| j < buttons.len()) else {
            return Some(current);
        };
        if buttons[next] {
            return Some(next);
        }
        i = next;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn arrow_keys_skip_walls_and_recover_a_locked_selection() {
        let buttons = [false, true, true, true, false, false, false, true, false];
        let go = |i, key| navigate(i, 3, &buttons, key);
        assert_eq!(go(None, "ArrowUp"), Some(1));
        assert_eq!(go(Some(4), "ArrowRight"), Some(1));
        assert_eq!(go(Some(2), "ArrowRight"), Some(3));
        assert_eq!(go(Some(3), "ArrowLeft"), Some(2));
        assert_eq!(go(Some(1), "ArrowDown"), Some(7));
        assert_eq!(go(Some(7), "ArrowUp"), Some(1));
        assert_eq!(go(Some(2), "ArrowDown"), Some(2));
        assert_eq!(go(Some(2), "Tab"), None);
        assert_eq!(navigate(None, 3, &[false; 9], "ArrowLeft"), None);
    }

    #[test]
    fn old_links_keep_the_same_slot_and_seed() {
        let link = Link::decode("#kakuro:2024-02-29").unwrap();
        let daily = link.daily();
        assert_eq!(daily.slot, "daily:kakuro:2024-02-29");
        assert_eq!(daily.seed, "kakuro|daily|2024-02-29");
        assert_eq!(daily.hash, "#kakuro:2024-02-29");
        assert_eq!(Link::decode("kakuro:2024-02-29").unwrap(), link);
        for bad in [
            "#Kakuro:2024-02-29",
            "#:2024-02-29",
            "kakuro:2024/02/29",
            "##a:2024-02-29",
            "a:2024-02-299",
        ] {
            assert_eq!(Link::decode(bad), None);
        }
        assert_eq!(elapsed(3_604_999), "60:04");
    }

    #[test]
    fn a_tie_uses_both_achieved_bands_in_bundle_order() {
        let entries = [
            ("sudoku".to_owned(), Band::Medium),
            ("yakuso".to_owned(), Band::Hard),
            ("yakuso".to_owned(), Band::Easy),
            ("yakuso".to_owned(), Band::Expert),
        ];
        let choose = |name, seed: &str| {
            fallback(
                &entries,
                name,
                Band::Medium,
                &seed.encode_utf16().collect::<Vec<_>>(),
            )
        };
        assert_eq!(choose("yakuso", "0"), Some(1));
        assert_eq!(choose("yakuso", "1"), Some(2));
        assert_eq!(choose("tectonic", "1"), None);
    }
}
