import { SPECIAL_ZONE_SPECS, findWarpTwin, getTile } from '../board';
import {
  CLASS_DEFINITIONS,
  type RosterAthleteTemplate,
  getClassDefinition,
  getUnitActiveAbility,
  getUnitPassive,
} from '../entities';
import {
  OVERDRIVE_TURN_THRESHOLD,
  getEffectiveArm,
  getEffectiveFor,
  getEffectivePlasmaDamage,
  getUnitAt,
  isUnitOnField,
} from '../rules';
import type {
  AbilityDef,
  FlagState,
  GridCoord,
  MatchState,
  MirageDecoy,
  PassiveDef,
  SpecialZoneType,
  TileData,
  UnitInstance,
} from '../types/game';
import type { TooltipPayload } from './SmartTooltipManager';
import { splitAthleteName } from './formatters';
import { escapeHtml, getAbilityIconSvg, getActionIconSvg, getRoleEmblemSvg, hexToCss } from './icons';

/**
 * Metadata tattica dettagliata (formula danno/probabilità, range, note) per azioni core e abilità.
 */
const ABILITY_FORMULA_HINTS: Record<string, string> = {
  hydraulic_slam: 'Spinta 2 caselle + Knockdown · +danno caduta/ostacolo/plasma',
  seismic_stomp: 'AoE adiacente (stessa quota) · Spinta 1 casella a tutti i nemici',
  blink_skate: 'Teletrasporto ignora Tackle Zones · Scala fino a +2 livelli',
  mirage_decoy: 'Esca olografica 1T (proietta TZ) · Invisibile alle TZ nel turno',
  tectonic_holo_block: 'Modula quota +1/-1 (max h0–h3) o Barriera 2T',
  gravity_grapple: 'Linea retta · Trascina bersaglio sulla casella adiacente',
  sky_dive_tackle: 'Balzo da qualsiasi quota · Knockdown + caduta bandiera forzata',
  photon_lance: 'Linea retta + LoS · Danno, spinta 1 casella, -2 MOV (1T)',
  mag_cannon_pass: 'Lancio balistico senza penalità distanza (LoS richiesta)',
  phase_swap: 'Scambia posizione: alleato +1 ARM (1T), nemico non-Portatore',
};

const CORE_ACTION_TOOLTIPS: Record<
  string,
  { title: string; kind: string; shortcut: string; meta: string; formula?: string; desc: string; accent: string }
> = {
  MOVE: {
    title: 'Movimento',
    kind: 'AZIONE BASE',
    shortcut: '1',
    meta: 'Consuma MOV · Salita max +1',
    formula: 'Dodge % = 45 + 8×AGI (-10% marcatore extra / -10% bandiera)',
    desc: 'Sposta l’atleta lungo un percorso A* fino al budget MOV residuo. Salire di +1 livello costa +1 MOV extra (salvo Feather-Step).',
    accent: '#00f0ff',
  },
  BLOCK: {
    title: 'Placcaggio',
    kind: 'COMBATTIMENTO',
    shortcut: '2',
    meta: 'Gittata 1 · Dislivello max ±1 · Consuma Azione',
    formula: 'FOR + High Ground (+1/+2) + Assist vs FOR + Assist · Mitigazione ⌊ARM/2⌋',
    desc: 'Carica un nemico adiacente infliggendo danni, rischio Knockdown e spinta di 1 casella (danni extra da caduta, ostacolo o Plasma).',
    accent: '#ff2d55',
  },
  PASS: {
    title: 'Passaggio Bandiera',
    kind: 'BANDIERA',
    shortcut: '3',
    meta: 'Handoff 1 · Passaggio max 6 · LoS richiesta',
    formula: 'Base 50 + 7×AGI - 8×(dist-2) + High Ground (+10%) + Data-Link (+15%)',
    desc: 'Consegna la bandiera a un alleato adiacente (100% sicuro) o lanciala in Linea di Vista. Pressione nemica riduce del 10% per marcatore.',
    accent: '#ffd447',
  },
  SPRINT: {
    title: 'Scatto (+2 MOV)',
    kind: 'MANOVRA',
    shortcut: '6 / +',
    meta: 'Consuma Azione · +2 MOV extra',
    formula: 'Budget totale = MOV residuo + 2',
    desc: 'Sacrifica l’Azione del turno per ottenere +2 punti movimento immediati e coprire lunghe distanze o raggiungere la meta.',
    accent: '#00ffa3',
  },
  STANDUP: {
    title: 'Rialzati',
    kind: 'RECUPERO',
    shortcut: '5',
    meta: 'Costa 2 MOV · Rimuove Knockdown',
    desc: 'Rimette in piedi un atleta atterrato ripristinando le sue Tackle Zones. Disponibile solo se non ha ancora mosso nel turno.',
    accent: '#ff9f1c',
  },
  FINISH: {
    title: 'Fine Attivazione',
    kind: 'TURNO UNITÀ',
    shortcut: '5',
    meta: 'Chiude l’atleta per questo turno',
    desc: 'Termina immediatamente l’attivazione dell’atleta selezionato (utile se si trova su un Arcane Nano-Node).',
    accent: '#84a1cc',
  },
  END_TURN: {
    title: 'Termina Turno',
    kind: 'FLUSSO IGOUGO',
    shortcut: 'Spazio',
    meta: 'Passa il controllo all’IA',
    desc: 'Chiude il turno corrente e cede l’iniziativa alla squadra avversaria. Gli atleti sugli Arcane Node si attivano a fine turno.',
    accent: '#00f0ff',
  },
};

