import { call } from '#game';
import type { Difficulty } from '../../core/types';
import type { GrecoLatinInstance } from './types';

export function residualFreeRatio(inst: GrecoLatinInstance): number {
  return call('grecoResidual', inst);
}

export function rate(instance: GrecoLatinInstance): Difficulty {
  return call('rate', { type: 'grecolatin', instance });
}
