import * as THREE from 'three';
import './style.css';

function showError(err) {
  const box = document.createElement('div');
  box.style.cssText =
    'position:fixed;inset:60px 16px auto;z-index:99;background:#3b1111;color:#ffd6d6;padding:14px;border-radius:10px;font-family:monospace;font-size:13px;white-space:pre-wrap;';
  box.textContent = 'Error en main.js:\n' + (err && err.stack ? err.stack : String(err));
  document.body.appendChild(box);
}

const MAX_RADIUS_METERS = 1100;

function roadWidthFromType(highway) {
  switch (highway) {
    case 'motorway':
    case 'trunk':
    case 'primary':
      return 9.5;
    case 'secondary':
    case 'tertiary':
      return 7.5;
    case 'unclassified':
    case 'residential':
      return 5.8;
    case 'service':
      return 4.2;
    default:
      return 3.0;
  }
}

function projectToMeters(lon, lat, refLon, refLat) {
  const metersPerDegLat = 111320;
  const metersPerDegLon = 111320 * Math.cos((refLat * Math.PI) / 180);
  return [(lon - refLon) * metersPerDegLon, -(lat - refLat) * metersPerDegLat];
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

async function init() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#e8b288');
  scene.fog = new THREE.FogExp2('#e8b288', 0.0022);

  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.2, 2200);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  document.body.appendChild(renderer.domElement);

  const hemi = new THREE.HemisphereLight('#fff2dc', '#8c6d53', 0.95);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight('#ffbe73', 1.6);
  sun.position.set(180, 140, -110);
  sun.castShadow = true;
  scene.add(sun);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(3200, 3200),
    new THREE.MeshStandardMaterial({ color: '#c9b382', roughness: 0.95 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  const player = new THREE.Group();
  const chassis = new THREE.Mesh(
    new THREE.BoxGeometry(2.2, 1.3, 4.2),
    new THREE.MeshStandardMaterial({ color: '#2b7a3d', roughness: 0.6 })
  );
  chassis.position.y = 1.2;
  chassis.castShadow = true;
  player.add(chassis);

  const wheelGeo = new THREE.CylinderGeometry(0.55, 0.55, 0.45, 14);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelMat = new THREE.MeshStandardMaterial({ color: '#222222', roughness: 0.9 });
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
  let lastStreetText = '';
  let frameCounter = 0;

  function updateCurrentStreet() {
    if (!roadSegments.length) return;
    const px = player.position.x;
    const pz = player.position.z;

    let bestDistSq = Infinity;
    let bestLabel = '';

    for (let i = 0; i < roadSegments.length; i++) {
      const seg = roadSegments[i];
      const dSq = distToSegmentSq(px, pz, seg.ax, seg.az, seg.bx, seg.bz);
      const maxReach = seg.width * 0.5 + 14;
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

    player.position.x += Math.sin(player.rotation.y) * speed * 0.08;
    player.position.z += Math.cos(player.rotation.y) * speed * 0.08;

    const camOffset = new THREE.Vector3(0, 14, -24).applyAxisAngle(new THREE.Vector3(0, 1, 0), player.rotation.y);
    camera.position.lerp(player.position.clone().add(camOffset), 0.1);
    camera.lookAt(player.position.x, player.position.y + 2, player.position.z);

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

  const roadMat = new THREE.MeshStandardMaterial({ color: '#3f3d3a', roughness: 0.9 });
  const trackMat = new THREE.MeshStandardMaterial({ color: '#8f7d63', roughness: 0.95 });

  // Materiales y geometría base para casas extremeñas
  const wallMat = new THREE.MeshStandardMaterial({ color: '#f4efe6', roughness: 0.88 });
  const roofMat = new THREE.MeshStandardMaterial({ color: '#b85d3b', roughness: 0.85 });
  const roofGeo = new THREE.ConeGeometry(1, 1, 4);
  roofGeo.rotateY(Math.PI / 4);

  const placedHouses = [];
  let roadCount = 0;
  let houseCount = 0;

  for (const f of features) {
    const g = f && f.geometry;
    const props = (f && f.properties) || {};
    if (!g || g.type !== 'LineString' || !props.highway) continue;

    const pts = [];
    for (const [lon, lat] of g.coordinates) {
      const [x, z] = projectToMeters(lon, lat, refLon, refLat);
      if (Math.hypot(x, z) <= MAX_RADIUS_METERS) {
        pts.push(new THREE.Vector3(x, 0.05, z));
      }
    }
    if (pts.length < 2) continue;

    const rawName = typeof props.name === 'string' ? props.name.trim() : '';
    const label = rawName || fallbackRoadLabel(props.highway);

    const width = roadWidthFromType(props.highway);
    const isTrack = props.highway === 'track' || props.highway === 'path' || props.highway === 'footway';
    const isUrban = ['residential', 'unclassified', 'tertiary', 'secondary'].includes(props.highway);
    const mat = isTrack ? trackMat : roadMat;

    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const len = a.distanceTo(b);
      if (len < 0.2) continue;

      const seg = new THREE.Mesh(new THREE.BoxGeometry(width, 0.08, len), mat);
      seg.position.set((a.x + b.x) / 2, 0.04, (a.z + b.z) / 2);
      seg.lookAt(b.x, 0.04, b.z);
      seg.receiveShadow = true;
      scene.add(seg);
      roadCount++;

      roadSegments.push({
        ax: a.x,
        az: a.z,
        bx: b.x,
        bz: b.z,
        width,
        label,
      });

      if (isUrban && len > 14 && houseCount < 260) {
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const dirLen = Math.hypot(dx, dz) || 1;
        const nx = -dz / dirLen;
        const nz = dx / dirLen;
        const angle = Math.atan2(dx, dz);

        const midX = (a.x + b.x) / 2;
        const midZ = (a.z + b.z) / 2;
        const offset = width / 2 + 7.5;

        for (const side of [-1, 1]) {
          const hx = midX + nx * offset * side;
          const hz = midZ + nz * offset * side;
          if (Math.hypot(hx, hz) < 550 && canPlaceHouse(hx, hz, 12)) {
            const w = 6 + ((houseCount * 3) % 4);
            const d = 7 + ((houseCount * 5) % 5);
            const h = 4.2 + ((houseCount * 2) % 3) * 1.4;
            addHouse(hx, hz, angle, w, h, d);
          }
        }
      }
    }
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

  function addHouse(x, z, angle, w, h, d) {
    const house = new THREE.Group();
    const wall = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
    wall.position.y = h / 2;
    wall.castShadow = true;
    wall.receiveShadow = true;
    house.add(wall);

    const roofH = 1.6 + Math.random() * 0.9;
    const roof = new THREE.Mesh(roofGeo, roofMat);
    roof.scale.set(w * 0.78, roofH, d * 0.78);
    roof.position.y = h + roofH / 2 - 0.05;
    roof.castShadow = true;
    house.add(roof);

    house.position.set(x, 0, z);
    house.rotation.y = angle;
    scene.add(house);
    placedHouses.push([x, z]);
    houseCount++;
  }

  if (missionEl) {
    missionEl.textContent = `Puebla de Obando (${roadCount} tramos, ${houseCount} casas) — WASD / Flechas`;
  }
  updateCurrentStreet();
}

init().catch(showError);
