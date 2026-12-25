import type { VortexPlugin } from '../types.ts';
import type { VortexDatabase } from '../database.ts';
import type { MediaEngine } from '../mediaEngine.ts';
import { createCorePlugins } from './corePlugins.ts';
import { createGroupPlugins } from './groupPlugins.ts';
import { createMediaPlugins } from './mediaPlugins.ts';
import { createUtilityPlugins } from './utilityPlugins.ts';

export function buildAllVortexPlugins(deps: {
  db: VortexDatabase;
  media: MediaEngine;
}): VortexPlugin[] {
  return [
    ...createCorePlugins(),
    ...createGroupPlugins(deps.db),
    ...createMediaPlugins(deps.media),
    ...createUtilityPlugins(deps.db),
  ];
}
