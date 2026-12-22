import { build, type Generated } from '../../core/generate';
import type { Difficulty } from '../../core/types';
import type { PRNG } from '../../core/prng';
import type { KakuroInstance } from './types';

type GeneratedKakuro = Generated<KakuroInstance>;

export function generateForDifficulty(prng: PRNG, target: Difficulty, width = 6, height = 6): GeneratedKakuro {
  return build({ kind: 'kakuroCandidate', width, height }, prng, target);
}
