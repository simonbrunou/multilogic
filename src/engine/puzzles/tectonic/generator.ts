import { build, type Generated } from '../../core/generate';
import type { Difficulty } from '../../core/types';
import type { PRNG } from '../../core/prng';
import type { TectonicInstance } from './types';

type GeneratedTectonic = Generated<TectonicInstance>;

export function generateForDifficulty(prng: PRNG, target: Difficulty, width = 5, height = 5): GeneratedTectonic {
  return build({ kind: 'tectonicCandidate', width, height }, prng, target);
}
