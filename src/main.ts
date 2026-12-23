import * as THREE from 'three';
import './style.css';
import { RaycasterManager, SceneManager } from './core';
import type { GridCoord } from './types/game';

const BOARD_WIDTH = 16;
const BOARD_HEIGHT = 10;

function worldToGridCoord(point: THREE.Vector3): GridCoord | null {
  const gx = Math.floor(point.x + BOARD_WIDTH / 2);
  const gz = Math.floor(point.z + BOARD_HEIGHT / 2);
  if (gx < 0 || gx >= BOARD_WIDTH || gz < 0 || gz >= BOARD_HEIGHT) {
    return null;
  }
  return { x: gx, z: gz };
}

function gridCoordToWorldCenter(coord: GridCoord): THREE.Vector3 {
  return new THREE.Vector3(
    coord.x - BOARD_WIDTH / 2 + 0.5,
    0.03,
    coord.z - BOARD_HEIGHT / 2 + 0.5,
  );
}

function createTestArena(): {
  group: THREE.Group;
  testPlane: THREE.Mesh;
} {
  const group = new THREE.Group();

  // Piattaforma arena principale 16x10
  const baseGeo = new THREE.BoxGeometry(BOARD_WIDTH + 0.6, 0.5, BOARD_HEIGHT + 0.6);
  const baseMat = new THREE.MeshStandardMaterial({
    color: 0x0b1222,
    metalness: 0.65,
    roughness: 0.35,
  });
  const baseMesh = new THREE.Mesh(baseGeo, baseMat);
  baseMesh.position.y = -0.26;
  baseMesh.receiveShadow = true;
  group.add(baseMesh);

  // Piano di test interattivo per il RaycasterManager
  const planeGeo = new THREE.PlaneGeometry(BOARD_WIDTH, BOARD_HEIGHT);
  planeGeo.rotateX(-Math.PI / 2);
  const planeMat = new THREE.MeshStandardMaterial({
    color: 0x101a30,
    metalness: 0.35,
    roughness: 0.65,
  });
  const testPlane = new THREE.Mesh(planeGeo, planeMat);
  testPlane.name = 'test-arena-plane';
  testPlane.receiveShadow = true;
  group.add(testPlane);

  // Griglia tattica 16x10
  const gridPoints: number[] = [];
  const halfW = BOARD_WIDTH / 2;
  const halfH = BOARD_HEIGHT / 2;
  for (let x = 0; x <= BOARD_WIDTH; x++) {
    const px = x - halfW;
    gridPoints.push(px, 0.012, -halfH, px, 0.012, halfH);
  }
  for (let z = 0; z <= BOARD_HEIGHT; z++) {
    const pz = z - halfH;
    gridPoints.push(-halfW, 0.012, pz, halfW, 0.012, pz);
  }
  const gridGeo = new THREE.BufferGeometry();
  gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridPoints, 3));
  const gridMat = new THREE.LineBasicMaterial({
    color: 0x2a4570,
    transparent: true,
    opacity: 0.65,
  });
  group.add(new THREE.LineSegments(gridGeo, gridMat));

  // Bordi neon Ciano (PLAYER) e Cremisi (AI)
  const rimGeo = new THREE.BoxGeometry(0.12, 0.14, BOARD_HEIGHT + 0.6);
  const cyanRim = new THREE.Mesh(
    rimGeo,
    new THREE.MeshStandardMaterial({
      color: 0x00f0ff,
      emissive: 0x00f0ff,
      emissiveIntensity: 1.8,
    }),
  );
  cyanRim.position.set(-halfW - 0.25, 0.05, 0);
  group.add(cyanRim);

  const crimsonRim = new THREE.Mesh(
    rimGeo,
    new THREE.MeshStandardMaterial({
      color: 0xff1744,
      emissive: 0xff1744,
      emissiveIntensity: 1.8,
    }),
  );
  crimsonRim.position.set(halfW + 0.25, 0.05, 0);
  group.add(crimsonRim);

  // Blocco di riferimento centrale per validare le ombre PCFSoftShadowMap
  const testBlock = new THREE.Mesh(
    new THREE.BoxGeometry(0.9, 1.4, 0.9),
    new THREE.MeshStandardMaterial({
      color: 0x1e2c48,
      metalness: 0.55,
      roughness: 0.3,
    }),
  );
  testBlock.position.set(-0.5, 0.7, -0.5);
  testBlock.castShadow = true;
  testBlock.receiveShadow = true;
  group.add(testBlock);

  return { group, testPlane };
}

