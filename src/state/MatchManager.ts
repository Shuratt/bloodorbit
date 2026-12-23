import { type AITurnDriver, computeAIDeployment, selectBalancedAIRoster } from '../ai';
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  type PathStep,
  type ReachableTileInfo,
  createArenaBoard,
  getDeployableTiles,
  getFlagBaseTile,
  getReachableTiles,
  getTile,
} from '../board';
import {
  DRAFT_BUDGET_CREDITS,
  MAX_ROSTER_SIZE,
  MIN_ROSTER_SIZE,
  type RosterAthleteTemplate,
  createUnitFromTemplate,
  getClassDefinition,
  getRosterTemplateById,
} from '../entities';
import {
  type AbilityExecutionOptions,
  type BlockPreview,
  type PassEvaluation,
  type TemporaryBarrier,
  buildOccupiedCoordsSet,
  evaluateFlagPass,
  executeAbility,
  executeFlagPass,
  executeUnitMove,
  getAbilityValidTargets,
  getEnemyTeam,
  getUnitAt,
  getUnitById,
  isUnitActive,
  isUnitOnField,
  previewBlock,
  resetFlagsToBase,
  resolveBlock,
  standUpUnit,
  tickTeamTurnEnd,
  tickTeamTurnStart,
} from '../rules';
import type {
  ClassId,
  ElevationLevel,
  FlagState,
  GridCoord,
  MatchState,
  TeamId,
  TileData,
  UnitInstance,
} from '../types/game';
import type { MagCannonMode, TectonicMode } from '../rules';

export type PlayerCommandMode = 'DEFAULT' | 'MOVE' | 'BLOCK' | 'ABILITY' | 'PASS';

export interface UnitTurnRuntime {
  remainingMovOverride: number | null;
  sprintPending: boolean;
  rollerBoostUsed: boolean;
  stoodUpThisTurn: boolean;
}

export type MatchAnimationEvent =
  | {
      type: 'UNIT_MOVED';
      unitId: string;
      from: GridCoord;
      fromElev: ElevationLevel;
      steps: PathStep[];
    }
  | {
      type: 'UNIT_LEAPED';
      unitId: string;
      from: GridCoord;
      fromElev: ElevationLevel;
      to: GridCoord;
      toElev: ElevationLevel;
    }
  | {
      type: 'UNIT_STRUCK';
      attackerId: string;
      targetId: string;
      targetCoord: GridCoord;
      targetElev: ElevationLevel;
      pushedTo?: GridCoord;
      pushedToElev?: ElevationLevel;
    }
  | { type: 'BOARD_CHANGED' }
  | {
      type: 'ABILITY_CAST';
      casterId: string;
      classId: ClassId;
      from: GridCoord;
      fromElev: ElevationLevel;
      to: GridCoord;
      toElev: ElevationLevel;
    }
  | {
      type: 'FLAG_PICKED_UP';
      unitId: string;
      coord: GridCoord;
      elev: ElevationLevel;
      team: TeamId;
    }
  | {
      type: 'FLAG_PASSED';
      from: GridCoord;
      fromElev: ElevationLevel;
      to: GridCoord;
      toElev: ElevationLevel;
      caught: boolean;
      team: TeamId;
    }
  | {
      type: 'ROUND_SCORED';
      team: TeamId;
      scores: Record<TeamId, number>;
      matchOver: boolean;
    };

export const WINNING_SCORE = 2;

function createInitialFlags(board: TileData[][]): Record<TeamId, FlagState> {
  const playerBase = getFlagBaseTile(board, 'PLAYER')?.coord ?? { x: 1, z: 4 };
  const aiBase = getFlagBaseTile(board, 'AI')?.coord ?? { x: 14, z: 5 };
  return {
    PLAYER: {
      ownerTeam: 'PLAYER',
      homePosition: { ...playerBase },
      position: { ...playerBase },
      status: 'AT_BASE',
      carrierUnitId: null,
    },
    AI: {
      ownerTeam: 'AI',
      homePosition: { ...aiBase },
      position: { ...aiBase },
      status: 'AT_BASE',
      carrierUnitId: null,
    },
  };
}

/**
 * Macchina a stati canonica di BloodOrbit:
 * `DRAFT` -> `DEPLOYMENT` -> `PLAYER_TURN` <-> `AI_TURN` -> `ROUND_END` -> `MATCH_OVER`.
 */
export class MatchManager implements AITurnDriver {
  private state: MatchState;
  private draftedTemplateIds: Record<TeamId, string[]> = { PLAYER: [], AI: [] };
  private deployedUnitIds = new Set<string>();
  private unitTurnRuntime = new Map<string, UnitTurnRuntime>();
  private temporaryBarriers: TemporaryBarrier[] = [];
  private commandMode: PlayerCommandMode = 'DEFAULT';
  private tectonicMode: TectonicMode = 'RAISE';
  private magCannonMode: MagCannonMode = 'LONG_PASS';
  private lastRoundWinner: TeamId | null = null;
  private autoEndTimer: number | null = null;

  private readonly stateListeners = new Set<() => void>();
  private readonly animListeners = new Set<(ev: MatchAnimationEvent) => void>();

