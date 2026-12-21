import { call } from '#game';
import { daily } from './daily';
import { puzzleName, tr, type Locale } from './i18n/messages';

interface ShareData {
  type: string;
  date: string;
  timeMs: number;
  hints: number;
}

export function formatTime(ms: number): string {
  return call('elapsed', Math.max(0, Math.floor(ms)));
}

export function shareText(d: ShareData, loc: Locale = 'fr'): string {
  const hints = tr(loc, 'share.hints', { count: d.hints });
  return `Multilogic ${puzzleName(loc, d.type)} · ${d.date} · ${formatTime(d.timeMs)} · ${hints}`;
}

export function encodeShare(x: { type: string; date: string }): string {
  return daily(x.type, x.date).hash;
}

export function decodeShare(hash: string): { type: string; date: string } | null {
  return call('decodeShare', hash);
}
