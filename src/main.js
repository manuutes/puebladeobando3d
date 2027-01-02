import * as THREE from 'three';
import './style.css';

function showError(err) {
  const box = document.createElement('div');
  box.style.cssText =
    'position:fixed;inset:60px 16px auto;z-index:99;background:#3b1111;color:#ffd6d6;padding:14px;border-radius:10px;font-family:monospace;font-size:13px;white-space:pre-wrap;';
  box.textContent = 'Error en main.js:\n' + (err && err.stack ? err.stack : String(err));
  document.body.appendChild(box);
}

// Escalas separadas: mapa más grande, coche sin encoger
const MAP_SCALE = 2.0;
const CAR_SCALE = 1.0;

// Física real (metros reales, sin multiplicar por MAP_SCALE)
const MAX_SPEED_MPS = 26.5; // ~95 km/h tope real
const MAX_REVERSE_MPS = 8.5; // ~30 km/h marcha atrás
const ACCEL_MPS2 = 11.5;
const BRAKE_MPS2 = 20.0;
const DRAG_PER_SEC = 0.55;

const MAX_RADIUS_METERS = 1100 * MAP_SCALE;
const TERRAIN_SIZE = 3200 * MAP_SCALE;
const TERRAIN_SEGMENTS = 260;

// Referencia de cotas de QGIS escalada para conducción 3D
const ELEVATION_MIN_M = 286.38;
const ELEVATION_MAX_M = 560.4;
const HEIGHT_EXAGGERATION = 0.18 * MAP_SCALE;
const MAX_TERRAIN_HEIGHT = (ELEVATION_MAX_M - ELEVATION_MIN_M) * HEIGHT_EXAGGERATION;

// Ajusta estos desfases en metros si el casco urbano queda corrido respecto al PNG
const HEIGHTMAP_OFFSET_X = 0;
const HEIGHTMAP_OFFSET_Z = 0;

function seededNoise(x, y, seed = 1) {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function createPbrTextureSet({
  size = 256,
  repeatX = 1,
  repeatY = 1,
  baseRgb = [180, 160, 125],
  variation = 28,
  grainScale = 1,
  seed = 1,
  roughnessMin = 0.75,
  roughnessMax = 0.98,
  stripeEvery = 0,
  stripeColor = 'rgba(235, 225, 195, 0.55)',
}) {
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');

  const cImg = cCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const gx = Math.floor(x / grainScale);
      const gy = Math.floor(y / grainScale);
      const coarse = seededNoise(gx, gy, seed);
      const fine = seededNoise(x, y, seed + 19);
      const h = coarse * 0.7 + fine * 0.3;

      const delta = (h - 0.5) * 2 * variation;
      const idx = (y * size + x) * 4;

      cImg.data[idx] = Math.max(0, Math.min(255, baseRgb[0] + delta));
      cImg.data[idx + 1] = Math.max(0, Math.min(255, baseRgb[1] + delta * 0.92));
      cImg.data[idx + 2] = Math.max(0, Math.min(255, baseRgb[2] + delta * 0.85));
      cImg.data[idx + 3] = 255;

      const bumpVal = Math.max(0, Math.min(255, Math.round(h * 255)));
      bImg.data[idx] = bumpVal;
      bImg.data[idx + 1] = bumpVal;
      bImg.data[idx + 2] = bumpVal;
      bImg.data[idx + 3] = 255;

      const roughNorm = roughnessMin + (1 - h) * (roughnessMax - roughnessMin);
      const roughVal = Math.max(0, Math.min(255, Math.round(roughNorm * 255)));
      rImg.data[idx] = roughVal;
      rImg.data[idx + 1] = roughVal;
      rImg.data[idx + 2] = roughVal;
      rImg.data[idx + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  if (stripeEvery > 0) {
    cCtx.fillStyle = stripeColor;
    for (let y = Math.floor(stripeEvery * 0.5); y < size; y += stripeEvery) {
      cCtx.fillRect(size * 0.47, y, size * 0.06, stripeEvery * 0.42);
    }
  }

  const configureTex = (canvas, isColor) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = 4;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };

  return {
    map: configureTex(colorCanvas, true),
    bumpMap: configureTex(bumpCanvas, false),
    roughnessMap: configureTex(roughCanvas, false),
  };
}

function createDeerEmblemTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, 256, 256);

  ctx.fillStyle = 'rgba(20, 24, 22, 0.72)';
  ctx.beginPath();
  ctx.arc(128, 128, 108, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = '#e8dcc2';
  ctx.stroke();

  ctx.strokeStyle = '#f4ead5';
  ctx.fillStyle = '#f4ead5';
  ctx.lineWidth = 8;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.beginPath();
  ctx.moveTo(116, 206);
  ctx.lineTo(124, 140);
  ctx.lineTo(106, 118);
  ctx.lineTo(128, 108);
  ctx.lineTo(148, 118);
  ctx.lineTo(136, 142);
  ctx.lineTo(142, 206);
  ctx.closePath();
  ctx.fill();

  const drawAntler = (dir) => {
    ctx.beginPath();
    ctx.moveTo(128, 112);
    ctx.quadraticCurveTo(128 + dir * 14, 86, 128 + dir * 32, 66);
    ctx.moveTo(128 + dir * 16, 88);
    ctx.lineTo(128 + dir * 4, 72);
    ctx.moveTo(128 + dir * 24, 76);
    ctx.lineTo(128 + dir * 44, 78);
    ctx.moveTo(128 + dir * 30, 68);
    ctx.lineTo(128 + dir * 26, 46);
    ctx.stroke();
  };
  drawAntler(-1);
  drawAntler(1);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildDeerCar(carPaintPbr, wheelMat, wheelGeo) {
  const car = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({
    map: carPaintPbr.map,
    roughnessMap: carPaintPbr.roughnessMap,
    roughness: 1.0,
    metalness: 0.45,
  });
  const trimMat = new THREE.MeshStandardMaterial({ color: '#1e2124', roughness: 0.65, metalness: 0.25 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: '#1b2630',
    roughness: 0.12,
    metalness: 0.85,
  });
  const headLightMat = new THREE.MeshStandardMaterial({
    color: '#fff6d6',
    emissive: '#ffe699',
    emissiveIntensity: 0.85,
    roughness: 0.2,
  });
  const tailLightMat = new THREE.MeshStandardMaterial({
    color: '#7a1212',
    emissive: '#550808',
    emissiveIntensity: 0.35,
    roughness: 0.3,
  });

  const lowerShape = new THREE.Shape();
  lowerShape.moveTo(-2.15, 0.35);
  lowerShape.lineTo(2.15, 0.35);
  lowerShape.lineTo(2.05, 1.05);
  lowerShape.lineTo(1.25, 1.25);
  lowerShape.lineTo(-1.55, 1.22);
  lowerShape.lineTo(-2.15, 0.92);
  lowerShape.closePath();

  const lowerGeo = new THREE.ExtrudeGeometry(lowerShape, {
    depth: 1.96,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.06,
    bevelSegments: 2,
  });
  lowerGeo.rotateY(Math.PI / 2);
  lowerGeo.translate(-0.98, 0, 0);

  const lowerBody = new THREE.Mesh(lowerGeo, bodyMat);
  lowerBody.castShadow = true;
  lowerBody.receiveShadow = true;
  car.add(lowerBody);

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.72, 2.05), bodyMat);
  cabin.position.set(0, 1.56, -0.18);
  cabin.castShadow = true;
  car.add(cabin);

  const sideGlass = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.52, 1.72), glassMat);
  sideGlass.position.set(0, 1.56, -0.18);
  car.add(sideGlass);

  const frontWindshield = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.56, 0.16), glassMat);
  frontWindshield.position.set(0, 1.52, 0.86);
  frontWindshield.rotation.x = 0.52;
  car.add(frontWindshield);

  const rearWindshield = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.52, 0.16), glassMat);
  rearWindshield.position.set(0, 1.53, -1.24);
  rearWindshield.rotation.x = -0.45;
  car.add(rearWindshield);

  const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.34, 0.32), trimMat);
  frontBumper.position.set(0, 0.56, 2.12);
  frontBumper.castShadow = true;
  car.add(frontBumper);

  const rearBumper = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.36, 0.32), trimMat);
  rearBumper.position.set(0, 0.58, -2.14);
  rearBumper.castShadow = true;
  car.add(rearBumper);

  const grille = new THREE.Mesh(new THREE.BoxGeometry(1.22, 0.32, 0.12), trimMat);
  grille.position.set(0, 0.96, 2.14);
  car.add(grille);

  const deerTex = createDeerEmblemTexture();
  const deerMat = new THREE.MeshStandardMaterial({
    map: deerTex,
    transparent: true,
    roughness: 0.35,
    metalness: 0.4,
  });
  const hoodBadge = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.56), deerMat);
  hoodBadge.rotation.x = -Math.PI / 2 + 0.12;
  hoodBadge.position.set(0, 1.29, 1.48);
  car.add(hoodBadge);

  const frontBadge = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.42), deerMat);
  frontBadge.position.set(0, 0.96, 2.21);
  car.add(frontBadge);

  [-0.78, 0.78].forEach((hx) => {
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.2, 0.12), headLightMat);
    lamp.position.set(hx, 0.96, 2.13);
    car.add(lamp);

    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.12), tailLightMat);
    tail.position.set(hx, 0.98, -2.14);
    car.add(tail);
  });

  const wheelPivots = [];
  const wheelPositions = [
    [-1.08, 0.55, 1.32, true],
    [1.08, 0.55, 1.32, true],
    [-1.08, 0.55, -1.32, false],
    [1.08, 0.55, -1.32, false],
  ];

  wheelPositions.forEach(([wx, wy, wz, isFront]) => {
    const pivot = new THREE.Group();
    pivot.position.set(wx, wy, wz);
    const wheel = new THREE.Mesh(wheelGeo, wheelMat);
    wheel.castShadow = true;
    pivot.add(wheel);
    car.add(pivot);
    wheelPivots.push({ pivot, wheel, isFront });
  });

  return { car, wheelPivots, tailLightMat };
}