  constructor() {
    const board = createArenaBoard();
    this.state = {
      phase: 'DRAFT',
      roundNumber: 1,
      turnNumber: 1,
      activeTeam: 'PLAYER',
      scores: { PLAYER: 0, AI: 0 },
      creditsRemaining: {
        PLAYER: DRAFT_BUDGET_CREDITS,
        AI: DRAFT_BUDGET_CREDITS,
      },
      boardWidth: BOARD_WIDTH,
      boardHeight: BOARD_HEIGHT,
      board,
      units: [],
      flags: createInitialFlags(board),
      selectedUnitId: null,
      winner: null,
      actionLog: ['Benvenuto in BloodOrbit! Recluta la tua squadra (4–6 atleti, 1000 Crediti).'],
    };
  }

  public getState(): Readonly<MatchState> {
    return this.state;
  }

  public onStateChange(listener: () => void): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  public onAnimationEvent(listener: (ev: MatchAnimationEvent) => void): () => void {
    this.animListeners.add(listener);
    return () => {
      this.animListeners.delete(listener);
    };
  }

  public getCommandMode(): PlayerCommandMode {
    return this.commandMode;
  }

  public setCommandMode(mode: PlayerCommandMode): void {
    this.commandMode = mode;
    this.emitState();
  }

  public getTectonicMode(): TectonicMode {
    return this.tectonicMode;
  }

  public setTectonicMode(mode: TectonicMode): void {
    this.tectonicMode = mode;
    this.emitState();
  }

  public getMagCannonMode(): MagCannonMode {
    return this.magCannonMode;
  }

  public setMagCannonMode(mode: MagCannonMode): void {
    this.magCannonMode = mode;
    this.emitState();
  }

  public getLastRoundWinner(): TeamId | null {
    return this.lastRoundWinner;
  }

  // ===========================================================================
  // FASE A — DRAFT
  // ===========================================================================

  public getDraftTemplateIds(team: TeamId): ReadonlyArray<string> {
    return this.draftedTemplateIds[team];
  }

  public getDraftRoster(team: TeamId): RosterAthleteTemplate[] {
    return this.draftedTemplateIds[team]
      .map((id) => getRosterTemplateById(id))
      .filter((t): t is RosterAthleteTemplate => t !== null);
  }

  public canAddDraftAthlete(templateId: string): { ok: boolean; reason?: string } {
    if (this.state.phase !== 'DRAFT') {
      return { ok: false, reason: 'Il Draft è concluso.' };
    }
    const template = getRosterTemplateById(templateId);
    if (!template) {
      return { ok: false, reason: 'Atleta non trovato.' };
    }
    if (this.draftedTemplateIds.PLAYER.includes(templateId)) {
      return { ok: false, reason: 'Atleta già reclutato nel roster.' };
    }
    if (this.draftedTemplateIds.PLAYER.length >= MAX_ROSTER_SIZE) {
      return { ok: false, reason: `Limite massimo raggiunto (${MAX_ROSTER_SIZE} atleti).` };
    }
    if (this.state.creditsRemaining.PLAYER < template.cost) {
      return { ok: false, reason: 'Crediti insufficienti.' };
    }
    return { ok: true };
  }

  public addDraftAthlete(templateId: string): boolean {
    const check = this.canAddDraftAthlete(templateId);
    if (!check.ok) return false;
    const template = getRosterTemplateById(templateId)!;
    this.draftedTemplateIds.PLAYER.push(templateId);
    this.state.creditsRemaining.PLAYER -= template.cost;
    this.emitState();
    return true;
  }

  public removeDraftAthlete(templateId: string): boolean {
    if (this.state.phase !== 'DRAFT') return false;
    const idx = this.draftedTemplateIds.PLAYER.indexOf(templateId);
    if (idx === -1) return false;
    const template = getRosterTemplateById(templateId);
    this.draftedTemplateIds.PLAYER.splice(idx, 1);
    if (template) {
      this.state.creditsRemaining.PLAYER += template.cost;
    }
    this.emitState();
    return true;
  }

  public clearDraft(): void {
    if (this.state.phase !== 'DRAFT') return;
    this.draftedTemplateIds.PLAYER = [];
    this.state.creditsRemaining.PLAYER = DRAFT_BUDGET_CREDITS;
    this.emitState();
  }

  public autoDraftPlayer(): void {
    if (this.state.phase !== 'DRAFT') return;
    const roster = selectBalancedAIRoster(DRAFT_BUDGET_CREDITS);
    this.draftedTemplateIds.PLAYER = roster.map((r) => r.id);
    const spent = roster.reduce((acc, r) => acc + r.cost, 0);
    this.state.creditsRemaining.PLAYER = DRAFT_BUDGET_CREDITS - spent;
    this.emitState();
  }

  public isDraftValid(): boolean {
    const count = this.draftedTemplateIds.PLAYER.length;
    return (
      count >= MIN_ROSTER_SIZE &&
      count <= MAX_ROSTER_SIZE &&
      this.state.creditsRemaining.PLAYER >= 0
    );
  }

