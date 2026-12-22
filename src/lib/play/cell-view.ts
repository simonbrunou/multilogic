import '../styles/notes.css';
import type { PlayableGame } from './playable';
import { t } from '../i18n';

/** Read notes and digits together so a pencil edit redraws an empty cell. */
export function cellView(game: PlayableGame, cols: number, _tick: number) {
  return game.cells.map((value, i) => {
    const marks = [...game.notes[i]].sort((a, b) => a - b);
    const empty = marks.length ? t('toolbar.notes') + ' ' + marks.join(', ') : t('aria.empty');
    const label = t('aria.cellAt', {
      row: Math.floor(i / cols) + 1,
      col: (i % cols) + 1,
      value: value === 0 ? empty : String(Math.max(0, value))
    });
    return { value, label, notes: marks.join('') };
  });
}
