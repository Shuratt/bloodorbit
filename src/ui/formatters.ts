import type { TectonicMode } from '../rules';
import type { PlayerCommandMode } from '../state';
import type { SportRole } from '../types/game';

export type DraftRoleFilter = 'ALL' | SportRole;

const COMMAND_MODES: ReadonlySet<string> = new Set([
  'MOVE',
  'BLOCK',
  'PASS',
  'ABILITY',
  'SPRINT',
]);

const TECTONIC_MODES: ReadonlySet<string> = new Set(['RAISE', 'LOWER', 'BARRIER']);

const DRAFT_FILTERS: ReadonlySet<string> = new Set([
  'ALL',
  'ENFORCER',
  'STRIKER',
  'SUPPORT',
  'WARDEN',
  'BLITZER',
  'QUARTERBACK',
]);

const CODEX_TABS: ReadonlySet<string> = new Set(['RULES', 'ZONES', 'ATHLETES']);

export type CodexTabId = 'RULES' | 'ZONES' | 'ATHLETES';

/** Type guard esplicito per `dataset.cmdMode` (esclude `DEFAULT`). */
export function isActionCommandMode(
  value: string | undefined,
): value is Exclude<PlayerCommandMode, 'DEFAULT'> {
  return value !== undefined && COMMAND_MODES.has(value);
}

/** Type guard esplicito per `dataset.tectonic`. */
export function isTectonicMode(value: string | undefined): value is TectonicMode {
  return value !== undefined && TECTONIC_MODES.has(value);
}

/** Type guard esplicito per `dataset.draftFilter`. */
export function isDraftRoleFilter(value: string | undefined): value is DraftRoleFilter {
  return value !== undefined && DRAFT_FILTERS.has(value);
}

/** Type guard esplicito per `dataset.codexTab`. */
export function isCodexTab(value: string | undefined): value is CodexTabId {
  return value !== undefined && CODEX_TABS.has(value);
}

/**
 * Separa il nome completo di un atleta dal soprannome/callsign
 * (es. `Krag "Piston" Ironjaw` -> `{ realName: "Krag Ironjaw", callsign: "PISTON" }`).
 */
export function splitAthleteName(
  fullName: string,
  nickname: string,
): { realName: string; callsign: string } {
  const quoted = `"${nickname}"`;
  const cleaned = fullName.replace(quoted, '').replace(/\s+/g, ' ').trim();
  return {
    realName: cleaned || fullName,
    callsign: nickname.toUpperCase(),
  };
}
