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
} from './rosterPool';
export type {
  ClassDefinition,
  PassiveDef,
  RosterAthleteTemplate,
} from './rosterPool';

export {
  createFlagMesh,
  createUnitMesh,
  getUnitWorldSurfaceY,
} from './UnitMeshFactory';
export type {
  FlagVisualHandle,
  UnitActionStatus,
  UnitVisualHandle,
  UnitVisualOptions,
} from './UnitMeshFactory';
