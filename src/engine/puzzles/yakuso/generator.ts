import { candidate, type Generated } from '../../core/generate';
import type { Difficulty } from '../../core/types';
import type { PRNG } from '../../core/prng';
import type { YakusoInstance } from './types';

type GeneratedYakuso = Generated<YakusoInstance>;

export function generateForDifficulty(prng: PRNG, target: Difficulty): GeneratedYakuso {
  return candidate('yakuso', prng, target);
}