  public confirmDraft(): boolean {
    if (this.state.phase !== 'DRAFT' || !this.isDraftValid()) {
      return false;
    }

    const aiRoster = selectBalancedAIRoster(DRAFT_BUDGET_CREDITS);
    this.draftedTemplateIds.AI = aiRoster.map((r) => r.id);
    const aiSpent = aiRoster.reduce((acc, r) => acc + r.cost, 0);
    this.state.creditsRemaining.AI = DRAFT_BUDGET_CREDITS - aiSpent;

    const playerUnits: UnitInstance[] = [];
    this.draftedTemplateIds.PLAYER.forEach((tplId, idx) => {
      const tpl = getRosterTemplateById(tplId);
      if (!tpl) return;
      playerUnits.push(
        createUnitFromTemplate(tpl, {
          id: `player-${idx}`,
          team: 'PLAYER',
          position: { x: 0, z: 0 },
          elevation: 0,
        }),
      );
    });

    const aiUnits: UnitInstance[] = aiRoster.map((tpl, idx) =>
      createUnitFromTemplate(tpl, {
        id: `ai-${idx}`,
        team: 'AI',
        position: { x: 15, z: 0 },
        elevation: 0,
      }),
    );

    this.state.units = [...playerUnits, ...aiUnits];
    this.state.roundNumber = 1;
    this.state.turnNumber = 1;
    this.state.scores = { PLAYER: 0, AI: 0 };
    this.state.winner = null;
    this.lastRoundWinner = null;

    this.setupDeploymentPhase();
    this.pushLog(
      `Draft confermato! Squadra PLAYER (${playerUnits.length}) vs Squadra IA (${aiUnits.length}). Posiziona i tuoi atleti!`,
    );
    this.emitAnim({ type: 'BOARD_CHANGED' });
    this.emitState();
    return true;
  }

  // ===========================================================================
  // FASE B — DEPLOYMENT
  // ===========================================================================

  public isUnitDeployed(unitId: string): boolean {
    return this.deployedUnitIds.has(unitId);
  }

  public getPlayerUnits(): UnitInstance[] {
    return this.state.units.filter((u) => u.team === 'PLAYER');
  }

  public areAllPlayerUnitsDeployed(): boolean {
    const playerUnits = this.getPlayerUnits();
    return (
      playerUnits.length >= MIN_ROSTER_SIZE &&
      playerUnits.every((u) => this.deployedUnitIds.has(u.id))
    );
  }

  public placeOrMoveDeploymentUnit(unitId: string, targetCoord: GridCoord): boolean {
    if (this.state.phase !== 'DEPLOYMENT') return false;
    const unit = getUnitById(this.state.units, unitId);
    if (!unit || unit.team !== 'PLAYER') return false;

    const tile = getTile(this.state.board, targetCoord);
    if (!tile || tile.hasPillar || tile.deploymentTeam !== 'PLAYER') {
      return false;
    }

    const occupant = this.state.units.find(
      (u) =>
        u.team === 'PLAYER' &&
        this.deployedUnitIds.has(u.id) &&
        u.position.x === targetCoord.x &&
        u.position.z === targetCoord.z,
    );

    if (occupant && occupant.id !== unit.id) {
      if (this.deployedUnitIds.has(unit.id)) {
        // Scambio posizione tra due atleti già schierati
        const prevPos = { ...unit.position };
        const prevElev = unit.elevation;
        unit.position = { ...occupant.position };
        unit.elevation = occupant.elevation;
        occupant.position = prevPos;
        occupant.elevation = prevElev;
      } else {
        // Riporta in panchina l'atleta precedente se il nuovo arriva dalla panchina
        this.deployedUnitIds.delete(occupant.id);
        unit.position = { ...targetCoord };
        unit.elevation = tile.elevation;
        this.deployedUnitIds.add(unit.id);
      }
    } else {
      unit.position = { ...targetCoord };
      unit.elevation = tile.elevation;
      this.deployedUnitIds.add(unit.id);
    }

    // Seleziona automaticamente il prossimo atleta rimasto in panchina (se presente)
    const nextBench = this.getPlayerUnits().find((u) => !this.deployedUnitIds.has(u.id));
    this.state.selectedUnitId = nextBench ? nextBench.id : unit.id;

    this.emitState();
    return true;
  }

  public removeUnitFromDeployment(unitId: string): boolean {
    if (this.state.phase !== 'DEPLOYMENT') return false;
    const unit = getUnitById(this.state.units, unitId);
    if (!unit || unit.team !== 'PLAYER') return false;
    if (!this.deployedUnitIds.has(unitId)) return false;

    this.deployedUnitIds.delete(unitId);
    this.state.selectedUnitId = unitId;
    this.emitState();
    return true;
  }

  public autoDeployPlayerRemaining(): void {
    if (this.state.phase !== 'DEPLOYMENT') return;
    const deployTiles = getDeployableTiles(this.state.board, 'PLAYER');
    const usedKeys = new Set<string>();
    for (const unit of this.getPlayerUnits()) {
      if (this.deployedUnitIds.has(unit.id)) {
        usedKeys.add(`${unit.position.x},${unit.position.z}`);
      }
    }

    // Ordina le caselle preferendo colonna frontale (x=5..3) per chi entra
    const sortedTiles = [...deployTiles].sort((a, b) => {
      if (b.coord.x !== a.coord.x) return b.coord.x - a.coord.x;
      return Math.abs(a.coord.z - 4.5) - Math.abs(b.coord.z - 4.5);
    });

    for (const unit of this.getPlayerUnits()) {
      if (this.deployedUnitIds.has(unit.id)) continue;
      const freeTile = sortedTiles.find(
        (t) => !usedKeys.has(`${t.coord.x},${t.coord.z}`),
      );
      if (!freeTile) break;
      unit.position = { ...freeTile.coord };
      unit.elevation = freeTile.elevation;
      this.deployedUnitIds.add(unit.id);
      usedKeys.add(`${freeTile.coord.x},${freeTile.coord.z}`);
    }

    this.state.selectedUnitId = this.getPlayerUnits()[0]?.id ?? null;
    this.emitState();
  }

