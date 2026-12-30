export {
  CLASS_DEFINITIONS,
  DRAFT_BUDGET_CREDITS,
  MAX_ATHLETE_COST,
  MAX_ROSTER_SIZE,
  MIN_ATHLETE_COST,
  MIN_ROSTER_SIZE,
  ROSTER_POOL,
  createUnitFromTemplate,
  getClassDefinition,
  getRosterTemplateById,
  getTemplatesByClass,
  getUnitActiveAbility,
  getUnitPassive,
} from './rosterPool';
export type {
  ClassDefinition,
  RosterAthleteTemplate,
} from './rosterPool';

export {
  createFlagMesh,
  createMirageDecoyMesh,
  createUnitMesh,
  getUnitWorldSurfaceY,
} from './UnitMeshFactory';
export type {
  DecoyVisualHandle,
  FlagVisualHandle,
  UnitActionStatus,
  UnitVisualHandle,
  UnitVisualOptions,
} from './UnitMeshFactory';

export {
  disposeProceduralTextures,
  getProceduralTextures,
} from './ProceduralTextures';
export type { ProceduralTexturePack } from './ProceduralTextures';
