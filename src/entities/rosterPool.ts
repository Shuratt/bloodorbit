import type {
  AbilityDef,
  AthleteStats,
  AthleteTemplate,
  ClassId,
  ElevationLevel,
  GridCoord,
  PassiveDef,
  SportRole,
  TeamId,
  UnitInstance,
} from '../types/game';

/** Metadati completi per ciascuna delle 6 classi giocabili di BloodOrbit. */
export interface ClassDefinition {
  classId: ClassId;
  displayName: string;
  role: SportRole;
  roleLabel: string;
  accentColorHex: number;
  activeAbility: AbilityDef;
  passive: PassiveDef;
  tacticalSummary: string;
}

/** Estensione tipizzata del template atleta con passiva e profilo estetico/tattico. */
export interface RosterAthleteTemplate extends AthleteTemplate {
  nickname: string;
}

export const DRAFT_BUDGET_CREDITS = 1000;
export const MIN_ROSTER_SIZE = 4;
export const MAX_ROSTER_SIZE = 6;
export const MIN_ATHLETE_COST = 130;
export const MAX_ATHLETE_COST = 260;

/** Registro canonico delle 6 classi Cyber-Fantasy (archetipi e kit di riferimento). */
export const CLASS_DEFINITIONS: Record<ClassId, ClassDefinition> = {
  CYBER_ORC_ENFORCER: {
    classId: 'CYBER_ORC_ENFORCER',
    displayName: 'Cyber-Orc Enforcer',
    role: 'ENFORCER',
    roleLabel: 'Blocker / Tank',
    accentColorHex: 0xff6b35,
    activeAbility: {
      id: 'hydraulic_slam',
      name: 'Hydraulic Slam',
      description:
        'Impatto potenziato su un nemico adiacente: infligge danno elevato, spinge il bersaglio di 2 caselle e applica Knockdown.',
      cooldown: 2,
      range: 1,
      targetType: 'ENEMY_UNIT',
      requiresLineOfSight: true,
    },
    passive: {
      id: 'heavy_chassis',
      name: 'Heavy Chassis',
      description:
        'Telaio corazzato ad ancoraggio magnetico: immune alle spinte provenienti da unità con FOR inferiore.',
    },
    tacticalSummary: 'Prima linea d’urto: domina i placcaggi e controlla i corridoi stretti.',
  },

  NEON_ELF_STRIKER: {
    classId: 'NEON_ELF_STRIKER',
    displayName: 'Neon-Elf Striker',
    role: 'STRIKER',
    roleLabel: 'Runner / Carrier',
    accentColorHex: 0x00f0ff,
    activeAbility: {
      id: 'blink_skate',
      name: 'Blink-Skate',
      description:
        'Scatto olografico fino a 3 caselle su una cella libera: ignora le Tackle Zones e scala fino a +2 livelli di elevazione.',
      cooldown: 2,
      range: 3,
      targetType: 'TILE',
      requiresLineOfSight: false,
    },
    passive: {
      id: 'slipstream',
      name: 'Slipstream',
      description:
        'Propulsori a scia fluida: garantisce +12% alla Schivata e annulla la penalità di trasporto bandiera.',
    },
    tacticalSummary: 'Portatore di bandiera d’élite: sfreccia tra i marcatori verso la meta.',
  },

  TECHNOMANCER_WEAVER: {
    classId: 'TECHNOMANCER_WEAVER',
    displayName: 'Technomancer Weaver',
    role: 'SUPPORT',
    roleLabel: 'Controller / Support',
    accentColorHex: 0xb84dff,
    activeAbility: {
      id: 'tectonic_holo_block',
      name: 'Tectonic Holo-Block',
      description:
        'Rimodella una casella libera entro raggio 3: alza o abbassa la quota di 1 livello oppure erige una barriera olografica per 2 turni.',
      cooldown: 2,
      range: 3,
      targetType: 'TILE',
      requiresLineOfSight: false,
    },
    passive: {
      id: 'data_link',
      name: 'Data-Link',
      description:
        'Rete neurale tattica: conferisce +15% di precisione nei passaggi agli alleati entro 2 caselle.',
    },
    tacticalSummary: 'Manipola l’arena verticale, chiude le corsie e assiste i lanci.',
  },

  CHROME_DWARF_WARDEN: {
    classId: 'CHROME_DWARF_WARDEN',
    displayName: 'Chrome-Dwarf Warden',
    role: 'WARDEN',
    roleLabel: 'Defender / Anchor',
    accentColorHex: 0xffb300,
    activeAbility: {
      id: 'gravity_grapple',
      name: 'Gravity Grapple',
      description:
        'Arpione gravitazionale in linea retta fino a 4 caselle: trascina il bersaglio sulla casella adiacente al Warden.',
      cooldown: 2,
      range: 4,
      targetType: 'ENEMY_UNIT',
      requiresLineOfSight: true,
    },
    passive: {
      id: 'lockdown_zone',
      name: 'Lockdown Zone',
      description:
        'Campo di stasi magnetica: infligge -25% alla probabilità di Schivata ai nemici adiacenti allo stesso livello.',
    },
    tacticalSummary: 'Baluardo difensivo davanti al piedistallo: inchioda i runner avversari.',
  },

  VALKYRIE_JET_BLITZER: {
    classId: 'VALKYRIE_JET_BLITZER',
    displayName: 'Valkyrie Jet-Blitzer',
    role: 'BLITZER',
    roleLabel: 'Blitzer / Interceptor',
    accentColorHex: 0xff3d7f,
    activeAbility: {
      id: 'sky_dive_tackle',
      name: 'Sky-Dive Tackle',
      description:
        'Balzo jet fino a 3 caselle da qualsiasi quota su un nemico: infligge danno, applica Knockdown e fa cadere forzatamente la bandiera.',
      cooldown: 3,
      range: 3,
      targetType: 'ENEMY_UNIT',
      requiresLineOfSight: false,
    },
    passive: {
      id: 'aerial_superiority',
      name: 'Aerial Superiority',
      description:
        'Vantaggio balistico dall’alto: infligge +2 danni extra quando attacca da posizione High Ground.',
    },
    tacticalSummary: 'Intercettatore aereo letale contro i portatori di bandiera nemici.',
  },

  SYNTH_GOBLIN_QB: {
    classId: 'SYNTH_GOBLIN_QB',
    displayName: 'Synth-Goblin Quarterback',
    role: 'QUARTERBACK',
    roleLabel: 'Thrower / Playmaker',
    accentColorHex: 0x00ffa3,
    activeAbility: {
      id: 'mag_cannon_pass',
      name: 'Mag-Cannon Pass',
      description:
        'Lancio balistico potenziato della bandiera fino a 7 caselle in Linea di Vista senza penalità distanza.',
      cooldown: 2,
      range: 7,
      targetType: 'ALLY_UNIT',
      requiresLineOfSight: true,
    },
    passive: {
      id: 'scavenger',
      name: 'Scavenger',
      description:
        'Riflessi da recuperatore: raccogliere una bandiera caduta a terra non consuma MOV extra.',
    },
    tacticalSummary: 'Regista rapido a basso costo per lanci balistici lunghi e contropiedi.',
  },
};

