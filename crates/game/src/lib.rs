//! Deterministic game rules. Call the typed API directly or use the same
//! JSON protocol in native replay, WebAssembly and browser tests.
pub mod app;
pub mod dlx;
pub mod grecolatin;
pub mod kakuro;
mod model;
pub mod play;
mod rng;
pub mod save;
mod search;
pub mod sudoku;
pub mod techniques;
pub mod tectonic;
#[cfg(target_arch = "wasm32")]
mod wasm;
pub mod yakuso;

pub use model::{Band, Board, Generated, Hint, Instance, Move, Puzzle, Solved};
pub use rng::Rng;
use serde::{Deserialize, Serialize};

pub fn generate(puzzle: Puzzle, difficulty: Band, seed: &str) -> Result<Board, String> {
    generate_with_rng(puzzle, difficulty, &mut Rng::new(seed))
}

fn generate_with_rng(puzzle: Puzzle, difficulty: Band, rng: &mut Rng) -> Result<Board, String> {
    match puzzle {
        Puzzle::Sudoku => {
            let g = sudoku::generate(rng, difficulty)?;
            Ok(Board {
                instance: model::digits(&g.instance.givens, ""),
                solution: model::digits(&g.solution, ""),
                achieved_difficulty: g.difficulty,
            })
        }
        Puzzle::Yakuso => yakuso::generate(rng, difficulty)?.board(","),
        Puzzle::Tectonic => tectonic::generate(rng, difficulty)?.board(","),
        Puzzle::Kakuro => kakuro::generate(rng, difficulty)?.board(","),
        Puzzle::Grecolatin => {
            let g = grecolatin::generate(rng, difficulty, 5)?;
            Ok(Board {
                instance: encode(g.instance)?,
                solution: String::new(),
                achieved_difficulty: g.difficulty,
            })
        }
    }
}

// Native replay accepts text. The worker preserves arbitrary JavaScript strings.
#[derive(Deserialize)]
#[serde(untagged)]
enum Seed {
    Text(String),
    Units(Vec<u16>),
}

// The TypeScript adapters can request one candidate or the full difficulty
// search. Greco-Latin always searches and accepts a custom square order.
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Build {
    Rated { puzzle: Puzzle },
    SudokuCandidate,
    YakusoCandidate,
    KakuroCandidate { width: usize, height: usize },
    TectonicCandidate { width: usize, height: usize },
    Grecolatin { order: usize },
}