function roadWidthFromType(highway) {
  let base = 3.0;
  switch (highway) {
    case 'motorway':
    case 'trunk':
    case 'primary':
      base = 9.5;
      break;
    case 'secondary':
    case 'tertiary':
      base = 7.5;
      break;
    case 'unclassified':
    case 'residential':
      base = 5.8;
      break;
    case 'service':
      base = 4.2;
      break;
    default:
      base = 3.0;
      break;
  }
  return base * MAP_SCALE;
}

function projectToMeters(lon, lat, refLon, refLat) {
  const metersPerDegLat = 111320;
  const metersPerDegLon = 111320 * Math.cos((refLat * Math.PI) / 180);
  return [
    (lon - refLon) * metersPerDegLon * MAP_SCALE,
    -(lat - refLat) * metersPerDegLat * MAP_SCALE,
  ];
}

function collectRings(geometry, outRings) {
  if (!geometry) return;
  if (geometry.type === 'Polygon' && Array.isArray(geometry.coordinates)) {
    if (geometry.coordinates[0]) outRings.push(geometry.coordinates[0]);
  } else if (geometry.type === 'MultiPolygon' && Array.isArray(geometry.coordinates)) {
    for (const poly of geometry.coordinates) {
      if (poly && poly[0]) outRings.push(poly[0]);
    }
  }
}

function computeCenter(features) {
  let sumLon = 0;
  let sumLat = 0;
  let count = 0;

  for (const f of features) {
    const g = f && f.geometry;
    if (!g) continue;
    if (g.type === 'LineString') {
      for (const [lon, lat] of g.coordinates) {
        sumLon += lon;
        sumLat += lat;
        count++;
      }
    } else if (g.type === 'Polygon') {
      for (const ring of g.coordinates) {
        for (const [lon, lat] of ring) {
          sumLon += lon;
          sumLat += lat;
          count++;
        }
      }
    } else if (g.type === 'MultiPolygon') {
      for (const poly of g.coordinates) {
        for (const ring of poly) {
          for (const [lon, lat] of ring) {
            sumLon += lon;
            sumLat += lat;
            count++;
          }
        }
      }
    }
  }
  return count ? [sumLon / count, sumLat / count] : [-6.625, 39.21];
}

async function fetchGeoData() {
  const candidates = [
    `${import.meta.env.BASE_URL || '/'}export.geojson`,
    './export.geojson',
    '/export.geojson',
  ];
  const uniqueUrls = [...new Set(candidates)];
  let lastStatus = 'sin respuesta';

  for (const url of uniqueUrls) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) {
        lastStatus = `${url} -> HTTP ${res.status}`;
        continue;
      }
      const data = await res.json();
      if (data && Array.isArray(data.features)) {
        return { data, sourceUrl: url };
      }
      lastStatus = `${url} -> JSON sin features`;
    } catch (err) {
      lastStatus = `${url} -> ${err && err.message ? err.message : String(err)}`;
    }
  }

  throw new Error(`No se pudo cargar export.geojson (${lastStatus})`);
}

async function loadHeightmapSampler() {
  const candidates = [
    `${import.meta.env.BASE_URL || '/'}heightmap.png`,
    './heightmap.png',
    '/heightmap.png',
  ];
  const uniqueUrls = [...new Set(candidates)];

  for (const url of uniqueUrls) {
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        const timer = setTimeout(() => reject(new Error(`Timeout cargando ${url}`)), 3000);
        el.crossOrigin = 'anonymous';
        el.onload = () => {
          clearTimeout(timer);
          resolve(el);
        };
        el.onerror = () => {
          clearTimeout(timer);
          reject(new Error(`No se pudo cargar ${url}`));
        };
        el.src = `${url}?v=${Date.now()}`;
      });

      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      const { data } = ctx.getImageData(0, 0, img.width, img.height);

      return function sampleHeight(worldX, worldZ) {
        const u = (worldX + HEIGHTMAP_OFFSET_X) / TERRAIN_SIZE + 0.5;
        const v = (worldZ + HEIGHTMAP_OFFSET_Z) / TERRAIN_SIZE + 0.5;
        const fx = Math.max(0, Math.min(img.width - 1.001, u * (img.width - 1)));
        const fy = Math.max(0, Math.min(img.height - 1.001, v * (img.height - 1)));

        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const tx = fx - x0;
        const ty = fy - y0;

        const readLum = (x, y) => {
          const idx = (y * img.width + x) * 4;
          return (data[idx] + data[idx + 1] + data[idx + 2]) / (3 * 255);
        };

        const h00 = readLum(x0, y0);
        const h10 = readLum(x0 + 1, y0);
        const h01 = readLum(x0, y0 + 1);
        const h11 = readLum(x0 + 1, y0 + 1);

        const h0 = h00 + (h10 - h00) * tx;
        const h1 = h01 + (h11 - h01) * tx;
        return (h0 + (h1 - h0) * ty) * MAX_TERRAIN_HEIGHT;
      };
    } catch {
      // Prueba la siguiente ruta candidata
    }
  }

  return () => 0;
}

