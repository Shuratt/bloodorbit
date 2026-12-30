import * as THREE from 'three';

/**
 * Set di micro-texture PBR procedurali cachate in memoria.
 * Nessun file immagine esterno: tutte le mappe sono generate via Offscreen/HTML Canvas,
 * rese tileable e condivise fra tutti gli atleti, le tessere dell'arena e lo stadio.
 */
export interface ProceduralTexturePack {
  armorBump: THREE.CanvasTexture;
  armorRoughness: THREE.CanvasTexture;
  carbonBump: THREE.CanvasTexture;
  carbonRoughness: THREE.CanvasTexture;
  carbonMap: THREE.CanvasTexture;
  brushedBump: THREE.CanvasTexture;
  brushedRoughness: THREE.CanvasTexture;
  arcaneEmissive: THREE.CanvasTexture;
  arcaneBump: THREE.CanvasTexture;
  arenaDeckBump: THREE.CanvasTexture;
  arenaDeckRoughness: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  runeRingAlpha: THREE.CanvasTexture;
  beamGradient: THREE.CanvasTexture;
  studioBackdrop: THREE.CanvasTexture;
  particleGlow: THREE.CanvasTexture;
}

let cachedPack: ProceduralTexturePack | null = null;

/** Generatore pseudocasuale deterministico per texture riproducibili tra reload. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Impossibile creare contesto Canvas 2D per texture procedurali');
  }
  return [canvas, ctx];
}

function configureTexture(
  canvas: HTMLCanvasElement,
  options: {
    repeatX?: number;
    repeatY?: number;
    srgb?: boolean;
    clamp?: boolean;
  } = {},
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  if (options.clamp) {
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
  } else {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }
  tex.repeat.set(options.repeatX ?? 1, options.repeatY ?? 1);
  tex.anisotropy = 4;
  tex.colorSpace = options.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 1. Armor Plate Map (bump + roughness):
 * pannellatura sci-fi con fughe incassate, spigoli smussati, rivetti agli angoli
 * e micro-graffi metallici direzionali.
 */
