export {
  OVERDRIVE_TURN_THRESHOLD,
  areAdjacent,
  buildOccupiedCoordsSet,
  chebyshevDistance,
  cloneFlagState,
  computeUnitTurnMovBudget,
  getDecoyAt,
  getEffectiveArm,
  getEffectiveFor,
  getEffectivePlasmaDamage,
  getEnemyTeam,
  getUnitAbilityId,
  getUnitAt,
  getUnitById,
  getUnitPassiveId,
  hasClearStraightPath,
  hasPassive,
  hasTailwindAuraSource,
  isStraightLine,
  isUnitActive,
  isUnitOnField,
  sameCoord,
  syncCarriedFlagPosition,
  syncUnitElevationFromBoard,
} from './helpers';
export type { RngFn, TemporaryBarrier } from './helpers';

export {
  calculateDodgeChance,
  evaluatePathDodgeProfile,
  getTackleZoneTiles,
  getThreateningDecoys,
  getThreateningEnemies,
  isTileInTackleZone,
  resolveDodgeCheck,
} from './tackleZones';
export type { DodgeCheckResult, DodgeEvaluation } from './tackleZones';

export {
  KO_DURATION_TURNS,
  applyDamageToUnit,
  applyKnockdown,
  isBlockedByHeavyChassis,
  previewBlock,
  previewPush,
  pushUnit,
  resolveBlock,
  standUpUnit,
  tickTeamKoRecovery,
} from './combat';
export type {
  BlockPreview,
  BlockResult,
  DamageResult,
  KoRecoveryEvent,
  PushOptions,
  PushPreview,
  PushPreviewStep,
  PushResult,
  PushStepOutcome,
} from './combat';

export {
  MAX_MAG_CANNON_PASS_RANGE,
  MAX_STANDARD_PASS_RANGE,
  checkFlagScore,
  dropCarriedFlag,
  evaluateFlagPass,
  executeFlagPass,
  resetFlagsToBase,
  resolveTileFlagInteraction,
  triggerMagCatcherOnDroppedFlags,
} from './flagRules';
export type {
  FlagPassResult,
  FlagPickupOutcome,
  MagCatcherTriggerResult,
  PassEvaluation,
} from './flagRules';

export {
  executeAbility,
  executeUnitMove,
  getAbilityValidTargets,
  previewAbility,
  tickMirageDecoys,
  tickTeamTurnEnd,
  tickTeamTurnStart,
  tickTemporaryBarriers,
} from './abilities';
export type {
  AbilityExecutionOptions,
  AbilityExecutionResult,
  AbilityPreview,
  AbilityStruckTarget,
  AbilityTargetPreview,
  ArcaneNodeTriggerEvent,
  MoveExecutionOptions,
  MoveExecutionResult,
  TectonicMode,
  TurnEndSummary,
  TurnStartSummary,
} from './abilities';
