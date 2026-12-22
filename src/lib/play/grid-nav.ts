import { call } from '#game';

interface GridKeyboardOptions {
  cols: number;
  total: number;
  focusable: (i: number) => boolean;
  selected: number | null;
  onselect: (i: number) => void;
}

/** Rust chooses the next playable cell. Move DOM focus only on a grid key. */
export function gridKeyboard(options: GridKeyboardOptions) {
  return (node: HTMLElement) => {
    let current = options.selected;
    function onKeydown(event: KeyboardEvent) {
      if (!event.key.startsWith('Arrow')) return;
      const buttons = Array.from({ length: options.total }, (_, i) => options.focusable(i));
      const next = call<number | null>('navigate', [current, options.cols, buttons, event.key]);
      if (next === null) return;
      event.preventDefault();
      if (next === current) return;
      // Two key presses can arrive before Svelte updates the selection.
      current = next;
      options.onselect(next);
      node.querySelector<HTMLElement>('[data-cell="' + next + '"]')?.focus();
    }
    node.addEventListener('keydown', onKeydown);
    return () => node.removeEventListener('keydown', onKeydown);
  };
}
