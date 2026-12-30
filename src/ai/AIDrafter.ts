import {
  DRAFT_BUDGET_CREDITS,
  MAX_ROSTER_SIZE,
  MIN_ATHLETE_COST,
  MIN_ROSTER_SIZE,
  ROSTER_POOL,
  type RosterAthleteTemplate,
} from '../entities';
import type { RngFn } from '../rules';
import type { ClassId, SportRole } from '../types/game';

export interface AIDraftOptions {
  budget?: number;
  rng?: RngFn;
  archetype?: 'BALANCED' | 'AGGRESSIVE' | 'DEFENSIVE';
}

interface RoleRequirement {
  name: string;
  roles: ReadonlyArray<SportRole>;
}

const CORE_REQUIREMENTS: ReadonlyArray<RoleRequirement> = [
  { name: 'RUNNER', roles: ['STRIKER'] },
  { name: 'DEFENDER', roles: ['WARDEN', 'ENFORCER'] },
  { name: 'BLITZER', roles: ['BLITZER'] },
  { name: 'SUPPORT_THROWER', roles: ['QUARTERBACK', 'SUPPORT'] },
];

function scoreAthleteBaseValue(
  athlete: RosterAthleteTemplate,
  archetype: NonNullable<AIDraftOptions['archetype']>,
): number {
  const { hp, mov, for: forStat, agi, arm } = athlete.baseStats;
  let score = hp * 0.8 + mov * 2.5 + forStat * 2.6 + agi * 2.3 + arm * 1.9;

  if (archetype === 'AGGRESSIVE') {
    if (athlete.role === 'STRIKER' || athlete.role === 'BLITZER') score += 8;
    if (athlete.classId === 'CYBER_ORC_ENFORCER') score += 5;
  } else if (archetype === 'DEFENSIVE') {
    if (athlete.role === 'WARDEN' || athlete.role === 'SUPPORT') score += 8;
    if (athlete.classId === 'VALKYRIE_JET_BLITZER') score += 4;
  }

  return score;
}

function scoreKitSynergies(
  candidate: RosterAthleteTemplate,
  chosen: ReadonlyArray<RosterAthleteTemplate>,
): number {
  const activeId = candidate.abilities[0]?.id ?? '';
  const passiveId = candidate.passive.id;
  const activeIds = new Set(chosen.map((u) => u.abilities[0]?.id ?? ''));
  const passiveIds = new Set(chosen.map((u) => u.passive.id));

  let bonus = 0;

  // Sinergie kit unico: mirage_decoy
  if (activeId === 'mirage_decoy') {
    bonus += 6;
    if (passiveIds.has('tailwind_aura')) bonus += 7;
    if (activeIds.has('phase_swap')) bonus += 4;
  } else if (activeIds.has('mirage_decoy') && passiveId === 'tailwind_aura') {
    bonus += 7;
  }

  // Sinergie kit unico: tailwind_aura
  if (passiveId === 'tailwind_aura') {
    const slowFrontliners = chosen.filter((u) => u.baseStats.mov <= 5).length;
    const runners = chosen.filter((u) => u.role === 'STRIKER' || u.role === 'QUARTERBACK').length;
    bonus += Math.min(2, slowFrontliners) * 5 + Math.min(2, runners) * 3;
    if (passiveIds.has('reactive_plating')) bonus += 6;
  } else if (passiveIds.has('tailwind_aura') && candidate.baseStats.mov <= 5) {
    bonus += 5;
  }

  // Sinergie kit unico: mag_catcher
  if (passiveId === 'mag_catcher') {
    if (activeIds.has('sky_dive_tackle')) bonus += 6;
    if (activeIds.has('hydraulic_slam') || activeIds.has('seismic_stomp')) bonus += 5;
    if (passiveIds.has('data_link')) bonus += 5;
  } else if (passiveIds.has('mag_catcher')) {
    if (
      activeId === 'sky_dive_tackle' ||
      activeId === 'hydraulic_slam' ||
      activeId === 'seismic_stomp'
    ) {
      bonus += 5;
    }
    if (passiveId === 'data_link') bonus += 5;
  }

  // Sinergie kit unico: reactive_plating
  if (passiveId === 'reactive_plating') {
    if (passiveIds.has('lockdown_zone')) bonus += 7;
    if (activeIds.has('tectonic_holo_block')) bonus += 4;
    if (passiveIds.has('tailwind_aura')) bonus += 6;
  } else if (passiveIds.has('reactive_plating') && passiveId === 'lockdown_zone') {
    bonus += 7;
  }

  // Sinergie kit unico: data_link
  if (passiveId === 'data_link') {
    if (activeIds.has('mag_cannon_pass')) bonus += 8;
    if (activeIds.has('phase_swap')) bonus += 4;
    if (passiveIds.has('slipstream')) bonus += 4;
  } else if (passiveIds.has('data_link')) {
    if (activeId === 'mag_cannon_pass') bonus += 8;
    if (passiveId === 'slipstream') bonus += 4;
  }

  return bonus;
}

