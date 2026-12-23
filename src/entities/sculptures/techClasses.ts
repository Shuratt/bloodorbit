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
 * 8. Nyx-09 "Loom" Vance (`weaver_nyx_loom`)
 * Technomancer Weaver: ceramica avorio + viola arcano + oro,
 * veste stratificata, cappuccio runico tri-lente, cavi neurali,
 * 3 emettitori esagonali dorsali + 2 nuclei icosaedrici orbitanti + Scettro Telaio.
 */
export function buildNyxLoomRig(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ArticulatedRig {
  const m = createAthleteMaterials(
    team,
    {
      titaniumHex: 0xaab4cf,
      polymerHex: 0x262642,
      secondaryHex: 0xedeaf5, // Avorio ceramico
      secondaryMetalness: 0.2,
      secondaryRoughness: 0.3,
      accentHex: 0xb84dff,
    },
    mats,
  );

  const rig = createArticulatedSkeleton(
    {
      pelvisY: 0.4,
      hipSpread: 0.095,
      legRadius: 0.042,
      legLength: 0.4,
      torsoHeight: 0.34,
      torsoRadius: 0.11,
      shoulderWidth: 0.19,
      shoulderY: 0.3,
      armRadius: 0.035,
      armLength: 0.31,
      headY: 0.4,
      leftArmRotX: -0.25,
      leftArmRotZ: -0.18,
      rightArmRotX: -0.38,
      rightArmRotZ: 0.16,
    },
    m,
    geoms,
  );

  // Tunica inferiore svasata tramite LatheGeometry
  const robeGeo = createLathePart(
    [
      [0.18, -0.32],
      [0.145, -0.12],
      [0.11, 0.04],
    ],
    10,
    geoms,
  );
  const robe = new THREE.Mesh(robeGeo, m.polymer);
  robe.position.set(0, 0.02, 0);
  rig.pelvis.add(robe);

  // Corpetto tecnomante + mantellina
  const chestPlateGeo = createBeveledPlate(
    [
      [-0.14, 0.14],
      [0.14, 0.14],
      [0.09, -0.12],
      [-0.09, -0.12],
    ],
    0.11,
    0.014,
    0.014,
    geoms,
  );
  const chestPlate = new THREE.Mesh(chestPlateGeo, m.secondary);
  chestPlate.position.set(0, 0.19, 0.045);
  rig.torso.add(chestPlate);

  // Rig dorsale: arco di 3 emettitori esagonali + cavi neurali + 2 nuclei orbitanti
  const hexEmitterGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.055, 0.032, 6), geoms);
  const hexOffsets: Array<[number, number, number]> = [
    [-0.18, 0.12, -0.05],
    [0, 0.22, -0.07],
    [0.18, 0.12, -0.05],
  ];
  const hexEmitters: THREE.Mesh[] = [];
  for (const [hx, hy, hz] of hexOffsets) {
    const hex = new THREE.Mesh(hexEmitterGeo, m.accent);
    hex.rotation.x = Math.PI / 2;
    hex.position.set(hx, hy, hz);
    rig.dorsalRig.add(hex);
    hexEmitters.push(hex);

    const cableGeo = createTubePart(
      [
        new THREE.Vector3(0, 0.05, 0.02),
        new THREE.Vector3(hx * 0.6, hy * 0.7, hz * 0.4),
        new THREE.Vector3(hx, hy, hz),
      ],
      0.013,
      8,
      6,
      geoms,
    );
    rig.dorsalRig.add(new THREE.Mesh(cableGeo, m.titanium));
  }

  // Nuclei arcani flottanti orbitanti
  const orbitGroup = new THREE.Group();
  orbitGroup.position.set(0, 0.2, 0);
  rig.torso.add(orbitGroup);

  const arcaneCoreGeo = trackGeo(new THREE.IcosahedronGeometry(0.052, 0), geoms);
  for (const angle of [0, Math.PI]) {
    const core = new THREE.Mesh(arcaneCoreGeo, m.teamNeon);
    core.position.set(Math.cos(angle) * 0.28, 0, Math.sin(angle) * 0.28);
    orbitGroup.add(core);
  }

  // Scettro Telaio sul braccio destro (`weaponOrRig`)
  const staffGeo = createLathePart(
    [
      [0.012, -0.24],
      [0.022, 0.1],
      [0.03, 0.32],
      [0.016, 0.36],
    ],
    10,
    geoms,
  );
  const staff = new THREE.Mesh(staffGeo, m.titanium);
  staff.position.set(0.02, -0.26, 0.08);
  staff.rotation.x = 0.2;
  rig.weaponOrRig.add(staff);

  const staffGimbalGeo = trackGeo(new THREE.TorusGeometry(0.075, 0.012, 8, 16), geoms);
  const staffGimbal = new THREE.Mesh(staffGimbalGeo, m.secondary);
  staffGimbal.position.set(0.02, 0.16, 0.17);
  rig.weaponOrRig.add(staffGimbal);

  const staffOrbGeo = trackGeo(new THREE.OctahedronGeometry(0.045, 0), geoms);
  const staffOrb = new THREE.Mesh(staffOrbGeo, m.teamNeon);
  staffOrb.position.set(0.02, 0.16, 0.17);
  rig.weaponOrRig.add(staffOrb);

  // Holo-Matrice sul polso sinistro
  const matrixGeo = trackGeo(new THREE.RingGeometry(0.04, 0.07, 6), geoms);
  const matrix = new THREE.Mesh(matrixGeo, m.holoGlow);
  matrix.position.set(-0.04, -0.28, 0.06);
  matrix.rotation.y = -Math.PI / 2;
  rig.leftArm.add(matrix);

  // Cappuccio runico e maschera tri-lente
  const hoodGeo = createBeveledPlate(
    [
      [-0.1, -0.02],
      [0.1, -0.02],
      [0.11, 0.16],
      [0, 0.23],
      [-0.11, 0.16],
    ],
    0.16,
    0.014,
    0.014,
    geoms,
  );
  const hood = new THREE.Mesh(hoodGeo, m.secondary);
  hood.position.set(0, 0.01, -0.01);
  rig.head.add(hood);

  const triLensGeo = trackGeo(new THREE.CylinderGeometry(0.018, 0.018, 0.03, 8), geoms);
  for (const [lx, ly] of [
    [-0.036, 0.095],
    [0.036, 0.095],
    [0, 0.135],
  ] as const) {
    const lens = new THREE.Mesh(triLensGeo, m.teamNeon);
    lens.rotation.x = Math.PI / 2;
    lens.position.set(lx, ly, 0.085);
    rig.head.add(lens);
  }

  rig.ambientUpdaters.push((elapsed) => {
    orbitGroup.rotation.y = elapsed * 2.0;
    staffGimbal.rotation.y = elapsed * 2.6;
    staffGimbal.rotation.x = Math.sin(elapsed * 1.9) * 0.35;
    staffOrb.rotation.y = -elapsed * 3.1;
    hexEmitters.forEach((hex, i) => {
      hex.rotation.y = elapsed * (i % 2 === 0 ? 1.5 : -1.5);
    });
  });

  enableRigShadows(rig.pelvis);
  return rig;
}

