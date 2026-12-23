import * as THREE from 'three';
import type { TeamId } from '../../types/game';
import {
  type ArticulatedRig,
  createArticulatedSkeleton,
  createAthleteMaterials,
  createBeveledPlate,
  createLathePart,
  createTubePart,
  enableRigShadows,
  trackGeo,
} from './types';

/**
 * 1. Krag "Piston" Ironjaw (`enforcer_krag_piston`)
 * Cyber-Orc Enforcer: bronzo industriale + titanio spazzolato,
 * spallacci idraulici a pistoni attivi, guanti pneumatici e maschera/zanne cibernetiche.
 */
export function buildKragPistonRig(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ArticulatedRig {
  const m = createAthleteMaterials(
    team,
    {
      titaniumHex: 0x8da1bd,
      polymerHex: 0x263143,
      secondaryHex: 0xc97b42, // Bronzo industriale
      secondaryMetalness: 0.84,
      secondaryRoughness: 0.25,
      accentHex: 0xff7a29,
    },
    mats,
  );

  const rig = createArticulatedSkeleton(
    {
      pelvisY: 0.34,
      hipSpread: 0.145,
      legRadius: 0.068,
      legLength: 0.34,
      torsoHeight: 0.34,
      torsoRadius: 0.165,
      shoulderWidth: 0.26,
      shoulderY: 0.28,
      armRadius: 0.056,
      armLength: 0.31,
      headY: 0.39,
      torsoRotX: 0.08,
      leftArmRotX: -0.25,
      leftArmRotZ: -0.18,
      rightArmRotX: -0.32,
      rightArmRotZ: 0.18,
    },
    m,
    geoms,
  );

  // Piastra pettorale smussata a V con manometro centrale
  const chestPlateGeo = createBeveledPlate(
    [
      [-0.2, 0.15],
      [0.2, 0.15],
      [0.15, -0.13],
      [0, -0.17],
      [-0.15, -0.13],
    ],
    0.16,
    0.018,
    0.018,
    geoms,
  );
  const chestPlate = new THREE.Mesh(chestPlateGeo, m.titanium);
  chestPlate.position.set(0, 0.19, 0.07);
  rig.torso.add(chestPlate);

  const coreCollarGeo = trackGeo(new THREE.TorusGeometry(0.065, 0.016, 8, 16), geoms);
  const coreCollar = new THREE.Mesh(coreCollarGeo, m.secondary);
  coreCollar.position.set(0, 0.21, 0.17);
  rig.torso.add(coreCollar);

  const coreGemGeo = trackGeo(new THREE.CylinderGeometry(0.042, 0.042, 0.03, 12), geoms);
  const coreGem = new THREE.Mesh(coreGemGeo, m.teamNeon);
  coreGem.rotation.x = Math.PI / 2;
  coreGem.position.set(0, 0.21, 0.17);
  rig.torso.add(coreGem);

  // Spallacci corazzati in bronzo
  const pauldronGeo = createBeveledPlate(
    [
      [-0.11, 0.08],
      [0.11, 0.08],
      [0.13, -0.06],
      [-0.13, -0.06],
    ],
    0.14,
    0.016,
    0.016,
    geoms,
  );
  for (const [side, arm] of [
    [-1, rig.leftArm],
    [1, rig.rightArm],
  ] as const) {
    const p = new THREE.Mesh(pauldronGeo, m.secondary);
    p.position.set(side * 0.03, 0.04, 0);
    p.rotation.z = side * -0.25;
    arm.add(p);

    // Guanto pneumatico oversize su avambraccio
    const gauntletGeo = createBeveledPlate(
      [
        [-0.075, 0.09],
        [0.075, 0.09],
        [0.065, -0.08],
        [-0.065, -0.08],
      ],
      0.13,
      0.014,
      0.014,
      geoms,
    );
    const gauntlet = new THREE.Mesh(gauntletGeo, m.titanium);
    gauntlet.position.set(0, -0.24, 0.04);
    arm.add(gauntlet);

    const knuckleBarGeo = trackGeo(new THREE.BoxGeometry(0.11, 0.03, 0.04), geoms);
    const knuckleBar = new THREE.Mesh(knuckleBarGeo, m.teamNeon);
    knuckleBar.position.set(0, -0.28, 0.11);
    arm.add(knuckleBar);
  }

  // Rig dorsale: doppi pistoni idraulici + tubi flessibili
  const cylinderBaseGeo = createLathePart(
    [
      [0.01, 0],
      [0.055, 0],
      [0.055, 0.22],
      [0.038, 0.24],
      [0.01, 0.24],
    ],
    12,
    geoms,
  );
  const rodGeo = trackGeo(new THREE.CylinderGeometry(0.022, 0.022, 0.22, 10), geoms);
  const pistons: THREE.Mesh[] = [];

  for (const side of [-1, 1] as const) {
    const housing = new THREE.Mesh(cylinderBaseGeo, m.secondary);
    housing.position.set(side * 0.12, -0.04, -0.05);
    housing.rotation.z = side * -0.14;
    rig.dorsalRig.add(housing);

    const rod = new THREE.Mesh(rodGeo, m.accent);
    rod.position.set(side * 0.15, 0.2, -0.05);
    rod.rotation.z = side * -0.14;
    rig.dorsalRig.add(rod);
    pistons.push(rod);

    const hoseGeo = createTubePart(
      [
        new THREE.Vector3(side * 0.12, 0.1, -0.06),
        new THREE.Vector3(side * 0.22, 0.14, -0.02),
        new THREE.Vector3(side * 0.24, 0.02, 0.05),
      ],
      0.018,
      10,
      6,
      geoms,
    );
    const hose = new THREE.Mesh(hoseGeo, m.polymer);
    rig.dorsalRig.add(hose);
  }

  // Testa Orc con maschera mascella/zanne e visore a fessura
  const helmDomeGeo = createLathePart(
    [
      [0, -0.02],
      [0.115, 0.0],
      [0.125, 0.09],
      [0.09, 0.18],
      [0, 0.2],
    ],
    14,
    geoms,
  );
  const helmDome = new THREE.Mesh(helmDomeGeo, m.titanium);
  rig.head.add(helmDome);

  const jawGeo = createBeveledPlate(
    [
      [-0.09, 0.04],
      [0.09, 0.04],
      [0.075, -0.04],
      [-0.075, -0.04],
    ],
    0.09,
    0.012,
    0.012,
    geoms,
  );
  const jaw = new THREE.Mesh(jawGeo, m.secondary);
  jaw.position.set(0, 0.01, 0.09);
  rig.head.add(jaw);

  const visorGeo = trackGeo(new THREE.BoxGeometry(0.16, 0.034, 0.05), geoms);
  const visor = new THREE.Mesh(visorGeo, m.teamNeon);
  visor.position.set(0, 0.095, 0.11);
  rig.head.add(visor);

  const tuskGeo = trackGeo(new THREE.ConeGeometry(0.022, 0.09, 8), geoms);
  for (const side of [-1, 1] as const) {
    const tusk = new THREE.Mesh(tuskGeo, m.chrome);
    tusk.position.set(side * 0.065, 0.05, 0.13);
    tusk.rotation.x = 0.35;
    tusk.rotation.z = side * -0.22;
    rig.head.add(tusk);
  }

  rig.ambientUpdaters.push((elapsed, isMoving) => {
    const speed = isMoving ? 10 : 3.4;
    const amp = isMoving ? 0.045 : 0.025;
    pistons[0]!.position.y = 0.2 + Math.sin(elapsed * speed) * amp;
    pistons[1]!.position.y = 0.2 + Math.sin(elapsed * speed + Math.PI) * amp;
  });

  enableRigShadows(rig.pelvis);
  return rig;
}

/**
 * 2. Vexx "Bulldozer" Gore (`enforcer_vexx_gore`)
 * Juggernaut / Bruiser: cromo pesante + piastre rame reattivo,
 * prua pettorale a V, spina dorsale spinata reattiva, corna taurine e maglio sismico.
 */
export function buildVexxBulldozerRig(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ArticulatedRig {
  const m = createAthleteMaterials(
    team,
    {
      titaniumHex: 0x9aa4bd,
      polymerHex: 0x232a3b,
      secondaryHex: 0xd96b43, // Rame reattivo
      secondaryMetalness: 0.85,
      secondaryRoughness: 0.22,
      accentHex: 0xff3b5c,
    },
    mats,
  );

  const rig = createArticulatedSkeleton(
    {
      pelvisY: 0.36,
      hipSpread: 0.165,
      legRadius: 0.074,
      legLength: 0.36,
      torsoHeight: 0.38,
      torsoRadius: 0.185,
      shoulderWidth: 0.3,
      shoulderY: 0.31,
      armRadius: 0.06,
      armLength: 0.34,
      headY: 0.43,
      torsoRotX: 0.06,
      leftArmRotX: -0.22,
      leftArmRotZ: -0.2,
      rightArmRotX: -0.35,
      rightArmRotZ: 0.16,
    },
    m,
    geoms,
  );

  // Prua pettorale Bulldozer inclinata
  const plowGeo = createBeveledPlate(
    [
      [-0.24, 0.18],
      [0.24, 0.18],
      [0.18, -0.15],
      [0, -0.21],
      [-0.18, -0.15],
    ],
    0.18,
    0.02,
    0.02,
    geoms,
  );
  const plow = new THREE.Mesh(plowGeo, m.chrome);
  plow.position.set(0, 0.21, 0.09);
  plow.rotation.x = -0.1;
  rig.torso.add(plow);

  // Alette reattive sul petto
  const finGeo = createBeveledPlate(
    [
      [0, 0.07],
      [0.11, 0.04],
      [0.09, -0.06],
      [0, -0.04],
    ],
    0.03,
    0.008,
    0.008,
    geoms,
  );
  for (const side of [-1, 1] as const) {
    const fin = new THREE.Mesh(finGeo, m.secondary);
    fin.position.set(side * 0.15, 0.23, 0.17);
    fin.rotation.y = side * -0.45;
    rig.torso.add(fin);
  }

  // Spina dorsale spinata + nucleo condensatore sismico
  const spikeGeo = createBeveledPlate(
    [
      [-0.035, 0],
      [0.035, 0],
      [0, 0.13],
    ],
    0.04,
    0.008,
    0.008,
    geoms,
  );
  for (let i = 0; i < 4; i++) {
    const spike = new THREE.Mesh(spikeGeo, m.secondary);
    spike.position.set(0, 0.18 - i * 0.09, -0.06 - i * 0.01);
    spike.rotation.x = -0.9 - i * 0.12;
    rig.dorsalRig.add(spike);
  }

  const seismicCoreGeo = trackGeo(new THREE.OctahedronGeometry(0.08, 0), geoms);
  const seismicCore = new THREE.Mesh(seismicCoreGeo, m.teamNeon);
  seismicCore.position.set(0, 0.02, -0.12);
  rig.dorsalRig.add(seismicCore);

  // Maglio Sismico sulla mano destra (`weaponOrRig`)
  const shaftGeo = trackGeo(new THREE.CylinderGeometry(0.024, 0.028, 0.56, 10), geoms);
  const shaft = new THREE.Mesh(shaftGeo, m.chrome);
  shaft.position.set(0, -0.28, 0.18);
  shaft.rotation.x = Math.PI / 2 - 0.25;
  rig.weaponOrRig.add(shaft);

  const hammerHeadGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.11, 0.24, 8), geoms);
  const hammerHead = new THREE.Mesh(hammerHeadGeo, m.secondary);
  hammerHead.position.set(0, -0.19, 0.44);
  hammerHead.rotation.z = Math.PI / 2;
  rig.weaponOrRig.add(hammerHead);

  const shockRingGeo = trackGeo(new THREE.TorusGeometry(0.115, 0.016, 8, 16), geoms);
  const shockRing = new THREE.Mesh(shockRingGeo, m.teamNeon);
  shockRing.position.set(0, -0.19, 0.44);
  shockRing.rotation.y = Math.PI / 2;
  rig.weaponOrRig.add(shockRing);

  // Scudo ariete sul braccio sinistro
  const bucklerGeo = createBeveledPlate(
    [
      [-0.1, 0.14],
      [0.1, 0.14],
      [0.13, 0],
      [0, -0.16],
      [-0.13, 0],
    ],
    0.05,
    0.014,
    0.014,
    geoms,
  );
  const buckler = new THREE.Mesh(bucklerGeo, m.titanium);
  buckler.position.set(-0.07, -0.2, 0.08);
  buckler.rotation.y = -0.65;
  rig.leftArm.add(buckler);

  // Testa da assedio con grandi corna taurine ricurve
  const domeGeo = createLathePart(
    [
      [0, -0.02],
      [0.11, 0],
      [0.125, 0.09],
      [0.095, 0.18],
      [0, 0.2],
    ],
    14,
    geoms,
  );
  const dome = new THREE.Mesh(domeGeo, m.chrome);
  rig.head.add(dome);

  const cyclopsGeo = trackGeo(new THREE.CylinderGeometry(0.042, 0.042, 0.04, 12), geoms);
  const cyclops = new THREE.Mesh(cyclopsGeo, m.teamNeon);
  cyclops.rotation.x = Math.PI / 2;
  cyclops.position.set(0, 0.1, 0.12);
  rig.head.add(cyclops);

  for (const side of [-1, 1] as const) {
    const hornGeo = createTubePart(
      [
        new THREE.Vector3(side * 0.09, 0.12, 0.02),
        new THREE.Vector3(side * 0.2, 0.17, 0.06),
        new THREE.Vector3(side * 0.23, 0.26, 0.13),
      ],
      0.024,
      10,
      8,
      geoms,
    );
    const horn = new THREE.Mesh(hornGeo, m.secondary);
    rig.head.add(horn);
  }

  rig.ambientUpdaters.push((elapsed) => {
    seismicCore.rotation.y = elapsed * 2.1;
    seismicCore.rotation.x = elapsed * 1.3;
  });

  enableRigShadows(rig.pelvis);
  return rig;
}