const STAT_TOOLTIPS: Record<string, { title: string; accent: string; desc: string; formula: string }> = {
  HP: {
    title: 'Punti Integrità (HP)',
    accent: '#00ffa3',
    formula: 'HP ≤ 0 → KO (2 turni fuori campo) + caduta bandiera',
    desc: 'Resistenza totale dell’atleta. Si rigenera di +2 HP a fine turno sopra un Arcane Nano-Node.',
  },
  MOV: {
    title: 'Movimento (MOV)',
    accent: '#00f0ff',
    formula: '+2 con Roller-Boost / Scatto · +1 con Tailwind Aura o Overdrive (portatore)',
    desc: 'Numero di caselle percorribili per turno. Salire di +1 livello di elevazione costa +1 MOV extra (salvo Feather-Step).',
  },
  FOR: {
    title: 'Forza Fisica (FOR)',
    accent: '#ff6b35',
    formula: 'High Ground (+1/+2) e alleati adiacenti (+1) si sommano in Placcaggio',
    desc: 'Determina la potenza in Placcaggio, probabilità di Knockdown, spinta e resistenza contro Heavy Chassis.',
  },
  AGI: {
    title: 'Agilità (AGI)',
    accent: '#ffd447',
    formula: 'Dodge: 45 + 8×AGI% · Passaggio: 50 + 7×AGI%',
    desc: 'Influenza la probabilità di Schivata uscendo dalle Tackle Zones nemiche e la precisione dei passaggi di bandiera.',
  },
  ARM: {
    title: 'Armatura (ARM)',
    accent: '#b84dff',
    formula: 'Mitigazione danno Placcaggio = ⌊ARM / 2⌋ · Overdrive: -1 ARM (min 0)',
    desc: 'Riduce i danni subiti da contatti fisici e attacchi. Alcune abilità come Phase Swap conferiscono +1 ARM temporaneo.',
  },
};