function getMinimumReserveForRequirements(
  pending: ReadonlyArray<RoleRequirement>,
  chosenIds: ReadonlySet<string>,
): number {
  let reserve = 0;
  for (const req of pending) {
    const cheapest = ROSTER_POOL.filter(
      (a) => !chosenIds.has(a.id) && req.roles.includes(a.role),
    ).sort((a, b) => a.cost - b.cost)[0];
    if (cheapest) {
      reserve += cheapest.cost;
    }
  }
  return reserve;
}

function pickWeightedCandidate(
  scored: Array<{ athlete: RosterAthleteTemplate; score: number }>,
  rng: RngFn,
): RosterAthleteTemplate | null {
  if (scored.length === 0) return null;
  scored.sort((a, b) => b.score - a.score);
  const topPool = scored.slice(0, Math.min(2, scored.length));
  if (topPool.length === 1) return topPool[0]!.athlete;

  const first = topPool[0]!;
  const second = topPool[1]!;
  // Se il secondo candidato è vicino in valore, mantiene varietà tra partite
  if (first.score - second.score <= 6 && rng() < 0.38) {
    return second.athlete;
  }
  return first.athlete;
}

/**
 * Seleziona strategicamente una squadra IA da 4–6 unità entro `budget` Crediti (default 1000).
 * Garantisce equilibrio tra almeno 1 Runner (`STRIKER`), 1 Blocker/Defender (`WARDEN`/`ENFORCER`),
 * 1 Blitzer/Interceptor (`BLITZER`) e 1 Support/Thrower (`SUPPORT`/`QUARTERBACK`).
 */