  public startRound(): boolean {
    if (this.state.phase !== 'DEPLOYMENT' || !this.areAllPlayerUnitsDeployed()) {
      return false;
    }

    this.clearAutoEndTimer();
    this.unitTurnRuntime.clear();
    for (const unit of this.state.units) {
      unit.hasMoved = false;
      unit.hasActed = false;
      unit.isKnockedDown = false;
      unit.koTimer = 0;
      unit.hasFlag = false;
    }

    this.state.phase = 'PLAYER_TURN';
    this.state.activeTeam = 'PLAYER';
    this.state.turnNumber = 1;
    this.commandMode = 'MOVE';
    this.state.selectedUnitId = this.getFirstAvailablePlayerUnitId();

    this.pushLog(`Round ${this.state.roundNumber} iniziato! Turno PLAYER (#1).`);
    this.emitState();
    return true;
  }

  // ===========================================================================
  // FASE C — IGOUGO PLAYER_TURN / AI_TURN
  // ===========================================================================

  public selectUnit(unitId: string | null): void {
    if (unitId === null) {
      this.state.selectedUnitId = null;
      this.commandMode = 'DEFAULT';
      this.emitState();
      return;
    }

    const unit = getUnitById(this.state.units, unitId);
    if (!unit) return;
    this.state.selectedUnitId = unit.id;

    if (this.state.phase === 'PLAYER_TURN' && unit.team === 'PLAYER' && isUnitOnField(unit)) {
      if (unit.classId === 'SYNTH_GOBLIN_QB') {
        this.magCannonMode = unit.hasFlag ? 'LONG_PASS' : 'POSITION_SWAP';
      }
      if (this.canUnitMove(unit.id)) {
        this.commandMode = 'MOVE';
      } else if (this.canUnitAct(unit.id)) {
        this.commandMode = 'DEFAULT';
      } else {
        this.commandMode = 'DEFAULT';
      }
    }

    this.emitState();
  }

  public getUnitRuntime(unitId: string): UnitTurnRuntime {
    let runtime = this.unitTurnRuntime.get(unitId);
    if (!runtime) {
      runtime = {
        remainingMovOverride: null,
        sprintPending: false,
        rollerBoostUsed: false,
        stoodUpThisTurn: false,
      };
      this.unitTurnRuntime.set(unitId, runtime);
    }
    return runtime;
  }

  public getUnitAvailableMov(unitId: string): number {
    const unit = getUnitById(this.state.units, unitId);
    if (!unit || !isUnitOnField(unit)) return 0;
    const runtime = this.getUnitRuntime(unitId);

    if (runtime.sprintPending) {
      return runtime.remainingMovOverride ?? 2;
    }
    if (unit.hasMoved) return 0;

    const base = runtime.remainingMovOverride ?? unit.stats.mov;
    if (unit.isKnockedDown && !runtime.stoodUpThisTurn) {
      return Math.max(0, base - 2);
    }
    return base;
  }

  public canUnitMove(unitId: string): boolean {
    const unit = getUnitById(this.state.units, unitId);
    if (!unit || unit.team !== this.state.activeTeam || !isUnitOnField(unit)) {
      return false;
    }
    const runtime = this.getUnitRuntime(unitId);
    if (runtime.sprintPending) return true;
    if (unit.hasMoved) return false;
    return unit.isKnockedDown || this.getUnitAvailableMov(unitId) > 0;
  }

  public canUnitAct(unitId: string): boolean {
    const unit = getUnitById(this.state.units, unitId);
    if (!unit || unit.team !== this.state.activeTeam) return false;
    return isUnitActive(unit) && !unit.hasActed;
  }

  public isUnitTurnDone(unit: UnitInstance): boolean {
    if (!isUnitOnField(unit)) return true;
    const runtime = this.unitTurnRuntime.get(unit.id);
    return unit.hasMoved && unit.hasActed && !runtime?.sprintPending;
  }

  public getReachableForUnit(unitId: string): Map<string, ReachableTileInfo> {
    const unit = getUnitById(this.state.units, unitId);
    if (!unit || !this.canUnitMove(unitId)) {
      return new Map();
    }
    const runtime = this.getUnitRuntime(unitId);
    const budget = this.getUnitAvailableMov(unitId);
    if (budget <= 0) return new Map();

    const occupied = buildOccupiedCoordsSet(this.state.units, unit.id);
    return getReachableTiles(this.state.board, unit.position, budget, {
      occupiedCoords: occupied,
      rollerBoostUsed: runtime.rollerBoostUsed,
    });
  }

  public getValidBlockTargets(attackerId: string): UnitInstance[] {
    const attacker = getUnitById(this.state.units, attackerId);
    if (!attacker || !this.canUnitAct(attackerId)) return [];
    return this.state.units.filter((u) => {
      if (u.team === attacker.team || !isUnitOnField(u)) return false;
      return previewBlock(this.state.units, attacker, u).valid;
    });
  }