function createStats(
  hp: number,
  mov: number,
  forStat: number,
  agi: number,
  arm: number,
): AthleteStats {
  return {
    hp,
    maxHp: hp,
    mov,
    for: forStat,
    agi,
    arm,
  };
}

function buildTemplate(params: {
  id: string;
  classId: ClassId;
  name: string;
  nickname: string;
  roleLabel?: string;
  cost: number;
  stats: AthleteStats;
  activeAbility?: AbilityDef;
  passive?: PassiveDef;
  description: string;
}): RosterAthleteTemplate {
  const def = CLASS_DEFINITIONS[params.classId];
  const ability = params.activeAbility ? { ...params.activeAbility } : { ...def.activeAbility };
  const passive = params.passive ? { ...params.passive } : { ...def.passive };
  return {
    id: params.id,
    classId: params.classId,
    name: params.name,
    nickname: params.nickname,
    role: def.role,
    roleLabel: params.roleLabel ?? def.roleLabel,
    cost: params.cost,
    baseStats: params.stats,
    abilities: [ability],
    passive,
    description: params.description,
  };
}

/**
 * Pool canonico di 10 atleti reclutabili (costi 130..255 Crediti, budget 1000)
 * distribuiti sulle 6 classi Cyber-Fantasy, ciascuno con Abilità Attiva e Passiva 100% uniche.
 */