const CONTROL_TOOLTIPS: Record<string, { title: string; shortcut?: string; desc: string; accent?: string }> = {
  grid: {
    title: 'Griglia Tattica',
    shortcut: 'G',
    desc: 'Mostra o nasconde le linee della griglia 16×10 sopra i livelli di elevazione.',
  },
  camera: {
    title: 'Reset Vista Camera',
    shortcut: 'C',
    desc: 'Riporta posizione e fuoco della camera 3D al centro dell’arena. Puoi anche muoverti con WASD.',
  },
  'tackle-zones': {
    title: 'Overlay Tackle Zones',
    shortcut: 'T',
    desc: 'Evidenzia le caselle adiacenti ai nemici attivi (stessa quota) in cui sganciarsi richiede un tiro di Schivata %.',
    accent: '#ff9f1c',
  },
  'auto-cam': {
    title: 'Regia Dinamica Camera',
    desc: 'Inquadra automaticamente l’IA, le abilità firma ad alto impatto e le celebrazioni sul piedistallo. Qualsiasi input utente la interrompe.',
    accent: '#b84dff',
  },
  mute: {
    title: 'Audio Procedurale',
    shortcut: 'M',
    desc: 'Attiva o silenzia il motore audio sintetico Web Audio API (UI, impatti, zone speciali e 10 firme abilità).',
  },
  menu: {
    title: 'Menu Principale',
    desc: 'Torna alla schermata iniziale abbandonando lo stato attuale della sessione.',
  },
  restart: {
    title: 'Riavvia Partita',
    desc: 'Azzera il match corrente e riparte dalla fase di Draft (1000 CR).',
    accent: '#ff2d55',
  },
  logToggle: {
    title: 'Storico Log Tattico',
    desc: 'Espande o comprime il feed delle ultime azioni registrate nel match.',
  },
  overdrive: {
    title: 'Arena Overdrive Attivo',
    desc: `Evento anti-stallo attivo dal Turno ${OVERDRIVE_TURN_THRESHOLD}: +1 danno Plasma Hazard, +1 MOV ai portatori di bandiera e -1 ARM effettiva (min 0) per tutte le unità.`,
    accent: '#ff6b35',
  },
};

function targetTypeLabel(targetType: AbilityDef['targetType']): string {
  switch (targetType) {
    case 'SELF':
      return 'Sé stesso';
    case 'ENEMY_UNIT':
      return 'Nemico';
    case 'ALLY_UNIT':
      return 'Alleato';
    case 'ANY_UNIT':
      return 'Qualsiasi unità';
    case 'TILE':
      return 'Casella';
    case 'DIRECTION':
      return 'Direzione';
  }
}

/** 1. Tooltip completo per un atleta template (Draft / Codex). */
export function buildAthleteTemplateTooltip(athlete: RosterAthleteTemplate): TooltipPayload {
  const def = CLASS_DEFINITIONS[athlete.classId];
  const accent = hexToCss(def.accentColorHex);
  const active = athlete.abilities[0] ?? def.activeAbility;
  const s = athlete.baseStats;
  const { realName, callsign } = splitAthleteName(athlete.name, athlete.nickname);
  const formula = ABILITY_FORMULA_HINTS[active.id];

  return {
    id: `athlete:${athlete.id}`,
    variant: 'character',
    accent,
    html: `
      <div class="tt-head">
        <span class="tt-emblem" style="color:${accent};border-color:${accent}66">${getRoleEmblemSvg(athlete.role, 20)}</span>
        <div class="tt-titles">
          <div class="tt-kicker" style="color:${accent}">${escapeHtml(def.displayName)} · ${escapeHtml(athlete.roleLabel)}</div>
          <div class="tt-title">${escapeHtml(realName)} <em style="color:${accent}">"${escapeHtml(callsign)}"</em></div>
        </div>
        <span class="tt-cost">${athlete.cost}<small>CR</small></span>
      </div>
      <div class="tt-stats-grid">
        <div><span>HP</span><b style="color:#00ffa3">${s.maxHp}/${s.maxHp}</b></div>
        <div><span>MOV</span><b style="color:#00f0ff">${s.mov}</b></div>
        <div><span>FOR</span><b style="color:#ff6b35">${s.for}</b></div>
        <div><span>AGI</span><b style="color:#ffd447">${s.agi}</b></div>
        <div><span>ARM</span><b style="color:#b84dff">${s.arm}</b></div>
      </div>
      <p class="tt-desc">${escapeHtml(athlete.description)}</p>
      <div class="tt-section tt-section--active">
        <div class="tt-section__head">
          <span class="tt-ico">${getAbilityIconSvg(active.id, 14)}</span>
          <strong>${escapeHtml(active.name)}</strong>
          <span class="tt-pill">CD ${active.cooldown} · R${active.range} · ${active.requiresLineOfSight ? 'LoS' : 'No LoS'}</span>
        </div>
        <p>${escapeHtml(active.description)}</p>
        ${formula ? `<div class="tt-formula">${escapeHtml(formula)}</div>` : ''}
      </div>
      <div class="tt-section tt-section--passive">
        <div class="tt-section__head">
          <span class="tt-ico tt-ico--passive">${getActionIconSvg('PASSIVE', 13)}</span>
          <strong>${escapeHtml(athlete.passive.name)}</strong>
          <span class="tt-pill">PASSIVA</span>
        </div>
        <p>${escapeHtml(athlete.passive.description)}</p>
      </div>
    `,
  };
}