  public previewBlockBetween(attackerId: string, defenderId: string): BlockPreview | null {
    const attacker = getUnitById(this.state.units, attackerId);
    const defender = getUnitById(this.state.units, defenderId);
    if (!attacker || !defender) return null;
    return previewBlock(this.state.units, attacker, defender);
  }

  public getValidPassTargets(passerId: string): Array<{ unit: UnitInstance; eval: PassEvaluation }> {
    const passer = getUnitById(this.state.units, passerId);
    if (!passer || !this.canUnitAct(passerId) || !passer.hasFlag) return [];
    const results: Array<{ unit: UnitInstance; eval: PassEvaluation }> = [];
    for (const ally of this.state.units) {
      if (ally.team !== passer.team || ally.id === passer.id) continue;
      const evalRes = evaluateFlagPass(this.state.board, this.state.units, passer, ally);
      if (evalRes.valid) {
        results.push({ unit: ally, eval: evalRes });
      }
    }
    return results;
  }

  public getValidAbilityTargetsForUnit(casterId: string): GridCoord[] {
    const caster = getUnitById(this.state.units, casterId);
    if (!caster || !this.canUnitAct(casterId)) return [];
    return getAbilityValidTargets(this.state.board, this.state.units, this.state.flags, caster);
  }

  public standUp(unitId: string): boolean {
    if (this.state.phase !== 'PLAYER_TURN' && this.state.phase !== 'AI_TURN') return false;
    const unit = getUnitById(this.state.units, unitId);
    if (!unit || unit.team !== this.state.activeTeam || !isUnitOnField(unit)) return false;
    if (!unit.isKnockedDown || unit.hasMoved) return false;

    const res = standUpUnit(unit);
    if (!res.stoodUp) return false;

    const runtime = this.getUnitRuntime(unit.id);
    runtime.stoodUpThisTurn = true;
    runtime.remainingMovOverride = res.remainingMov;
    this.pushLog(`${unit.name} si rialza da Knockdown (-${res.movCost} MOV, restanti ${res.remainingMov}).`);

    if (this.isUnitTurnDone(unit)) {
      this.advanceSelectionOrAutoEnd();
    } else {
      this.commandMode = res.remainingMov > 0 ? 'MOVE' : 'DEFAULT';
    }
    this.emitState();
    return true;
  }

  public moveUnit(unitId: string, targetCoord: GridCoord): boolean {
    if (this.state.phase !== 'PLAYER_TURN' && this.state.phase !== 'AI_TURN') return false;
    const unit = getUnitById(this.state.units, unitId);
    if (!unit || !this.canUnitMove(unitId)) return false;

    const runtime = this.getUnitRuntime(unitId);
    const fromCoord = { ...unit.position };
    const fromElev = unit.elevation;

    let movBudgetOverride: number | undefined;
    if (runtime.sprintPending) {
      movBudgetOverride = runtime.remainingMovOverride ?? 2;
    } else if (runtime.remainingMovOverride !== null) {
      movBudgetOverride = runtime.remainingMovOverride;
    }

    const result = executeUnitMove(
      this.state.board,
      this.state.units,
      this.state.flags,
      unit,
      targetCoord,
      {
        scores: this.state.scores,
        rollerBoostUsed: runtime.rollerBoostUsed,
        movBudgetOverride,
        ignoreHasMoved: runtime.sprintPending,
        preferSafePath: this.state.activeTeam === 'AI',
      },
    );

    if (!result.executed) {
      return false;
    }

    runtime.rollerBoostUsed = result.usedRollerBoost;
    runtime.sprintPending = false;
    runtime.remainingMovOverride = null;
    if (result.stoodUpFirst) {
      runtime.stoodUpThisTurn = true;
    }

    for (const msg of result.logMessages) {
      this.pushLog(msg);
    }

    if (result.completedSteps.length > 0) {
      this.emitAnim({
        type: 'UNIT_MOVED',
        unitId: unit.id,
        from: fromCoord,
        fromElev,
        steps: result.completedSteps,
      });
    }

    if (result.pickedUpFlag) {
      this.emitAnim({
        type: 'FLAG_PICKED_UP',
        unitId: unit.id,
        coord: { ...unit.position },
        elev: unit.elevation,
        team: unit.team,
      });
    }

    if (result.scoredPointByTeam) {
      this.handlePointScored(result.scoredPointByTeam);
      return true;
    }

    if (this.state.phase === 'PLAYER_TURN') {
      if (this.isUnitTurnDone(unit)) {
        this.advanceSelectionOrAutoEnd();
      } else {
        this.commandMode = 'DEFAULT';
      }
    }

    this.emitState();
    return true;
  }

  public sprintUnit(unitId: string): boolean {
    if (this.state.phase !== 'PLAYER_TURN' && this.state.phase !== 'AI_TURN') return false;
    const unit = getUnitById(this.state.units, unitId);
    if (!unit || !this.canUnitAct(unitId)) return false;

    const runtime = this.getUnitRuntime(unitId);
    unit.hasActed = true;

    if (!unit.hasMoved) {
      const currentBudget = runtime.remainingMovOverride ?? unit.stats.mov;
      runtime.remainingMovOverride = currentBudget + 2;
    } else {
      runtime.sprintPending = true;
      runtime.remainingMovOverride = 2;
    }

    this.commandMode = 'MOVE';
    this.pushLog(`${unit.name} attiva Scatto Extra (+2 caselle di movimento)!`);
    this.emitState();
    return true;
  }

