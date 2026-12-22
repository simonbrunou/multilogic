import type { Component } from 'svelte';
import type { PuzzleType } from '../../engine/core/types';
import { sudoku } from '../../engine/puzzles/sudoku';
import { tectonic } from '../../engine/puzzles/tectonic';
import { kakuro } from '../../engine/puzzles/kakuro';
import { yakuso } from '../../engine/puzzles/yakuso';
import { SudokuGame } from '../game-core';
import { TectonicGame } from './tectonic-game';
import { KakuroGame } from './kakuro-game';
import { YakusoGame } from './yakuso-game';
import type { PlayableGame } from './playable';
import SudokuGrid from '../components/SudokuGrid.svelte';
import TectonicGrid from '../components/TectonicGrid.svelte';
import KakuroGrid from '../components/KakuroGrid.svelte';
import YakusoGrid from '../components/YakusoGrid.svelte';

export interface PlayUiEntry {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Grid: Component<any>;
  makeGame(instance: string, solution: string): PlayableGame;
}

export const PLAY_UI: Partial<Record<PuzzleType, PlayUiEntry>> = {
  sudoku: {
    Grid: SudokuGrid,
    makeGame: (i, s) => new SudokuGame(sudoku.deserializeInstance(i).givens, sudoku.deserializeSolution(s))
  },
  tectonic: {
    Grid: TectonicGrid,
    makeGame: (i, s) => new TectonicGame(tectonic.deserializeInstance(i), tectonic.deserializeSolution(s))
  },
  kakuro: {
    Grid: KakuroGrid,
    makeGame: (i, s) => new KakuroGame(kakuro.deserializeInstance(i), kakuro.deserializeSolution(s))
  },
  yakuso: {
    Grid: YakusoGrid,
    makeGame: (i, s) => new YakusoGame(yakuso.deserializeInstance(i), yakuso.deserializeSolution(s))
  }
};
