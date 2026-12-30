import {
  coordKey,
  getReachableTiles,
  getTile,
} from '../board';
import type { ReachableTileInfo } from '../board';
import {
  type AbilityExecutionOptions,
  buildOccupiedCoordsSet,
  chebyshevDistance,
  computeUnitTurnMovBudget,
  getEffectivePlasmaDamage,
  getUnitAbilityId,
  hasPassive,
  isUnitActive,
  isUnitOnField,
  sameCoord,
} from '../rules';
import type {
  GridCoord,
  MatchState,
  TileData,
  UnitInstance,
} from '../types/game';
import { evaluateClassAbilitiesAt } from './abilityEvaluators';
import { DistanceMapCache } from './distanceMap';
import {
  type BestAbilityOption,
  type MatchSituation,
  assessMatchSituation,
  createVirtualUnitSnapshot,
  scoreBlockAction,
  scorePassAction,
  scorePositionState,
} from './scoring';

export const DEFAULT_AI_STEP_DELAY_MS = 500;

export interface AIUnitRuntimeInfo {
  rollerBoostUsed: boolean;
}

/**
 * Interfaccia esposta da `MatchManager` per eseguire il turno IA
 * rispettando regole, animazioni 3D e log tattico condivisi.
 */
export interface AITurnDriver {
  getState(): Readonly<MatchState>;
  selectUnit(unitId: string | null): void;
  moveUnit(unitId: string, targetCoord: GridCoord): boolean;
  blockUnit(attackerId: string, defenderId: string): boolean;
  useAbility(casterId: string, options?: AbilityExecutionOptions): boolean;
  passFlag(passerId: string, receiverId: string): boolean;
  sprintUnit(unitId: string): boolean;
  standUp(unitId: string): boolean;
  getUnitAvailableMov(unitId: string): number;
  getUnitRuntime(unitId: string): AIUnitRuntimeInfo;
  canUnitMove(unitId: string): boolean;
  canUnitAct(unitId: string): boolean;
  endActiveTurn(): void;
}

export interface AITurnControllerOptions {
  /** Pausa leggibile tra un'azione IA e la successiva (default ~500ms). */
  stepDelayMs?: number;
  /** Attesa opzionale per il completamento delle animazioni 3D in corso. */
  waitForIdle?: () => Promise<void>;
}

type AtomicAIStep =
  | { type: 'STAND_UP'; description: string }
  | { type: 'SPRINT'; description: string }
  | { type: 'MOVE'; to: GridCoord; description: string }
  | { type: 'BLOCK'; targetId: string; description: string }
  | { type: 'ABILITY'; options: AbilityExecutionOptions; description: string }
  | { type: 'PASS'; receiverId: string; description: string };

interface UnitActivationPlan {
  unitId: string;
  firstStep: AtomicAIStep | null;
  score: number;
}

function evaluateStandardActionsAt(
  sit: MatchSituation,
  unit: UnitInstance,
  coord: GridCoord,
  elev: TileData['elevation'],
  fromPath?: ReachableTileInfo,
): BestAbilityOption[] {
  const actions: BestAbilityOption[] = [];

  for (const enemy of sit.playerUnits) {
    if (chebyshevDistance(coord, enemy.position) !== 1) continue;
    const blockScore = scoreBlockAction(sit, unit, coord, elev, enemy);
    if (blockScore > 8) {
      actions.push({
        options: { targetUnit: enemy, targetCoord: { ...enemy.position } },
        score: blockScore,
        description: `BLOCK:${enemy.id}`,
      });
    }
  }

  const willCarry =
    unit.hasFlag ||
    (sit.state.flags.PLAYER.status !== 'CARRIED' &&
      (sameCoord(sit.state.flags.PLAYER.position, coord) ||
        Boolean(fromPath?.path.some((s) => sameCoord(s.coord, sit.state.flags.PLAYER.position)))));

  if (willCarry) {
    for (const ally of sit.aiUnits) {
      if (ally.id === unit.id || !isUnitActive(ally) || ally.hasFlag) continue;
      const passEval = scorePassAction(sit, unit, coord, elev, ally, false);
      if (passEval.valid && passEval.score > 12) {
        actions.push({
          options: { targetUnit: ally },
          score: passEval.score,
          description: `PASS:${ally.id}`,
        });
      }
    }
  }

  return actions;
}