function bootstrap(): () => void {
  const app = document.getElementById('app');
  if (!app) {
    throw new Error('Elemento #app non trovato nel DOM');
  }

  // HUD di test minimo Fase 1
  const hud = document.createElement('div');
  hud.className = 'core-hud';
  hud.innerHTML = `
    <div class="core-hud__title"><span class="core-hud__dot"></span> BloodOrbit — Core Engine</div>
    <div class="core-hud__row">Hover griglia: <strong id="hud-hover">—</strong></div>
    <div class="core-hud__row">Ultimo click: <strong id="hud-click">Nessuno</strong></div>
    <div class="core-hud__hint">Orbita: Drag Sx · Pan: Drag Dx · Zoom: Rotella · Reset Vista: [C]</div>
  `;
  app.appendChild(hud);

  const hoverLabel = hud.querySelector<HTMLElement>('#hud-hover');
  const clickLabel = hud.querySelector<HTMLElement>('#hud-click');

  const sceneManager = new SceneManager({ container: app });
  const { group: arenaGroup, testPlane } = createTestArena();
  sceneManager.scene.add(arenaGroup);

  // Marker hover e marker click sul piano di test
  const hoverMarker = new THREE.Mesh(
    new THREE.PlaneGeometry(0.92, 0.92).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      color: 0x00f0ff,
      transparent: true,
      opacity: 0.3,
      side: THREE.DoubleSide,
    }),
  );
  hoverMarker.visible = false;
  sceneManager.scene.add(hoverMarker);

  const clickRing = new THREE.Mesh(
    new THREE.RingGeometry(0.22, 0.42, 24).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      color: 0xff1744,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    }),
  );
  clickRing.visible = false;
  sceneManager.scene.add(clickRing);

  let clickPulse = 0;

  const raycaster = new RaycasterManager({
    camera: sceneManager.camera,
    domElement: sceneManager.renderer.domElement,
  });
  raycaster.setTargets([testPlane]);

  const unsubHover = raycaster.onHover((hit) => {
    if (!hit) {
      hoverMarker.visible = false;
      if (hoverLabel) hoverLabel.textContent = '—';
      return;
    }

    const coord = worldToGridCoord(hit.point);
    if (!coord) {
      hoverMarker.visible = false;
      if (hoverLabel) hoverLabel.textContent = '—';
      return;
    }

    hoverMarker.position.copy(gridCoordToWorldCenter(coord));
    hoverMarker.visible = true;
    if (hoverLabel) {
      hoverLabel.textContent = `(${coord.x}, ${coord.z})`;
    }
  });

  const unsubClick = raycaster.onClick((hit) => {
    const coord = worldToGridCoord(hit.point);
    if (!coord) return;

    const center = gridCoordToWorldCenter(coord);
    center.y = 0.04;
    clickRing.position.copy(center);
    clickRing.scale.setScalar(1);
    clickRing.visible = true;
    clickPulse = 1;

    if (clickLabel) {
      clickLabel.textContent = `Cella (${coord.x}, ${coord.z})`;
    }
  });

  const unsubUpdate = sceneManager.onUpdate((dt) => {
    if (clickPulse > 0) {
      clickPulse = Math.max(0, clickPulse - dt * 1.8);
      const scale = 1 + (1 - clickPulse) * 0.45;
      clickRing.scale.setScalar(scale);
      (clickRing.material as THREE.MeshBasicMaterial).opacity = 0.25 + clickPulse * 0.65;
    }
  });

  sceneManager.start();

  return () => {
    unsubHover();
    unsubClick();
    unsubUpdate();
    raycaster.dispose();
    sceneManager.dispose();
    hud.remove();
  };
}

const cleanup = bootstrap();

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    cleanup();
  });
}