/** 1b. Tooltip completo per un'unità attiva in partita (3D Raycast, Roster, Panchina). */
export function buildUnitInstanceTooltip(
  unit: UnitInstance,
  state: MatchState,
): TooltipPayload {
  const def = getClassDefinition(unit.classId);
  const accent = hexToCss(def.accentColorHex);
  const active = getUnitActiveAbility(unit);
  const passive = getUnitPassive(unit);
  const cd = unit.cooldowns[active.id] ?? 0;
  const effFor = getEffectiveFor(unit, state.flags);
  const effArm = getEffectiveArm(unit, state.isOverdriveActive);
  const effMov = Math.max(0, unit.stats.mov - (unit.movPenalty ?? 0));

  let statusText = 'Pronto';
  let statusCls = 'is-ok';
  if (unit.koTimer > 0 || unit.stats.hp <= 0) {
    statusText = `KO (${unit.koTimer}T)`;
    statusCls = 'is-danger';
  } else if (unit.isKnockedDown) {
    statusText = 'Atterrato (KD)';
    statusCls = 'is-warn';
  } else if (unit.hasMoved && unit.hasActed) {
    statusText = 'Attivazione conclusa';
    statusCls = 'is-dim';
  } else if (unit.hasMoved || unit.hasActed) {
    statusText = unit.hasMoved ? 'Azione disponibile' : 'Movimento disponibile';
    statusCls = 'is-warn';
  }

  const effects: string[] = [];
  if (unit.hasFlag) effects.push('Portatore Bandiera');
  if (unit.ignoreTackleZones) effects.push('Mirage (ignora TZ)');
  if ((unit.armBonus ?? 0) > 0) effects.push(`+${unit.armBonus} ARM`);
  if ((unit.movPenalty ?? 0) > 0) effects.push(`-${unit.movPenalty} MOV`);
  if (state.isOverdriveActive && unit.hasFlag) effects.push('Overdrive +1 MOV');
  if (state.isOverdriveActive) effects.push('Overdrive -1 ARM');

  const formula = ABILITY_FORMULA_HINTS[active.id];
  const tileElev = isUnitOnField(unit) ? unit.elevation : 0;

  return {
    id: `unit:${unit.id}`,
    variant: 'character',
    accent,
    html: `
      <div class="tt-head">
        <span class="tt-emblem" style="color:${accent};border-color:${accent}66">${getRoleEmblemSvg(unit.role, 20)}</span>
        <div class="tt-titles">
          <div class="tt-kicker" style="color:${accent}">${unit.team === 'PLAYER' ? 'ALLEATO' : 'NEMICO'} · ${escapeHtml(unit.roleLabel || def.roleLabel)}</div>
          <div class="tt-title">${escapeHtml(unit.name)}</div>
        </div>
        <span class="tt-status ${statusCls}">${escapeHtml(statusText)}</span>
      </div>
      <div class="tt-stats-grid">
        <div><span>HP</span><b style="color:#00ffa3">${unit.stats.hp}/${unit.stats.maxHp}</b></div>
        <div><span>MOV</span><b style="color:#00f0ff">${effMov}</b></div>
        <div><span>FOR</span><b style="color:#ff6b35">${effFor}</b></div>
        <div><span>AGI</span><b style="color:#ffd447">${unit.stats.agi}</b></div>
        <div><span>ARM</span><b style="color:#b84dff">${effArm}</b></div>
      </div>
      <div class="tt-meta-row">
        <span>Quota <b>h${tileElev}</b></span>
        <span>Posizione <b>(${unit.position.x},${unit.position.z})</b></span>
        <span>CD Attiva <b>${cd > 0 ? `${cd}T` : 'Pronta'}</b></span>
      </div>
      ${
        effects.length > 0
          ? `<div class="tt-effects">${effects.map((e) => `<span class="tt-effect-chip">${escapeHtml(e)}</span>`).join('')}</div>`
          : ''
      }
      <div class="tt-section tt-section--active">
        <div class="tt-section__head">
          <span class="tt-ico">${getAbilityIconSvg(active.id, 14)}</span>
          <strong>${escapeHtml(active.name)}</strong>
          <span class="tt-pill">CD ${active.cooldown} · R${active.range} · ${active.requiresLineOfSight ? 'LoS' : 'No LoS'}</span>
        </div>
        <p>${escapeHtml(active.description)}</p>
        ${formula ? `<div class="tt-formula">${escapeHtml(formula)}</div>` : ''}
      </div>
      <div class="tt-section tt-section--passive">
        <div class="tt-section__head">
          <span class="tt-ico tt-ico--passive">${getActionIconSvg('PASSIVE', 13)}</span>
          <strong>${escapeHtml(passive.name)}</strong>
          <span class="tt-pill">PASSIVA</span>
        </div>
        <p>${escapeHtml(passive.description)}</p>
      </div>
    `,
  };
}

