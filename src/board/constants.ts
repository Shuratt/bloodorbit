import type { ElevationLevel } from '../types/game';

/** Numero di colonne della griglia tattica (asse X: 0..15). */
export const BOARD_WIDTH = 16;

/** Numero di righe della griglia tattica (asse Z: 0..9). */
export const BOARD_HEIGHT = 10;

/** Dimensione in unità mondo di una singola casella quadrata. */
export const TILE_SIZE = 1;

/** Altezza in unità mondo di ogni livello di elevazione (h = 0..3). */
export const ELEVATION_STEP_HEIGHT = 0.44;

/** Altezza totale dei pilastri invalicabili in unità mondo. */
export const PILLAR_WORLD_HEIGHT = 1.92;

/** Altezza di riferimento occhi/torace in unità di elevazione per calcoli di Linea di Vista. */
export const LOS_UNIT_EYE_ELEVATION = 0.78;

/** Dislivello massimo scalabile con movimento standard. */
export const STANDARD_MAX_CLIMB = 1;

/** Discesa minima (in valore assoluto) che innesca danno da caduta e test di stabilità. */
export const FALL_HAZARD_DROP_THRESHOLD = 2;

/** Calcola il danno da impatto per una caduta verticale di `dropLevels` livelli. */
export function getFallImpactDamage(dropLevels: number): number {
  if (dropLevels < FALL_HAZARD_DROP_THRESHOLD) {
    return 0;
  }
  return dropLevels === 2 ? 2 : 4;
}

/** Palette cromatica cyber-arcana per elevazioni, fazioni ed evidenziazioni. */
export const ARENA_COLORS = {
  chassisDark: 0x080d1a,
  chassisTrim: 0x152442,
  tierSideDark: 0x0d172c,
  tierSeamGlow: 0x1f4b7a,
  elevationTop: {
    0: 0x101c33,
    1: 0x182a4a,
    2: 0x223963,
    3: 0x2d4a7d,
  } as Record<ElevationLevel, number>,
  elevationRim: {
    0: 0x1a345c,
    1: 0x23528a,
    2: 0x2e75b8,
    3: 0x4da6ff,
  } as Record<ElevationLevel, number>,
  playerNeon: 0x00f0ff,
  aiNeon: 0xff1744,
  arcaneViolet: 0xb84dff,
  emeraldNeon: 0x00ffa3,
  amberWarn: 0xff9100,
  plasmaOrange: 0xff4d00,
  gridLine: 0x35649e,
  pillarBody: 0x13192b,
  pillarRune: 0x4895ff,
} as const;
