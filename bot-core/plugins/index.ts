import type { VortexPlugin } from '../types.ts';
import type { VortexDatabase } from '../database.ts';
import type { MediaEngine } from '../mediaEngine.ts';
import { createCorePlugins } from './corePlugins.ts';
import { createGroupPlugins } from './groupPlugins.ts';
import { createMediaPlugins } from './mediaPlugins.ts';
import { createUtilityPlugins } from './utilityPlugins.ts';
import { createToolsExpandedPlugins } from './toolsExpanded.ts';
import { createGroupExpandedPlugins } from './groupExpanded.ts';
import { createFunAndGamesExpandedPlugins } from './funAndGamesExpanded.ts';

export function buildAllVortexPlugins(deps: {
  db: VortexDatabase;
  media: MediaEngine;
}): VortexPlugin[] {
  return [
    ...createCorePlugins(deps.db),
    ...createGroupPlugins(deps.db),
    ...createMediaPlugins(deps.media, deps.db),
    ...createUtilityPlugins(deps.db),
    ...createToolsExpandedPlugins(deps.db),
    ...createGroupExpandedPlugins(deps.db),
    ...createFunAndGamesExpandedPlugins(deps.db),
  ];
}