/** 2. Tooltip dettagliato per Abilità Attiva o Passiva. */
export function buildAbilityTooltip(
  ability: AbilityDef,
  options?: { accent?: string; currentCooldown?: number; idPrefix?: string },
): TooltipPayload {
  const accent = options?.accent ?? '#00f0ff';
  const formula = ABILITY_FORMULA_HINTS[ability.id];
  const cdText =
    options?.currentCooldown && options.currentCooldown > 0
      ? `IN COOLDOWN (${options.currentCooldown}/${ability.cooldown}T)`
      : `CD ${ability.cooldown}T`;

  return {
    id: `${options?.idPrefix ?? 'ability'}:${ability.id}`,
    variant: 'skill',
    accent,
    html: `
      <div class="tt-head">
        <span class="tt-emblem" style="color:${accent};border-color:${accent}66">${getAbilityIconSvg(ability.id, 20)}</span>
        <div class="tt-titles">
          <div class="tt-kicker" style="color:${accent}">ABILITÀ ATTIVA · ${escapeHtml(targetTypeLabel(ability.targetType))}</div>
          <div class="tt-title">${escapeHtml(ability.name)}</div>
        </div>
      </div>
      <div class="tt-meta-row">
        <span>Cooldown <b>${escapeHtml(cdText)}</b></span>
        <span>Gittata <b>${ability.range}</b></span>
        <span>Vista <b>${ability.requiresLineOfSight ? 'LoS richiesta' : 'Libera'}</b></span>
      </div>
      <p class="tt-desc">${escapeHtml(ability.description)}</p>
      ${formula ? `<div class="tt-formula">${escapeHtml(formula)}</div>` : ''}
    `,
  };
}

export function buildPassiveTooltip(passive: PassiveDef, idPrefix = 'passive'): TooltipPayload {
  return {
    id: `${idPrefix}:${passive.id}`,
    variant: 'skill',
    accent: '#ffd447',
    html: `
      <div class="tt-head">
        <span class="tt-emblem" style="color:#ffd447;border-color:#ffd44766">${getActionIconSvg('PASSIVE', 18)}</span>
        <div class="tt-titles">
          <div class="tt-kicker" style="color:#ffd447">TRATTO PASSIVO</div>
          <div class="tt-title">${escapeHtml(passive.name)}</div>
        </div>
      </div>
      <p class="tt-desc">${escapeHtml(passive.description)}</p>
    `,
  };
}

export function buildCoreActionTooltip(actionId: string): TooltipPayload | null {
  const def = CORE_ACTION_TOOLTIPS[actionId];
  if (!def) return null;
  const iconName = actionId === 'END_TURN' ? 'ARROW_RIGHT' : actionId;
  return {
    id: `action:${actionId}`,
    variant: 'skill',
    accent: def.accent,
    html: `
      <div class="tt-head">
        <span class="tt-emblem" style="color:${def.accent};border-color:${def.accent}66">${getActionIconSvg(
          iconName === 'MOVE' ||
            iconName === 'BLOCK' ||
            iconName === 'PASS' ||
            iconName === 'SPRINT' ||
            iconName === 'STANDUP' ||
            iconName === 'FINISH' ||
            iconName === 'ARROW_RIGHT'
            ? iconName
            : 'ABILITY',
          19,
        )}</span>
        <div class="tt-titles">
          <div class="tt-kicker" style="color:${def.accent}">${escapeHtml(def.kind)}</div>
          <div class="tt-title">${escapeHtml(def.title)}</div>
        </div>
        <kbd class="tt-kbd">${escapeHtml(def.shortcut)}</kbd>
      </div>
      <div class="tt-meta-row"><span>${escapeHtml(def.meta)}</span></div>
      <p class="tt-desc">${escapeHtml(def.desc)}</p>
      ${def.formula ? `<div class="tt-formula">${escapeHtml(def.formula)}</div>` : ''}
    `,
  };
}