export const ROSTER_POOL: ReadonlyArray<RosterAthleteTemplate> = [
  // 1-2. Synth-Goblin Quarterback
  buildTemplate({
    id: 'qb_zik_ratchet',
    classId: 'SYNTH_GOBLIN_QB',
    name: 'Zik "Spark" Ratchet',
    nickname: 'Spark',
    roleLabel: 'Thrower / Playmaker',
    cost: 130,
    stats: createStats(8, 6, 2, 5, 1),
    description:
      'Quarterback balistico economico: apre il campo con lanci lunghi al Mag-Cannon e recuperi immediati.',
  }),
  buildTemplate({
    id: 'qb_mox_sprocket',
    classId: 'SYNTH_GOBLIN_QB',
    name: 'Mox "Trickster" Sprocket',
    nickname: 'Trickster',
    roleLabel: 'Saboteur / Trickster',
    cost: 155,
    stats: createStats(9, 6, 3, 5, 2),
    activeAbility: {
      id: 'phase_swap',
      name: 'Phase Swap',
      description:
        'Scambia istantaneamente posizione con un alleato (conferendogli +1 ARM per 1 turno) o con un nemico non-Portatore entro 4 caselle in Linea di Vista.',
      cooldown: 2,
      range: 4,
      targetType: 'ANY_UNIT',
      requiresLineOfSight: true,
    },
    passive: {
      id: 'mag_catcher',
      name: 'Mag-Catcher',
      description:
        'Guanti magnetici automatici: intercetta o raccoglie una bandiera che cade o rimbalza su una casella adiacente.',
    },
    description:
      'Sabotatore quantico specializzato in scambi di posizione tattici e intercettazione al volo delle bandiere.',
  }),

  // 3-4. Neon-Elf Striker
  buildTemplate({
    id: 'striker_kaelen_volt',
    classId: 'NEON_ELF_STRIKER',
    name: 'Kaelen "Volt" Syr',
    nickname: 'Volt',
    roleLabel: 'Runner / Carrier',
    cost: 165,
    stats: createStats(10, 7, 3, 5, 1),
    description:
      'Velocista leggero da corsia laterale: supera marcature e dislivelli in un battito con Blink-Skate.',
  }),
  buildTemplate({
    id: 'striker_lyra_glitch',
    classId: 'NEON_ELF_STRIKER',
    name: 'Lyra "Glitch" Vane',
    nickname: 'Glitch',
    roleLabel: 'Holo-Infiltrator',
    cost: 210,
    stats: createStats(11, 7, 3, 6, 2),
    activeAbility: {
      id: 'mirage_decoy',
      name: 'Mirage Decoy',
      description:
        'Ottiene invisibilità alle Zone di Placcaggio per il turno corrente e lascia sulla casella di partenza un ologramma esca per 1 turno che blocca la casella e proietta Tackle Zone sui nemici.',
      cooldown: 3,
      range: 0,
      targetType: 'SELF',
      requiresLineOfSight: false,
    },
    passive: {
      id: 'feather_step',
      name: 'Feather-Step',
      description:
        'Passo antigravitazionale: ignora il costo extra di +1 MOV quando sale di +1 livello di elevazione.',
    },
    description:
      'Infiltratrice olografica d’élite: scala i rialzi senza attrito e svanisce lasciando esche solide.',
  }),

  // 5. Technomancer Weaver (controllo verticale & supporto)
  buildTemplate({
    id: 'weaver_nyx_loom',
    classId: 'TECHNOMANCER_WEAVER',
    name: 'Nyx-09 "Loom" Vance',
    nickname: 'Loom',
    roleLabel: 'Controller / Support',
    cost: 175,
    stats: createStats(11, 5, 2, 4, 2),
    description:
      'Architetto olografico capace di alzare bastioni tattici e potenziare la rete passaggi.',
  }),

  // 6. Chrome-Dwarf Warden (ancora difensiva)
  buildTemplate({
    id: 'warden_bram_anvil',
    classId: 'CHROME_DWARF_WARDEN',
    name: 'Bram "Anvil" Thorek',
    nickname: 'Anvil',
    roleLabel: 'Defender / Anchor',
    cost: 185,
    stats: createStats(15, 4, 4, 2, 5),
    description:
      'Sentinella corazzata inamovibile: blocca le fughe dalla base con il campo di stasi.',
  }),

  // 7-8. Cyber-Orc Enforcer
  buildTemplate({
    id: 'enforcer_krag_piston',
    classId: 'CYBER_ORC_ENFORCER',
    name: 'Krag "Piston" Ironjaw',
    nickname: 'Piston',
    roleLabel: 'Blocker / Tank',
    cost: 190,
    stats: createStats(15, 4, 5, 2, 3),
    description:
      'Ariete cibernetico affidabile per aprire varchi nel centro campo a colpi di Hydraulic Slam.',
  }),
  buildTemplate({
    id: 'enforcer_vexx_gore',
    classId: 'CYBER_ORC_ENFORCER',
    name: 'Vexx "Bulldozer" Gore',
    nickname: 'Bulldozer',
    roleLabel: 'Juggernaut / Bruiser',
    cost: 240,
    stats: createStats(18, 5, 5, 2, 4),
    activeAbility: {
      id: 'seismic_stomp',
      name: 'Seismic Stomp',
      description:
        'Onda d’urto su tutte le caselle adiacenti alla stessa quota: infligge danni leggeri e respinge tutti i nemici circostanti di 1 casella.',
      cooldown: 2,
      range: 1,
      targetType: 'SELF',
      requiresLineOfSight: false,
    },
    passive: {
      id: 'reactive_plating',
      name: 'Reactive Plating',
      description:
        'Corazza reattiva: riflette 1 danno agli attaccanti in mischia e ottiene +1 FOR entro 3 caselle da una bandiera.',
    },
    description:
      'Juggernaut da mischia pesante che domina le risse attorno alle bandiere e disperde intere linee.',
  }),

  // 9-10. Valkyrie Jet-Blitzer
  buildTemplate({
    id: 'blitzer_freya_apex',
    classId: 'VALKYRIE_JET_BLITZER',
    name: 'Freya "Apex" Wing',
    nickname: 'Apex',
    roleLabel: 'Blitzer / Interceptor',
    cost: 225,
    stats: createStats(12, 6, 4, 4, 2),
    description:
      'Cacciatrice a propulsione verticale ideale per punire i portatori in campo aperto con Sky-Dive Tackle.',
  }),
  buildTemplate({
    id: 'blitzer_astrid_nova',
    classId: 'VALKYRIE_JET_BLITZER',
    name: 'Astrid "Nova" Kestrel',
    nickname: 'Nova',
    roleLabel: 'Solar Lancer',
    cost: 255,
    stats: createStats(13, 6, 4, 5, 3),
    activeAbility: {
      id: 'photon_lance',
      name: 'Photon Lance',
      description:
        'Scaglia una lancia energetica in linea retta fino a 4 caselle in Linea di Vista: infligge danni a distanza, respinge di 1 casella e riduce di 2 il MOV per 1 turno.',
      cooldown: 2,
      range: 4,
      targetType: 'ENEMY_UNIT',
      requiresLineOfSight: true,
    },
    passive: {
      id: 'tailwind_aura',
      name: 'Tailwind Aura',
      description:
        'Scia propulsiva tattica: gli alleati che iniziano la propria attivazione entro 2 caselle guadagnano +1 MOV in quel turno.',
    },
    description:
      'Capitano d’interdizione aerea: accelera i compagni in partenza e frena i portatori a distanza.',
  }),
];