function generateArmorMaps(): {
  bump: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const size = 256;
  const rand = mulberry32(104729);
  const [bCanvas, bCtx] = makeCanvas(size);
  const [rCanvas, rCtx] = makeCanvas(size);

  // Base piana (bump medio-alto, roughness moderata)
  bCtx.fillStyle = '#a8a8a8';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#484848';
  rCtx.fillRect(0, 0, size, size);

  // Micro-variazioni metalliche di superficie (finitura spazzolata leggera)
  for (let i = 0; i < 420; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 18 + rand() * 58;
    const alpha = 0.03 + rand() * 0.05;
    bCtx.fillStyle = rand() > 0.5 ? `rgba(220,220,220,${alpha})` : `rgba(85,85,85,${alpha})`;
    bCtx.fillRect(x, y, w, 1);
    rCtx.fillStyle = rand() > 0.5 ? `rgba(115,115,115,${alpha})` : `rgba(45,45,45,${alpha})`;
    rCtx.fillRect(x, y, w, 1);
  }

  // Pannelli modulari tileable (griglia asimmetrica sci-fi)
  const panels: Array<[number, number, number, number]> = [
    [0, 0, 128, 128],
    [128, 0, 128, 64],
    [128, 64, 128, 64],
    [0, 128, 96, 128],
    [96, 128, 160, 128],
  ];

  for (const [px, py, pw, ph] of panels) {
    // Leggera differenza di tono tra pannelli adiacenti
    const shade = 152 + Math.floor(rand() * 28);
    bCtx.fillStyle = `rgb(${shade},${shade},${shade})`;
    bCtx.fillRect(px + 3, py + 3, pw - 6, ph - 6);

    const rShade = 58 + Math.floor(rand() * 34);
    rCtx.fillStyle = `rgb(${rShade},${rShade},${rShade})`;
    rCtx.fillRect(px + 3, py + 3, pw - 6, ph - 6);

    // Highlight smusso superiore/sinistro
    bCtx.strokeStyle = 'rgba(235,235,235,0.65)';
    bCtx.lineWidth = 2;
    bCtx.beginPath();
    bCtx.moveTo(px + 4, py + ph - 5);
    bCtx.lineTo(px + 4, py + 4);
    bCtx.lineTo(px + pw - 5, py + 4);
    bCtx.stroke();

    // Fuga incassata esterna (scura su bump, più ruvida su roughness)
    bCtx.strokeStyle = '#242424';
    bCtx.lineWidth = 3;
    bCtx.strokeRect(px + 1.5, py + 1.5, pw - 3, ph - 3);
    rCtx.strokeStyle = '#d0d0d0';
    rCtx.lineWidth = 3;
    rCtx.strokeRect(px + 1.5, py + 1.5, pw - 3, ph - 3);

    // Rivetti incassati agli angoli del pannello
    const inset = 11;
    const rivets: Array<[number, number]> = [
      [px + inset, py + inset],
      [px + pw - inset, py + inset],
      [px + inset, py + ph - inset],
      [px + pw - inset, py + ph - inset],
    ];
    for (const [rx, ry] of rivets) {
      bCtx.fillStyle = '#363636';
      bCtx.beginPath();
      bCtx.arc(rx, ry, 3.2, 0, Math.PI * 2);
      bCtx.fill();
      bCtx.fillStyle = '#d4d4d4';
      bCtx.beginPath();
      bCtx.arc(rx - 0.6, ry - 0.6, 1.5, 0, Math.PI * 2);
      bCtx.fill();

      rCtx.fillStyle = '#b4b4b4';
      rCtx.beginPath();
      rCtx.arc(rx, ry, 3.2, 0, Math.PI * 2);
      rCtx.fill();
    }
  }

  // Linea diagonale tecnica su due pannelli
  bCtx.strokeStyle = '#3c3c3c';
  bCtx.lineWidth = 2;
  bCtx.beginPath();
  bCtx.moveTo(22, 108);
  bCtx.lineTo(106, 24);
  bCtx.moveTo(118, 226);
  bCtx.lineTo(234, 152);
  bCtx.stroke();

  rCtx.strokeStyle = '#c2c2c2';
  rCtx.lineWidth = 2;
  rCtx.beginPath();
  rCtx.moveTo(22, 108);
  rCtx.lineTo(106, 24);
  rCtx.moveTo(118, 226);
  rCtx.lineTo(234, 152);
  rCtx.stroke();

  // Micro-graffi sottili sugli spigoli
  for (let i = 0; i < 65; i++) {
    const x1 = rand() * size;
    const y1 = rand() * size;
    const angle = (rand() - 0.5) * 0.9;
    const len = 8 + rand() * 24;
    const x2 = x1 + Math.cos(angle) * len;
    const y2 = y1 + Math.sin(angle) * len;
    bCtx.strokeStyle = `rgba(55,55,55,${0.25 + rand() * 0.35})`;
    bCtx.lineWidth = 0.8 + rand() * 0.7;
    bCtx.beginPath();
    bCtx.moveTo(x1, y1);
    bCtx.lineTo(x2, y2);
    bCtx.stroke();

    // I graffi espongono metallo leggermente più lucido o opaco
    rCtx.strokeStyle = `rgba(32,32,32,${0.3 + rand() * 0.3})`;
    rCtx.lineWidth = 0.9;
    rCtx.beginPath();
    rCtx.moveTo(x1, y1);
    rCtx.lineTo(x2, y2);
    rCtx.stroke();
  }

  return {
    bump: configureTexture(bCanvas, { repeatX: 1.5, repeatY: 1.5 }),
    roughness: configureTexture(rCanvas, { repeatX: 1.5, repeatY: 1.5 }),
  };
}

/**
 * 2. Carbon / Cyber-Weave Map:
 * trama esagonale opaca ad alta rugosità per tute, articolazioni e mantelli sintetici.
 */