/** 3. Tooltip per Zone Speciali (Codex / 3D) e Tessere 3D (quote h1..h3, pilastri, piedistalli). */
export function buildSpecialZoneTooltip(
  zoneType: SpecialZoneType,
  options?: { isOverdrive?: boolean; coord?: GridCoord; tile?: TileData; board?: TileData[][]; units?: UnitInstance[] },
): TooltipPayload {
  const spec = SPECIAL_ZONE_SPECS[zoneType];
  const accent = hexToCss(spec.colorHex);
  const plasmaDmg = getEffectivePlasmaDamage(options?.isOverdrive);
  const desc =
    zoneType === 'PLASMA_HAZARD' && options?.isOverdrive
      ? `Griglia instabile potenziata da Overdrive: infligge ${plasmaDmg} danni diretti (base 3 + 1 Overdrive) a chi vi entra o vi viene spinto.`
      : spec.description;

  let extraHtml = '';
  if (zoneType === 'WARP_CONDUIT' && options?.board && options?.coord) {
    const twin = findWarpTwin(options.board, options.coord);
    if (twin) {
      const twinOcc = options.units ? getUnitAt(options.units, twin.coord) : null;
      extraHtml = `<div class="tt-meta-row"><span>Portale gemello <b>(${twin.coord.x},${twin.coord.z})</b></span><span>Quota <b>h${twin.elevation}</b></span><span>Stato <b>${twinOcc ? `Occupato (${escapeHtml(twinOcc.name.split(' ')[0] ?? '')})` : 'Libero'}</b></span></div>`;
    }
  }

  return {
    id: options?.coord ? `zone:${zoneType}:${options.coord.x},${options.coord.z}` : `zone:${zoneType}`,
    variant: 'zone',
    accent,
    html: `
      <div class="tt-head">
        <span class="tt-emblem" style="color:${accent};border-color:${accent}66">${getActionIconSvg(
          zoneType === 'ROLLER_BOOST'
            ? 'SPRINT'
            : zoneType === 'WARP_CONDUIT'
              ? 'WARP'
              : zoneType === 'JUMP_PAD'
                ? 'JUMP'
                : zoneType === 'PLASMA_HAZARD'
                  ? 'PLASMA'
                  : 'ABILITY',
          18,
        )}</span>
        <div class="tt-titles">
          <div class="tt-kicker" style="color:${accent}">ZONA SPECIALE · ${escapeHtml(spec.shortTag)}</div>
          <div class="tt-title">${escapeHtml(spec.label)}</div>
        </div>
        ${options?.tile ? `<span class="tt-pill">h${options.tile.elevation}</span>` : ''}
      </div>
      <p class="tt-desc">${escapeHtml(desc)}</p>
      ${extraHtml}
    `,
  };
}