function applyHeightmapToGround(groundMesh, sampleHeight) {
  const pos = groundMesh.geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const localX = pos.getX(i);
    const localY = pos.getY(i);
    const worldX = localX;
    const worldZ = -localY;
    pos.setZ(i, sampleHeight(worldX, worldZ));
  }
  pos.needsUpdate = true;
  groundMesh.geometry.computeVertexNormals();
}

function createRoadSignTexture({ title, subtitle, bg = '#0f4c81', arrow = '→' }) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 8;
  ctx.strokeRect(10, 10, canvas.width - 20, canvas.height - 20);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 46px system-ui, -apple-system, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${arrow} ${title}`, 32, 74);

  if (subtitle) {
    ctx.fillStyle = '#e7f1ff';
    ctx.font = '600 30px system-ui, -apple-system, sans-serif';
    ctx.fillText(subtitle, 36, 138);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createWarningSignTexture(label = 'CURVA') {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, 256, 256);

  ctx.beginPath();
  ctx.moveTo(128, 18);
  ctx.lineTo(238, 226);
  ctx.lineTo(18, 226);
  ctx.closePath();
  ctx.fillStyle = '#f6c927';
  ctx.fill();
  ctx.lineWidth = 14;
  ctx.strokeStyle = '#c81e1e';
  ctx.stroke();

  ctx.fillStyle = '#141414';
  ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(label, 128, 182);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function addDirectionSign(scene, sampleHeight, { x, z, yaw, title, subtitle, bg = '#0f4c81', arrow = '→' }) {
  const groundY = sampleHeight(x, z);
  const group = new THREE.Group();

  const poleMat = new THREE.MeshStandardMaterial({ color: '#7d858c', metalness: 0.75, roughness: 0.35 });
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 4.1, 10), poleMat);
  pole.position.y = 2.05;
  pole.castShadow = true;
  group.add(pole);

  const boardTex = createRoadSignTexture({ title, subtitle, bg, arrow });
  const boardMat = new THREE.MeshStandardMaterial({ map: boardTex, roughness: 0.45, metalness: 0.12 });
  const board = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.28, 0.14), boardMat);
  board.position.set(0, 3.45, 0.12);
  board.castShadow = true;
  group.add(board);

  group.scale.setScalar(MAP_SCALE * 0.85);
  group.position.set(x, groundY - 0.1, z);
  group.rotation.y = yaw;
  scene.add(group);
}

function addWarningSign(scene, sampleHeight, { x, z, yaw, label = 'PENDIENTE' }) {
  const groundY = sampleHeight(x, z);
  const group = new THREE.Group();

  const poleMat = new THREE.MeshStandardMaterial({ color: '#7d858c', metalness: 0.75, roughness: 0.35 });
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 3.2, 10), poleMat);
  pole.position.y = 1.6;
  pole.castShadow = true;
  group.add(pole);

  const tex = createWarningSignTexture(label);
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    roughness: 0.42,
    metalness: 0.1,
    side: THREE.DoubleSide,
  });
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(1.45, 1.45), mat);
  plate.position.set(0, 2.75, 0.11);
  group.add(plate);

  group.scale.setScalar(MAP_SCALE * 0.85);
  group.position.set(x, groundY - 0.1, z);
  group.rotation.y = yaw;
  scene.add(group);
}

function setupTouchControls(keys, touchState) {
  const style = document.createElement('style');
  style.textContent = `
    .touch-controls {
      position: fixed;
      inset: auto 0 22px 0;
      display: none;
      justify-content: space-between;
      align-items: flex-end;
      padding: 0 20px;
      pointer-events: none;
      z-index: 40;
      user-select: none;
      -webkit-user-select: none;
      touch-action: none;
    }
    @media (hover: none) and (pointer: coarse), (max-width: 900px) {
      .touch-controls {
        display: flex;
      }
    }
    .wheel-pad {
      position: relative;
      width: 128px;
      height: 128px;
      border-radius: 50%;
      border: 2px solid rgba(255, 255, 255, 0.35);
      background: rgba(24, 22, 20, 0.58);
      backdrop-filter: blur(6px);
      -webkit-backdrop-filter: blur(6px);
      pointer-events: auto;
      touch-action: none;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .wheel-rim {
      width: 94px;
      height: 94px;
      border-radius: 50%;
      border: 9px solid rgba(235, 228, 216, 0.82);
      position: relative;
      transition: transform 0.08s ease-out;
      box-shadow: inset 0 0 0 2px rgba(20, 18, 16, 0.45);
    }
    .wheel-spoke-h {
      position: absolute;
      top: 50%;
      left: 0;
      right: 0;
      height: 8px;
      margin-top: -4px;
      background: rgba(235, 228, 216, 0.82);
    }
    .wheel-spoke-v {
      position: absolute;
      left: 50%;
      top: 50%;
      width: 18px;
      height: 44px;
      margin-left: -9px;
      border-radius: 6px;
      background: rgba(235, 228, 216, 0.82);
    }
    .touch-group.pedals {
      display: flex;
      flex-direction: column-reverse;
      gap: 12px;
      pointer-events: auto;
    }
    .touch-btn {
      width: 68px;
      height: 68px;
      border-radius: 18px;
      border: 2px solid rgba(255, 255, 255, 0.42);
      background: rgba(34, 31, 28, 0.68);
      color: #f6efe4;
      font-size: 22px;
      font-weight: bold;
      display: flex;
      align-items: center;
      justify-content: center;
      backdrop-filter: blur(6px);
      -webkit-backdrop-filter: blur(6px);
      touch-action: none;
      -webkit-tap-highlight-color: transparent;
    }
    .touch-btn.active {
      background: rgba(236, 184, 112, 0.9);
      color: #1c1610;
      border-color: #fff;
      transform: scale(0.95);
    }
    .touch-btn.gas {
      height: 76px;
      background: rgba(68, 63, 56, 0.78);
    }
    .touch-btn.brake {
      height: 58px;
      background: rgba(52, 48, 44, 0.78);
    }
  `;
  document.head.appendChild(style);

  const container = document.createElement('div');
  container.className = 'touch-controls';
  container.innerHTML = `
    <div class="wheel-pad" id="steer-wheel" aria-label="Volante">
      <div class="wheel-rim" id="steer-wheel-rim">
        <div class="wheel-spoke-h"></div>
        <div class="wheel-spoke-v"></div>
      </div>
    </div>
    <div class="touch-group pedals">
      <button class="touch-btn brake" data-key="arrowdown" aria-label="Frenar">▼</button>
      <button class="touch-btn gas" data-key="arrowup" aria-label="Acelerar">▲</button>
    </div>
  `;
  document.body.appendChild(container);

  const wheel = document.getElementById('steer-wheel');
  const wheelRim = document.getElementById('steer-wheel-rim');
  let activePointerId = null;

  const updateWheelFromClientX = (clientX) => {
    const rect = wheel.getBoundingClientRect();
    const centerX = rect.left + rect.width * 0.5;
    const maxRadius = rect.width * 0.42;
    const norm = THREE.MathUtils.clamp((clientX - centerX) / maxRadius, -1, 1);
    touchState.steer = -norm;
    wheelRim.style.transition = 'none';
    wheelRim.style.transform = `rotate(${norm * 68}deg)`;
  };

  const resetWheel = () => {
    activePointerId = null;
    touchState.steer = 0;
    wheelRim.style.transition = 'transform 0.14s ease-out';
    wheelRim.style.transform = 'rotate(0deg)';
  };

  wheel.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    activePointerId = e.pointerId;
    wheel.setPointerCapture(e.pointerId);
    updateWheelFromClientX(e.clientX);
  });
  wheel.addEventListener('pointermove', (e) => {
    if (e.pointerId !== activePointerId) return;
    e.preventDefault();
    updateWheelFromClientX(e.clientX);
  });
  wheel.addEventListener('pointerup', (e) => {
    if (e.pointerId === activePointerId) resetWheel();
  });
  wheel.addEventListener('pointercancel', (e) => {
    if (e.pointerId === activePointerId) resetWheel();
  });

  container.querySelectorAll('.touch-btn').forEach((btn) => {
    const key = btn.getAttribute('data-key');

    const press = (e) => {
      e.preventDefault();
      keys[key] = true;
      btn.classList.add('active');
    };
    const release = (e) => {
      e.preventDefault();
      keys[key] = false;
      btn.classList.remove('active');
    };

    btn.addEventListener('pointerdown', press);
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('pointerleave', release);
  });
}

function getOrCreateStreetBadge(missionEl) {
  let badge = document.getElementById('street-name');
  if (!badge) {
    badge = document.createElement('div');
    badge.id = 'street-name';
    badge.style.cssText =
      'position:fixed;top:48px;left:14px;z-index:35;background:rgba(20,18,16,0.72);color:#fff3df;padding:6px 12px;border-radius:8px;font-family:system-ui,-apple-system,sans-serif;font-size:14px;font-weight:600;letter-spacing:0.2px;backdrop-filter:blur(6px);border:1px solid rgba(255,255,255,0.18);pointer-events:none;';
    if (missionEl && missionEl.parentElement) {
      missionEl.insertAdjacentElement('afterend', badge);
    } else {
      document.body.appendChild(badge);
    }
  }
  return badge;
}

function distToSegmentSq(px, pz, ax, az, bx, bz) {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const lenSq = vx * vx + vz * vz;
  let t = lenSq > 0 ? (wx * vx + wz * vz) / lenSq : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * vx;
  const cz = az + t * vz;
  const dx = px - cx;
  const dz = pz - cz;
  return dx * dx + dz * dz;
}

function fallbackRoadLabel(highway) {
  switch (highway) {
    case 'motorway':
    case 'trunk':
      return 'Autovía / Carretera principal';
    case 'primary':
    case 'secondary':
    case 'tertiary':
      return 'Carretera comarcal';
    case 'residential':
    case 'unclassified':
      return 'Calle sin nombre';
    case 'service':
      return 'Vía de servicio';
    case 'track':
      return 'Camino rural';
    default:
      return 'Sendero';
  }
}

function estimateBuildingHeight(props, seedIndex) {
  let h = 4.2 + (seedIndex % 3) * 1.4;
  if (props && props.height) {
    const parsed = parseFloat(String(props.height).replace(',', '.'));
    if (Number.isFinite(parsed) && parsed > 1.5 && parsed < 60) h = parsed;
  } else if (props && props['building:levels']) {
    const levels = parseFloat(String(props['building:levels']).replace(',', '.'));
    if (Number.isFinite(levels) && levels > 0 && levels < 20) h = levels * 3.2;
  }
  return h * MAP_SCALE;
}

async function init() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#87ceeb');
  scene.fog = new THREE.FogExp2('#cfe8f7', 0.0014 / MAP_SCALE);

  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.2, 2200 * MAP_SCALE);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  document.body.appendChild(renderer.domElement);

  const hemi = new THREE.HemisphereLight('#ffffff', '#9c8669', 1.15);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight('#fff5db', 1.8);
  sun.position.set(180 * MAP_SCALE, 220 * MAP_SCALE, -110 * MAP_SCALE);
  sun.castShadow = true;
  scene.add(sun);

  const groundPbr = createPbrTextureSet({
    size: 256,
    repeatX: 48,
    repeatY: 48,
    baseRgb: [198, 174, 128],
    variation: 26,
    grainScale: 2,
    seed: 3,
    roughnessMin: 0.85,
    roughnessMax: 0.99,
  });

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, TERRAIN_SEGMENTS, TERRAIN_SEGMENTS),
    new THREE.MeshStandardMaterial({
      map: groundPbr.map,
      bumpMap: groundPbr.bumpMap,
      bumpScale: 1.4,
      roughnessMap: groundPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.0,
    })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  const sampleHeight = await loadHeightmapSampler();
  applyHeightmapToGround(ground, sampleHeight);

  const carPaintPbr = createPbrTextureSet({
    size: 128,
    repeatX: 1,
    repeatY: 1,
    baseRgb: [46, 122, 64],
    variation: 10,
    grainScale: 1,
    seed: 9,
    roughnessMin: 0.25,
    roughnessMax: 0.45,
  });

  const wheelGeo = new THREE.CylinderGeometry(0.55, 0.55, 0.45, 16);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelPbr = createPbrTextureSet({
    size: 64,
    repeatX: 2,
    repeatY: 1,
    baseRgb: [36, 36, 36],
    variation: 14,
    grainScale: 1,
    seed: 15,
    roughnessMin: 0.82,
    roughnessMax: 0.96,
  });
  const wheelMat = new THREE.MeshStandardMaterial({
    map: wheelPbr.map,
    bumpMap: wheelPbr.bumpMap,
    bumpScale: 0.15,
    roughnessMap: wheelPbr.roughnessMap,
    roughness: 1.0,
    metalness: 0.05,
  });

  const { car: player, wheelPivots, tailLightMat } = buildDeerCar(carPaintPbr, wheelMat, wheelGeo);
  player.scale.setScalar(CAR_SCALE);
  player.position.y = sampleHeight(0, 0);
  scene.add(player);

  const keys = {};
  const touchState = { steer: 0 };
  window.addEventListener('keydown', (e) => (keys[e.key.toLowerCase()] = true));
  window.addEventListener('keyup', (e) => (keys[e.key.toLowerCase()] = false));

  setupTouchControls(keys, touchState);

  let speedMps = 0;
  let lastTimeMs = performance.now();
  const speedEl = document.getElementById('speed');
  const missionEl = document.getElementById('mission');
  const streetBadge = getOrCreateStreetBadge(missionEl);
  streetBadge.textContent = 'Buscando calle...';

  const roadSegments = [];
  const colliders = [];
  const treeColliders = [];
  const sierraGordaCandidates = [];
  const PLAYER_RADIUS = 2.15 * CAR_SCALE;

  let lastStreetText = '';
  let frameCounter = 0;
  let cameraInitialized = false;

  function resolveBuildingCollisions() {
    let totalPushX = 0;
    let totalPushZ = 0;
    let hitNormalX = 0;
    let hitNormalZ = 0;
    let hadCollision = false;

    const px = player.position.x;
    const pz = player.position.z;

    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      const dx = px - c.x;
      const dz = pz - c.z;

      const sumR = c.radius + PLAYER_RADIUS;
      if (dx * dx + dz * dz > sumR * sumR) continue;

      const cos = Math.cos(-c.angle);
      const sin = Math.sin(-c.angle);
      const lx = dx * cos - dz * sin;
      const lz = dx * sin + dz * cos;

      const clampedX = Math.max(-c.halfW, Math.min(c.halfW, lx));
      const clampedZ = Math.max(-c.halfD, Math.min(c.halfD, lz));

      const diffX = lx - clampedX;
      const diffZ = lz - clampedZ;
      const distSq = diffX * diffX + diffZ * diffZ;

      if (distSq < PLAYER_RADIUS * PLAYER_RADIUS) {
        let nxLocal = 0;
        let nzLocal = 0;
        let overlap = 0;

        if (distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          nxLocal = diffX / dist;
          nzLocal = diffZ / dist;
          overlap = PLAYER_RADIUS - dist;
        } else {
          const penX = c.halfW - Math.abs(lx);
          const penZ = c.halfD - Math.abs(lz);
          if (penX < penZ) {
            nxLocal = lx >= 0 ? 1 : -1;
            overlap = penX + PLAYER_RADIUS * 0.4;
          } else {
            nzLocal = lz >= 0 ? 1 : -1;
            overlap = penZ + PLAYER_RADIUS * 0.4;
          }
        }

        const cosW = Math.cos(c.angle);
        const sinW = Math.sin(c.angle);
        const nxWorld = nxLocal * cosW - nzLocal * sinW;
        const nzWorld = nxLocal * sinW + nzLocal * cosW;

        const push = Math.min(overlap + 0.05, PLAYER_RADIUS * 0.85);
        totalPushX += nxWorld * push;
        totalPushZ += nzWorld * push;
        hitNormalX += nxWorld;
        hitNormalZ += nzWorld;
        hadCollision = true;
      }
    }

    for (let i = 0; i < treeColliders.length; i++) {
      const t = treeColliders[i];
      const dx = px - t.x;
      const dz = pz - t.z;
      const minDist = t.radius + PLAYER_RADIUS * 0.65;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist && distSq > 1e-6) {
        const dist = Math.sqrt(distSq);
        const nx = dx / dist;
        const nz = dz / dist;
        const push = Math.min(minDist - dist + 0.05, PLAYER_RADIUS * 0.75);
        totalPushX += nx * push;
        totalPushZ += nz * push;
        hitNormalX += nx;
        hitNormalZ += nz;
        hadCollision = true;
      }
    }

    if (hadCollision) {
      const maxStepPush = PLAYER_RADIUS * 0.95;
      const pushLen = Math.hypot(totalPushX, totalPushZ);
      if (pushLen > maxStepPush) {
        const scale = maxStepPush / pushLen;
        totalPushX *= scale;
        totalPushZ *= scale;
      }

      player.position.x += totalPushX;
      player.position.z += totalPushZ;

      const nLen = Math.hypot(hitNormalX, hitNormalZ) || 1;
      const nx = hitNormalX / nLen;
      const nz = hitNormalZ / nLen;

      const fwdX = Math.sin(player.rotation.y);
      const fwdZ = Math.cos(player.rotation.y);
      const dot = fwdX * nx + fwdZ * nz;

      if (dot < -0.25 && speedMps > 0.5) {
        speedMps = -speedMps * 0.22;
      } else if (dot > 0.25 && speedMps < -0.5) {
        speedMps = -speedMps * 0.22;
      } else {
        speedMps *= 0.72;
      }
    }
  }

  function updateCurrentStreet() {
    if (!roadSegments.length) return;
    const px = player.position.x;
    const pz = player.position.z;

    let bestDistSq = Infinity;
    let bestLabel = '';

    for (let i = 0; i < roadSegments.length; i++) {
      const seg = roadSegments[i];
      const dSq = distToSegmentSq(px, pz, seg.ax, seg.az, seg.bx, seg.bz);
      const maxReach = seg.width * 0.5 + 14 * MAP_SCALE;
      if (dSq <= maxReach * maxReach && dSq < bestDistSq) {
        bestDistSq = dSq;
        bestLabel = seg.label;
      }
    }

    const nextText = bestLabel ? `Calle: ${bestLabel}` : 'Fuera de vía principal';
    if (nextText !== lastStreetText) {
      lastStreetText = nextText;
      streetBadge.textContent = nextText;
    }
  }

  function createMinimap() {
    const SIZE = 164;
    const canvas = document.createElement('canvas');
    canvas.id = 'minimap';
    canvas.width = SIZE;
    canvas.height = SIZE;
    canvas.style.cssText =
      'position:fixed;top:14px;right:14px;z-index:36;width:164px;height:164px;border-radius:14px;background:rgba(20,22,20,0.72);border:2px solid rgba(255,255,255,0.28);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);box-shadow:0 6px 18px rgba(0,0,0,0.35);pointer-events:none;';
    document.body.appendChild(canvas);

    const ctx = canvas.getContext('2d');
    const RADIUS = SIZE * 0.5;
    const RANGE_M = 220 * MAP_SCALE;
    const scale = RADIUS / RANGE_M;

    return function renderMinimap() {
      ctx.clearRect(0, 0, SIZE, SIZE);

      ctx.save();
      ctx.beginPath();
      ctx.arc(RADIUS, RADIUS, RADIUS - 3, 0, Math.PI * 2);
      ctx.clip();

      const px = player.position.x;
      const pz = player.position.z;

      ctx.fillStyle = 'rgba(34, 40, 32, 0.85)';
      ctx.fillRect(0, 0, SIZE, SIZE);

      ctx.strokeStyle = '#c8c4bc';
      ctx.lineCap = 'round';
      for (let i = 0; i < roadSegments.length; i++) {
        const seg = roadSegments[i];
        const ax = RADIUS + (seg.ax - px) * scale;
        const az = RADIUS + (seg.az - pz) * scale;
        const bx = RADIUS + (seg.bx - px) * scale;
        const bz = RADIUS + (seg.bz - pz) * scale;

        if (
          (ax < -12 && bx < -12) ||
          (ax > SIZE + 12 && bx > SIZE + 12) ||
          (az < -12 && bz < -12) ||
          (az > SIZE + 12 && bz > SIZE + 12)
        ) {
          continue;
        }

        ctx.lineWidth = Math.max(1.6, seg.width * scale * 0.9);
        ctx.beginPath();
        ctx.moveTo(ax, az);
        ctx.lineTo(bx, bz);
        ctx.stroke();
      }

      ctx.fillStyle = 'rgba(210, 140, 105, 0.65)';
      for (let i = 0; i < colliders.length; i++) {
        const c = colliders[i];
        const cx = RADIUS + (c.x - px) * scale;
        const cz = RADIUS + (c.z - pz) * scale;
        if (cx < -10 || cx > SIZE + 10 || cz < -10 || cz > SIZE + 10) continue;
        const w = Math.max(2, c.halfW * 2 * scale);
        const d = Math.max(2, c.halfD * 2 * scale);
        ctx.fillRect(cx - w * 0.5, cz - d * 0.5, w, d);
      }

      ctx.save();
      ctx.translate(RADIUS, RADIUS);
      ctx.rotate(-player.rotation.y + Math.PI);
      ctx.fillStyle = '#f6c927';
      ctx.strokeStyle = '#181818';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, -7);
      ctx.lineTo(5.5, 6);
      ctx.lineTo(0, 3);
      ctx.lineTo(-5.5, 6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      ctx.restore();

      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.font = 'bold 11px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('N', RADIUS, 13);
    };
  }

  const renderMinimap = createMinimap();

  function animate(nowMs) {
    requestAnimationFrame(animate);

    const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastTimeMs) / 1000));
    lastTimeMs = nowMs;

    const throttle = keys['w'] || keys['arrowup'];
    const brake = keys['s'] || keys['arrowdown'];

    if (throttle) {
      speedMps += ACCEL_MPS2 * dt;
    } else if (brake) {
      speedMps -= (speedMps > 0.5 ? BRAKE_MPS2 : ACCEL_MPS2 * 0.75) * dt;
    } else {
      const damping = Math.exp(-DRAG_PER_SEC * dt);
      speedMps *= damping;
      if (Math.abs(speedMps) < 0.05) speedMps = 0;
    }

    speedMps = THREE.MathUtils.clamp(speedMps, -MAX_REVERSE_MPS, MAX_SPEED_MPS);

    const isBraking = (brake && speedMps > 0.2) || (throttle && speedMps < -0.2);
    tailLightMat.emissiveIntensity = isBraking ? 2.2 : 0.35;

    const keyTurn = (keys['a'] || keys['arrowleft'] ? 1 : 0) - (keys['d'] || keys['arrowright'] ? 1 : 0);
    const turn = Math.abs(touchState.steer) > 0.04 ? touchState.steer : keyTurn;
    const speedFactor = THREE.MathUtils.clamp(Math.abs(speedMps) / 5.5, 0.25, 1.0);
    if (Math.abs(speedMps) > 0.15) {
      const dir = speedMps >= 0 ? 1 : -1;
      player.rotation.y += turn * 2.15 * speedFactor * dir * dt;
    }

    const steerAngle = turn * 0.42;
    const wheelDelta = (speedMps * dt) / 0.55;
    for (let i = 0; i < wheelPivots.length; i++) {
      const wp = wheelPivots[i];
      if (wp.isFront) {
        wp.pivot.rotation.y = THREE.MathUtils.lerp(wp.pivot.rotation.y, steerAngle, 0.25);
      }
      wp.wheel.rotation.x += wheelDelta;
    }

    player.position.x += Math.sin(player.rotation.y) * speedMps * dt * MAP_SCALE;
    player.position.z += Math.cos(player.rotation.y) * speedMps * dt * MAP_SCALE;

    resolveBuildingCollisions();

    const targetY = sampleHeight(player.position.x, player.position.z);
    player.position.y = THREE.MathUtils.lerp(player.position.y, targetY, 0.28);

    const fwdX = Math.sin(player.rotation.y);
    const fwdZ = Math.cos(player.rotation.y);
    const camOffset = new THREE.Vector3(-fwdX * 13.5 * CAR_SCALE, 6.2 * CAR_SCALE, -fwdZ * 13.5 * CAR_SCALE);
    const desiredCam = player.position.clone().add(camOffset);
    desiredCam.y = Math.max(desiredCam.y, sampleHeight(desiredCam.x, desiredCam.z) + 2.6 * CAR_SCALE);

    if (!cameraInitialized) {
      camera.position.copy(desiredCam);
      cameraInitialized = true;
    } else {
      camera.position.lerp(desiredCam, 0.16);
    }
    camera.lookAt(
      player.position.x + fwdX * 5.5 * CAR_SCALE,
      player.position.y + 1.6 * CAR_SCALE,
      player.position.z + fwdZ * 5.5 * CAR_SCALE
    );

    if (speedEl) {
      const kmh = Math.round(Math.abs(speedMps) * 3.6);
      speedEl.textContent = `${kmh} km/h`;
    }

    frameCounter++;
    if (frameCounter % 6 === 0) {
      updateCurrentStreet();
    }
    if (frameCounter % 2 === 0) {
      renderMinimap();
    }

    renderer.render(scene, camera);
  }
  requestAnimationFrame(animate);

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  let geoData;
  try {
    const loaded = await fetchGeoData();
    geoData = loaded.data;
  } catch (err) {
    if (missionEl) {
      missionEl.textContent = `${err.message} (conduce libremente)`;
    }
    streetBadge.textContent = 'Sin datos de calles';
    return;
  }

  const features = Array.isArray(geoData.features) ? geoData.features : [];
  const [refLon, refLat] = computeCenter(features);

  const asphaltPbr = createPbrTextureSet({
    size: 128,
    repeatX: 1,
    repeatY: 2,
    baseRgb: [64, 62, 59],
    variation: 18,
    grainScale: 1,
    seed: 21,
    roughnessMin: 0.78,
    roughnessMax: 0.96,
    stripeEvery: 32,
  });

  const trackPbr = createPbrTextureSet({
    size: 128,
    repeatX: 1,
    repeatY: 2,
    baseRgb: [145, 126, 98],
    variation: 26,
    grainScale: 2,
    seed: 27,
    roughnessMin: 0.88,
    roughnessMax: 0.99,
  });

  const roadMat = new THREE.MeshStandardMaterial({
    map: asphaltPbr.map,
    bumpMap: asphaltPbr.bumpMap,
    bumpScale: 0.16,
    roughnessMap: asphaltPbr.roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const trackMat = new THREE.MeshStandardMaterial({
    map: trackPbr.map,
    bumpMap: trackPbr.bumpMap,
    bumpScale: 0.25,
    roughnessMap: trackPbr.roughnessMap,
    roughness: 1.0,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const wallPbr = createPbrTextureSet({
    size: 128,
    repeatX: 2,
    repeatY: 1,
    baseRgb: [242, 236, 224],
    variation: 14,
    grainScale: 2,
    seed: 33,
    roughnessMin: 0.82,
    roughnessMax: 0.96,
  });
  const roofPbr = createPbrTextureSet({
    size: 128,
    repeatX: 2,
    repeatY: 2,
    baseRgb: [184, 93, 59],
    variation: 22,
    grainScale: 2,
    seed: 41,
    roughnessMin: 0.72,
    roughnessMax: 0.92,
  });

  const wallMat = new THREE.MeshStandardMaterial({
    map: wallPbr.map,
    bumpMap: wallPbr.bumpMap,
    bumpScale: 0.12,
    roughnessMap: wallPbr.roughnessMap,
    roughness: 1.0,
    metalness: 0.0,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    map: roofPbr.map,
    bumpMap: roofPbr.bumpMap,
    bumpScale: 0.2,
    roughnessMap: roofPbr.roughnessMap,
    roughness: 1.0,
    metalness: 0.02,
  });
  const roofGeo = new THREE.ConeGeometry(1, 1, 4);
  roofGeo.rotateY(Math.PI / 4);

  const placedHouses = [];
  let roadCount = 0;
  let realBuildingCount = 0;
  let fallbackHouseCount = 0;

  // Instancias procedurales para casas
  const MAX_INSTANCED_HOUSES = 900;
  const houseWallGeo = new THREE.BoxGeometry(1, 1, 1);
  const houseRoofGeo = new THREE.ConeGeometry(0.78, 1, 4);
  houseRoofGeo.rotateY(Math.PI / 4);

  const houseWallsInst = new THREE.InstancedMesh(houseWallGeo, wallMat, MAX_INSTANCED_HOUSES);
  const houseRoofsInst = new THREE.InstancedMesh(houseRoofGeo, roofMat, MAX_INSTANCED_HOUSES);
  houseWallsInst.castShadow = true;
  houseWallsInst.receiveShadow = true;
  houseRoofsInst.castShadow = true;
  houseRoofsInst.receiveShadow = true;

  const dummy = new THREE.Object3D();
  let instHouseIdx = 0;

  function registerCollider(x, z, w, d, angle) {
    const pad = 0.35 * CAR_SCALE;
    const halfW = Math.max(0.5, w * 0.5 - pad);
    const halfD = Math.max(0.5, d * 0.5 - pad);
    colliders.push({
      x,
      z,
      halfW,
      halfD,
      angle,
      radius: Math.hypot(halfW, halfD),
    });
  }

  function canPlaceHouse(x, z, minDist) {
    const minSq = minDist * minDist;
    for (let i = 0; i < placedHouses.length; i++) {
      const dx = x - placedHouses[i][0];
      const dz = z - placedHouses[i][1];
      if (dx * dx + dz * dz < minSq) return false;
    }
    return true;
  }

  function addInstancedHouse(x, z, angle, w, h, d) {
    if (instHouseIdx >= MAX_INSTANCED_HOUSES) return;
    const groundY = sampleHeight(x, z);

    dummy.position.set(x, groundY + h * 0.5 - 0.4, z);
    dummy.rotation.set(0, angle, 0);
    dummy.scale.set(w, h, d);
    dummy.updateMatrix();
    houseWallsInst.setMatrixAt(instHouseIdx, dummy.matrix);

    const roofH = (1.6 + seededNoise(x, z, 11) * 0.9) * MAP_SCALE;
    dummy.position.set(x, groundY + h + roofH * 0.5 - 0.45, z);
    dummy.rotation.set(0, angle, 0);
    dummy.scale.set(w * 1.05, roofH, d * 1.05);
    dummy.updateMatrix();
    houseRoofsInst.setMatrixAt(instHouseIdx, dummy.matrix);

    placedHouses.push([x, z]);
    registerCollider(x, z, w, d, angle);
    instHouseIdx++;
    fallbackHouseCount++;
  }

  for (const f of features) {
    const g = f && f.geometry;
    const props = (f && f.properties) || {};
    if (!g || (g.type !== 'Polygon' && g.type !== 'MultiPolygon')) continue;

    const isBuilding = Boolean(props.building || props['building:part']);
    if (!isBuilding) continue;

    const rings = [];
    collectRings(g, rings);

    for (const ring of rings) {
      if (!Array.isArray(ring) || ring.length < 3) continue;

      const coordsMeters = [];
      let sumX = 0;
      let sumZ = 0;
      let insideRadius = false;

      for (const [lon, lat] of ring) {
        const [x, z] = projectToMeters(lon, lat, refLon, refLat);
        coordsMeters.push([x, z]);
        sumX += x;
        sumZ += z;
        if (Math.hypot(x, z) <= MAX_RADIUS_METERS) insideRadius = true;
      }
      if (!insideRadius) continue;

      const cx = sumX / coordsMeters.length;
      const cz = sumZ / coordsMeters.length;
      const groundY = sampleHeight(cx, cz);

      const shape = new THREE.Shape();
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;

      coordsMeters.forEach(([x, z], idx) => {
        const lx = x - cx;
        const ly = -(z - cz);
        if (idx === 0) shape.moveTo(lx, ly);
        else shape.lineTo(lx, ly);
        if (lx < minX) minX = lx;
        if (lx > maxX) maxX = lx;
        if (ly < minZ) minZ = ly;
        if (ly > maxZ) maxZ = ly;
      });

      const spanW = Math.max(2.5 * MAP_SCALE, maxX - minX);
      const spanD = Math.max(2.5 * MAP_SCALE, maxZ - minZ);
      if (spanW > 140 * MAP_SCALE || spanD > 140 * MAP_SCALE) continue;

      const h = estimateBuildingHeight(props, realBuildingCount);
      const extrudeGeo = new THREE.ExtrudeGeometry(shape, {
        depth: h,
        bevelEnabled: false,
      });
      extrudeGeo.rotateX(-Math.PI / 2);

      const buildingGroup = new THREE.Group();
      const wallMesh = new THREE.Mesh(extrudeGeo, wallMat);
      wallMesh.castShadow = true;
      wallMesh.receiveShadow = true;
      buildingGroup.add(wallMesh);

      const roofH = Math.min(2.6 * MAP_SCALE, Math.max(1.1 * MAP_SCALE, Math.min(spanW, spanD) * 0.25));
      const roofMesh = new THREE.Mesh(roofGeo, roofMat);
      roofMesh.scale.set(spanW * 0.62, roofH, spanD * 0.62);
      roofMesh.position.y = h + roofH * 0.42;
      roofMesh.castShadow = true;
      buildingGroup.add(roofMesh);

      buildingGroup.position.set(cx, groundY - 0.6, cz);
      scene.add(buildingGroup);

      placedHouses.push([cx, cz]);
      registerCollider(cx, cz, spanW, spanD, 0);
      realBuildingCount++;

      if (realBuildingCount >= 3200) break;
    }
    if (realBuildingCount >= 3200) break;
  }

  const allowFallbackHouses = realBuildingCount < 120;

  for (const f of features) {
    const g = f && f.geometry;
    const props = (f && f.properties) || {};
    if (!g || g.type !== 'LineString' || !props.highway) continue;

    const pts = [];
    for (const [lon, lat] of g.coordinates) {
      const [x, z] = projectToMeters(lon, lat, refLon, refLat);
      if (Math.hypot(x, z) <= MAX_RADIUS_METERS) {
        pts.push(new THREE.Vector3(x, sampleHeight(x, z) + 0.16 * MAP_SCALE, z));
      }
    }
    if (pts.length < 2) continue;

    const rawName = typeof props.name === 'string' ? props.name.trim() : '';
    const rawRef = typeof props.ref === 'string' ? props.ref.trim() : '';
    const label = rawName || fallbackRoadLabel(props.highway);

    const isRoundabout = props.junction === 'roundabout';
    const width = roadWidthFromType(props.highway) + (isRoundabout ? 1.5 * MAP_SCALE : 0);
    const segHeight = (isRoundabout ? 0.55 : 0.32) * MAP_SCALE;
    const isTrack = props.highway === 'track' || props.highway === 'path' || props.highway === 'footway';
    const isUrban = ['residential', 'unclassified', 'tertiary', 'secondary'].includes(props.highway);
    const mat = isTrack ? trackMat : roadMat;

    const matchesSierraGorda = /sierra\s*gorda/i.test(`${rawName} ${rawRef}`);

    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const totalLen = a.distanceTo(b);
      if (totalLen < 0.2 * MAP_SCALE) continue;

      const steps = Math.max(1, Math.ceil(totalLen / (14 * MAP_SCALE)));
      for (let s = 0; s < steps; s++) {
        const t0 = s / steps;
        const t1 = (s + 1) / steps;
        const p0x = THREE.MathUtils.lerp(a.x, b.x, t0);
        const p0z = THREE.MathUtils.lerp(a.z, b.z, t0);
        const p1x = THREE.MathUtils.lerp(a.x, b.x, t1);
        const p1z = THREE.MathUtils.lerp(a.z, b.z, t1);

        const y0 = sampleHeight(p0x, p0z) + 0.14 * MAP_SCALE;
        const y1 = sampleHeight(p1x, p1z) + 0.14 * MAP_SCALE;
        const segLen = Math.hypot(p1x - p0x, p1z - p0z);

        const seg = new THREE.Mesh(new THREE.BoxGeometry(width, segHeight, segLen + 0.6 * MAP_SCALE), mat);
        seg.position.set((p0x + p1x) / 2, (y0 + y1) / 2, (p0z + p1z) / 2);
        seg.lookAt(p1x, y1, p1z);
        seg.receiveShadow = true;
        scene.add(seg);
        roadCount++;
      }

      roadSegments.push({
        ax: a.x,
        az: a.z,
        bx: b.x,
        bz: b.z,
        width,
        label,
      });

      const midX = (a.x + b.x) / 2;
      const midZ = (a.z + b.z) / 2;
      const distFromCenter = Math.hypot(midX, midZ);
      const yaw = Math.atan2(b.x - a.x, b.z - a.z);

      if (matchesSierraGorda && totalLen > 12 * MAP_SCALE) {
        sierraGordaCandidates.push({ x: midX, z: midZ, yaw, ref: rawRef });
      } else if (!isUrban && distFromCenter > 450 * MAP_SCALE && totalLen > 25 * MAP_SCALE) {
        sierraGordaCandidates.push({ x: midX, z: midZ, yaw, ref: rawRef });
      }

      if (allowFallbackHouses && isUrban && totalLen > 8 * MAP_SCALE && fallbackHouseCount < MAX_INSTANCED_HOUSES) {
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const dirLen = Math.hypot(dx, dz) || 1;
        const nx = -dz / dirLen;
        const nz = dx / dirLen;
        const angle = Math.atan2(dx, dz);

        const isValleGrande = /valle\s*grande/i.test(rawName);
        const offset = width / 2 + (isValleGrande ? 9.0 : 6.5) * MAP_SCALE;

        for (const side of [-1, 1]) {
          const hx = midX + nx * offset * side;
          const hz = midZ + nz * offset * side;
          if (Math.hypot(hx, hz) < 850 * MAP_SCALE && canPlaceHouse(hx, hz, 8.5 * MAP_SCALE)) {
            const w = (6 + ((fallbackHouseCount * 3) % 4)) * MAP_SCALE;
            const d = (7 + ((fallbackHouseCount * 5) % 5)) * MAP_SCALE;
            const h = (4.2 + ((fallbackHouseCount * 2) % 3) * 1.4) * MAP_SCALE;
            addInstancedHouse(hx, hz, angle, w, h, d);
          }
        }
      }
    }
  }

  houseWallsInst.count = instHouseIdx;
  houseRoofsInst.count = instHouseIdx;
  houseWallsInst.instanceMatrix.needsUpdate = true;
  houseRoofsInst.instanceMatrix.needsUpdate = true;
  scene.add(houseWallsInst);
  scene.add(houseRoofsInst);

  // Árboles procedurales instanciados con texturas PBR y colisión
  const barkPbr = createPbrTextureSet({
    size: 128,
    repeatX: 1,
    repeatY: 3,
    baseRgb: [96, 70, 48],
    variation: 24,
    grainScale: 2,
    seed: 53,
    roughnessMin: 0.85,
    roughnessMax: 0.99,
  });
  const foliagePbr = createPbrTextureSet({
    size: 128,
    repeatX: 2,
    repeatY: 2,
    baseRgb: [68, 108, 54],
    variation: 28,
    grainScale: 2,
    seed: 67,
    roughnessMin: 0.72,
    roughnessMax: 0.94,
  });
  const trunkMat = new THREE.MeshStandardMaterial({
    map: barkPbr.map,
    bumpMap: barkPbr.bumpMap,
    bumpScale: 0.25,
    roughnessMap: barkPbr.roughnessMap,
    roughness: 1.0,
  });
  const foliageMat = new THREE.MeshStandardMaterial({
    map: foliagePbr.map,
    bumpMap: foliagePbr.bumpMap,
    bumpScale: 0.35,
    roughnessMap: foliagePbr.roughnessMap,
    roughness: 1.0,
  });
  const trunkGeo = new THREE.CylinderGeometry(0.45 * MAP_SCALE, 0.7 * MAP_SCALE, 4.5 * MAP_SCALE, 8);
  const crownGeo = new THREE.DodecahedronGeometry(3.1 * MAP_SCALE, 1);

  const MAX_TREES = 600;
  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, MAX_TREES);
  const crownInst = new THREE.InstancedMesh(crownGeo, foliageMat, MAX_TREES);
  trunkInst.castShadow = true;
  trunkInst.receiveShadow = true;
  crownInst.castShadow = true;
  crownInst.receiveShadow = true;

  let treeIdx = 0;
  for (let i = 0; i < 1200 && treeIdx < MAX_TREES; i++) {
    const angle = seededNoise(i, 1, 71) * Math.PI * 2;
    const dist = (140 + seededNoise(i, 2, 73) * 900) * MAP_SCALE;
    const tx = Math.cos(angle) * dist;
    const tz = Math.sin(angle) * dist;

    if (!canPlaceHouse(tx, tz, 11 * MAP_SCALE)) continue;

    let nearRoad = false;
    for (let r = 0; r < roadSegments.length; r += 3) {
      const seg = roadSegments[r];
      const dSq = distToSegmentSq(tx, tz, seg.ax, seg.az, seg.bx, seg.bz);
      const clearR = seg.width * 0.5 + 5.5 * MAP_SCALE;
      if (dSq < clearR * clearR) {
        nearRoad = true;
        break;
      }
    }
    if (nearRoad) continue;

    const ty = sampleHeight(tx, tz);
    const scaleVar = 0.8 + seededNoise(i, 3, 79) * 0.7;

    dummy.position.set(tx, ty + 2.25 * MAP_SCALE * scaleVar - 0.3, tz);
    dummy.rotation.set(0, seededNoise(i, 4, 83) * Math.PI * 2, 0);
    dummy.scale.setScalar(scaleVar);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(treeIdx, dummy.matrix);

    dummy.position.set(tx, ty + 5.6 * MAP_SCALE * scaleVar - 0.3, tz);
    dummy.scale.set(scaleVar, scaleVar * (0.9 + seededNoise(i, 5, 89) * 0.25), scaleVar);
    dummy.updateMatrix();
    crownInst.setMatrixAt(treeIdx, dummy.matrix);

    treeColliders.push({ x: tx, z: tz, radius: 1.05 * MAP_SCALE * scaleVar });
    placedHouses.push([tx, tz]);
    treeIdx++;
  }

  trunkInst.count = treeIdx;
  crownInst.count = treeIdx;
  trunkInst.instanceMatrix.needsUpdate = true;
  crownInst.instanceMatrix.needsUpdate = true;
  scene.add(trunkInst);
  scene.add(crownInst);

  // Carteles realistas en la carretera aislada de Sierra Gorda
  const chosenSigns = sierraGordaCandidates.slice(0, 4);
  chosenSigns.forEach((spot, idx) => {
    const side = idx % 2 === 0 ? 1 : -1;
    const perpX = Math.cos(spot.yaw) * 4.5 * MAP_SCALE * side;
    const perpZ = -Math.sin(spot.yaw) * 4.5 * MAP_SCALE * side;
    const sx = spot.x + perpX;
    const sz = spot.z + perpZ;

    if (idx === 0) {
      addDirectionSign(scene, sampleHeight, {
        x: sx,
        z: sz,
        yaw: spot.yaw,
        title: 'SIERRA GORDA',
        subtitle: spot.ref ? `${spot.ref} · Tramo aislado` : 'Puebla de Obando · 2 km',
        bg: '#1b5e20',
        arrow: '→',
      });
    } else if (idx === 1) {
      addWarningSign(scene, sampleHeight, {
        x: sx,
        z: sz,
        yaw: spot.yaw,
        label: 'CUESTA',
      });
    } else {
      addDirectionSign(scene, sampleHeight, {
        x: sx,
        z: sz,
        yaw: spot.yaw,
        title: 'PUEBLA OBANDO',
        subtitle: 'Casco urbano',
        bg: '#0f4c81',
        arrow: '←',
      });
    }
  });

  const totalBuildings = realBuildingCount + fallbackHouseCount;
  if (missionEl) {
    const modeText = realBuildingCount > 0 ? `${realBuildingCount} edificios OSM` : `${fallbackHouseCount} casas`;
    missionEl.textContent = `Puebla de Obando (${roadCount} tramos, ${modeText}, ${treeIdx} árboles) — WASD / Flechas`;
  }
  if (totalBuildings === 0) {
    streetBadge.textContent = 'Buscando calle...';
  }
  updateCurrentStreet();
}

init().catch(showError);
