import { call } from '#game';

/** Accumulate exact-cover rows in insertion order for the Rust solver. */
export class Dlx {
  private readonly rows: [number, number[]][] = [];

  constructor(private readonly columns: number) {}

  addRow(rowId: number, cols: number[]): void {
    if (!cols.length) throw new Error('addRow(' + rowId + '): empty column list');
    if (cols.some((c) => c < 0 || c >= this.columns)) throw new RangeError('column out of range');
    if (new Set(cols).size !== cols.length) throw new Error('duplicate column index');
    this.rows.push([rowId, [...cols]]);
  }

  solve(limit = Infinity): number[][] {
    return call('exactCover', [this.columns, this.rows, limit]);
  }
}