function generateCarbonWeaveMaps(): {
  bump: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
  map: THREE.CanvasTexture;
} {
  const size = 256;
  const [bCanvas, bCtx] = makeCanvas(size);
  const [rCanvas, rCtx] = makeCanvas(size);
  const [cCanvas, cCtx] = makeCanvas(size);

  bCtx.fillStyle = '#404040';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#d4d4d4'; // Alta rugosità base (~0.83)
  rCtx.fillRect(0, 0, size, size);
  cCtx.fillStyle = '#8b95a8'; // Moltiplicato col colore base del materiale
  cCtx.fillRect(0, 0, size, size);

  const hexR = 16;
  const hexH = Math.sqrt(3) * hexR;
  const colStep = hexR * 1.5;

  const drawHex = (
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number,
  ): void => {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i;
      const vx = cx + Math.cos(a) * r;
      const vy = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(vx, vy);
      else ctx.lineTo(vx, vy);
    }
    ctx.closePath();
  };

  for (let col = -1; col <= Math.ceil(size / colStep) + 1; col++) {
    for (let row = -1; row <= Math.ceil(size / hexH) + 1; row++) {
      const cx = col * colStep;
      const cy = row * hexH + (col % 2 === 0 ? 0 : hexH / 2);

      // Rilievo centrale esagonale
      drawHex(bCtx, cx, cy, hexR - 1.8);
      const grad = bCtx.createLinearGradient(cx - hexR, cy - hexR, cx + hexR, cy + hexR);
      grad.addColorStop(0, '#c8c8c8');
      grad.addColorStop(0.5, '#8c8c8c');
      grad.addColorStop(1, '#585858');
      bCtx.fillStyle = grad;
      bCtx.fill();

      // Trama esterna scura opaca su roughness
      drawHex(rCtx, cx, cy, hexR - 1.8);
      rCtx.fillStyle = (col + row) % 2 === 0 ? '#a8a8a8' : '#b8b8b8';
      rCtx.fill();
      drawHex(rCtx, cx, cy, hexR - 0.8);
      rCtx.strokeStyle = '#ececec';
      rCtx.lineWidth = 2.0;
      rCtx.stroke();

      // Contrasto cromatico sottile nella fibra
      drawHex(cCtx, cx, cy, hexR - 1.8);
      cCtx.fillStyle = (col + row) % 2 === 0 ? '#d8e0ee' : '#b6c2d6';
      cCtx.fill();
      drawHex(cCtx, cx, cy, hexR - 0.8);
      cCtx.strokeStyle = '#626c80';
      cCtx.lineWidth = 1.6;
      cCtx.stroke();
    }
  }

  return {
    bump: configureTexture(bCanvas, { repeatX: 2.5, repeatY: 2.5 }),
    roughness: configureTexture(rCanvas, { repeatX: 2.5, repeatY: 2.5 }),
    map: configureTexture(cCanvas, { repeatX: 2.5, repeatY: 2.5, srgb: true }),
  };
}

/**
 * 3. Brushed Metal Map (bump + roughness) per superfici cromate e tralicci.
 */
function generateBrushedMetalMaps(): {
  bump: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const size = 256;
  const rand = mulberry32(314159);
  const [bCanvas, bCtx] = makeCanvas(size);
  const [rCanvas, rCtx] = makeCanvas(size);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#383838';
  rCtx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y++) {
    const shade = 108 + Math.floor(rand() * 44);
    bCtx.fillStyle = `rgb(${shade},${shade},${shade})`;
    bCtx.fillRect(0, y, size, 1);

    const rVal = 40 + Math.floor(rand() * 42);
    rCtx.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
    rCtx.fillRect(0, y, size, 1);
  }

  // Fasce sottili più marcate tileable
  for (let i = 0; i < 110; i++) {
    const y = rand() * size;
    const x = rand() * size;
    const len = 60 + rand() * 140;
    const lum = rand() > 0.5 ? 200 : 50;
    bCtx.fillStyle = `rgba(${lum},${lum},${lum},0.18)`;
    bCtx.fillRect(x, y, len, 1);
    if (x + len > size) bCtx.fillRect(0, y, x + len - size, 1);
  }

  return {
    bump: configureTexture(bCanvas, { repeatX: 2, repeatY: 2 }),
    roughness: configureTexture(rCanvas, { repeatX: 2, repeatY: 2 }),
  };
}

/**
 * 4. Arcane Circuit Map (emissiveMap + bumpMap):
 * filigrane runiche luminose per armi, nuclei energetici, pilastri e zone speciali.
 */