impl Build {
    fn run(self, mut rng: Rng, band: Band) -> Result<String, String> {
        match self {
            Self::Rated { puzzle } => match puzzle {
                Puzzle::Sudoku => encode((sudoku::generate(&mut rng, band), rng)),
                Puzzle::Kakuro => encode((kakuro::generate(&mut rng, band), rng)),
                Puzzle::Grecolatin => encode((grecolatin::generate(&mut rng, band, 5), rng)),
                Puzzle::Tectonic => encode((tectonic::generate(&mut rng, band), rng)),
                Puzzle::Yakuso => encode((yakuso::generate(&mut rng, band), rng)),
            },
            Self::SudokuCandidate => {
                encode((Ok::<_, String>(sudoku::candidate(&mut rng, band)), rng))
            }
            Self::YakusoCandidate => encode((yakuso::candidate(&mut rng, band), rng)),
            Self::KakuroCandidate { width, height } => {
                encode((kakuro::candidate(&mut rng, (width, height)), rng))
            }
            Self::TectonicCandidate { width, height } => {
                encode((tectonic::candidate(&mut rng, band, (width, height)), rng))
            }
            Self::Grecolatin { order } => {
                encode((grecolatin::generate(&mut rng, band, order), rng))
            }
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "op", content = "args", rename_all = "camelCase")]
enum Request {
    Resume(serde_json::Value, Puzzle, bool),
    Follow(Box<save::Follow>),
    MatchesStart(Box<save::Save>, Box<save::Save>),
    Checkpoint(Box<save::Checkpoint>),
    Stale(String, Vec<String>, serde_json::Value),
    Stats(serde_json::Value, Option<u64>),
    Daily(app::Link),
    Navigate(Option<usize>, usize, Vec<bool>, String),
    DecodeShare(String),
    Elapsed(u64),
    Fallback(Vec<(String, Band)>, String, Band, Vec<u16>),
    Generate(Puzzle, Band, Seed),
    Seed(Vec<u16>),
    Draw(Rng),
    Shuffle(Rng, usize),
    Build(Build, Rng, Band),
    Solve(Instance, usize),
    Hint(Instance, Vec<i16>),
    Rate(Instance),
    Invalid(Instance, Move),
    Play(
        Instance,
        Vec<u8>,
        Option<play::History<play::Cell>>,
        play::Action,
    ),
    YakusoEffort(yakuso::Instance, Option<usize>),
    YakusoCaps(yakuso::Instance),
    YakusoComplete(yakuso::Instance, Vec<u8>),
    YakusoSatisfied(yakuso::Instance, Vec<i32>),
    ColumnSums(Vec<u8>, usize),
    Combinations(usize, usize),
    TectonicRegions(usize, usize, Rng),
    TectonicFill(tectonic::Instance, Rng),
    TectonicGroups(Vec<usize>),
    KingNeighbors(usize, usize, usize),
    TectonicPosition(tectonic::Instance),
    TectonicStep(tectonic::Instance, techniques::Position, usize),
    TectonicTrace(tectonic::Instance),
    GrecoSquare(usize, Rng),
    GrecoPlay(
        grecolatin::Instance,
        Option<play::History<play::greco::Cell>>,
        play::greco::Action,
    ),
    GrecoCandidates(grecolatin::Instance),
    GrecoResidual(grecolatin::Instance),
    GrecoHint(grecolatin::Instance, Vec<i16>),
    GrecoValidate(usize, Vec<u8>),
    GrecoMerge(grecolatin::Instance, Vec<i16>),
    KakuroRuns(usize, usize, Vec<bool>, kakuro::Direction),
    KakuroFill(kakuro::Instance, Rng),
    KakuroClues(kakuro::Instance, Vec<u8>),
    KakuroChoices(kakuro::Constraint, Vec<u8>),
    KakuroPosition(kakuro::Instance),
    KakuroTrace(kakuro::Instance),
    KakuroStep(kakuro::Instance, techniques::Position, usize),
    KakuroSolved(kakuro::Instance, techniques::Position),
    ExactCover(usize, Vec<(usize, Vec<usize>)>, Option<usize>),
    SudokuFull(Rng),
    SudokuLayout,
    SudokuColumns(usize, u8),
    SudokuFromSolution(Vec<usize>),
    SudokuCandidates(Vec<u8>),
    SudokuStep(techniques::Position, sudoku::Technique),
    SudokuTrace(Vec<u8>),
}

fn encode(value: impl Serialize) -> Result<String, String> {
    serde_json::to_string(&value).map_err(|error| error.to_string())
}

pub fn dispatch(json: &[u8]) -> Result<String, String> {
    let request = serde_json::from_slice(json).map_err(|e| e.to_string())?;
    match request {
        Request::Resume(data, puzzle, daily) => encode(save::Save::resume(data, puzzle, daily)),
        Request::Follow(state) => encode(state.decide()),
        Request::MatchesStart(start, edit) => encode(start.matches_start(&edit)),
        Request::Checkpoint(checkpoint) => encode(checkpoint.decide()),
        Request::Stale(slot, keep, data) => encode(save::stale(&slot, &keep, &data)),
        Request::Stats(data, ms) => {
            let mut stats = save::Stats::from_stored(data);
            if let Some(ms) = ms {
                stats.record(ms);
            }
            encode(stats)
        }
        Request::Daily(link) => encode(link.daily()),
        Request::Navigate(selected, cols, buttons, key) => {
            encode(app::navigate(selected, cols, &buttons, &key))
        }
        Request::DecodeShare(hash) => encode(app::Link::decode(&hash)),
        Request::Elapsed(ms) => encode(app::elapsed(ms)),
        Request::Fallback(entries, puzzle, target, seed) => {
            encode(app::fallback(&entries, &puzzle, target, &seed))
        }
        Request::Generate(puzzle, band, seed) => encode(match seed {
            Seed::Text(text) => generate(puzzle, band, &text)?,
            Seed::Units(units) => generate_with_rng(puzzle, band, &mut Rng::from_units(&units))?,
        }),
        Request::Seed(units) => encode(Rng::from_units(&units)),
        Request::Draw(mut rng) => encode((rng.word(), rng)),
        Request::Shuffle(mut rng, n) => encode((rng.order(n), rng)),
        Request::Build(request, rng, band) => request.run(rng, band),
        Request::Solve(p, limit) => encode(p.solve(limit)),
        Request::Hint(p, cells) => encode(p.hint(&cells)),
        Request::Rate(p) => encode(p.rate()),
        Request::Invalid(p, m) => encode(p.invalid(m)),
        Request::Play(p, solution, prior, action) => {
            encode(play::apply(&p, &solution, prior, action)?)
        }
        Request::YakusoEffort(p, cap) => encode(p.effort(cap.unwrap_or(usize::MAX))),
        Request::YakusoCaps(p) => encode(p.caps()),
        Request::YakusoComplete(p, grid) => encode(p.complete(&grid)),
        Request::YakusoSatisfied(p, sums) => encode(p.satisfied(&sums)),
        Request::ColumnSums(grid, cols) => encode(yakuso::column_sums(&grid, cols)),
        Request::Combinations(n, k) => encode(yakuso::combinations(n, k)),
        Request::TectonicRegions(w, h, mut rng) => encode((tectonic::regions(w, h, &mut rng), rng)),
        Request::TectonicFill(p, mut rng) => encode((p.fill(&mut rng), rng)),
        Request::TectonicGroups(regions) => encode(tectonic::groups(&regions)),
        Request::KingNeighbors(i, w, h) => encode(tectonic::king_neighbors(i, w, h)),
        Request::TectonicPosition(p) => encode(tectonic::Layout::new(&p).position(&p.givens)),
        Request::TectonicStep(p, mut position, rank) => {
            let changed = tectonic::Layout::new(&p).step(&mut position, rank);
            encode((changed, position))
        }
        Request::TectonicTrace(p) => encode(tectonic::Layout::new(&p).trace(&p.givens)),
        Request::GrecoSquare(n, mut rng) => encode((grecolatin::square(n, &mut rng), rng)),
        Request::GrecoPlay(p, prior, action) => encode(play::greco::apply(&p, prior, action)?),
        Request::GrecoCandidates(p) => encode(p.candidates()),
        Request::GrecoResidual(p) => encode(p.residual()),
        Request::GrecoHint(p, cells) => encode(p.merge(&cells).suggest()),
        Request::GrecoValidate(n, cells) => encode(grecolatin::validate_grid(n, &cells)),
        Request::GrecoMerge(p, cells) => encode(p.merge(&cells).cells()),
        Request::KakuroRuns(w, h, black, dir) => encode(kakuro::runs(w, h, &black, dir)),
        Request::KakuroFill(p, mut rng) => encode((p.fill(&mut rng), rng)),
        Request::KakuroClues(p, grid) => encode(p.derive_clues(&grid)),
        Request::KakuroChoices(run, grid) => encode(run.choices(&grid)),
        Request::KakuroPosition(p) => encode(kakuro::Layout::new(&p, true).position()),
        Request::KakuroTrace(p) => encode(kakuro::Layout::new(&p, true).trace()),
        Request::KakuroStep(p, mut position, rank) => {
            let changed = kakuro::Layout::new(&p, true).step(&mut position, rank);
            encode((changed, position))
        }
        Request::KakuroSolved(p, pos) => encode(kakuro::Layout::new(&p, true).solved(&pos)),
        Request::ExactCover(columns, rows, limit) => {
            let mut cover = dlx::Dlx::new(columns);
            for (id, columns) in rows {
                cover.add_row(id, &columns)?;
            }
            encode(cover.solve(limit.unwrap_or(usize::MAX)))
        }
        Request::SudokuFull(mut rng) => encode((sudoku::full_grid(&mut rng), rng)),
        Request::SudokuLayout => encode(&*sudoku::LAYOUT),
        Request::SudokuColumns(i, d) => encode(sudoku::columns(i, d)),
        Request::SudokuFromSolution(rows) => encode(sudoku::from_solution(&rows)),
        Request::SudokuCandidates(grid) => encode(sudoku::position(&grid).cand),
        Request::SudokuStep(position, technique) => encode(sudoku::step(&position, technique)),
        Request::SudokuTrace(grid) => encode(sudoku::trace(&grid)),
    }
}
