import { call } from '#game';

interface Position { grid: number[]; cand: number[][] }
interface Context<I> { inst: I; grid: number[]; cand: Set<number>[] }

export function context<I>(op: string, inst: I): Context<I> {
  const { grid, cand } = call<Position>(op, inst);
  return { inst, grid, cand: cand.map((digits) => new Set(digits)) };
}

export function technique<I>(op: string, rank: number) {
  return (ctx: Context<I>): boolean => {
    const position = { grid: ctx.grid, cand: ctx.cand.map((digits) => [...digits]) };
    const [changed, next] = call<[boolean, Position]>(op, [ctx.inst, position, rank]);
    ctx.grid = next.grid;
    ctx.cand = next.cand.map((digits) => new Set(digits));
    return changed;
  };
}