function generateArcaneCircuitMaps(): {
  emissive: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
} {
  const size = 256;
  const rand = mulberry32(882377);
  const [eCanvas, eCtx] = makeCanvas(size);
  const [bCanvas, bCtx] = makeCanvas(size);

  // Sfondo leggermente illuminato per preservare la leggibilità dei blocchi emissivi
  eCtx.fillStyle = '#404040';
  eCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#707070';
  bCtx.fillRect(0, 0, size, size);

  const drawCircuitLine = (pts: ReadonlyArray<readonly [number, number]>, width: number) => {
    // Alone morbido
    eCtx.strokeStyle = 'rgba(205,205,205,0.55)';
    eCtx.lineWidth = width * 2.2;
    eCtx.lineCap = 'round';
    eCtx.lineJoin = 'round';
    eCtx.beginPath();
    pts.forEach(([x, y], i) => (i === 0 ? eCtx.moveTo(x, y) : eCtx.lineTo(x, y)));
    eCtx.stroke();

    // Nucleo luminoso
    eCtx.strokeStyle = '#ffffff';
    eCtx.lineWidth = width;
    eCtx.stroke();

    // Incisione sul bump
    bCtx.strokeStyle = '#202020';
    bCtx.lineWidth = width + 2;
    bCtx.lineCap = 'round';
    bCtx.lineJoin = 'round';
    bCtx.beginPath();
    pts.forEach(([x, y], i) => (i === 0 ? bCtx.moveTo(x, y) : bCtx.lineTo(x, y)));
    bCtx.stroke();
  };

  // Tracciati runici orto-diagonali simmetrici
  const paths: Array<Array<[number, number]>> = [
    [[0, 64], [48, 64], [80, 32], [176, 32], [208, 64], [256, 64]],
    [[0, 192], [48, 192], [80, 224], [176, 224], [208, 192], [256, 192]],
    [[64, 0], [64, 48], [96, 80], [96, 176], [64, 208], [64, 256]],
    [[192, 0], [192, 48], [160, 80], [160, 176], [192, 208], [192, 256]],
    [[16, 128], [84, 128]],
    [[172, 128], [240, 128]],
    [[128, 16], [128, 84]],
    [[128, 172], [128, 240]],
  ];

  for (const p of paths) {
    drawCircuitLine(p, 3.2);
  }

  // Glifo centrale romboidale/esagonale
  eCtx.save();
  eCtx.translate(128, 128);
  bCtx.save();
  bCtx.translate(128, 128);

  const glyphRadius = 38;
  for (const ctx of [eCtx, bCtx]) {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i - Math.PI / 6;
      const vx = Math.cos(a) * glyphRadius;
      const vy = Math.sin(a) * glyphRadius;
      if (i === 0) ctx.moveTo(vx, vy);
      else ctx.lineTo(vx, vy);
    }
    ctx.closePath();
  }
  eCtx.strokeStyle = '#ffffff';
  eCtx.lineWidth = 4;
  eCtx.stroke();
  bCtx.strokeStyle = '#1d1d1d';
  bCtx.lineWidth = 6;
  bCtx.stroke();

  // Nucleo runico interno
  eCtx.fillStyle = '#ffffff';
  eCtx.beginPath();
  eCtx.moveTo(0, -18);
  eCtx.lineTo(14, 0);
  eCtx.lineTo(0, 18);
  eCtx.lineTo(-14, 0);
  eCtx.closePath();
  eCtx.fill();

  eCtx.restore();
  bCtx.restore();

  // Nodi circolari agli snodi
  const nodes: Array<[number, number]> = [
    [48, 64], [208, 64], [48, 192], [208, 192],
    [96, 80], [160, 80], [96, 176], [160, 176],
    [84, 128], [172, 128], [128, 84], [128, 172],
  ];
  for (const [nx, ny] of nodes) {
    eCtx.fillStyle = '#ffffff';
    eCtx.beginPath();
    eCtx.arc(nx, ny, 5.2, 0, Math.PI * 2);
    eCtx.fill();
    bCtx.fillStyle = '#262626';
    bCtx.beginPath();
    bCtx.arc(nx, ny, 5.5, 0, Math.PI * 2);
    bCtx.fill();
  }

  // Piccoli tratti decorativi casuali simmetrici
  for (let i = 0; i < 18; i++) {
    const x = 18 + Math.floor(rand() * 220);
    const y = 18 + Math.floor(rand() * 220);
    eCtx.fillStyle = 'rgba(255,255,255,0.85)';
    eCtx.fillRect(x, y, 6, 2);
  }

  return {
    emissive: configureTexture(eCanvas, { srgb: true }),
    bump: configureTexture(bCanvas),
  };
}