/**
 * 3. Bram "Anvil" Thorek (`warden_bram_anvil`)
 * Chrome-Dwarf Warden: cromo lucido + oro forgiato,
 * baricentro bassissimo, barba geometrica corazzata, scudo torre esagonale e arpione gravitazionale.
 */
export function buildBramAnvilRig(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ArticulatedRig {
  const m = createAthleteMaterials(
    team,
    {
      titaniumHex: 0xb7c8df,
      polymerHex: 0x26344a,
      secondaryHex: 0xe6b447, // Oro forgiato
      secondaryMetalness: 0.88,
      secondaryRoughness: 0.2,
      accentHex: 0xffb82e,
    },
    mats,
  );

  const rig = createArticulatedSkeleton(
    {
      pelvisY: 0.26,
      hipSpread: 0.145,
      legRadius: 0.066,
      legLength: 0.26,
      torsoHeight: 0.3,
      torsoRadius: 0.175,
      shoulderWidth: 0.255,
      shoulderY: 0.24,
      armRadius: 0.052,
      armLength: 0.27,
      headY: 0.33,
      leftArmRotX: -0.35,
      leftArmRotZ: -0.1,
      rightArmRotX: -0.3,
      rightArmRotZ: 0.14,
    },
    m,
    geoms,
  );

  // Corazza esagonale da bastione
  const bastionGeo = createBeveledPlate(
    [
      [-0.18, 0.13],
      [0.18, 0.13],
      [0.21, 0],
      [0.14, -0.14],
      [-0.14, -0.14],
      [-0.21, 0],
    ],
    0.18,
    0.018,
    0.018,
    geoms,
  );
  const bastion = new THREE.Mesh(bastionGeo, m.chrome);
  bastion.position.set(0, 0.16, 0.06);
  rig.torso.add(bastion);

  // Scudo Torre esagonale sul braccio sinistro
  const shieldFrameGeo = createBeveledPlate(
    [
      [-0.15, 0.24],
      [0.15, 0.24],
      [0.19, 0.04],
      [0.12, -0.24],
      [-0.12, -0.24],
      [-0.19, 0.04],
    ],
    0.055,
    0.015,
    0.015,
    geoms,
  );
  const shieldGroup = new THREE.Group();
  shieldGroup.position.set(-0.08, -0.14, 0.12);
  shieldGroup.rotation.y = -0.5;

  const shieldFrame = new THREE.Mesh(shieldFrameGeo, m.chrome);
  const shieldTrimGeo = createBeveledPlate(
    [
      [-0.08, 0.14],
      [0.08, 0.14],
      [0.1, 0],
      [0.06, -0.14],
      [-0.06, -0.14],
      [-0.1, 0],
    ],
    0.025,
    0.008,
    0.008,
    geoms,
  );
  const shieldCore = new THREE.Mesh(shieldTrimGeo, m.teamNeon);
  shieldCore.position.z = 0.04;
  shieldGroup.add(shieldFrame, shieldCore);
  rig.leftArm.add(shieldGroup);

  // Arpione Gravitazionale sul braccio destro (`weaponOrRig`)
  const barrelGeo = createLathePart(
    [
      [0.02, 0],
      [0.055, 0.04],
      [0.045, 0.26],
      [0.068, 0.3],
      [0.02, 0.32],
    ],
    10,
    geoms,
  );
  const barrel = new THREE.Mesh(barrelGeo, m.secondary);
  barrel.position.set(0.02, -0.22, 0.04);
  barrel.rotation.x = Math.PI / 2 - 0.15;
  rig.weaponOrRig.add(barrel);

  const clawGeo = trackGeo(new THREE.ConeGeometry(0.02, 0.11, 5), geoms);
  for (let i = 0; i < 3; i++) {
    const angle = (i / 3) * Math.PI * 2;
    const claw = new THREE.Mesh(clawGeo, m.teamNeon);
    claw.position.set(
      0.02 + Math.cos(angle) * 0.048,
      -0.27 + Math.sin(angle) * 0.048,
      0.34,
    );
    claw.rotation.x = Math.PI / 2;
    rig.weaponOrRig.add(claw);
  }

  // Rig dorsale: generatore ancora gravitazionale
  const packGeo = trackGeo(new THREE.CylinderGeometry(0.14, 0.16, 0.22, 6), geoms);
  const pack = new THREE.Mesh(packGeo, m.secondary);
  pack.position.set(0, 0, -0.05);
  rig.dorsalRig.add(pack);

  const stasisRingGeo = trackGeo(new THREE.TorusGeometry(0.14, 0.022, 8, 18), geoms);
  const stasisRing = new THREE.Mesh(stasisRingGeo, m.teamNeon);
  stasisRing.position.set(0, 0.02, -0.14);
  rig.dorsalRig.add(stasisRing);

  // Elmo Nano cromato con cresta dorata e barba corazzata geometrica
  const helmGeo = createLathePart(
    [
      [0, 0],
      [0.125, 0.01],
      [0.135, 0.09],
      [0.1, 0.17],
      [0, 0.19],
    ],
    12,
    geoms,
  );
  const helm = new THREE.Mesh(helmGeo, m.chrome);
  rig.head.add(helm);

  const crestGeo = createBeveledPlate(
    [
      [-0.02, 0],
      [0.02, 0],
      [0.025, 0.11],
      [-0.025, 0.11],
    ],
    0.16,
    0.008,
    0.008,
    geoms,
  );
  const crest = new THREE.Mesh(crestGeo, m.secondary);
  crest.position.set(0, 0.15, 0);
  crest.rotation.y = Math.PI / 2;
  rig.head.add(crest);

  const visorGeo = trackGeo(new THREE.BoxGeometry(0.18, 0.036, 0.05), geoms);
  const visor = new THREE.Mesh(visorGeo, m.teamNeon);
  visor.position.set(0, 0.085, 0.115);
  rig.head.add(visor);

  const beardGeo = createBeveledPlate(
    [
      [-0.085, 0.02],
      [0.085, 0.02],
      [0.06, -0.11],
      [0, -0.14],
      [-0.06, -0.11],
    ],
    0.06,
    0.01,
    0.01,
    geoms,
  );
  const beard = new THREE.Mesh(beardGeo, m.secondary);
  beard.position.set(0, 0.02, 0.115);
  rig.head.add(beard);

  rig.ambientUpdaters.push((elapsed) => {
    stasisRing.rotation.z = elapsed * 1.4;
  });

  enableRigShadows(rig.pelvis);
  return rig;
}
