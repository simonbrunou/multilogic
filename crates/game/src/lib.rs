//! Deterministic game rules. Call the typed API directly or use the same
//! JSON protocol in native replay, WebAssembly and browser tests.
mod model;
mod rng;
#[cfg(target_arch = "wasm32")]
mod wasm;
pub mod yakuso;

pub use model::{Band, Board, Generated, Hint, Puzzle, Solved};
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
}

fn encode(value: impl Serialize) -> Result<String, String> {
    serde_json::to_string(&value).map_err(|error| error.to_string())
}

pub fn dispatch(json: &[u8]) -> Result<String, String> {
    let request = serde_json::from_slice(json).map_err(|e| e.to_string())?;
    match request {
        Request::Generate(puzzle, band, seed) => encode(generate(puzzle, band, &seed)?),
    }
}