/**
 * 5. Arena Deck Plate Map (bump + roughness) per superfici tile 16x10 e deck stadio.
 */
function generateArenaDeckMaps(): {
  bump: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const size = 256;
  const rand = mulberry32(424242);
  const [bCanvas, bCtx] = makeCanvas(size);
  const [rCanvas, rCtx] = makeCanvas(size);

  bCtx.fillStyle = '#9c9c9c';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#787878';
  rCtx.fillRect(0, 0, size, size);

  // Grana tattica antisdrucciolo molto fine
  for (let i = 0; i < 1600; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const v = 135 + Math.floor(rand() * 36);
    bCtx.fillStyle = `rgb(${v},${v},${v})`;
    bCtx.fillRect(x, y, 2, 2);
    const rv = 95 + Math.floor(rand() * 48);
    rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
    rCtx.fillRect(x, y, 2, 2);
  }

  // Cornice esterna smussata della singola tessera
  bCtx.strokeStyle = '#383838';
  bCtx.lineWidth = 10;
  bCtx.strokeRect(5, 5, size - 10, size - 10);

  bCtx.strokeStyle = '#cfcfcf';
  bCtx.lineWidth = 3;
  bCtx.strokeRect(16, 16, size - 32, size - 32);

  rCtx.strokeStyle = '#bcbcbc';
  rCtx.lineWidth = 10;
  rCtx.strokeRect(5, 5, size - 10, size - 10);

  // Piastra ottagonale interna
  bCtx.strokeStyle = '#555555';
  bCtx.lineWidth = 3;
  bCtx.beginPath();
  bCtx.moveTo(54, 34);
  bCtx.lineTo(202, 34);
  bCtx.lineTo(222, 54);
  bCtx.lineTo(222, 202);
  bCtx.lineTo(202, 222);
  bCtx.lineTo(54, 222);
  bCtx.lineTo(34, 202);
  bCtx.lineTo(34, 54);
  bCtx.closePath();
  bCtx.stroke();

  // Bulloni angolari
  for (const [bx, by] of [
    [28, 28],
    [228, 28],
    [28, 228],
    [228, 228],
  ] as const) {
    bCtx.fillStyle = '#3c3c3c';
    bCtx.beginPath();
    bCtx.arc(bx, by, 5, 0, Math.PI * 2);
    bCtx.fill();
    rCtx.fillStyle = '#484848';
    rCtx.beginPath();
    rCtx.arc(bx, by, 5, 0, Math.PI * 2);
    rCtx.fill();
  }

  return {
    bump: configureTexture(bCanvas, { repeatX: 1, repeatY: 1, clamp: true }),
    roughness: configureTexture(rCanvas, { repeatX: 1, repeatY: 1, clamp: true }),
  };
}

/**
 * 6. Ombra di contatto radiale morbida da posizionare sotto ogni atleta.
 */
function generateContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const [canvas, ctx] = makeCanvas(size);
  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 4, half, half, half);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.78)');
  grad.addColorStop(0.38, 'rgba(0, 0, 0, 0.48)');
  grad.addColorStop(0.72, 'rgba(0, 0, 0, 0.16)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return configureTexture(canvas, { clamp: true, srgb: true });
}

/**
 * 7. Anello runico olografico per il piedistallo dello studio Draft & basi speciali.
 */