export function getRosterTemplateById(templateId: string): RosterAthleteTemplate | null {
  return ROSTER_POOL.find((athlete) => athlete.id === templateId) ?? null;
}

export function getClassDefinition(classId: ClassId): ClassDefinition {
  return CLASS_DEFINITIONS[classId];
}

export function getTemplatesByClass(classId: ClassId): RosterAthleteTemplate[] {
  return ROSTER_POOL.filter((athlete) => athlete.classId === classId);
}

/** Restituisce l'abilità attiva specifica dell'unità (unica per ogni atleta del pool). */
export function getUnitActiveAbility(unit: Pick<UnitInstance, 'templateId' | 'classId'>): AbilityDef {
  const tpl = getRosterTemplateById(unit.templateId);
  if (tpl?.abilities[0]) {
    return tpl.abilities[0];
  }
  return CLASS_DEFINITIONS[unit.classId].activeAbility;
}

/** Restituisce il tratto passivo specifico dell'unità (unico per ogni atleta del pool). */
export function getUnitPassive(unit: Pick<UnitInstance, 'templateId' | 'classId'>): PassiveDef {
  const tpl = getRosterTemplateById(unit.templateId);
  if (tpl) {
    return tpl.passive;
  }
  return CLASS_DEFINITIONS[unit.classId].passive;
}

/**
 * Istanzia un atleta giocabile (`UnitInstance`) pronto per la fase di Deployment o Match.
 */
export function createUnitFromTemplate(
  template: AthleteTemplate,
  options: {
    id: string;
    team: TeamId;
    position?: GridCoord;
    elevation?: ElevationLevel;
  },
): UnitInstance {
  const cooldowns: Record<string, number> = {};
  for (const ability of template.abilities) {
    cooldowns[ability.id] = 0;
  }

  return {
    id: options.id,
    templateId: template.id,
    classId: template.classId,
    team: options.team,
    name: template.name,
    role: template.role,
    roleLabel: template.roleLabel,
    abilityId: template.abilities[0]?.id ?? CLASS_DEFINITIONS[template.classId].activeAbility.id,
    passiveId: template.passive.id,
    position: options.position ? { ...options.position } : { x: 0, z: 0 },
    elevation: options.elevation ?? 0,
    stats: { ...template.baseStats },
    hasMoved: false,
    hasActed: false,
    isKnockedDown: false,
    koTimer: 0,
    cooldowns,
    hasFlag: false,
    armBonus: 0,
    movPenalty: 0,
    ignoreTackleZones: false,
  };
}