function toAtomicStepFromEval(item: BestAbilityOption): AtomicAIStep {
  if (item.description.startsWith('BLOCK:') && item.options.targetUnit) {
    return {
      type: 'BLOCK',
      targetId: item.options.targetUnit.id,
      description: `Placca ${item.options.targetUnit.name}`,
    };
  }
  if (item.description.startsWith('PASS:') && item.options.targetUnit) {
    return {
      type: 'PASS',
      receiverId: item.options.targetUnit.id,
      description: `Passa bandiera a ${item.options.targetUnit.name}`,
    };
  }
  return {
    type: 'ABILITY',
    options: item.options,
    description: item.description,
  };
}

/**
 * Pianifica la migliore sequenza di attivazione per una singola unità IA
 * combinando `StandUp`, `Move`, `Block`, `Ability`, `Pass` e `Sprint` in qualsiasi ordine valido.
 */
function planBestActivationForUnit(
  driver: AITurnDriver,
  unit: UnitInstance,
  sit: MatchSituation,
): UnitActivationPlan {
  const { units, isOverdriveActive } = sit.state;

  if (unit.isKnockedDown) {
    if (unit.hasMoved) {
      return { unitId: unit.id, firstStep: null, score: -1 };
    }
    const postStandMov = Math.max(
      0,
      computeUnitTurnMovBudget(units, unit, 0, isOverdriveActive) - 2,
    );
    const { virtualUnit, virtualUnits } = createVirtualUnitSnapshot(
      units,
      unit,
      unit.position,
      unit.elevation,
      { isKnockedDown: false, hasMoved: postStandMov === 0 },
    );
    const standPlan = planStandingUnit(
      { ...sit, state: { ...sit.state, units: virtualUnits } },
      virtualUnit,
      postStandMov > 0,
      !virtualUnit.hasActed,
      postStandMov,
      driver.getUnitRuntime(unit.id).rollerBoostUsed,
    );

    if (!standPlan.firstStep) {
      return {
        unitId: unit.id,
        firstStep: { type: 'STAND_UP', description: `${unit.name} si rialza` },
        score: 12,
      };
    }

    return {
      unitId: unit.id,
      firstStep: { type: 'STAND_UP', description: `${unit.name} si rialza` },
      score: standPlan.score + 8,
    };
  }

  return planStandingUnit(
    sit,
    unit,
    driver.canUnitMove(unit.id),
    driver.canUnitAct(unit.id),
    driver.getUnitAvailableMov(unit.id),
    driver.getUnitRuntime(unit.id).rollerBoostUsed,
  );
}