function generateRuneRingTexture(): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size);
  const c = size / 2;

  // Sfondo nero opaco esplicito: Three.js legge il canale verde per alphaMap
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(c, c, 108, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 1.6;
  ctx.setLineDash([12, 8]);
  ctx.beginPath();
  ctx.arc(c, c, 94, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // 24 tacche e micro-glifi runici radiali
  for (let i = 0; i < 24; i++) {
    const angle = (i / 24) * Math.PI * 2;
    ctx.save();
    ctx.translate(c, c);
    ctx.rotate(angle);
    ctx.fillStyle = i % 3 === 0 ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.58)';
    if (i % 6 === 0) {
      ctx.fillRect(-3.5, -118, 7, 16);
    } else if (i % 2 === 0) {
      ctx.beginPath();
      ctx.moveTo(0, -104);
      ctx.lineTo(4, -99);
      ctx.lineTo(0, -94);
      ctx.lineTo(-4, -99);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.fillRect(-1.2, -113, 2.4, 8);
    }
    ctx.restore();
  }

  return configureTexture(canvas, { clamp: true, srgb: true });
}

/**
 * 8. Gradiente verticale per i fasci volumetrici dei 4 riflettori d'angolo.
 */
function generateBeamGradientTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(128);
  // Base nera opaca per alphaMap deterministica (V=1 apice, V=0 fondo)
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, 128, 128);
  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0.0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.18, 'rgba(255,255,255,0.48)');
  grad.addColorStop(0.55, 'rgba(255,255,255,0.16)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  return configureTexture(canvas, { clamp: true, srgb: true });
}

/**
 * 9. Backdrop ciclorama scuro da studio fotografico per AthleteTurntablePreview.
 */
function generateStudioBackdropTexture(): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size);

  const bg = ctx.createLinearGradient(0, 0, 0, size);
  bg.addColorStop(0, '#070b14');
  bg.addColorStop(0.52, '#0d172a');
  bg.addColorStop(0.84, '#13223b');
  bg.addColorStop(1, '#09111f');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  const radial = ctx.createRadialGradient(size * 0.5, size * 0.46, 8, size * 0.5, size * 0.46, size * 0.54);
  radial.addColorStop(0, 'rgba(42, 92, 148, 0.34)');
  radial.addColorStop(0.45, 'rgba(18, 42, 76, 0.16)');
  radial.addColorStop(1, 'rgba(5, 9, 18, 0.0)');
  ctx.fillStyle = radial;
  ctx.fillRect(0, 0, size, size);

  return configureTexture(canvas, { clamp: true, srgb: true });
}

/**
 * 10. Glow circolare morbido per particelle atmosferiche/bokeh (niente quadrati pixelati).
 */
function generateParticleGlowTexture(): THREE.CanvasTexture {
  const size = 64;
  const [canvas, ctx] = makeCanvas(size);
  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  grad.addColorStop(0.26, 'rgba(255,255,255,0.72)');
  grad.addColorStop(0.6, 'rgba(255,255,255,0.18)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return configureTexture(canvas, { clamp: true, srgb: true });
}

/**
 * Restituisce il pack globale cachato di micro-texture PBR procedurali.
 */
export function getProceduralTextures(): ProceduralTexturePack {
  if (cachedPack) return cachedPack;

  const armor = generateArmorMaps();
  const carbon = generateCarbonWeaveMaps();
  const brushed = generateBrushedMetalMaps();
  const arcane = generateArcaneCircuitMaps();
  const deck = generateArenaDeckMaps();

  cachedPack = {
    armorBump: armor.bump,
    armorRoughness: armor.roughness,
    carbonBump: carbon.bump,
    carbonRoughness: carbon.roughness,
    carbonMap: carbon.map,
    brushedBump: brushed.bump,
    brushedRoughness: brushed.roughness,
    arcaneEmissive: arcane.emissive,
    arcaneBump: arcane.bump,
    arenaDeckBump: deck.bump,
    arenaDeckRoughness: deck.roughness,
    contactShadow: generateContactShadowTexture(),
    runeRingAlpha: generateRuneRingTexture(),
    beamGradient: generateBeamGradientTexture(),
    studioBackdrop: generateStudioBackdropTexture(),
    particleGlow: generateParticleGlowTexture(),
  };

  return cachedPack;
}

/** Libera tutte le texture globali cachate (es. hot-reload / shutdown). */
export function disposeProceduralTextures(): void {
  if (!cachedPack) return;
  for (const tex of Object.values(cachedPack)) {
    tex.dispose();
  }
  cachedPack = null;
}
