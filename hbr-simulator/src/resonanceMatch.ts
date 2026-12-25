/** 共鳴アビリティの所持スタイルと、本体スタイルの属性一致を調べる(属性は styles.json) */
import styles from './data/styles.json' with { type: 'json' };
import { resonanceList } from './engine/resonance.ts';

export function resonanceMatch(name: string, element: string | null) {
  const r = resonanceList.find((x) => x.name === name) as { style?: string; holders?: string[] } | undefined;
  const holders = (r?.holders ?? (r?.style ? [r.style] : [])).map((label) => {
    const key = label.match(/\[(.+)\]/)?.[1] ?? label;
    const style = (styles as { name: string; element: unknown }[]).find((s) => s.name.includes(`(${key})`));
    // 'A Taste of Victory！' は styles.json に無い(アビリティ文から雷)
    return { label, element: typeof style?.element === 'string' ? style.element : (key.startsWith('A Taste of Victory') ? '雷' : null) };
  });
  const matched = element ? holders.filter((h) => h.element && [...element].some((c) => h.element!.includes(c))) : [];
  const status = !element || holders.every((h) => !h.element) ? 'unknown' : matched.length ? 'ok' : 'ng';
  return { status, holders, matched };
}
