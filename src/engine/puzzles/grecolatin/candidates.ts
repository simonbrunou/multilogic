import { call } from '#game';

type Clues = (number | null)[];
type Choices = { a: number; b: number }[];

/** A snapshot for the callers that inspect several cells of the same board. */
export function analyze(n: number, digitClues: Clues, letterClues: Clues): Choices[] {
  return call('grecoCandidates', { n, digitClues, letterClues });
}

export function candidatesAt(_n: number, choices: Choices[], _digits: Clues, _letters: Clues, i: number): Choices {
  return choices[i];
}
