use multilogic::{Band, Puzzle, generate};
use serde::Deserialize;

#[derive(Deserialize)]
struct Example {
    #[serde(rename = "type")]
    kind: String,
    difficulty: Band,
    seed: String,
    instance: String,
    solution: String,
    achieved: Band,
}

#[test]
fn original_boards() {
    let rows: Vec<Example> =
        serde_json::from_str(include_str!("../../../tests/compat/replays.json")).unwrap();
    let mut count = 0;
    for row in rows {
        let Ok(puzzle) = serde_json::from_value::<Puzzle>(row.kind.clone().into()) else {
            continue;
        };
        let board = generate(puzzle, row.difficulty, &row.seed).unwrap();
        assert_eq!(board.instance, row.instance, "{}", row.seed);
        assert_eq!(board.solution, row.solution);
        assert_eq!(board.achieved_difficulty, row.achieved);
        count += 1;
    }
    assert_eq!(count, 20);
}
