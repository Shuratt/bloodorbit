import type * as THREE from 'three';
import type { ClassId, TeamId } from '../../types/game';
import {
  buildAstridNovaRig,
  buildFreyaApexRig,
  buildKaelenVoltRig,
  buildLyraGlitchRig,
} from './agileClasses';
import {
  buildBramAnvilRig,
  buildKragPistonRig,
  buildVexxBulldozerRig,
} from './heavyClasses';
import {
  buildMoxTricksterRig,
  buildNyxLoomRig,
  buildZikSparkRig,
} from './techClasses';
import type { ArticulatedRig } from './types';

export type { ArticulatedRig, RigPose } from './types';

const CLASS_DEFAULT_ATHLETE: Record<ClassId, string> = {
  CYBER_ORC_ENFORCER: 'enforcer_krag_piston',
  NEON_ELF_STRIKER: 'striker_kaelen_volt',
  TECHNOMANCER_WEAVER: 'weaver_nyx_loom',
  CHROME_DWARF_WARDEN: 'warden_bram_anvil',
  VALKYRIE_JET_BLITZER: 'blitzer_freya_apex',
  SYNTH_GOBLIN_QB: 'qb_zik_ratchet',
};

/**
 * Costruisce la scultura procedurale articolata univoca per ciascuno dei 10 atleti.
 * Mappa prima per `athleteId` specifico, con fallback sul rappresentante canonico della classe.
 */
export function buildAthleteSculpture(
  athleteId: string | undefined,
  classId: ClassId,
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ArticulatedRig {
  const resolvedId = athleteId ?? CLASS_DEFAULT_ATHLETE[classId];

  switch (resolvedId) {
    case 'enforcer_krag_piston':
      return buildKragPistonRig(team, geoms, mats);
    case 'enforcer_vexx_gore':
      return buildVexxBulldozerRig(team, geoms, mats);
    case 'striker_kaelen_volt':
      return buildKaelenVoltRig(team, geoms, mats);
    case 'striker_lyra_glitch':
      return buildLyraGlitchRig(team, geoms, mats);
    case 'weaver_nyx_loom':
      return buildNyxLoomRig(team, geoms, mats);
    case 'warden_bram_anvil':
      return buildBramAnvilRig(team, geoms, mats);
    case 'blitzer_freya_apex':
      return buildFreyaApexRig(team, geoms, mats);
    case 'blitzer_astrid_nova':
      return buildAstridNovaRig(team, geoms, mats);
    case 'qb_zik_ratchet':
      return buildZikSparkRig(team, geoms, mats);
    case 'qb_mox_sprocket':
      return buildMoxTricksterRig(team, geoms, mats);
    default:
      return buildAthleteSculpture(
        CLASS_DEFAULT_ATHLETE[classId],
        classId,
        team,
        geoms,
        mats,
      );
  }
}
