import { type AITurnDriver, computeAIDeployment, selectBalancedAIRoster } from '../ai';
import {
  ARENA_PRESETS,
  BOARD_HEIGHT,
  BOARD_WIDTH,
  type PathStep,
  type ReachableTileInfo,
  createArenaBoard,
  findPath,
  getArenaPresetForRound,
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
  OVERDRIVE_TURN_THRESHOLD,
  type PassEvaluation,
  type TemporaryBarrier,
  buildOccupiedCoordsSet,
  computeUnitTurnMovBudget,
  evaluateFlagPass,
  executeAbility,
  executeFlagPass,
  executeUnitMove,
  getAbilityValidTargets,
  getEffectivePlasmaDamage,
  getEnemyTeam,
  getUnitAt,
  getUnitById,
  hasPassive,
  hasTailwindAuraSource,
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
import type { TectonicMode } from '../rules';

export type PlayerCommandMode = 'DEFAULT' | 'MOVE' | 'BLOCK' | 'ABILITY' | 'PASS' | 'SPRINT';

export interface UnitTurnRuntime {
  remainingMovOverride: number | null;
  sprintPending: boolean;
  rollerBoostUsed: boolean;
  stoodUpThisTurn: boolean;
  latchedTailwindBonus: number;
}

export type MatchAnimationEvent =
  | {
      type: 'UNIT_MOVED';
      unitId: string;
      team: TeamId;
      from: GridCoord;
      fromElev: ElevationLevel;
      steps: PathStep[];
      isSprint?: boolean;
      succeededDodgeCount?: number;
      failedDodge?: boolean;
      failedDodgeCoord?: GridCoord;
      failedDodgeElev?: ElevationLevel;
      plasmaDamage?: number;
      triggeredKO?: boolean;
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
      team?: TeamId;
      fromCoord?: GridCoord;
      fromElev?: ElevationLevel;
      targetCoord: GridCoord;
      targetElev: ElevationLevel;
      pushedTo?: GridCoord;
      pushedToElev?: ElevationLevel;
      damageDealt?: number;
      reflectedDamage?: number;
      knockedDown?: boolean;
      triggeredKO?: boolean;
      fallDistance?: number;
      plasmaDamage?: number;
      heavyChassisBlocked?: boolean;
      isAbilityFollowup?: boolean;
    }
  | { type: 'BOARD_CHANGED' }
  | {
      type: 'ABILITY_CAST';
      casterId: string;
      team: TeamId;
      classId: ClassId;
      abilityId: string;
      from: GridCoord;
      fromElev: ElevationLevel;
      to: GridCoord;
      toElev: ElevationLevel;
      tectonicMode?: TectonicMode;
      swappedTargetId?: string;
      swappedTargetIsAlly?: boolean;
      targetUnitId?: string;
      landingCoord?: GridCoord;
      landingElev?: ElevationLevel;
      pushedTo?: GridCoord;
      pushedToElev?: ElevationLevel;
    }
  | {
      type: 'FLAG_PICKED_UP';
      unitId: string;
      coord: GridCoord;
      elev: ElevationLevel;
      team: TeamId;
      returnedToBase?: boolean;
      isIntercept?: boolean;
    }
  | {
      type: 'FLAG_PASSED';
      from: GridCoord;
      fromElev: ElevationLevel;
      to: GridCoord;
      toElev: ElevationLevel;
      caught: boolean;
      team: TeamId;
      isMagCannon?: boolean;
      isIntercept?: boolean;
      scatteredTo?: GridCoord;
      scatteredToElev?: ElevationLevel;
    }
  | {
      type: 'ARCANE_NODE_TRIGGERED';
      unitId: string;
      coord: GridCoord;
      elev: ElevationLevel;
      hpRestored: number;
      cooldownReduced: number;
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
  private lastRoundWinner: TeamId | null = null;
  private autoEndTimer: number | null = null;

  private readonly stateListeners = new Set<() => void>();
  private readonly animListeners = new Set<(ev: MatchAnimationEvent) => void>();
  private waitBeforeAutoEnd: (() => Promise<void>) | null = null;

  constructor() {
    const arenaPreset = getArenaPresetForRound(1);
    const board = createArenaBoard(arenaPreset);
    this.state = {
      phase: 'MAIN_MENU',
      roundNumber: 1,
      turnNumber: 1,
      arenaPreset,
      isOverdriveActive: false,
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
      decoys: [],
      flags: createInitialFlags(board),
      selectedUnitId: null,
      winner: null,
      actionLog: ['Benvenuto in BloodOrbit! Recluta la tua squadra (4–6 atleti, 1000 Crediti).'],
    };
  }

  public startDraft(): void {
    if (this.state.phase === 'MAIN_MENU') {
      this.state.phase = 'DRAFT';
      this.emitAnim({ type: 'BOARD_CHANGED' });
      this.emitState();
      return;
    }
    this.restartMatch();
  }

  public returnToMainMenu(): void {
    this.clearAutoEndTimer();
    const arenaPreset = getArenaPresetForRound(1);
    const board = createArenaBoard(arenaPreset);
    this.draftedTemplateIds = { PLAYER: [], AI: [] };
    this.deployedUnitIds.clear();
    this.unitTurnRuntime.clear();
    this.temporaryBarriers = [];
    this.commandMode = 'DEFAULT';
    this.tectonicMode = 'RAISE';
    this.lastRoundWinner = null;

    this.state = {
      phase: 'MAIN_MENU',
      roundNumber: 1,
      turnNumber: 1,
      arenaPreset,
      isOverdriveActive: false,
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
      decoys: [],
      flags: createInitialFlags(board),
      selectedUnitId: null,
      winner: null,
      actionLog: ['Benvenuto in BloodOrbit! Premi Gioca Partita per iniziare il Draft.'],
    };

    this.emitAnim({ type: 'BOARD_CHANGED' });
    this.emitState();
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

  public setWaitBeforeAutoEnd(hook: (() => Promise<void>) | null): void {
    this.waitBeforeAutoEnd = hook;
  }

  public getCommandMode(): PlayerCommandMode {
    return this.commandMode;
  }

  public setCommandMode(mode: PlayerCommandMode): void {
    if (this.commandMode === mode) return;
    this.commandMode = mode;
    this.emitState();
  }

  public toggleCommandMode(mode: Exclude<PlayerCommandMode, 'DEFAULT'>): void {
    this.commandMode = this.commandMode === mode ? 'DEFAULT' : mode;
    this.emitState();
  }

  public cancelCommandMode(): boolean {
    if (this.commandMode === 'DEFAULT') return false;
    this.commandMode = 'DEFAULT';
    this.emitState();
    return true;
  }

  public getTectonicMode(): TectonicMode {
    return this.tectonicMode;
  }

  public setTectonicMode(mode: TectonicMode): void {
    this.tectonicMode = mode;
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
    this.temporaryBarriers = [];
    this.tectonicMode = 'RAISE';
    this.state.decoys = [];
    for (const unit of this.state.units) {
      unit.hasMoved = false;
      unit.hasActed = false;
      unit.isKnockedDown = false;
      unit.koTimer = 0;
      unit.hasFlag = false;
      unit.armBonus = 0;
      unit.movPenalty = 0;
      unit.ignoreTackleZones = false;
    }

    this.state.phase = 'PLAYER_TURN';
    this.state.activeTeam = 'PLAYER';
    this.state.turnNumber = 1;
    this.state.isOverdriveActive = false;
    this.commandMode = 'DEFAULT';
    this.state.selectedUnitId = this.getFirstAvailablePlayerUnitId();

    this.pushLog(
      `Round ${this.state.roundNumber} iniziato su ${ARENA_PRESETS[this.state.arenaPreset].name}! Turno PLAYER (#1).`,
    );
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

    if (this.state.phase === 'PLAYER_TURN') {
      // Passare a un altro atleta annulla eventuali modalità d'azione pendenti senza consumare risorse
      this.commandMode = 'DEFAULT';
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
        latchedTailwindBonus: 0,
      };
      this.unitTurnRuntime.set(unitId, runtime);
    }
    return runtime;
  }

  private latchTailwindBonusIfStarting(unit: UnitInstance): UnitTurnRuntime {
    const runtime = this.getUnitRuntime(unit.id);
    if (
      !unit.hasMoved &&
      !unit.hasActed &&
      runtime.latchedTailwindBonus === 0 &&
      hasTailwindAuraSource(this.state.units, unit)
    ) {
      runtime.latchedTailwindBonus = 1;
    }
    return runtime;
  }

  public getUnitAvailableMov(unitId: string, includeSprint = false): number {
    const unit = getUnitById(this.state.units, unitId);
    if (!unit || !isUnitOnField(unit)) return 0;
    const runtime = this.getUnitRuntime(unitId);

    if (runtime.sprintPending) {
      return runtime.remainingMovOverride ?? 2;
    }
    if (unit.hasMoved) {
      return includeSprint && this.canUnitAct(unitId) ? 2 : 0;
    }

    const base =
      runtime.remainingMovOverride ??
      computeUnitTurnMovBudget(
        this.state.units,
        unit,
        runtime.latchedTailwindBonus,
        this.state.isOverdriveActive,
      );
    const effective =
      unit.isKnockedDown && !runtime.stoodUpThisTurn ? Math.max(0, base - 2) : base;
    return includeSprint && this.canUnitAct(unitId) && !unit.isKnockedDown
      ? effective + 2
      : effective;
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

  public getReachableForUnit(unitId: string, includeSprint = false): Map<string, ReachableTileInfo> {
    const unit = getUnitById(this.state.units, unitId);
    if (!unit) return new Map();
    if (!includeSprint && !this.canUnitMove(unitId)) {
      return new Map();
    }
    if (includeSprint && !this.canUnitAct(unitId)) {
      return new Map();
    }
    const runtime = this.getUnitRuntime(unitId);
    const budget = this.getUnitAvailableMov(unitId, includeSprint);
    if (budget <= 0) return new Map();

    const occupied = buildOccupiedCoordsSet(this.state.units, unit.id, this.state.decoys);
    return getReachableTiles(this.state.board, unit.position, budget, {
      occupiedCoords: occupied,
      rollerBoostUsed: runtime.rollerBoostUsed,
      ignoreClimbPenalty: hasPassive(unit, 'feather_step'),
      plasmaDamageOverride: getEffectivePlasmaDamage(this.state.isOverdriveActive),
    });
  }

  public getValidBlockTargets(attackerId: string): UnitInstance[] {
    const attacker = getUnitById(this.state.units, attackerId);
    if (!attacker || !this.canUnitAct(attackerId)) return [];
    return this.state.units.filter((u) => {
      if (u.team === attacker.team || !isUnitOnField(u)) return false;
      return previewBlock(
        this.state.units,
        attacker,
        u,
        this.state.flags,
        this.state.isOverdriveActive,
      ).valid;
    });
  }

  public previewBlockBetween(attackerId: string, defenderId: string): BlockPreview | null {
    const attacker = getUnitById(this.state.units, attackerId);
    const defender = getUnitById(this.state.units, defenderId);
    if (!attacker || !defender) return null;
    return previewBlock(
      this.state.units,
      attacker,
      defender,
      this.state.flags,
      this.state.isOverdriveActive,
    );
  }

  public getValidPassTargets(passerId: string): Array<{ unit: UnitInstance; eval: PassEvaluation }> {
    const passer = getUnitById(this.state.units, passerId);
    if (!passer || !this.canUnitAct(passerId) || !passer.hasFlag) return [];
    const results: Array<{ unit: UnitInstance; eval: PassEvaluation }> = [];
    for (const ally of this.state.units) {
      if (ally.team !== passer.team || ally.id === passer.id) continue;
      const evalRes = evaluateFlagPass(this.state.board, this.state.units, passer, ally, {
        decoys: this.state.decoys,
      });
      if (evalRes.valid) {
        results.push({ unit: ally, eval: evalRes });
      }
    }
    return results;
  }

  public getValidAbilityTargetsForUnit(casterId: string): GridCoord[] {
    const caster = getUnitById(this.state.units, casterId);
    if (!caster || !this.canUnitAct(casterId)) return [];
    return getAbilityValidTargets(
      this.state.board,
      this.state.units,
      this.state.flags,
      caster,
      this.state.decoys,
      this.tectonicMode,
    );
  }

  public standUp(unitId: string): boolean {
    if (this.state.phase !== 'PLAYER_TURN' && this.state.phase !== 'AI_TURN') return false;
    const unit = getUnitById(this.state.units, unitId);
    if (!unit || unit.team !== this.state.activeTeam || !isUnitOnField(unit)) return false;
    if (!unit.isKnockedDown || unit.hasMoved) return false;

    const runtime = this.latchTailwindBonusIfStarting(unit);
    const turnMov = computeUnitTurnMovBudget(
      this.state.units,
      unit,
      runtime.latchedTailwindBonus,
      this.state.isOverdriveActive,
    );
    const res = standUpUnit(unit);
    if (!res.stoodUp) return false;

    const remainingMov = Math.max(0, turnMov - res.movCost);
    unit.hasMoved = remainingMov === 0;
    runtime.stoodUpThisTurn = true;
    runtime.remainingMovOverride = remainingMov;
    this.pushLog(`${unit.name} si rialza da Knockdown (-${res.movCost} MOV, restanti ${remainingMov}).`);

    if (this.isUnitTurnDone(unit)) {
      this.advanceSelectionOrAutoEnd();
    } else {
      this.commandMode = 'DEFAULT';
    }
    this.emitState();
    return true;
  }

  public moveUnit(unitId: string, targetCoord: GridCoord): boolean {
    if (this.state.phase !== 'PLAYER_TURN' && this.state.phase !== 'AI_TURN') return false;
    const unit = getUnitById(this.state.units, unitId);
    if (!unit || !this.canUnitMove(unitId)) return false;

    const runtime = this.latchTailwindBonusIfStarting(unit);
    const fromCoord = { ...unit.position };
    const fromElev = unit.elevation;

    let movBudgetOverride: number | undefined;
    if (runtime.sprintPending) {
      movBudgetOverride = runtime.remainingMovOverride ?? 2;
    } else if (runtime.remainingMovOverride !== null) {
      movBudgetOverride = runtime.remainingMovOverride;
    } else {
      movBudgetOverride = computeUnitTurnMovBudget(
        this.state.units,
        unit,
        runtime.latchedTailwindBonus,
        this.state.isOverdriveActive,
      );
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
        decoys: this.state.decoys,
        isOverdrive: this.state.isOverdriveActive,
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

    if (result.completedSteps.length > 0 || result.failedDodge) {
      this.emitAnim({
        type: 'UNIT_MOVED',
        unitId: unit.id,
        team: unit.team,
        from: fromCoord,
        fromElev,
        steps: result.completedSteps,
        isSprint: false,
        succeededDodgeCount: result.dodgeChecks.filter((d) => d.success).length,
        failedDodge: Boolean(result.failedDodge),
        failedDodgeCoord: result.failedDodge ? { ...unit.position } : undefined,
        failedDodgeElev: result.failedDodge ? unit.elevation : undefined,
        plasmaDamage: result.plasmaDamageTaken,
        triggeredKO: result.triggeredKO,
      });
    }

    if (result.pickedUpFlag || result.returnedOwnFlag) {
      this.emitAnim({
        type: 'FLAG_PICKED_UP',
        unitId: unit.id,
        coord: { ...unit.position },
        elev: unit.elevation,
        team: unit.team,
        returnedToBase: result.returnedOwnFlag,
        isIntercept: result.returnedOwnFlag,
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

  /**
   * Conferma ed esegue Scatto Extra (+2 MOV) per il giocatore SOLO quando viene
   * selezionata una destinazione valida sulla griglia.
   */
  public confirmSprintMove(unitId: string, targetCoord: GridCoord): boolean {
    if (this.state.phase !== 'PLAYER_TURN' && this.state.phase !== 'AI_TURN') return false;
    const unit = getUnitById(this.state.units, unitId);
    if (!unit || !this.canUnitAct(unitId)) return false;

    const runtime = this.getUnitRuntime(unitId);
    const sprintBudget = this.getUnitAvailableMov(unitId, true);
    if (sprintBudget <= 0) return false;

    const occupied = buildOccupiedCoordsSet(this.state.units, unit.id, this.state.decoys);
    const checkPath = findPath(this.state.board, unit.position, targetCoord, sprintBudget, {
      occupiedCoords: occupied,
      rollerBoostUsed: runtime.rollerBoostUsed,
      ignoreClimbPenalty: hasPassive(unit, 'feather_step'),
      plasmaDamageOverride: getEffectivePlasmaDamage(this.state.isOverdriveActive),
    });
    if (!checkPath || checkPath.path.length === 0) {
      return false;
    }

    this.latchTailwindBonusIfStarting(unit);
    const fromCoord = { ...unit.position };
    const fromElev = unit.elevation;
    const wasMovedBefore = unit.hasMoved;

    unit.hasActed = true;
    const result = executeUnitMove(
      this.state.board,
      this.state.units,
      this.state.flags,
      unit,
      targetCoord,
      {
        scores: this.state.scores,
        rollerBoostUsed: runtime.rollerBoostUsed,
        movBudgetOverride: sprintBudget,
        ignoreHasMoved: wasMovedBefore,
        preferSafePath: this.state.activeTeam === 'AI',
        decoys: this.state.decoys,
        isOverdrive: this.state.isOverdriveActive,
      },
    );

    if (!result.executed) {
      unit.hasActed = false;
      return false;
    }

    runtime.rollerBoostUsed = result.usedRollerBoost;
    runtime.sprintPending = false;
    runtime.remainingMovOverride = null;

    this.pushLog(`${unit.name} esegue Scatto Extra (+2 MOV)!`);
    for (const msg of result.logMessages) {
      this.pushLog(msg);
    }

    if (result.completedSteps.length > 0 || result.failedDodge) {
      this.emitAnim({
        type: 'UNIT_MOVED',
        unitId: unit.id,
        team: unit.team,
        from: fromCoord,
        fromElev,
        steps: result.completedSteps,
        isSprint: true,
        succeededDodgeCount: result.dodgeChecks.filter((d) => d.success).length,
        failedDodge: Boolean(result.failedDodge),
        failedDodgeCoord: result.failedDodge ? { ...unit.position } : undefined,
        failedDodgeElev: result.failedDodge ? unit.elevation : undefined,
        plasmaDamage: result.plasmaDamageTaken,
        triggeredKO: result.triggeredKO,
      });
    }

    if (result.pickedUpFlag || result.returnedOwnFlag) {
      this.emitAnim({
        type: 'FLAG_PICKED_UP',
        unitId: unit.id,
        coord: { ...unit.position },
        elev: unit.elevation,
        team: unit.team,
        returnedToBase: result.returnedOwnFlag,
        isIntercept: result.returnedOwnFlag,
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

    const runtime = this.latchTailwindBonusIfStarting(unit);
    unit.hasActed = true;

    if (!unit.hasMoved) {
      const currentBudget =
        runtime.remainingMovOverride ??
        computeUnitTurnMovBudget(
          this.state.units,
          unit,
          runtime.latchedTailwindBonus,
          this.state.isOverdriveActive,
        );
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

    this.latchTailwindBonusIfStarting(attacker);
    const preDefenderCoord = { ...defender.position };
    const preDefenderElev = defender.elevation;

    const res = resolveBlock(
      this.state.board,
      this.state.units,
      this.state.flags,
      attacker,
      defender,
      {
        scores: this.state.scores,
        decoys: this.state.decoys,
        isOverdrive: this.state.isOverdriveActive,
      },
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
    const fallDistance =
      res.pushResult?.steps.reduce((acc, s) => Math.max(acc, s.fallDistance), 0) ?? 0;
    const plasmaDamage =
      res.pushResult?.steps.reduce((acc, s) => acc + s.plasmaDamage, 0) ?? 0;

    this.emitAnim({
      type: 'UNIT_STRUCK',
      attackerId: attacker.id,
      targetId: defender.id,
      team: attacker.team,
      fromCoord: { ...attacker.position },
      fromElev: attacker.elevation,
      targetCoord: preDefenderCoord,
      targetElev: preDefenderElev,
      pushedTo: moved ? { ...defender.position } : undefined,
      pushedToElev: moved ? defender.elevation : undefined,
      damageDealt: res.damageResult?.damageDealt ?? 0,
      reflectedDamage: res.reactivePlatingReflectDamage > 0 ? res.reactivePlatingReflectDamage : undefined,
      knockedDown: res.knockedDown,
      triggeredKO: Boolean(res.damageResult?.triggeredKO || res.pushResult?.triggeredKO),
      fallDistance,
      plasmaDamage,
      heavyChassisBlocked: res.pushResult?.blockedByHeavyChassis ?? false,
    });

    if (res.scoredPointByTeam) {
      this.handlePointScored(res.scoredPointByTeam);
      return true;
    }

    if (this.state.phase === 'PLAYER_TURN') {
      if (this.isUnitTurnDone(attacker)) {
        this.advanceSelectionOrAutoEnd();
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

    this.latchTailwindBonusIfStarting(caster);
    const preCasterPos = { ...caster.position };
    const preCasterElev = caster.elevation;

    const targetUnit =
      options.targetUnit ??
      (options.targetCoord ? getUnitAt(this.state.units, options.targetCoord) : null);
    const preTargetPos = targetUnit ? { ...targetUnit.position } : null;
    const preTargetElev = targetUnit ? targetUnit.elevation : null;
    const castTargetCoord =
      options.targetCoord ?? preTargetPos ?? { ...caster.position };
    const preCastTargetElev =
      getTile(this.state.board, castTargetCoord)?.elevation ??
      preTargetElev ??
      caster.elevation;

    const effectiveTectonicMode = options.tectonicMode ?? this.tectonicMode;
    const res = executeAbility(
      this.state.board,
      this.state.units,
      this.state.flags,
      caster,
      {
        ...options,
        tectonicMode: effectiveTectonicMode,
        temporaryBarriers: this.temporaryBarriers,
        decoys: this.state.decoys,
        scores: this.state.scores,
        isOverdrive: this.state.isOverdriveActive,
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

    const primaryStruck = res.struckTargets[0];
    this.emitAnim({
      type: 'ABILITY_CAST',
      casterId: caster.id,
      team: caster.team,
      classId: caster.classId,
      abilityId: res.abilityId,
      from: preCasterPos,
      fromElev: preCasterElev,
      to: castTargetCoord,
      toElev: preCastTargetElev,
      tectonicMode: effectiveTectonicMode,
      swappedTargetId: res.swappedTargetId,
      swappedTargetIsAlly: targetUnit ? targetUnit.team === caster.team : undefined,
      targetUnitId: targetUnit?.id ?? primaryStruck?.unitId,
      landingCoord:
        caster.position.x !== preCasterPos.x || caster.position.z !== preCasterPos.z
          ? { ...caster.position }
          : undefined,
      landingElev:
        caster.position.x !== preCasterPos.x || caster.position.z !== preCasterPos.z
          ? caster.elevation
          : undefined,
      pushedTo:
        primaryStruck &&
        (primaryStruck.postCoord.x !== primaryStruck.preCoord.x ||
          primaryStruck.postCoord.z !== primaryStruck.preCoord.z)
          ? { ...primaryStruck.postCoord }
          : undefined,
      pushedToElev: primaryStruck ? primaryStruck.postElev : undefined,
    });

    if (res.boardGeometryChanged) {
      this.emitAnim({ type: 'BOARD_CHANGED' });
    }

    if (res.abilityId === 'mag_cannon_pass' && targetUnit && preTargetPos && preTargetElev !== null) {
      const enemyTeam = getEnemyTeam(caster.team);
      const enemyFlag = this.state.flags[enemyTeam];
      const scattered = enemyFlag.status === 'DROPPED';
      const scatTile = scattered ? getTile(this.state.board, enemyFlag.position) : null;
      this.emitAnim({
        type: 'FLAG_PASSED',
        from: preCasterPos,
        fromElev: preCasterElev,
        to: preTargetPos,
        toElev: preTargetElev,
        caught: targetUnit.hasFlag,
        team: caster.team,
        isMagCannon: true,
        isIntercept: enemyFlag.status === 'AT_BASE',
        scatteredTo: scattered ? { ...enemyFlag.position } : undefined,
        scatteredToElev: scatTile?.elevation,
      });
    }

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

    if (res.swappedTargetId && targetUnit && preTargetPos && preTargetElev !== null) {
      if (
        targetUnit.position.x !== preTargetPos.x ||
        targetUnit.position.z !== preTargetPos.z
      ) {
        this.emitAnim({
          type: 'UNIT_LEAPED',
          unitId: targetUnit.id,
          from: preTargetPos,
          fromElev: preTargetElev,
          to: { ...targetUnit.position },
          toElev: targetUnit.elevation,
        });
      }
    }

    const reflectedCasterDmg = res.reflectedDamage ?? 0;
    for (let i = 0; i < res.struckTargets.length; i++) {
      const struck = res.struckTargets[i]!;
      const moved =
        struck.postCoord.x !== struck.preCoord.x ||
        struck.postCoord.z !== struck.preCoord.z;

      this.emitAnim({
        type: 'UNIT_STRUCK',
        attackerId: caster.id,
        targetId: struck.unitId,
        team: caster.team,
        fromCoord: preCasterPos,
        fromElev: preCasterElev,
        targetCoord: struck.preCoord,
        targetElev: struck.preElev,
        pushedTo: moved ? struck.postCoord : undefined,
        pushedToElev: moved ? struck.postElev : undefined,
        damageDealt: struck.damageDealt,
        reflectedDamage: i === 0 && reflectedCasterDmg > 0 ? reflectedCasterDmg : undefined,
        knockedDown: struck.knockedDown,
        triggeredKO: struck.triggeredKO,
        fallDistance: struck.fallDistance,
        plasmaDamage: struck.plasmaDamage,
        heavyChassisBlocked: struck.heavyChassisBlocked,
        isAbilityFollowup: true,
      });
    }

    if (res.scoredPointByTeam) {
      this.handlePointScored(res.scoredPointByTeam);
      return true;
    }

    if (this.state.phase === 'PLAYER_TURN') {
      if (this.isUnitTurnDone(caster)) {
        this.advanceSelectionOrAutoEnd();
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

    this.latchTailwindBonusIfStarting(passer);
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
      { scores: this.state.scores, decoys: this.state.decoys },
    );

    if (!res.executed) {
      if (res.reason) this.pushLog(res.reason);
      this.emitState();
      return false;
    }

    for (const msg of res.logMessages) {
      this.pushLog(msg);
    }

    const scatteredElev = res.scatteredTo
      ? getTile(this.state.board, res.scatteredTo)?.elevation
      : undefined;
    this.emitAnim({
      type: 'FLAG_PASSED',
      from: prePasserPos,
      fromElev: prePasserElev,
      to: preReceiverPos,
      toElev: preReceiverElev,
      caught: Boolean(res.caughtByUnitId),
      team: passer.team,
      isIntercept: res.returnedToBase,
      scatteredTo: res.scatteredTo ?? undefined,
      scatteredToElev: scatteredElev,
    });

    if (res.scoredPointByTeam) {
      this.handlePointScored(res.scoredPointByTeam);
      return true;
    }

    if (this.state.phase === 'PLAYER_TURN') {
      if (this.isUnitTurnDone(passer)) {
        this.advanceSelectionOrAutoEnd();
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
    for (const arcaneEv of endSummary.arcaneNodeEvents) {
      if (arcaneEv.hpRestored > 0 || arcaneEv.cooldownReduced > 0) {
        this.emitAnim({
          type: 'ARCANE_NODE_TRIGGERED',
          ...arcaneEv,
        });
      }
    }

    this.unitTurnRuntime.clear();
    const nextTeam = getEnemyTeam(finishingTeam);
    this.state.activeTeam = nextTeam;

    if (nextTeam === 'PLAYER') {
      this.state.turnNumber += 1;
      this.state.phase = 'PLAYER_TURN';
      if (
        !this.state.isOverdriveActive &&
        this.state.turnNumber >= OVERDRIVE_TURN_THRESHOLD
      ) {
        this.state.isOverdriveActive = true;
        this.pushLog(
          'ARENA OVERDRIVE ATTIVO! +1 danno Plasma Hazard, +1 MOV ai portatori di bandiera e -1 ARM effettiva (min 0)!',
        );
      }
    } else {
      this.state.phase = 'AI_TURN';
    }

    const startSummary = tickTeamTurnStart(
      this.state.board,
      this.state.units,
      nextTeam,
      this.temporaryBarriers,
      this.state.decoys,
    );
    for (const msg of startSummary.logMessages) {
      this.pushLog(msg);
    }

    if (startSummary.expiredBarriers.length > 0) {
      this.emitAnim({ type: 'BOARD_CHANGED' });
    }

    if (nextTeam === 'PLAYER') {
      this.state.selectedUnitId = this.getFirstAvailablePlayerUnitId();
      this.commandMode = 'DEFAULT';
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
    const nextPreset = getArenaPresetForRound(this.state.roundNumber);
    this.state.arenaPreset = nextPreset;
    this.state.isOverdriveActive = false;
    this.state.board = createArenaBoard(nextPreset);
    this.temporaryBarriers = [];
    this.tectonicMode = 'RAISE';
    this.state.decoys = [];
    this.unitTurnRuntime.clear();

    for (const unit of this.state.units) {
      unit.stats.hp = unit.stats.maxHp;
      unit.koTimer = 0;
      unit.isKnockedDown = false;
      unit.hasMoved = false;
      unit.hasActed = false;
      unit.hasFlag = false;
      unit.armBonus = 0;
      unit.movPenalty = 0;
      unit.ignoreTackleZones = false;
      for (const key of Object.keys(unit.cooldowns)) {
        unit.cooldowns[key] = 0;
      }
    }

    this.state.flags = createInitialFlags(this.state.board);
    resetFlagsToBase(this.state.flags, this.state.units);

    this.setupDeploymentPhase();
    this.pushLog(
      `Round ${this.state.roundNumber} · Arena ${ARENA_PRESETS[nextPreset].name}: HP, cooldown, KO e bandiere ripristinati. Posiziona la squadra!`,
    );
    this.emitAnim({ type: 'BOARD_CHANGED' });
    this.emitState();
    return true;
  }

  public restartMatch(): void {
    this.clearAutoEndTimer();
    const arenaPreset = getArenaPresetForRound(1);
    const board = createArenaBoard(arenaPreset);
    this.draftedTemplateIds = { PLAYER: [], AI: [] };
    this.deployedUnitIds.clear();
    this.unitTurnRuntime.clear();
    this.temporaryBarriers = [];
    this.commandMode = 'DEFAULT';
    this.tectonicMode = 'RAISE';
    this.lastRoundWinner = null;

    this.state = {
      phase: 'DRAFT',
      roundNumber: 1,
      turnNumber: 1,
      arenaPreset,
      isOverdriveActive: false,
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
      decoys: [],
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
      this.commandMode = 'DEFAULT';
      return;
    }

    this.state.selectedUnitId = null;
    this.commandMode = 'DEFAULT';
    this.clearAutoEndTimer();
    const waitHook = this.waitBeforeAutoEnd;
    this.autoEndTimer = window.setTimeout(() => {
      this.autoEndTimer = null;
      const finish = () => {
        if (this.state.phase === 'PLAYER_TURN') {
          this.endActiveTurn();
        }
      };
      if (waitHook) {
        void waitHook().finally(finish);
      } else {
        finish();
      }
    }, 380);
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
