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
  cloneBoard,
  createArenaBoard,
  getDeployableTiles,
  getFlagBaseTile,
  getGoalTiles,
  getTile,
  getTileSurfaceY,
  gridToWorld,
  isValidCoord,
  worldToGrid,
} from './mapGenerator';

export {
  SPECIAL_ZONE_SPECS,
  coordKey,
  createSpecialZoneVisual,
  findWarpTwin,
  getJumpPadTargets,
  parseCoordKey,
} from './specialZones';
export type { SpecialZoneSpec, SpecialZoneVisual } from './specialZones';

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
