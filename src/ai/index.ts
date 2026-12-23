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
  AIController,
  AITurnController,
  DEFAULT_AI_STEP_DELAY_MS,
} from './AITurnController';
export type {
  AITurnControllerOptions,
  AITurnDriver,
  AIUnitRuntimeInfo,
} from './AITurnController';
