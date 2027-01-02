import * as THREE from 'three';
import './style.css';

function showError(err) {
  const box = document.createElement('div');
  box.style.cssText =
    'position:fixed;inset:60px 16px auto;z-index:99;background:#3b1111;color:#ffd6d6;padding:14px;border-radius:10px;font-family:monospace;font-size:13px;white-space:pre-wrap;';
  box.textContent = 'Error en main.js:\n' + (err && err.stack ? err.stack : String(err));
  document.body.appendChild(box);
}

// Factor de escala para que el coche no quede diminuto frente a rotondas y vías
const WORLD_SCALE = 1.65;

const MAX_RADIUS_METERS = 1100 * WORLD_SCALE;
const TERRAIN_SIZE = 3200 * WORLD_SCALE;
const TERRAIN_SEGMENTS = 260;

// Referencia de cotas de QGIS escalada para conducción 3D
const ELEVATION_MIN_M = 286.38;
const ELEVATION_MAX_M = 560.4;
const HEIGHT_EXAGGERATION = 0.18 * WORLD_SCALE;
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
  return base * WORLD_SCALE;
}

function projectToMeters(lon, lat, refLon, refLat) {
  const metersPerDegLat = 111320;
  const metersPerDegLon = 111320 * Math.cos((refLat * Math.PI) / 180);
  return [
    (lon - refLon) * metersPerDegLon * WORLD_SCALE,
    -(lat - refLat) * metersPerDegLat * WORLD_SCALE,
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

  group.scale.setScalar(WORLD_SCALE);
  group.position.set(x, groundY - 0.1 * WORLD_SCALE, z);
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

  group.scale.setScalar(WORLD_SCALE);
  group.position.set(x, groundY - 0.1 * WORLD_SCALE, z);
  group.rotation.y = yaw;
  scene.add(group);
}

function setupTouchControls(keys) {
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
    .touch-group {
      display: flex;
      gap: 14px;
      pointer-events: auto;
    }
    .touch-group.pedals {
      flex-direction: column-reverse;
    }
    .touch-btn {
      width: 64px;
      height: 64px;
      border-radius: 50%;
      border: 2px solid rgba(255, 255, 255, 0.45);
      background: rgba(20, 18, 16, 0.55);
      color: #fff;
      font-size: 24px;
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
      background: rgba(255, 190, 115, 0.85);
      color: #1f1610;
      border-color: #fff;
      transform: scale(0.94);
    }
    .touch-btn.gas {
      width: 72px;
      height: 72px;
      background: rgba(43, 122, 61, 0.7);
    }
    .touch-btn.brake {
      width: 60px;
      height: 60px;
      background: rgba(155, 44, 44, 0.7);
    }
  `;
  document.head.appendChild(style);

  const container = document.createElement('div');
  container.className = 'touch-controls';
  container.innerHTML = `
    <div class="touch-group">
      <button class="touch-btn" data-key="arrowleft" aria-label="Izquierda">◀</button>
      <button class="touch-btn" data-key="arrowright" aria-label="Derecha">▶</button>
    </div>
    <div class="touch-group pedals">
      <button class="touch-btn brake" data-key="arrowdown" aria-label="Frenar">▼</button>
      <button class="touch-btn gas" data-key="arrowup" aria-label="Acelerar">▲</button>
    </div>
  `;
  document.body.appendChild(container);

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
  return h * WORLD_SCALE;
}

async function init() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#87ceeb');
  scene.fog = new THREE.FogExp2('#cfe8f7', 0.0014 / WORLD_SCALE);

  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.2, 2200 * WORLD_SCALE);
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
  sun.position.set(180 * WORLD_SCALE, 220 * WORLD_SCALE, -110 * WORLD_SCALE);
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

  const player = new THREE.Group();
  const chassis = new THREE.Mesh(
    new THREE.BoxGeometry(2.2, 1.3, 4.2),
    new THREE.MeshStandardMaterial({
      map: carPaintPbr.map,
      roughnessMap: carPaintPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.35,
    })
  );
  chassis.position.y = 1.2;
  chassis.castShadow = true;
  player.add(chassis);

  const wheelGeo = new THREE.CylinderGeometry(0.55, 0.55, 0.45, 14);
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
  [
    [-1.2, 0.55, 1.3],
    [1.2, 0.55, 1.3],
    [-1.2, 0.55, -1.3],
    [1.2, 0.55, -1.3],
  ].forEach(([wx, wy, wz]) => {
    const wheel = new THREE.Mesh(wheelGeo, wheelMat);
    wheel.position.set(wx, wy, wz);
    wheel.castShadow = true;
    player.add(wheel);
  });
  player.scale.setScalar(WORLD_SCALE);
  player.position.y = sampleHeight(0, 0);
  scene.add(player);

  const keys = {};
  window.addEventListener('keydown', (e) => (keys[e.key.toLowerCase()] = true));
  window.addEventListener('keyup', (e) => (keys[e.key.toLowerCase()] = false));

  setupTouchControls(keys);

  let speed = 0;
  const speedEl = document.getElementById('speed');
  const missionEl = document.getElementById('mission');
  const streetBadge = getOrCreateStreetBadge(missionEl);
  streetBadge.textContent = 'Buscando calle...';

  const roadSegments = [];
  const colliders = [];
  const sierraGordaCandidates = [];
  const PLAYER_RADIUS = 2.1 * WORLD_SCALE;

  let lastStreetText = '';
  let frameCounter = 0;
  let cameraInitialized = false;

  function resolveBuildingCollisions() {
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
            overlap = penX + PLAYER_RADIUS;
          } else {
            nzLocal = lz >= 0 ? 1 : -1;
            overlap = penZ + PLAYER_RADIUS;
          }
        }

        const cosW = Math.cos(c.angle);
        const sinW = Math.sin(c.angle);
        const nxWorld = nxLocal * cosW - nzLocal * sinW;
        const nzWorld = nxLocal * sinW + nzLocal * cosW;

        player.position.x += nxWorld * overlap;
        player.position.z += nzWorld * overlap;

        const fwdX = Math.sin(player.rotation.y);
        const fwdZ = Math.cos(player.rotation.y);
        const dot = fwdX * nxWorld + fwdZ * nzWorld;
        if (dot < 0) {
          speed = -speed * 0.28;
        } else {
          speed *= 0.65;
        }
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
      const maxReach = seg.width * 0.5 + 14 * WORLD_SCALE;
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

  function animate() {
    requestAnimationFrame(animate);

    const accel = keys['w'] || keys['arrowup'] ? 0.55 : keys['s'] || keys['arrowdown'] ? -0.35 : 0;
    speed = THREE.MathUtils.clamp((speed + accel) * 0.96, -18, 42);

    const turn = (keys['a'] || keys['arrowleft'] ? 1 : 0) - (keys['d'] || keys['arrowright'] ? 1 : 0);
    if (Math.abs(speed) > 0.2) {
      player.rotation.y += turn * 0.035 * Math.sign(speed);
    }

    player.position.x += Math.sin(player.rotation.y) * speed * 0.08 * WORLD_SCALE;
    player.position.z += Math.cos(player.rotation.y) * speed * 0.08 * WORLD_SCALE;

    resolveBuildingCollisions();

    const targetY = sampleHeight(player.position.x, player.position.z);
    player.position.y = THREE.MathUtils.lerp(player.position.y, targetY, 0.28);

    const fwdX = Math.sin(player.rotation.y);
    const fwdZ = Math.cos(player.rotation.y);
    const camOffset = new THREE.Vector3(-fwdX * 24 * WORLD_SCALE, 14 * WORLD_SCALE, -fwdZ * 24 * WORLD_SCALE);
    const desiredCam = player.position.clone().add(camOffset);
    desiredCam.y = Math.max(desiredCam.y, sampleHeight(desiredCam.x, desiredCam.z) + 4.5 * WORLD_SCALE);

    if (!cameraInitialized) {
      camera.position.copy(desiredCam);
      cameraInitialized = true;
    } else {
      camera.position.lerp(desiredCam, 0.14);
    }
    camera.lookAt(
      player.position.x + fwdX * 6 * WORLD_SCALE,
      player.position.y + 2.2 * WORLD_SCALE,
      player.position.z + fwdZ * 6 * WORLD_SCALE
    );

    if (speedEl) speedEl.textContent = `${Math.round(Math.abs(speed) * 3.5)} km/h`;

    frameCounter++;
    if (frameCounter % 6 === 0) {
      updateCurrentStreet();
    }

    renderer.render(scene, camera);
  }
  animate();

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

  function registerCollider(x, z, w, d, angle) {
    const halfW = w * 0.5;
    const halfD = d * 0.5;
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

  function addProceduralHouse(x, z, angle, w, h, d) {
    const groundY = sampleHeight(x, z);
    const house = new THREE.Group();
    const wall = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
    wall.position.y = h / 2;
    wall.castShadow = true;
    wall.receiveShadow = true;
    house.add(wall);

    const roofH = (1.6 + Math.random() * 0.9) * WORLD_SCALE;
    const roof = new THREE.Mesh(roofGeo, roofMat);
    roof.scale.set(w * 0.78, roofH, d * 0.78);
    roof.position.y = h + roofH / 2 - 0.05;
    roof.castShadow = true;
    house.add(roof);

    house.position.set(x, groundY - 0.4 * WORLD_SCALE, z);
    house.rotation.y = angle;
    scene.add(house);
    placedHouses.push([x, z]);
    registerCollider(x, z, w, d, angle);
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

      const spanW = Math.max(2.5 * WORLD_SCALE, maxX - minX);
      const spanD = Math.max(2.5 * WORLD_SCALE, maxZ - minZ);
      if (spanW > 140 * WORLD_SCALE || spanD > 140 * WORLD_SCALE) continue;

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

      const roofH = Math.min(2.6 * WORLD_SCALE, Math.max(1.1 * WORLD_SCALE, Math.min(spanW, spanD) * 0.25));
      const roofMesh = new THREE.Mesh(roofGeo, roofMat);
      roofMesh.scale.set(spanW * 0.62, roofH, spanD * 0.62);
      roofMesh.position.y = h + roofH * 0.42;
      roofMesh.castShadow = true;
      buildingGroup.add(roofMesh);

      buildingGroup.position.set(cx, groundY - 0.6 * WORLD_SCALE, cz);
      scene.add(buildingGroup);

      placedHouses.push([cx, cz]);
      registerCollider(cx, cz, spanW, spanD, 0);
      realBuildingCount++;

      if (realBuildingCount >= 1800) break;
    }
    if (realBuildingCount >= 1800) break;
  }

  const allowFallbackHouses = realBuildingCount < 15;

  for (const f of features) {
    const g = f && f.geometry;
    const props = (f && f.properties) || {};
    if (!g || g.type !== 'LineString' || !props.highway) continue;

    const pts = [];
    for (const [lon, lat] of g.coordinates) {
      const [x, z] = projectToMeters(lon, lat, refLon, refLat);
      if (Math.hypot(x, z) <= MAX_RADIUS_METERS) {
        pts.push(new THREE.Vector3(x, sampleHeight(x, z) + 0.16 * WORLD_SCALE, z));
      }
    }
    if (pts.length < 2) continue;

    const rawName = typeof props.name === 'string' ? props.name.trim() : '';
    const rawRef = typeof props.ref === 'string' ? props.ref.trim() : '';
    const label = rawName || fallbackRoadLabel(props.highway);

    const isRoundabout = props.junction === 'roundabout';
    const width = roadWidthFromType(props.highway) + (isRoundabout ? 1.5 * WORLD_SCALE : 0);
    const segHeight = (isRoundabout ? 0.55 : 0.32) * WORLD_SCALE;
    const isTrack = props.highway === 'track' || props.highway === 'path' || props.highway === 'footway';
    const isUrban = ['residential', 'unclassified', 'tertiary', 'secondary'].includes(props.highway);
    const mat = isTrack ? trackMat : roadMat;

    const matchesSierraGorda = /sierra\s*gorda/i.test(`${rawName} ${rawRef}`);

    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const totalLen = a.distanceTo(b);
      if (totalLen < 0.2 * WORLD_SCALE) continue;

      const steps = Math.max(1, Math.ceil(totalLen / (14 * WORLD_SCALE)));
      for (let s = 0; s < steps; s++) {
        const t0 = s / steps;
        const t1 = (s + 1) / steps;
        const p0x = THREE.MathUtils.lerp(a.x, b.x, t0);
        const p0z = THREE.MathUtils.lerp(a.z, b.z, t0);
        const p1x = THREE.MathUtils.lerp(a.x, b.x, t1);
        const p1z = THREE.MathUtils.lerp(a.z, b.z, t1);

        const y0 = sampleHeight(p0x, p0z) + 0.14 * WORLD_SCALE;
        const y1 = sampleHeight(p1x, p1z) + 0.14 * WORLD_SCALE;
        const segLen = Math.hypot(p1x - p0x, p1z - p0z);

        const seg = new THREE.Mesh(new THREE.BoxGeometry(width, segHeight, segLen + 0.6 * WORLD_SCALE), mat);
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

      if (matchesSierraGorda && totalLen > 12 * WORLD_SCALE) {
        sierraGordaCandidates.push({ x: midX, z: midZ, yaw, ref: rawRef });
      } else if (!isUrban && distFromCenter > 450 * WORLD_SCALE && totalLen > 25 * WORLD_SCALE) {
        sierraGordaCandidates.push({ x: midX, z: midZ, yaw, ref: rawRef });
      }

      if (allowFallbackHouses && isUrban && totalLen > 14 * WORLD_SCALE && fallbackHouseCount < 260) {
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const dirLen = Math.hypot(dx, dz) || 1;
        const nx = -dz / dirLen;
        const nz = dx / dirLen;
        const angle = Math.atan2(dx, dz);

        const offset = width / 2 + 7.5 * WORLD_SCALE;

        for (const side of [-1, 1]) {
          const hx = midX + nx * offset * side;
          const hz = midZ + nz * offset * side;
          if (Math.hypot(hx, hz) < 550 * WORLD_SCALE && canPlaceHouse(hx, hz, 12 * WORLD_SCALE)) {
            const w = (6 + ((fallbackHouseCount * 3) % 4)) * WORLD_SCALE;
            const d = (7 + ((fallbackHouseCount * 5) % 5)) * WORLD_SCALE;
            const h = (4.2 + ((fallbackHouseCount * 2) % 3) * 1.4) * WORLD_SCALE;
            addProceduralHouse(hx, hz, angle, w, h, d);
          }
        }
      }
    }
  }

  // Carteles realistas en la carretera aislada de Sierra Gorda
  const chosenSigns = sierraGordaCandidates.slice(0, 4);
  chosenSigns.forEach((spot, idx) => {
    const side = idx % 2 === 0 ? 1 : -1;
    const perpX = Math.cos(spot.yaw) * 4.5 * WORLD_SCALE * side;
    const perpZ = -Math.sin(spot.yaw) * 4.5 * WORLD_SCALE * side;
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
    missionEl.textContent = `Puebla de Obando (${roadCount} tramos, ${modeText}) — WASD / Flechas`;
  }
  if (totalBuildings === 0) {
    streetBadge.textContent = 'Buscando calle...';
  }
  updateCurrentStreet();
}

init().catch(showError);
