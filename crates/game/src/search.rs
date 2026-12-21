//! Row-major search for Tectonic and Kakuro. A fill shuffles every
//! digit before testing legality. Dead ends also consume random draws.
use crate::{Rng, Solved};

pub fn ordered(
    grid: &mut [u8],
    sizes: &[usize],
    limit: usize,
    rng: Option<&mut Rng>,
    permits: impl Fn(&[u8], usize, u8) -> bool,
) -> Solved {
    let mut search = Search {
        sizes,
        limit,
        rng,
        permits,
        result: Solved::default(),
    };
    search.visit(grid, 0);
    search.result
}

struct Search<'a, F> {
    sizes: &'a [usize],
    limit: usize,
    rng: Option<&'a mut Rng>,
    permits: F,
    result: Solved,
}

impl<F: Fn(&[u8], usize, u8) -> bool> Search<'_, F> {
    fn visit(&mut self, grid: &mut [u8], mut i: usize) {
        if self.result.count >= self.limit {
            return;
        }
        while i < grid.len() && (grid[i] != 0 || self.sizes[i] == 0) {
            i += 1;
        }
        if i == grid.len() {
            self.result.record(grid);
            return;
        }
        let mut digits = [1, 2, 3, 4, 5, 6, 7, 8, 9];
        let values = &mut digits[..self.sizes[i]];
        if let Some(rng) = &mut self.rng {
            rng.shuffle(values);
        }
        for &d in values.iter() {
            if !(self.permits)(grid, i, d) {
                continue;
            }
            grid[i] = d;
            self.visit(grid, i + 1);
            grid[i] = 0;
            if self.result.count >= self.limit {
                break;
            }
        }
    }
}