function planStandingUnit(
  sit: MatchSituation,
  unit: UnitInstance,
  canMove: boolean,
  canAct: boolean,
  availMov: number,
  rollerBoostUsed: boolean,
): UnitActivationPlan {
  const { board, units, decoys, isOverdriveActive } = sit.state;
  const plasmaDamageOverride = getEffectivePlasmaDamage(isOverdriveActive);
  const baselineScore = scorePositionState(sit, unit, unit.position);
  let bestPlan: UnitActivationPlan = {
    unitId: unit.id,
    firstStep: null,
    score: baselineScore,
  };

  const consider = (step: AtomicAIStep | null, totalScore: number) => {
    if (totalScore > bestPlan.score) {
      bestPlan = { unitId: unit.id, firstStep: step, score: totalScore };
    }
  };

  const occupied = buildOccupiedCoordsSet(units, unit.id, decoys);
  const ignoreClimb = hasPassive(unit, 'feather_step');
  const reachable =
    canMove && availMov > 0
      ? getReachableTiles(board, unit.position, availMov, {
          occupiedCoords: occupied,
          rollerBoostUsed,
          preferSafePath: true,
          ignoreClimbPenalty: ignoreClimb,
          plasmaDamageOverride,
        })
      : new Map<string, ReachableTileInfo>();

  // Precalcola una sola volta lo score di ogni casella raggiungibile (evita doppio calcolo nel sort)
  const scoredReachable: Array<{ info: ReachableTileInfo; posScore: number }> = [];
  for (const info of reachable.values()) {
    const posScore = scorePositionState(sit, unit, info.coord, info);
    scoredReachable.push({ info, posScore });
  }

  // A. Solo Movimento (Move Only)
  for (const entry of scoredReachable) {
    if (entry.posScore > baselineScore + 1.5) {
      consider(
        {
          type: 'MOVE',
          to: { ...entry.info.coord },
          description: `Muove verso (${entry.info.coord.x}, ${entry.info.coord.z})`,
        },
        entry.posScore,
      );
    }
  }

  // B. Azione dalla posizione attuale (Action Only) & (Action -> Move)
  if (canAct) {
    const immediateStd = evaluateStandardActionsAt(sit, unit, unit.position, unit.elevation);
    const immediateAbil = evaluateClassAbilitiesAt(sit, unit, unit.position, unit.elevation);
    const allImmediate = [...immediateStd, ...immediateAbil];

    for (const act of allImmediate) {
      const actionStep = toAtomicStepFromEval(act);
      consider(actionStep, baselineScore + act.score);

      if (canMove && availMov > 0) {
        const nextPos = act.resultingCoord ?? unit.position;
        const nextElev = act.resultingElev ?? unit.elevation;
        const afterActionHasFlag =
          actionStep.type === 'PASS' ||
          (actionStep.type === 'ABILITY' &&
            getUnitAbilityId(unit) === 'mag_cannon_pass')
            ? false
            : unit.hasFlag;

        if (act.resultingCoord || actionStep.type === 'PASS') {
          const { virtualUnit, virtualUnits } = createVirtualUnitSnapshot(
            units,
            unit,
            nextPos,
            nextElev,
            {
              hasFlag: afterActionHasFlag,
              hasActed: true,
              ignoreTackleZones: Boolean(act.grantsMirageInvis || unit.ignoreTackleZones),
            },
          );
          const nextOcc = buildOccupiedCoordsSet(virtualUnits, virtualUnit.id, decoys);
          const postReachable = getReachableTiles(board, nextPos, availMov, {
            occupiedCoords: nextOcc,
            rollerBoostUsed,
            preferSafePath: true,
            ignoreClimbPenalty: ignoreClimb,
            plasmaDamageOverride,
          });
          let bestFollowScore = scorePositionState(sit, virtualUnit, nextPos);
          for (const follow of postReachable.values()) {
            const fs = scorePositionState(sit, virtualUnit, follow.coord, follow);
            if (fs > bestFollowScore) bestFollowScore = fs;
          }
          consider(actionStep, bestFollowScore + act.score * 0.9);
        }
      }
    }
  }

  // C. Move -> Action usando `scoredReachable` già precalcolato
  if (canMove && canAct && scoredReachable.length > 0) {
    const unitAbilityId = getUnitAbilityId(unit);
    scoredReachable.sort((a, b) => b.posScore - a.posScore);

    for (let idx = 0; idx < scoredReachable.length; idx++) {
      const { info, posScore: movePosScore } = scoredReachable[idx]!;
      const tile = getTile(board, info.coord);
      if (!tile) continue;
      if (movePosScore <= -180) continue;

      const stdActs = evaluateStandardActionsAt(
        sit,
        unit,
        info.coord,
        tile.elevation,
        info,
      );

      const allowExpensiveAbilitySearch =
        (unitAbilityId !== 'blink_skate' && unitAbilityId !== 'tectonic_holo_block') ||
        idx < 8;
      const abilActs = allowExpensiveAbilitySearch
        ? evaluateClassAbilitiesAt(sit, unit, info.coord, tile.elevation, info)
        : [];

      const bestFollowUp = [...stdActs, ...abilActs].sort((a, b) => b.score - a.score)[0];
      if (bestFollowUp && bestFollowUp.score > 10) {
        const comboScore = movePosScore + bestFollowUp.score;
        consider(
          {
            type: 'MOVE',
            to: { ...info.coord },
            description: `Avanza in (${info.coord.x}, ${info.coord.z}) per ${bestFollowUp.description}`,
          },
          comboScore,
        );
      }
    }
  }

  // D. Sprint + Move (Scatto +2 per segnatura, recupero bandiera o intercetto critico)
  if (canAct) {
    const sprintBudget = canMove ? availMov + 2 : 2;
    const sprintReachable = getReachableTiles(board, unit.position, sprintBudget, {
      occupiedCoords: occupied,
      rollerBoostUsed,
      preferSafePath: true,
      ignoreClimbPenalty: ignoreClimb,
      plasmaDamageOverride,
    });
    for (const info of sprintReachable.values()) {
      const key = coordKey(info.coord);
      if (canMove && reachable.has(key)) continue;
      const sprintScore = scorePositionState(sit, unit, info.coord, info) - 10;
      if (sprintScore > bestPlan.score + 8) {
        consider(
          {
            type: 'SPRINT',
            description: `Scatto Extra (+2 MOV) verso (${info.coord.x}, ${info.coord.z})`,
          },
          sprintScore,
        );
      }
    }
  }

  return bestPlan;
}