export function buildTileTooltip(tile: TileData, state: MatchState): TooltipPayload | null {
  if (tile.specialZone) {
    return buildSpecialZoneTooltip(tile.specialZone, {
      isOverdrive: state.isOverdriveActive,
      coord: tile.coord,
      tile,
      board: state.board,
      units: state.units,
    });
  }

  if (tile.hasPillar) {
    return {
      id: `tile:pillar:${tile.coord.x},${tile.coord.z}`,
      variant: 'zone',
      accent: '#4895ff',
      html: `
        <div class="tt-head">
          <span class="tt-emblem" style="color:#4895ff;border-color:#4895ff66">${getActionIconSvg('SHIELD_ARM', 18)}</span>
          <div class="tt-titles">
            <div class="tt-kicker" style="color:#4895ff">OSTACOLO PERMANENTE</div>
            <div class="tt-title">Pilastro Strutturale</div>
          </div>
          <span class="tt-pill">(${tile.coord.x},${tile.coord.z})</span>
        </div>
        <p class="tt-desc">Casella invalicabile: blocca movimento, spinte (+1 danno da impatto) e Linea di Vista per passaggi e abilità.</p>
      `,
    };
  }

  if (tile.flagBaseTeam) {
    const teamColor = tile.flagBaseTeam === 'PLAYER' ? '#00f0ff' : '#ff2d55';
    const flag = state.flags[tile.flagBaseTeam];
    return {
      id: `tile:base:${tile.coord.x},${tile.coord.z}`,
      variant: 'zone',
      accent: teamColor,
      html: `
        <div class="tt-head">
          <span class="tt-emblem" style="color:${teamColor};border-color:${teamColor}66">${getActionIconSvg('FLAG_BASE', 18)}</span>
          <div class="tt-titles">
            <div class="tt-kicker" style="color:${teamColor}">PIEDISTALLO BANDIERA ${tile.flagBaseTeam}</div>
            <div class="tt-title">Base &amp; Meta · h${tile.elevation}</div>
          </div>
        </div>
        <p class="tt-desc">Stato bandiera: <strong>${flag.status === 'AT_BASE' ? 'Sicura in base' : flag.status === 'CARRIED' ? 'Trasportata' : `A terra (${flag.position.x},${flag.position.z})`}</strong>. Porta qui la bandiera avversaria mentre la tua è sicura per segnare.</p>
      `,
    };
  }

  if (tile.elevation > 0) {
    const hgBonus = Math.min(2, tile.elevation);
    return {
      id: `tile:elev:${tile.coord.x},${tile.coord.z}`,
      variant: 'zone',
      accent: '#4da6ff',
      html: `
        <div class="tt-head">
          <span class="tt-emblem" style="color:#4da6ff;border-color:#4da6ff66">${getActionIconSvg('ELEVATION', 18)}</span>
          <div class="tt-titles">
            <div class="tt-kicker" style="color:#4da6ff">TERRENO RIALZATO</div>
            <div class="tt-title">Blocco Quota h${tile.elevation}</div>
          </div>
          <span class="tt-pill">(${tile.coord.x},${tile.coord.z})</span>
        </div>
        <div class="tt-meta-row">
          <span>Salita <b>+1 MOV</b></span>
          <span>High Ground <b>+${hgBonus} FOR max</b></span>
          <span>Passaggio <b>+10%</b></span>
        </div>
        <p class="tt-desc">Conferisce vantaggio tattico in quota contro unità più basse. Cadere di 2 livelli infligge 2 danni (3 livelli: 4 danni + Knockdown).</p>
      `,
    };
  }

  if (tile.goalTeam) {
    const teamColor = tile.goalTeam === 'PLAYER' ? '#00f0ff' : '#ff2d55';
    return {
      id: `tile:goal:${tile.coord.x},${tile.coord.z}`,
      variant: 'zone',
      accent: teamColor,
      html: `
        <div class="tt-head">
          <span class="tt-emblem" style="color:${teamColor};border-color:${teamColor}66">${getActionIconSvg('FLAG_CARRIED', 17)}</span>
          <div class="tt-titles">
            <div class="tt-kicker" style="color:${teamColor}">ENDZONE ${tile.goalTeam}</div>
            <div class="tt-title">Area di Meta (${tile.coord.x},${tile.coord.z})</div>
          </div>
        </div>
        <p class="tt-desc">Entra qui con la bandiera avversaria mentre la tua bandiera è in base per segnare 1 punto (Best of 3).</p>
      `,
    };
  }

  return null;
}

export function buildDecoyTooltip(decoy: MirageDecoy): TooltipPayload {
  const accent = decoy.ownerTeam === 'PLAYER' ? '#00f0ff' : '#ff2d55';
  return {
    id: `decoy:${decoy.id}`,
    variant: 'zone',
    accent,
    html: `
      <div class="tt-head">
        <span class="tt-emblem" style="color:${accent};border-color:${accent}66">${getAbilityIconSvg('mirage_decoy', 18)}</span>
        <div class="tt-titles">
          <div class="tt-kicker" style="color:${accent}">OLOGRAMMA ESCA · ${decoy.ownerTeam}</div>
          <div class="tt-title">Mirage Decoy</div>
        </div>
        <span class="tt-pill">${decoy.remainingTurns}T</span>
      </div>
      <p class="tt-desc">Blocca fisicamente la casella (${decoy.coord.x},${decoy.coord.z}) alla quota h${decoy.elevation} e proietta Tackle Zone sui nemici adiacenti.</p>
    `,
  };
}

