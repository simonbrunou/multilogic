import { context, technique } from '../../core/position';
import type { TectonicInstance } from './types';

export const makeCtx = (inst: TectonicInstance) => context('tectonicPosition', inst);
export const nakedSingle = technique<TectonicInstance>('tectonicStep', 1);
export const hiddenSingleRegion = technique<TectonicInstance>('tectonicStep', 2);
export const nakedPairRegion = technique<TectonicInstance>('tectonicStep', 3);
export const kingPointing = technique<TectonicInstance>('tectonicStep', 4);