/**
 * Controller tattico modulare basato su Utility Scoring e cache Dijkstra inversa per turno/round.
 * Attiva dinamicamente tutte le unità IA con animazioni leggibili (~500ms per azione).
 */
export class AITurnController {
  private readonly stepDelayMs: number;
  private readonly waitForIdle?: () => Promise<void>;
  private readonly distanceCache = new DistanceMapCache();
  private cancelled = false;
  private runToken = 0;
  private delayTimerId: ReturnType<typeof globalThis.setTimeout> | null = null;
  private delayResolve: (() => void) | null = null;

  constructor(optionsOrDelay: number | AITurnControllerOptions = DEFAULT_AI_STEP_DELAY_MS) {
    if (typeof optionsOrDelay === 'number') {
      this.stepDelayMs = Math.max(0, optionsOrDelay);
    } else {
      this.stepDelayMs = Math.max(0, optionsOrDelay.stepDelayMs ?? DEFAULT_AI_STEP_DELAY_MS);
      this.waitForIdle = optionsOrDelay.waitForIdle;
    }
  }

  public cancel(): void {
    this.cancelled = true;
    this.runToken += 1;
    this.clearPendingDelay();
  }

  public invalidateDistanceCache(): void {
    this.distanceCache.invalidate();
  }

  private clearPendingDelay(): void {
    if (this.delayTimerId !== null) {
      globalThis.clearTimeout(this.delayTimerId);
      this.delayTimerId = null;
    }
    const resolve = this.delayResolve;
    this.delayResolve = null;
    resolve?.();
  }

  private isRunAborted(token: number, driver: AITurnDriver): boolean {
    return (
      this.cancelled ||
      this.runToken !== token ||
      driver.getState().phase !== 'AI_TURN'
    );
  }