/** 4. Tooltip per Statistiche, Controlli UI e Indicatori Bandiera. */
export function buildStatTooltip(statKey: string): TooltipPayload | null {
  const def = STAT_TOOLTIPS[statKey.toUpperCase()];
  if (!def) return null;
  return {
    id: `stat:${statKey.toUpperCase()}`,
    variant: 'stat',
    accent: def.accent,
    html: `
      <div class="tt-head">
        <div class="tt-titles">
          <div class="tt-kicker" style="color:${def.accent}">STATISTICA</div>
          <div class="tt-title">${escapeHtml(def.title)}</div>
        </div>
      </div>
      <p class="tt-desc">${escapeHtml(def.desc)}</p>
      <div class="tt-formula">${escapeHtml(def.formula)}</div>
    `,
  };
}

export function buildControlTooltip(controlId: string): TooltipPayload | null {
  const def = CONTROL_TOOLTIPS[controlId];
  if (!def) return null;
  const accent = def.accent ?? '#00f0ff';
  return {
    id: `ctrl:${controlId}`,
    variant: 'control',
    accent,
    html: `
      <div class="tt-head">
        <div class="tt-titles">
          <div class="tt-kicker" style="color:${accent}">CONTROLLO</div>
          <div class="tt-title">${escapeHtml(def.title)}</div>
        </div>
        ${def.shortcut ? `<kbd class="tt-kbd">${escapeHtml(def.shortcut)}</kbd>` : ''}
      </div>
      <p class="tt-desc">${escapeHtml(def.desc)}</p>
    `,
  };
}

export function buildFlagStatusTooltip(flag: FlagState, state: MatchState): TooltipPayload {
  const accent = flag.ownerTeam === 'PLAYER' ? '#00f0ff' : '#ff2d55';
  const statusDesc =
    flag.status === 'AT_BASE'
      ? `Ancorata sul piedistallo (${flag.homePosition.x},${flag.homePosition.z}). Necessario affinché la squadra possa segnare.`
      : flag.status === 'CARRIED' && flag.carrierUnitId
        ? `Trasportata da ${state.units.find((u) => u.id === flag.carrierUnitId)?.name ?? 'atleta avversario'}. Infliggi Knockdown o KO per farla cadere.`
        : `Caduta a terra in (${flag.position.x},${flag.position.z}). Un difensore può toccarla per riportarla subito in base.`;

  return {
    id: `flag:${flag.ownerTeam}`,
    variant: 'control',
    accent,
    html: `
      <div class="tt-head">
        <span class="tt-emblem" style="color:${accent};border-color:${accent}66">${getActionIconSvg('FLAG_CARRIED', 18)}</span>
        <div class="tt-titles">
          <div class="tt-kicker" style="color:${accent}">STATO BANDIERA</div>
          <div class="tt-title">Bandiera ${flag.ownerTeam}</div>
        </div>
      </div>
      <p class="tt-desc">${escapeHtml(statusDesc)}</p>
    `,
  };
}

/**
 * Risolve un bersaglio 3D (Unità, Esca, o Tessera speciale/elevazione/pilastro/meta)
 * in `TooltipPayload` per `SmartTooltipManager.setWorldTarget()`.
 */
export function buildWorldTargetTooltip(
  coord: GridCoord | null,
  state: MatchState,
  isUnitVisible?: (unit: UnitInstance) => boolean,
): TooltipPayload | null {
  if (!coord) return null;
  const tile = getTile(state.board, coord);
  if (!tile) return null;

  const unit = getUnitAt(state.units, coord);
  if (unit && isUnitOnField(unit) && (!isUnitVisible || isUnitVisible(unit))) {
    return buildUnitInstanceTooltip(unit, state);
  }

  const decoy = state.decoys.find(
    (d) => d.remainingTurns > 0 && d.coord.x === coord.x && d.coord.z === coord.z,
  );
  if (decoy) {
    return buildDecoyTooltip(decoy);
  }

  return buildTileTooltip(tile, state);
}
