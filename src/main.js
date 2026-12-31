import * as THREE from 'three';
import './style.css';

const scene = new THREE.Scene();
scene.background = new THREE.Color('#e8b288');
scene.fog = new THREE.FogExp2('#e8b288', 0.0022);

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.2, 2200);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);

// Iluminación de atardecer extremeño
const hemi = new THREE.HemisphereLight('#fff2dc', '#8c6d53', 1.0);
scene.add(hemi);

const sun = new THREE.DirectionalLight('#ffbe73', 1.6);
sun.position.set(180, 140, -110);
sun.castShadow = true;
scene.add(sun);

// Suelo base
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(3200, 3200),
  new THREE.MeshStandardMaterial({ color: '#c9b382', roughness: 0.95 })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

// Vehículo provisional con ruedas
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

// Controles
const keys = {};
window.addEventListener('keydown', (e) => (keys[e.key.toLowerCase()] = true));
window.addEventListener('keyup', (e) => (keys[e.key.toLowerCase()] = false));

let speed = 0;
const speedEl = document.getElementById('speed');
const missionEl = document.getElementById('mission');

// El juego empieza a renderizar YA (nunca más pantalla naranja)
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
  renderer.render(scene, camera);
}
animate();

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// --- CARGAR LAS CALLES REALES DE PUEBLA DE OBANDO ---
const MAX_RADIUS_METERS = 1200;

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
  let sumLon = 0, sumLat = 0, count = 0;
  for (const f of features) {
    const g = f && f.geometry;
    if (!g || g.type !== 'LineString') continue;
    for (const [lon, lat] of g.coordinates) {
      sumLon += lon;
      sumLat += lat;
      count++;
    }
  }
  return count ? [sumLon / count, sumLat / count] : [-6.625, 39.21];
}

async function loadRealStreets() {
  try {
    // Intenta cargar desde la raíz o desde GitHub raw si Vite no lo incluyó en dist
    let res = await fetch('/export.geojson');
    if (!res.ok) {
      res = await fetch('https://raw.githubusercontent.com/manuutes/puebladeobando3d/main/export.geojson');
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const geo = await res.json();
    const features = Array.isArray(geo.features) ? geo.features : [];
    const [refLon, refLat] = computeCenter(features);

    const roadMat = new THREE.MeshStandardMaterial({ color: '#3f3d3a', roughness: 0.9 });
    const trackMat = new THREE.MeshStandardMaterial({ color: '#8f7d63', roughness: 0.95 });

    let roadCount = 0;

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

      const width = roadWidthFromType(props.highway);
      const isTrack = props.highway === 'track' || props.highway === 'path' || props.highway === 'footway';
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
      }
    }

    if (missionEl) {
      missionEl.textContent = `Puebla de Obando (${roadCount} tramos reales) — WASD / Flechas`;
    }
  } catch (err) {
    console.error('Error cargando calles:', err);
    if (missionEl) {
      missionEl.textContent = 'No se pudo cargar export.geojson (conduce libremente)';
    }
  }
}

loadRealStreets();
