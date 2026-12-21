use serde::{Deserialize, Serialize};

/// Four sfc32 words in draw order. We also pass this state across the JS
/// boundary when a caller wants to keep drawing from the same stream.
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Rng(pub [u32; 4]);

impl Rng {
    pub fn new(seed: &str) -> Self {
        Self::from_units(&seed.encode_utf16().collect::<Vec<_>>())
    }

    /// The original generator hashes JS string length and UTF-16 code units.
    pub fn from_units(units: &[u16]) -> Self {
        let mut h = 1_779_033_703 ^ units.len() as u32;
        for &unit in units {
            h = (h ^ u32::from(unit))
                .wrapping_mul(3_432_918_353)
                .rotate_left(13);
        }
        Self(std::array::from_fn(|_| {
            h = (h ^ (h >> 16)).wrapping_mul(2_246_822_507);
            h = (h ^ (h >> 13)).wrapping_mul(3_266_489_909);
            h ^= h >> 16;
            h
        }))
    }

    pub fn word(&mut self) -> u32 {
        let [a, b, c, d] = self.0;
        let t = a.wrapping_add(b).wrapping_add(d);
        self.0 = [
            b ^ (b >> 9),
            c.wrapping_mul(9),
            c.rotate_left(21).wrapping_add(t),
            d.wrapping_add(1),
        ];
        t
    }

    pub fn index(&mut self, n: usize) -> usize {
        assert!(n > 0);
        ((u64::from(self.word()) * n as u64) >> 32) as usize
    }

    pub fn shuffle<T>(&mut self, values: &mut [T]) {
        for i in (1..values.len()).rev() {
            values.swap(i, self.index(i + 1));
        }
    }

    pub fn order(&mut self, n: usize) -> Vec<usize> {
        let mut indices: Vec<_> = (0..n).collect();
        self.shuffle(&mut indices);
        indices
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replay_typescript_words_and_shuffle() {
        let mut rng = Rng::new("élève|🔎");
        let draws: [u32; 6] = std::array::from_fn(|_| rng.word());
        assert_eq!(
            draws,
            [
                3087687489, 3134730330, 3718739798, 3136234054, 4085330714, 3058399349
            ]
        );
        let mut numbers = [1, 2, 3, 4, 5, 6, 7, 8, 9];
        rng.shuffle(&mut numbers);
        assert_eq!(numbers, [2, 3, 8, 9, 6, 5, 4, 1, 7]);
        assert_eq!(Rng::new("").word(), 4129203856);
        assert_eq!(Rng::new("n:1").word(), 3915199131);
    }
}
