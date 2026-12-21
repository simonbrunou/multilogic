//! Deterministic game rules. Call the typed API directly or use the same
//! JSON protocol in native replay, WebAssembly and browser tests.
mod model;
mod rng;
#[cfg(target_arch = "wasm32")]
mod wasm;
pub mod yakuso;

pub use model::{Band, Board, Generated, Hint, Instance, Move, Puzzle, Solved};
pub use rng::Rng;
use serde::{Deserialize, Serialize};

pub fn generate(puzzle: Puzzle, difficulty: Band, seed: &str) -> Result<Board, String> {
    let rng = &mut Rng::new(seed);
    match puzzle {
        Puzzle::Yakuso => yakuso::generate(rng, difficulty)?.board(","),
    }
}

#[derive(Deserialize)]
#[serde(tag = "op", content = "args", rename_all = "camelCase")]
enum Request {
    Generate(Puzzle, Band, String),
    Seed(Vec<u16>),
    Draw(Rng),
    Shuffle(Rng, usize),
    Build(Puzzle, Rng, Band, bool, Option<(usize, usize)>),
    Solve(Instance, usize),
    Hint(Instance, Vec<i16>),
    Rate(Instance),
    Invalid(Instance, Move),
    YakusoEffort(yakuso::Instance, Option<usize>),
    YakusoCaps(yakuso::Instance),
    YakusoComplete(yakuso::Instance, Vec<u8>),
    YakusoSatisfied(yakuso::Instance, Vec<i32>),
    ColumnSums(Vec<u8>, usize),
    Combinations(usize, usize),
}

fn encode(value: impl Serialize) -> Result<String, String> {
    serde_json::to_string(&value).map_err(|error| error.to_string())
}

pub fn dispatch(json: &[u8]) -> Result<String, String> {
    let request = serde_json::from_slice(json).map_err(|e| e.to_string())?;
    match request {
        Request::Generate(puzzle, band, seed) => encode(generate(puzzle, band, &seed)?),
        Request::Seed(units) => encode(Rng::from_units(&units)),
        Request::Draw(mut rng) => encode((rng.word(), rng)),
        Request::Shuffle(mut rng, n) => encode((rng.order(n), rng)),
        Request::Build(puzzle, mut rng, band, single, _size) => match puzzle {
            Puzzle::Yakuso => {
                let build = if single {
                    yakuso::candidate
                } else {
                    yakuso::generate
                };
                encode((build(&mut rng, band), rng))
            }
        },
        Request::Solve(p, limit) => encode(p.solve(limit)),
        Request::Hint(p, cells) => encode(p.hint(&cells)),
        Request::Rate(p) => encode(p.rate()),
        Request::Invalid(p, m) => encode(p.invalid(m)),
        Request::YakusoEffort(p, cap) => encode(p.effort(cap.unwrap_or(usize::MAX))),
        Request::YakusoCaps(p) => encode(p.caps()),
        Request::YakusoComplete(p, grid) => encode(p.complete(&grid)),
        Request::YakusoSatisfied(p, sums) => encode(p.satisfied(&sums)),
        Request::ColumnSums(grid, cols) => encode(yakuso::column_sums(&grid, cols)),
        Request::Combinations(n, k) => encode(yakuso::combinations(n, k)),
    }
}