  public async executeTurn(driver: AITurnDriver): Promise<void> {
    this.clearPendingDelay();
    this.cancelled = false;
    const token = ++this.runToken;
    if (driver.getState().phase !== 'AI_TURN') return;

    const activatedIds = new Set<string>();

    while (!this.isRunAborted(token, driver)) {
      const state = driver.getState();
      const sit = assessMatchSituation(state, this.distanceCache);

      const candidates = sit.aiUnits.filter(
        (u) =>
          !activatedIds.has(u.id) &&
          (driver.canUnitMove(u.id) || driver.canUnitAct(u.id)),
      );
      if (candidates.length === 0) break;

      let chosenPlan: UnitActivationPlan | null = null;
      for (const unit of candidates) {
        const plan = planBestActivationForUnit(driver, unit, sit);
        if (!chosenPlan || plan.score > chosenPlan.score) {
          chosenPlan = plan;
        }
      }

      if (!chosenPlan) break;
      activatedIds.add(chosenPlan.unitId);

      if (!chosenPlan.firstStep) {
        continue;
      }

      await this.activateSingleUnit(driver, chosenPlan.unitId, chosenPlan.firstStep, token);
    }

    if (this.isRunAborted(token, driver)) return;
    driver.selectUnit(null);
    await this.pauseBetweenActions(token, driver);
    if (!this.isRunAborted(token, driver)) {
      driver.endActiveTurn();
    }
  }

  private async activateSingleUnit(
    driver: AITurnDriver,
    unitId: string,
    initialStep: AtomicAIStep,
    token: number,
  ): Promise<void> {
    if (this.isRunAborted(token, driver)) return;

    driver.selectUnit(unitId);
    await this.pauseBetweenActions(token, driver);
    if (this.isRunAborted(token, driver)) return;

    let stepToRun: AtomicAIStep | null = initialStep;

    for (let stepIdx = 0; stepIdx < 4 && stepToRun; stepIdx++) {
      const ok = this.executeAtomicStep(driver, unitId, stepToRun);
      await this.pauseBetweenActions(token, driver);

      if (this.isRunAborted(token, driver)) return;
      if (!ok) break;

      const updatedState = driver.getState();
      const unit = updatedState.units.find((u) => u.id === unitId);
      if (!unit || !isUnitOnField(unit) || unit.isKnockedDown) break;
      if (!driver.canUnitMove(unit.id) && !driver.canUnitAct(unit.id)) break;

      const updatedSit = assessMatchSituation(updatedState, this.distanceCache);
      const nextPlan = planStandingUnit(
        updatedSit,
        unit,
        driver.canUnitMove(unit.id),
        driver.canUnitAct(unit.id),
        driver.getUnitAvailableMov(unit.id),
        driver.getUnitRuntime(unit.id).rollerBoostUsed,
      );
      stepToRun = nextPlan.firstStep;
    }
  }

  private executeAtomicStep(
    driver: AITurnDriver,
    unitId: string,
    step: AtomicAIStep,
  ): boolean {
    switch (step.type) {
      case 'STAND_UP':
        return driver.standUp(unitId);
      case 'SPRINT':
        return driver.sprintUnit(unitId);
      case 'MOVE':
        return driver.moveUnit(unitId, step.to);
      case 'BLOCK':
        return driver.blockUnit(unitId, step.targetId);
      case 'ABILITY':
        return driver.useAbility(unitId, step.options);
      case 'PASS':
        return driver.passFlag(unitId, step.receiverId);
    }
  }

  private async pauseBetweenActions(token: number, driver: AITurnDriver): Promise<void> {
    if (this.waitForIdle) {
      await this.waitForIdle();
    }
    if (this.isRunAborted(token, driver) || this.stepDelayMs <= 0) return;
    await this.delay(this.stepDelayMs, token);
  }

  private delay(ms: number, token: number): Promise<void> {
    if (this.cancelled || this.runToken !== token) {
      return Promise.resolve();
    }
    this.clearPendingDelay();
    return new Promise((resolve) => {
      this.delayResolve = resolve;
      this.delayTimerId = globalThis.setTimeout(() => {
        this.delayTimerId = null;
        if (this.delayResolve === resolve) {
          this.delayResolve = null;
        }
        resolve();
      }, ms);
    });
  }
}

/** Alias di compatibilità con la Fase 4. */
export const AIController = AITurnController;
