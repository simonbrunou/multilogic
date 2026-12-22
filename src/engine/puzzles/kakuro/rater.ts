import { call } from '#game';
import type { TechniqueTrace } from '../../core/technique-rating';
import type { KakuroInstance } from './types';
import { kakuro } from './index';

export const { rate } = kakuro;

export function solveWithTechniques(inst: KakuroInstance): TechniqueTrace {
  return call('kakuroTrace', inst);
}