  public blockUnit(attackerId: string, defenderId: string): boolean {
    if (this.state.phase !== 'PLAYER_TURN' && this.state.phase !== 'AI_TURN') return false;
    const attacker = getUnitById(this.state.units, attackerId);
    const defender = getUnitById(this.state.units, defenderId);
    if (!attacker || !defender || !this.canUnitAct(attackerId)) return false;

    const preDefenderCoord = { ...defender.position };
    const preDefenderElev = defender.elevation;

    const res = resolveBlock(
      this.state.board,
      this.state.units,
      this.state.flags,
      attacker,
      defender,
      { scores: this.state.scores },
    );

    if (!res.executed) {
      return false;
    }

    for (const msg of res.logMessages) {
      this.pushLog(msg);
    }

    const moved =
      defender.position.x !== preDefenderCoord.x ||
      defender.position.z !== preDefenderCoord.z;

    this.emitAnim({
      type: 'UNIT_STRUCK',
      attackerId: attacker.id,
      targetId: defender.id,
      targetCoord: preDefenderCoord,
      targetElev: preDefenderElev,
      pushedTo: moved ? { ...defender.position } : undefined,
      pushedToElev: moved ? defender.elevation : undefined,
    });

    if (res.scoredPointByTeam) {
      this.handlePointScored(res.scoredPointByTeam);
      return true;
    }

    if (this.state.phase === 'PLAYER_TURN') {
      if (this.isUnitTurnDone(attacker)) {
        this.advanceSelectionOrAutoEnd();
      } else if (this.canUnitMove(attacker.id)) {
        this.commandMode = 'MOVE';
      } else {
        this.commandMode = 'DEFAULT';
      }
    }

    this.emitState();
    return true;
  }

  public useAbility(casterId: string, options: AbilityExecutionOptions = {}): boolean {
    if (this.state.phase !== 'PLAYER_TURN' && this.state.phase !== 'AI_TURN') return false;
    const caster = getUnitById(this.state.units, casterId);
    if (!caster || !this.canUnitAct(casterId)) return false;

    const preCasterPos = { ...caster.position };
    const preCasterElev = caster.elevation;

    const targetUnit =
      options.targetUnit ??
      (options.targetCoord ? getUnitAt(this.state.units, options.targetCoord) : null);
    const preTargetPos = targetUnit ? { ...targetUnit.position } : null;
    const preTargetElev = targetUnit ? targetUnit.elevation : null;

    const effectiveMagCannonMode: MagCannonMode =
      caster.classId === 'SYNTH_GOBLIN_QB' && !caster.hasFlag
        ? 'POSITION_SWAP'
        : (options.magCannonMode ?? this.magCannonMode);

    const res = executeAbility(
      this.state.board,
      this.state.units,
      this.state.flags,
      caster,
      {
        ...options,
        tectonicMode: options.tectonicMode ?? this.tectonicMode,
        magCannonMode: effectiveMagCannonMode,
        temporaryBarriers: this.temporaryBarriers,
        scores: this.state.scores,
      },
    );

    if (!res.executed) {
      if (res.reason) this.pushLog(res.reason);
      this.emitState();
      return false;
    }

    for (const msg of res.logMessages) {
      this.pushLog(msg);
    }

    if (res.boardGeometryChanged) {
      this.emitAnim({ type: 'BOARD_CHANGED' });
    }

    const castTargetCoord =
      options.targetCoord ?? preTargetPos ?? { ...caster.position };
    const castTargetTile = getTile(this.state.board, castTargetCoord);
    this.emitAnim({
      type: 'ABILITY_CAST',
      casterId: caster.id,
      classId: caster.classId,
      from: preCasterPos,
      fromElev: preCasterElev,
      to: castTargetCoord,
      toElev: castTargetTile?.elevation ?? preTargetElev ?? caster.elevation,
    });

    if (
      caster.position.x !== preCasterPos.x ||
      caster.position.z !== preCasterPos.z
    ) {
      this.emitAnim({
        type: 'UNIT_LEAPED',
        unitId: caster.id,
        from: preCasterPos,
        fromElev: preCasterElev,
        to: { ...caster.position },
        toElev: caster.elevation,
      });
    }

    if (targetUnit && preTargetPos && preTargetElev !== null) {
      const targetMoved =
        targetUnit.position.x !== preTargetPos.x ||
        targetUnit.position.z !== preTargetPos.z;
      if (targetUnit.team !== caster.team) {
        this.emitAnim({
          type: 'UNIT_STRUCK',
          attackerId: caster.id,
          targetId: targetUnit.id,
          targetCoord: preTargetPos,
          targetElev: preTargetElev,
          pushedTo: targetMoved ? { ...targetUnit.position } : undefined,
          pushedToElev: targetMoved ? targetUnit.elevation : undefined,
        });
      }
    }

    if (res.scoredPointByTeam) {
      this.handlePointScored(res.scoredPointByTeam);
      return true;
    }

    if (this.state.phase === 'PLAYER_TURN') {
      if (this.isUnitTurnDone(caster)) {
        this.advanceSelectionOrAutoEnd();
      } else if (this.canUnitMove(caster.id)) {
        this.commandMode = 'MOVE';
      } else {
        this.commandMode = 'DEFAULT';
      }
    }

    this.emitState();
    return true;
  }

