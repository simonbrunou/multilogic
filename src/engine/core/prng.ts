import { call } from '#game';

/** A caller can keep drawing after a Rust generator consumes part of a stream. */
export interface PRNG {
  words: number[];
  next(): number;
  int(n: number): number;
  shuffle<T>(arr: T[]): T[];
  pick<T>(arr: T[]): T;
}

export function advance<T>(prng: PRNG, op: string, args: unknown): T {
  const [result, words] = call<[T, number[]]>(op, args);
  prng.words = words;
  return result;
}

export function createPrng(seed: string | number): PRNG {
  const str = typeof seed === 'number' ? 'n:' + seed : seed;
  const units = Array.from({ length: str.length }, (_, i) => str.charCodeAt(i));
  const next = () => advance<number>(prng, 'draw', prng.words) / 4294967296;
  const prng: PRNG = {
    words: call('seed', units),
    next,
    int(n: number) {
      if (n <= 0) throw new RangeError('int(n) requires n > 0, got ' + n);
      return Math.floor(next() * n);
    },
    shuffle<T>(arr: T[]): T[] {
      const order = advance<number[]>(prng, 'shuffle', [prng.words, arr.length]);
      const copy = arr.slice();
      for (let i = 0; i < order.length; i++) arr[i] = copy[order[i]];
      return arr;
    },
    pick<T>(arr: T[]): T {
      if (arr.length === 0) throw new RangeError('pick() requires a non-empty array');
      return arr[Math.floor(next() * arr.length)];
    }
  };
  return prng;
}

export function deriveSeed(...parts: (string | number)[]): string {
  return parts.map(String).join('|');
}
