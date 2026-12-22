use super::{Cell, zeros};
use crate::{Instance, kakuro, sudoku, tectonic};

fn neighbors(cells: &[Cell], peers: &[Vec<usize>], bad: &mut [bool]) {
    for (i, cell) in cells.iter().enumerate() {
        if cell.0 == 0 {
            continue;
        }
        for &peer in &peers[i] {
            if cells[peer].0 == cell.0 {
                bad[i] = true;
                bad[peer] = true;
            }
        }
    }
}

fn check_run(p: &kakuro::Instance, run: &kakuro::Run, cells: &[Cell], bad: &mut [bool]) {
    let mut counts = [0; 10];
    let mut sum = 0;
    for &i in &run.cells {
        let v = cells[i].0 as usize;
        counts[v] += 1;
        sum += v;
    }
    let wrong_sum = counts[0] == 0 && run.target(p).is_some_and(|t| sum != usize::from(t));
    for &i in &run.cells {
        let v = cells[i].0 as usize;
        if wrong_sum || (v != 0 && counts[v] > 1) {
            bad[i] = true;
        }
    }
}

pub fn conflicts(p: &Instance, cells: &[Cell]) -> Vec<usize> {
    let mut bad = vec![false; cells.len()];
    match p {
        Instance::Sudoku(_) => neighbors(cells, &sudoku::LAYOUT.peers, &mut bad),
        Instance::Tectonic(p) => neighbors(cells, &tectonic::Layout::new(p).peers, &mut bad),
        Instance::Kakuro(p) => {
            for run in p.runs() {
                check_run(p, &run, cells, &mut bad);
            }
        }
        Instance::Yakuso(p) => zeros::conflicts(p, cells, &mut bad),
        Instance::Grecolatin(_) => unreachable!("Greco-Latin has two dimensions"),
    }
    (0..bad.len()).filter(|&i| bad[i]).collect()
}
