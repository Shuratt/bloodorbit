export {
  selectBalancedAIRoster,
  selectStrategicAIRoster,
} from './AIDrafter';
export type { AIDraftOptions } from './AIDrafter';

export {
  analyzeArenaMap,
  computeAIDeployment,
} from './AIDeployer';
export type { ArenaDeploymentAnalysis } from './AIDeployer';

export {
  DistanceMapCache,
  computeBoardGeometrySignature,
  computeReverseDistanceMap,
  getMapDistance,
} from './distanceMap';
export type {
  GoalDistanceMaps,
  ReverseDistanceMapOptions,
} from './distanceMap';

export {
  assessMatchSituation,
  scoreBlockAction,
  scorePassAction,
  scorePositionState,
  scoreTileSafety,
} from './scoring';
export type {
  BestAbilityOption,
  MatchSituation,
} from './scoring';

export {
  ABILITY_EVALUATORS,
  evaluateClassAbilitiesAt,
} from './abilityEvaluators';
export type {
  AbilityEvalContext,
  AbilityEvaluator,
} from './abilityEvaluators';

export {
  AIController,
  AITurnController,
  DEFAULT_AI_STEP_DELAY_MS,
} from './AITurnController';
export type {
  AITurnControllerOptions,
  AITurnDriver,
  AIUnitRuntimeInfo,
} from './AITurnController';