export function selectStrategicAIRoster(
  budget: number = DRAFT_BUDGET_CREDITS,
  options: Omit<AIDraftOptions, 'budget'> = {},
): RosterAthleteTemplate[] {
  const rng = options.rng ?? Math.random;
  const archetypes: Array<NonNullable<AIDraftOptions['archetype']>> = [
    'BALANCED',
    'AGGRESSIVE',
    'DEFENSIVE',
  ];
  const archetype =
    options.archetype ??
    archetypes[Math.min(archetypes.length - 1, Math.floor(rng() * archetypes.length))]!;

  const chosen: RosterAthleteTemplate[] = [];
  const chosenIds = new Set<string>();
  let remaining = budget;

  // 1. Nucleo obbligatorio dei 4 pilastri tattici
  for (let i = 0; i < CORE_REQUIREMENTS.length; i++) {
    const req = CORE_REQUIREMENTS[i]!;
    const pendingReqs = CORE_REQUIREMENTS.slice(i + 1);
    const reserveForRest = getMinimumReserveForRequirements(pendingReqs, chosenIds);

    const candidates = ROSTER_POOL.filter(
      (athlete) =>
        !chosenIds.has(athlete.id) &&
        req.roles.includes(athlete.role) &&
        athlete.cost <= remaining - reserveForRest,
    );

    // Fallback se il budget fornito fosse eccezionalmente stretto
    const pool =
      candidates.length > 0
        ? candidates
        : ROSTER_POOL.filter(
            (athlete) =>
              !chosenIds.has(athlete.id) &&
              req.roles.includes(athlete.role) &&
              athlete.cost <= remaining,
          );

    const scored = pool.map((athlete) => {
      let score =
        scoreAthleteBaseValue(athlete, archetype) + scoreKitSynergies(athlete, chosen);
      // Lascia margine sufficiente per arrivare idealmente a 5 unità quando possibile
      const leftAfterPick = remaining - athlete.cost - reserveForRest;
      if (leftAfterPick >= MIN_ATHLETE_COST) {
        score += 9;
      }
      // Piccola perturbazione controllata per variare i roster
      score += (rng() - 0.5) * 4;
      return { athlete, score };
    });

    const pick = pickWeightedCandidate(scored, rng);
    if (pick) {
      chosen.push(pick);
      chosenIds.add(pick.id);
      remaining -= pick.cost;
    }
  }

  // 2. Espansione a 5–6 unità ottimizzando sinergie di classe e numero attivazioni IGOUGO
  while (chosen.length < MAX_ROSTER_SIZE) {
    const slotsNeededForMin = Math.max(0, MIN_ROSTER_SIZE - (chosen.length + 1));
    const minReserve = slotsNeededForMin * MIN_ATHLETE_COST;
    const candidates = ROSTER_POOL.filter(
      (athlete) => !chosenIds.has(athlete.id) && athlete.cost <= remaining - minReserve,
    );
    if (candidates.length === 0) break;

    const chosenClasses = new Set<ClassId>(chosen.map((u) => u.classId));
    const hasWeaver = chosenClasses.has('TECHNOMANCER_WEAVER');
    const hasQb = chosenClasses.has('SYNTH_GOBLIN_QB');
    const hasWarden = chosenClasses.has('CHROME_DWARF_WARDEN');
    const hasEnforcer = chosenClasses.has('CYBER_ORC_ENFORCER');

    const scored = candidates.map((athlete) => {
      let score =
        scoreAthleteBaseValue(athlete, archetype) + scoreKitSynergies(athlete, chosen);

      // Raggiungere 5 attivazioni in IGOUGO è un vantaggio tattico rilevante
      if (chosen.length === 4) score += 16;
      else if (chosen.length === 5) score += 8;

      // Diversità di classe e copertura completa (es. Warden + Enforcer o Weaver + QB)
      if (!chosenClasses.has(athlete.classId)) {
        score += 14;
      }
      if (hasWeaver && athlete.classId === 'SYNTH_GOBLIN_QB') score += 12;
      if (hasQb && athlete.classId === 'TECHNOMANCER_WEAVER') score += 12;
      if (hasWarden && athlete.classId === 'CYBER_ORC_ENFORCER') score += 10;
      if (hasEnforcer && athlete.classId === 'CHROME_DWARF_WARDEN') score += 10;
      if (athlete.classId === 'NEON_ELF_STRIKER') score += 6;

      // Se questa scelta lascia abbastanza crediti per un 6° atleta, premia l'efficienza
      const after = remaining - athlete.cost;
      const fitsAnother = ROSTER_POOL.some(
        (other) => !chosenIds.has(other.id) && other.id !== athlete.id && other.cost <= after,
      );
      if (chosen.length === 4 && fitsAnother) {
        score += 10;
      }

      score += (rng() - 0.5) * 3;
      return { athlete, score };
    });

    const pick = pickWeightedCandidate(scored, rng);
    if (!pick) break;

    chosen.push(pick);
    chosenIds.add(pick.id);
    remaining -= pick.cost;
  }

  // 3. Passaggio di rifinitura: se restano crediti inutilizzati, valuta upgrade stessa classe
  if (remaining > 0) {
    let improved = true;
    while (improved) {
      improved = false;
      for (let i = 0; i < chosen.length; i++) {
        const current = chosen[i]!;
        const upgrade = ROSTER_POOL.filter(
          (candidate) =>
            !chosenIds.has(candidate.id) &&
            candidate.classId === current.classId &&
            candidate.cost > current.cost &&
            candidate.cost - current.cost <= remaining,
        ).sort((a, b) => b.cost - a.cost)[0];

        if (upgrade) {
          chosenIds.delete(current.id);
          chosenIds.add(upgrade.id);
          remaining -= upgrade.cost - current.cost;
          chosen[i] = upgrade;
          improved = true;
          break;
        }
      }
    }
  }

  return chosen;
}

/** Alias di compatibilità con l'interfaccia preliminare di Fase 4. */
export function selectBalancedAIRoster(
  budget: number = DRAFT_BUDGET_CREDITS,
): RosterAthleteTemplate[] {
  return selectStrategicAIRoster(budget);
}
