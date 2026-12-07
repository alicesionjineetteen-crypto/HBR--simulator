import skills from './skills.json';
import effects from './effects.json';
import debuffs from './debuffs.json';
import enemies from './enemies.json';
import { buildCatalog } from '../engine/catalog.ts';

export const catalog = buildCatalog({ skills: skills as any, effects: effects as any, debuffs: debuffs as any });

export interface EnemyRecord {
  name: string;
  dp: number;
  hp: number;
  dr: number;
  destructionCap: number;
  stat: number;
  category: string;
  affinity: Record<string, number>;
  initialDestruction: number | null;
}
export const enemyList = enemies as unknown as EnemyRecord[];
