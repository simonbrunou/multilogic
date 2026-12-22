import { call } from '#game';
import type { TechniqueTrace } from '../../core/technique-rating';
import type { TectonicInstance } from './types';
import { tectonic } from './index';

export const { rate } = tectonic;

export function solveWithTechniques(inst: TectonicInstance): TechniqueTrace {
  return call('tectonicTrace', inst);
}
