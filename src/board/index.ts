export {
  ARENA_COLORS,
  BOARD_HEIGHT,
  BOARD_WIDTH,
  ELEVATION_STEP_HEIGHT,
  FALL_HAZARD_DROP_THRESHOLD,
  LOS_UNIT_EYE_ELEVATION,
  PILLAR_WORLD_HEIGHT,
  STANDARD_MAX_CLIMB,
  TILE_SIZE,
  getFallImpactDamage,
} from './constants';

export {
  ARENA_PRESETS,
  ARENA_PRESET_ORDER,
  cloneBoard,
  createArenaBoard,
  getArenaPresetForRound,
  getDeployableTiles,
  getFlagBaseTile,
  getGoalTiles,
  getTile,
  getTileSurfaceY,
  isValidCoord,
} from './mapGenerator';
export type { ArenaPresetMeta } from './mapGenerator';

export { gridToWorld, worldToGrid } from './worldCoords';

export {
  SPECIAL_ZONE_SPECS,
  coordKey,
  findWarpTwin,
  getJumpPadTargets,
  parseCoordKey,
} from './specialZoneLogic';
export type { SpecialZoneSpec } from './specialZoneLogic';

export { createSpecialZoneVisual } from './specialZones';
export type { SpecialZoneVisual } from './specialZones';

export {
  evaluateVerticalStep,
  findPath,
  getElevationAdvantage,
  getReachableTiles,
  hasLineOfSight,
  isHighGround,
} from './pathfinding';
export type {
  LineOfSightOptions,
  PathResult,
  PathStep,
  PathStepKind,
  PathfindingOptions,
  ReachableTileInfo,
  StepTransitionInfo,
} from './pathfinding';

export { ArenaView } from './ArenaView';
export type { ArenaViewOptions, TileHighlightCategory } from './ArenaView';
export { StadiumFrame } from './StadiumFrame';
export { ArenaOverlays } from './ArenaOverlays';
export type { DisplacementPreviewEntry, TectonicPreviewData } from './ArenaOverlays';