/**
 * 9. Zik "Spark" Ratchet (`qb_zik_ratchet`)
 * Synth-Goblin Quarterback: titanio spazzolato + rame dorato,
 * zaino a doppia bobina dinamo con cavo diretto al Mag-Cannon pesante, visore multi-lente da aviatore.
 */
export function buildZikSparkRig(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ArticulatedRig {
  const m = createAthleteMaterials(
    team,
    {
      titaniumHex: 0x9ab0cc,
      polymerHex: 0x263245,
      secondaryHex: 0xd98a3b, // Rame dorato bobina
      secondaryMetalness: 0.85,
      secondaryRoughness: 0.24,
      accentHex: 0x00ffa3,
    },
    mats,
  );

  const rig = createArticulatedSkeleton(
    {
      pelvisY: 0.24,
      hipSpread: 0.095,
      legRadius: 0.04,
      legLength: 0.24,
      torsoHeight: 0.26,
      torsoRadius: 0.105,
      shoulderWidth: 0.185,
      shoulderY: 0.22,
      armRadius: 0.034,
      armLength: 0.25,
      headY: 0.32,
      pelvisRotX: 0.06,
      torsoRotX: 0.1,
      leftArmRotX: -0.25,
      leftArmRotZ: -0.14,
      rightArmRotX: -0.45,
      rightArmRotZ: 0.08,
    },
    m,
    geoms,
  );

  // Spallacci leggeri da Quarterback
  const qbPadGeo = createBeveledPlate(
    [
      [-0.14, 0.09],
      [0.14, 0.09],
      [0.11, -0.07],
      [-0.11, -0.07],
    ],
    0.13,
    0.012,
    0.012,
    geoms,
  );
  const qbPad = new THREE.Mesh(qbPadGeo, m.titanium);
  qbPad.position.set(0, 0.16, 0.02);
  rig.torso.add(qbPad);

  // Rig dorsale: zaino a doppia bobina dinamo + cavo di alimentazione
  const packFrameGeo = trackGeo(new THREE.BoxGeometry(0.18, 0.18, 0.1), geoms);
  const packFrame = new THREE.Mesh(packFrameGeo, m.titanium);
  rig.dorsalRig.add(packFrame);

  const coilPillarGeo = createLathePart(
    [
      [0.01, 0],
      [0.038, 0.01],
      [0.038, 0.16],
      [0.01, 0.18],
    ],
    10,
    geoms,
  );
  const coilRingGeo = trackGeo(new THREE.TorusGeometry(0.044, 0.01, 6, 12), geoms);

  for (const side of [-1, 1] as const) {
    const pillar = new THREE.Mesh(coilPillarGeo, m.secondary);
    pillar.position.set(side * 0.065, 0.02, -0.04);
    rig.dorsalRig.add(pillar);

    for (const ry of [0.06, 0.12]) {
      const ring = new THREE.Mesh(coilRingGeo, m.accent);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(side * 0.065, ry, -0.04);
      rig.dorsalRig.add(ring);
    }
  }

  const powerTubeGeo = createTubePart(
    [
      new THREE.Vector3(0.07, -0.02, -0.04),
      new THREE.Vector3(0.18, -0.04, 0.02),
      new THREE.Vector3(0.2, -0.1, 0.1),
    ],
    0.014,
    10,
    6,
    geoms,
  );
  rig.dorsalRig.add(new THREE.Mesh(powerTubeGeo, m.accent));

  // Mag-Cannon asimmetrico sul braccio destro (`weaponOrRig`)
  const barrelGeo = createLathePart(
    [
      [0.02, 0],
      [0.06, 0.04],
      [0.052, 0.24],
      [0.075, 0.3],
      [0.048, 0.34],
    ],
    12,
    geoms,
  );
  const barrel = new THREE.Mesh(barrelGeo, m.chrome);
  barrel.position.set(0.02, -0.22, 0.04);
  barrel.rotation.x = Math.PI / 2;
  rig.weaponOrRig.add(barrel);

  const cannonCoilGeo = trackGeo(new THREE.TorusGeometry(0.068, 0.013, 8, 16), geoms);
  const cannonCoils: THREE.Mesh[] = [];
  for (const [idx, zPos] of [0.16, 0.25, 0.34].entries()) {
    const c = new THREE.Mesh(cannonCoilGeo, idx === 2 ? m.teamNeon : m.accent);
    c.position.set(0.02, -0.22, zPos);
    rig.weaponOrRig.add(c);
    cannonCoils.push(c);
  }

  // Testa Goblin con grandi occhiali multi-lente e orecchie lunghe
  const skullGeo = createLathePart(
    [
      [0, -0.02],
      [0.085, 0.01],
      [0.095, 0.08],
      [0.075, 0.15],
      [0, 0.17],
    ],
    12,
    geoms,
  );
  const skull = new THREE.Mesh(skullGeo, m.titanium);
  rig.head.add(skull);

  const goggleLargeGeo = trackGeo(new THREE.CylinderGeometry(0.036, 0.036, 0.042, 12), geoms);
  const goggleSmallGeo = trackGeo(new THREE.CylinderGeometry(0.025, 0.025, 0.042, 10), geoms);
  const gL = new THREE.Mesh(goggleLargeGeo, m.accent);
  gL.rotation.x = Math.PI / 2;
  gL.position.set(-0.038, 0.09, 0.09);
  const gR = new THREE.Mesh(goggleSmallGeo, m.teamNeon);
  gR.rotation.x = Math.PI / 2;
  gR.position.set(0.038, 0.095, 0.09);
  rig.head.add(gL, gR);

  const earGeo = createBeveledPlate(
    [
      [0, 0.02],
      [0.14, 0.06],
      [0.16, 0.03],
      [0, -0.02],
    ],
    0.015,
    0.005,
    0.005,
    geoms,
  );
  for (const side of [-1, 1] as const) {
    const ear = new THREE.Mesh(earGeo, m.secondary);
    ear.position.set(side * 0.08, 0.09, -0.01);
    ear.scale.x = side;
    rig.head.add(ear);
  }

  rig.ambientUpdaters.push((elapsed) => {
    cannonCoils.forEach((c, idx) => {
      c.rotation.z = elapsed * (idx % 2 === 0 ? 3.0 : -3.0);
    });
  });

  enableRigShadows(rig.pelvis);
  return rig;
}

/**
 * 10. Mox "Trickster" Sprocket (`qb_mox_sprocket`)
 * Synth-Goblin Saboteur: argento-titanio + viola quantico,
 * cappuccio giullare con antenne sdoppiate + visore monocolo ciclopico,
 * drone Warp fluttuante alle spalle collegato da cavo e doppi emettitori di fase.
 */
export function buildMoxTricksterRig(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ArticulatedRig {
  const m = createAthleteMaterials(
    team,
    {
      titaniumHex: 0xa6b2cc,
      polymerHex: 0x28273e,
      secondaryHex: 0xa25bff, // Viola fase
      secondaryMetalness: 0.65,
      secondaryRoughness: 0.24,
      accentHex: 0xd07bff,
    },
    mats,
  );

  const rig = createArticulatedSkeleton(
    {
      pelvisY: 0.25,
      hipSpread: 0.09,
      legRadius: 0.038,
      legLength: 0.25,
      torsoHeight: 0.27,
      torsoRadius: 0.098,
      shoulderWidth: 0.175,
      shoulderY: 0.23,
      armRadius: 0.032,
      armLength: 0.26,
      headY: 0.33,
      pelvisRotX: 0.04,
      torsoRotX: 0.14,
      leftArmRotX: -0.35,
      leftArmRotZ: -0.18,
      rightArmRotX: -0.38,
      rightArmRotZ: 0.16,
    },
    m,
    geoms,
  );

  // Giubbotto sabotatore con bandoliera diagonale
  const vestGeo = createBeveledPlate(
    [
      [-0.11, 0.12],
      [0.11, 0.12],
      [0.08, -0.1],
      [-0.08, -0.1],
    ],
    0.1,
    0.012,
    0.012,
    geoms,
  );
  const vest = new THREE.Mesh(vestGeo, m.titanium);
  vest.position.set(0, 0.14, 0.03);
  rig.torso.add(vest);

  const bandolierGeo = trackGeo(new THREE.BoxGeometry(0.22, 0.032, 0.12), geoms);
  const bandolier = new THREE.Mesh(bandolierGeo, m.secondary);
  bandolier.position.set(0, 0.15, 0.03);
  bandolier.rotation.z = 0.52;
  rig.torso.add(bandolier);

  // Rig dorsale: Drone Warp fluttuante con nucleo Icosahedron e 3 alette + cavo
  const droneGroup = new THREE.Group();
  droneGroup.position.set(0.06, 0.16, -0.12);
  rig.dorsalRig.add(droneGroup);

  const droneCoreGeo = trackGeo(new THREE.IcosahedronGeometry(0.065, 0), geoms);
  const droneCore = new THREE.Mesh(droneCoreGeo, m.teamNeon);
  droneGroup.add(droneCore);

  const droneRingGeo = trackGeo(new THREE.TorusGeometry(0.095, 0.014, 8, 18), geoms);
  const droneRing = new THREE.Mesh(droneRingGeo, m.chrome);
  droneRing.rotation.x = Math.PI / 3;
  droneGroup.add(droneRing);

  const droneFinGeo = createBeveledPlate(
    [
      [-0.018, 0],
      [0.018, 0],
      [0, 0.075],
    ],
    0.014,
    0.004,
    0.004,
    geoms,
  );
  for (let i = 0; i < 3; i++) {
    const ang = (i / 3) * Math.PI * 2;
    const fin = new THREE.Mesh(droneFinGeo, m.secondary);
    fin.position.set(Math.cos(ang) * 0.1, Math.sin(ang) * 0.1, 0);
    fin.rotation.z = ang - Math.PI / 2;
    droneGroup.add(fin);
  }

  const tetherGeo = createTubePart(
    [
      new THREE.Vector3(0, -0.04, 0.02),
      new THREE.Vector3(0.04, 0.04, -0.06),
      new THREE.Vector3(0.06, 0.12, -0.11),
    ],
    0.012,
    8,
    6,
    geoms,
  );
  rig.dorsalRig.add(new THREE.Mesh(tetherGeo, m.polymer));

  // Doppi emettitori di fase ai polsi + prisma fluttuante sul braccio destro
  const emitterGeo = createBeveledPlate(
    [
      [-0.032, 0.04],
      [0.032, 0.04],
      [0.026, -0.05],
      [-0.026, -0.05],
    ],
    0.16,
    0.008,
    0.008,
    geoms,
  );
  for (const arm of [rig.leftArm, rig.rightArm]) {
    const em = new THREE.Mesh(emitterGeo, m.secondary);
    em.position.set(0, -0.22, 0.08);
    arm.add(em);
  }

  const warpPrismGeo = trackGeo(new THREE.OctahedronGeometry(0.042, 0), geoms);
  const warpPrism = new THREE.Mesh(warpPrismGeo, m.teamNeon);
  warpPrism.position.set(0.02, -0.22, 0.22);
  rig.weaponOrRig.add(warpPrism);

  // Testa con maschera ciclopica asimmetrica e doppie antenne giullare
  const headGeo = createLathePart(
    [
      [0, -0.02],
      [0.082, 0.01],
      [0.09, 0.08],
      [0.068, 0.15],
      [0, 0.17],
    ],
    12,
    geoms,
  );
  const headMesh = new THREE.Mesh(headGeo, m.polymer);
  rig.head.add(headMesh);

  const monocleGeo = trackGeo(new THREE.CylinderGeometry(0.038, 0.038, 0.038, 12), geoms);
  const monocle = new THREE.Mesh(monocleGeo, m.teamNeon);
  monocle.rotation.x = Math.PI / 2;
  monocle.position.set(0.02, 0.095, 0.085);
  rig.head.add(monocle);

  const grinGeo = trackGeo(new THREE.BoxGeometry(0.1, 0.02, 0.03), geoms);
  const grin = new THREE.Mesh(grinGeo, m.accent);
  grin.position.set(0, 0.035, 0.082);
  rig.head.add(grin);

  for (const side of [-1, 1] as const) {
    const jesterHornGeo = createTubePart(
      [
        new THREE.Vector3(side * 0.05, 0.13, 0),
        new THREE.Vector3(side * 0.12, 0.21, -0.04),
        new THREE.Vector3(side * 0.17, 0.16, -0.11),
      ],
      0.018,
      10,
      6,
      geoms,
    );
    rig.head.add(new THREE.Mesh(jesterHornGeo, m.secondary));
  }

  rig.ambientUpdaters.push((elapsed) => {
    droneGroup.position.y = 0.16 + Math.sin(elapsed * 3.8) * 0.035;
    droneCore.rotation.y = elapsed * 2.8;
    droneRing.rotation.z = -elapsed * 2.2;
    warpPrism.rotation.y = elapsed * 4.2;
    warpPrism.rotation.x = elapsed * 2.1;
  });

  enableRigShadows(rig.pelvis);
  return rig;
}
