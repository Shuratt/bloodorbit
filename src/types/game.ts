/**
 * Contratti TypeScript canonici condivisi per BloodOrbit.
 * Tutte le interfacce di griglia, unità, abilità, bandiere e stato partita
 * fanno riferimento a questo modulo.
 */

export interface GridCoord {
  /** Colonna sull'asse X della griglia (0..15, da metà campo PLAYER a metà campo AI). */
  x: number;
  /** Riga sull'asse Z della griglia (0..9). */
  z: number;
}

export type ElevationLevel = 0 | 1 | 2 | 3;

export type SpecialZoneType =
  | 'ROLLER_BOOST'
  | 'WARP_CONDUIT'
  | 'JUMP_PAD'
  | 'PLASMA_HAZARD'
  | 'ARCANE_NODE';

export type TeamId = 'PLAYER' | 'AI';

export type ArenaPresetId = 'CORE_SPIRE' | 'PLASMA_TRENCH' | 'TWIN_CONDUIT';

export interface TileData {
  coord: GridCoord;
  elevation: ElevationLevel;
  /** Indica se la casella è occupata da un blocco pilastro invalicabile. */
  hasPillar: boolean;
  /** Eventuale zona speciale presente sulla casella. */
  specialZone: SpecialZoneType | null;
  /** Identificatore di collegamento per coppie di Warp Conduit. */
  warpPairId?: string;
  /** Metà campo di appartenenza per la fase di Deployment. */
  deploymentTeam: TeamId | null;
  /** Eventuale linea/area di segnatura (Goal Zone) di una squadra. */
  goalTeam: TeamId | null;
  /** Casella base del piedistallo bandiera di una squadra. */
  flagBaseTeam: TeamId | null;
}

export type ClassId =
  | 'CYBER_ORC_ENFORCER'
  | 'NEON_ELF_STRIKER'
  | 'TECHNOMANCER_WEAVER'
  | 'CHROME_DWARF_WARDEN'
  | 'VALKYRIE_JET_BLITZER'
  | 'SYNTH_GOBLIN_QB';

export type SportRole =
  | 'ENFORCER'
  | 'STRIKER'
  | 'SUPPORT'
  | 'WARDEN'
  | 'BLITZER'
  | 'QUARTERBACK';

export interface AthleteStats {
  hp: number;
  maxHp: number;
  /** Punti movimento base sulla griglia. */
  mov: number;
  /** Forza fisica: influenza placcaggi, spinte e Knockdown. */
  for: number;
  /** Agilità: influenza Dodge % dalle Tackle Zones e raccolta/passaggio bandiera. */
  agi: number;
  /** Armatura: riduce danni e probabilità di infortunio/KO. */
  arm: number;
}

export type AbilityTargetType =
  | 'SELF'
  | 'ENEMY_UNIT'
  | 'ALLY_UNIT'
  | 'ANY_UNIT'
  | 'TILE'
  | 'DIRECTION';

export interface AbilityDef {
  id: string;
  name: string;
  description: string;
  cooldown: number;
  range: number;
  targetType: AbilityTargetType;
  requiresLineOfSight: boolean;
}

export interface PassiveDef {
  id: string;
  name: string;
  description: string;
}

export interface AthleteTemplate {
  id: string;
  classId: ClassId;
  name: string;
  role: SportRole;
  roleLabel: string;
  /** Costo in Crediti durante la fase di Draft (budget totale 1000). */
  cost: number;
  baseStats: AthleteStats;
  abilities: AbilityDef[];
  passive: PassiveDef;
  description: string;
}

export interface UnitInstance {
  id: string;
  templateId: string;
  classId: ClassId;
  team: TeamId;
  name: string;
  role: SportRole;
  roleLabel: string;
  abilityId: string;
  passiveId: string;
  position: GridCoord;
  elevation: ElevationLevel;
  stats: AthleteStats;
  /** Ha già consumato il movimento nel turno corrente. */
  hasMoved: boolean;
  /** Ha già consumato l'azione nel turno corrente. */
  hasActed: boolean;
  /** Unità a terra: non esercita Tackle Zones e necessita rialzo. */
  isKnockedDown: boolean;
  /** Turni rimanenti prima del rientro da KO (0 = attiva in campo). */
  koTimer: number;
  /** Cooldown residui indicizzati per AbilityDef.id. */
  cooldowns: Record<string, number>;
  /** Indica se l'atleta sta attualmente trasportando una bandiera. */
  hasFlag: boolean;
  /** Bonus temporaneo armatura (es. Phase Swap +1 ARM per 1 turno). */
  armBonus?: number;
  /** Riduzione temporanea MOV (es. Photon Lance -2 MOV per 1 turno). */
  movPenalty?: number;
  /** Invisibilità alle Tackle Zone nemiche nel turno corrente (Mirage Decoy). */
  ignoreTackleZones?: boolean;
}

export interface MirageDecoy {
  id: string;
  ownerTeam: TeamId;
  ownerUnitId: string;
  coord: GridCoord;
  elevation: ElevationLevel;
  remainingTurns: number;
}

export type FlagStatus = 'AT_BASE' | 'CARRIED' | 'DROPPED';

export interface FlagState {
  ownerTeam: TeamId;
  homePosition: GridCoord;
  position: GridCoord;
  status: FlagStatus;
  carrierUnitId: string | null;
}

export type GamePhase =
  | 'MAIN_MENU'
  | 'DRAFT'
  | 'DEPLOYMENT'
  | 'PLAYER_TURN'
  | 'AI_TURN'
  | 'ROUND_END'
  | 'MATCH_OVER';

export interface MatchState {
  phase: GamePhase;
  roundNumber: number;
  turnNumber: number;
  arenaPreset: ArenaPresetId;
  isOverdriveActive: boolean;
  activeTeam: TeamId;
  scores: Record<TeamId, number>;
  creditsRemaining: Record<TeamId, number>;
  boardWidth: number;
  boardHeight: number;
  board: TileData[][];
  units: UnitInstance[];
  decoys: MirageDecoy[];
  flags: Record<TeamId, FlagState>;
  selectedUnitId: string | null;
  winner: TeamId | null;
  actionLog: string[];
}