  public passFlag(passerId: string, receiverId: string): boolean {
    if (this.state.phase !== 'PLAYER_TURN' && this.state.phase !== 'AI_TURN') return false;
    const passer = getUnitById(this.state.units, passerId);
    const receiver = getUnitById(this.state.units, receiverId);
    if (!passer || !receiver || !this.canUnitAct(passerId) || !passer.hasFlag) {
      return false;
    }

    const prePasserPos = { ...passer.position };
    const prePasserElev = passer.elevation;
    const preReceiverPos = { ...receiver.position };
    const preReceiverElev = receiver.elevation;

    const res = executeFlagPass(
      this.state.board,
      this.state.units,
      this.state.flags,
      passer,
      receiver,
      { scores: this.state.scores },
    );

    if (!res.executed) {
      if (res.reason) this.pushLog(res.reason);
      this.emitState();
      return false;
    }

    for (const msg of res.logMessages) {
      this.pushLog(msg);
    }

    this.emitAnim({
      type: 'FLAG_PASSED',
      from: prePasserPos,
      fromElev: prePasserElev,
      to: preReceiverPos,
      toElev: preReceiverElev,
      caught: receiver.hasFlag,
      team: passer.team,
    });

    this.emitAnim({
      type: 'UNIT_STRUCK',
      attackerId: passer.id,
      targetId: receiver.id,
      targetCoord: { ...receiver.position },
      targetElev: receiver.elevation,
    });

    if (res.scoredPointByTeam) {
      this.handlePointScored(res.scoredPointByTeam);
      return true;
    }

    if (this.state.phase === 'PLAYER_TURN') {
      if (this.isUnitTurnDone(passer)) {
        this.advanceSelectionOrAutoEnd();
      } else if (this.canUnitMove(passer.id)) {
        this.commandMode = 'MOVE';
      } else {
        this.commandMode = 'DEFAULT';
      }
    }

    this.emitState();
    return true;
  }

  public finishUnitActivation(unitId: string): void {
    if (this.state.phase !== 'PLAYER_TURN') return;
    const unit = getUnitById(this.state.units, unitId);
    if (!unit || unit.team !== 'PLAYER') return;

    unit.hasMoved = true;
    unit.hasActed = true;
    const runtime = this.getUnitRuntime(unitId);
    runtime.sprintPending = false;
    runtime.remainingMovOverride = null;

    this.advanceSelectionOrAutoEnd();
    this.emitState();
  }

  public endActiveTurn(): void {
    if (this.state.phase !== 'PLAYER_TURN' && this.state.phase !== 'AI_TURN') return;
    this.clearAutoEndTimer();

    const finishingTeam = this.state.activeTeam;
    const endSummary = tickTeamTurnEnd(this.state.board, this.state.units, finishingTeam);
    for (const msg of endSummary.logMessages) {
      this.pushLog(msg);
    }

    this.unitTurnRuntime.clear();
    const nextTeam = getEnemyTeam(finishingTeam);
    this.state.activeTeam = nextTeam;

    if (nextTeam === 'PLAYER') {
      this.state.turnNumber += 1;
      this.state.phase = 'PLAYER_TURN';
    } else {
      this.state.phase = 'AI_TURN';
    }

    const startSummary = tickTeamTurnStart(
      this.state.board,
      this.state.units,
      nextTeam,
      this.temporaryBarriers,
    );
    for (const msg of startSummary.logMessages) {
      this.pushLog(msg);
    }

    if (startSummary.expiredBarriers.length > 0) {
      this.emitAnim({ type: 'BOARD_CHANGED' });
    }

    if (nextTeam === 'PLAYER') {
      this.state.selectedUnitId = this.getFirstAvailablePlayerUnitId();
      this.commandMode = this.state.selectedUnitId && this.canUnitMove(this.state.selectedUnitId)
        ? 'MOVE'
        : 'DEFAULT';
      this.pushLog(`Turno PLAYER (#${this.state.turnNumber}).`);
    } else {
      this.state.selectedUnitId = null;
      this.commandMode = 'DEFAULT';
      this.pushLog(`Turno IA (#${this.state.turnNumber}).`);
    }

    this.emitState();
  }

  // ===========================================================================
  // BEST OF 3 — ROUND END & MATCH OVER
  // ===========================================================================

  public proceedToNextRound(): boolean {
    if (this.state.phase !== 'ROUND_END') return false;

    this.state.roundNumber += 1;
    this.state.turnNumber = 1;
    this.state.activeTeam = 'PLAYER';
    this.state.board = createArenaBoard();
    this.temporaryBarriers = [];
    this.unitTurnRuntime.clear();

    for (const unit of this.state.units) {
      unit.stats.hp = unit.stats.maxHp;
      unit.koTimer = 0;
      unit.isKnockedDown = false;
      unit.hasMoved = false;
      unit.hasActed = false;
      unit.hasFlag = false;
      for (const key of Object.keys(unit.cooldowns)) {
        unit.cooldowns[key] = 0;
      }
    }

    this.state.flags = createInitialFlags(this.state.board);
    resetFlagsToBase(this.state.flags, this.state.units);

    this.setupDeploymentPhase();
    this.pushLog(
      `Round ${this.state.roundNumber}: HP, cooldown, KO e bandiere ripristinati. Posiziona la squadra!`,
    );
    this.emitAnim({ type: 'BOARD_CHANGED' });
    this.emitState();
    return true;
  }

  public restartMatch(): void {
    this.clearAutoEndTimer();
    const board = createArenaBoard();
    this.draftedTemplateIds = { PLAYER: [], AI: [] };
    this.deployedUnitIds.clear();
    this.unitTurnRuntime.clear();
    this.temporaryBarriers = [];
    this.commandMode = 'DEFAULT';
    this.lastRoundWinner = null;

    this.state = {
      phase: 'DRAFT',
      roundNumber: 1,
      turnNumber: 1,
      activeTeam: 'PLAYER',
      scores: { PLAYER: 0, AI: 0 },
      creditsRemaining: {
        PLAYER: DRAFT_BUDGET_CREDITS,
        AI: DRAFT_BUDGET_CREDITS,
      },
      boardWidth: BOARD_WIDTH,
      boardHeight: BOARD_HEIGHT,
      board,
      units: [],
      flags: createInitialFlags(board),
      selectedUnitId: null,
      winner: null,
      actionLog: ['Nuova partita avviata! Seleziona 4–6 atleti entro 1000 Crediti.'],
    };

    this.emitAnim({ type: 'BOARD_CHANGED' });
    this.emitState();
  }

  public getUnitClassSummary(unit: UnitInstance): string {
    return getClassDefinition(unit.classId).displayName;
  }

  // ===========================================================================
  // HELPERS INTERNI
  // ===========================================================================

  private setupDeploymentPhase(): void {
    this.deployedUnitIds.clear();
    const aiUnits = this.state.units.filter((u) => u.team === 'AI');
    const aiPositions = computeAIDeployment(this.state.board, aiUnits);

    for (const unit of aiUnits) {
      const coord = aiPositions.get(unit.id);
      if (coord) {
        const tile = getTile(this.state.board, coord);
        unit.position = { ...coord };
        unit.elevation = tile?.elevation ?? 0;
        this.deployedUnitIds.add(unit.id);
      }
    }

    const firstPlayerUnit = this.getPlayerUnits()[0];
    this.state.selectedUnitId = firstPlayerUnit?.id ?? null;
    this.state.phase = 'DEPLOYMENT';
    this.commandMode = 'DEFAULT';
  }

  private handlePointScored(team: TeamId): void {
    this.clearAutoEndTimer();
    this.unitTurnRuntime.clear();
    this.commandMode = 'DEFAULT';
    this.lastRoundWinner = team;

    const scoreLine = `PLAYER ${this.state.scores.PLAYER} - ${this.state.scores.AI} AI`;
    if (this.state.scores[team] >= WINNING_SCORE) {
      this.state.winner = team;
      this.state.phase = 'MATCH_OVER';
      this.pushLog(`VITTORIA ${team}! Punteggio finale ${scoreLine}.`);
      this.emitAnim({
        type: 'ROUND_SCORED',
        team,
        scores: { ...this.state.scores },
        matchOver: true,
      });
    } else {
      this.state.phase = 'ROUND_END';
      this.pushLog(`Round ${this.state.roundNumber} conquistato da ${team}! (${scoreLine})`);
      this.emitAnim({
        type: 'ROUND_SCORED',
        team,
        scores: { ...this.state.scores },
        matchOver: false,
      });
    }

    this.emitState();
  }

  private getFirstAvailablePlayerUnitId(): string | null {
    const next = this.state.units.find(
      (u) => u.team === 'PLAYER' && isUnitOnField(u) && !this.isUnitTurnDone(u),
    );
    return next?.id ?? null;
  }

  private advanceSelectionOrAutoEnd(): void {
    if (this.state.phase !== 'PLAYER_TURN') return;

    const nextId = this.getFirstAvailablePlayerUnitId();
    if (nextId) {
      this.state.selectedUnitId = nextId;
      this.commandMode = this.canUnitMove(nextId) ? 'MOVE' : 'DEFAULT';
      return;
    }

    this.state.selectedUnitId = null;
    this.commandMode = 'DEFAULT';
    this.clearAutoEndTimer();
    this.autoEndTimer = window.setTimeout(() => {
      this.autoEndTimer = null;
      if (this.state.phase === 'PLAYER_TURN') {
        this.endActiveTurn();
      }
    }, 350);
  }

  private clearAutoEndTimer(): void {
    if (this.autoEndTimer !== null) {
      window.clearTimeout(this.autoEndTimer);
      this.autoEndTimer = null;
    }
  }

  private pushLog(message: string): void {
    this.state.actionLog.unshift(message);
    if (this.state.actionLog.length > 40) {
      this.state.actionLog.length = 40;
    }
  }

  private emitState(): void {
    for (const listener of this.stateListeners) {
      listener();
    }
  }

  private emitAnim(event: MatchAnimationEvent): void {
    for (const listener of this.animListeners) {
      listener(event);
    }
  }
}
