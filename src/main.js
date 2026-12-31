import * as THREE from 'three';
import './style.css';

function showError(err) {
  const box = document.createElement('div');
  box.style.cssText =
    'position:fixed;inset:60px 16px auto;z-index:99;background:#3b1111;color:#ffd6d6;padding:14px;border-radius:10px;font-family:monospace;font-size:13px;white-space:pre-wrap;';
  box.textContent = 'Error en main.js:\n' + (err && err.stack ? err.stack : String(err));
  document.body.appendChild(box);
}

const MAX_RADIUS_METERS = 1100; // Recorta caminos rurales eternos para mantener el pueblo compacto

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
  const x = (lon - refLon) * metersPerDegLon;
  const z = -(lat - refLat) * metersPerDegLat;
  return [x, z];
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
  if (!count) return [-6.625, 39.21];
  return [sumLon / count, sumLat / count];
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

  // Suelo base extremeño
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

  // Cargar GeoJSON real
  const res = await fetch('/export.geojson');
  if (!res.ok) throw new Error(`No se pudo cargar /export.geojson (${res.status})`);
  const geo = await res.json();
  const features = Array.isArray(geo.features) ? geo.features : [];

  const [refLon, refLat] = computeCenter(features);

  const roadMat = new THREE.MeshStandardMaterial({ color: '#3f3d3a', roughness: 0.9 });
  const trackMat = new THREE.MeshStandardMaterial({ color: '#8f7d63', roughness: 0.95 });
  const buildingWallMat = new THREE.MeshStandardMaterial({ color: '#f4efe6', roughness: 0.85 });
  const buildingRoofMat = new THREE.MeshStandardMaterial({ color: '#b85d3b', roughness: 0.85 });

  let roadCount = 0;

  for (const f of features) {
    const g = f && f.geometry;
    const props = (f && f.properties) || {};
    if (!g) continue;

    if (g.type === 'LineString' && props.highway) {
      const pts = [];
      for (const [lon, lat] of g.coordinates) {
        const [x, z] = projectToMeters(lon, lat, refLon, refLat);
        if (Math.hypot(x, z) <= MAX_RADIUS_METERS) {
          pts.push(new THREE.Vector3(x, 0.06, z));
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

    if ((g.type === 'Polygon' || g.type === 'MultiPolygon') && props.building) {
      const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
      for (const poly of polys) {
        const ring = poly[0];
        if (!ring || ring.length < 4) continue;

        const shape = new THREE.Shape();
        let inside = false;
        ring.forEach(([lon, lat], idx) => {
          const [x, z] = projectToMeters(lon, lat, refLon, refLat);
          if (Math.hypot(x, z) <= MAX_RADIUS_METERS) inside = true;
          // En THREE.Shape el eje Y se extruye hacia +Z, luego rotamos -PI/2 en X
          if (idx === 0) shape.moveTo(x, -z);
          else shape.lineTo(x, -z);
        });
        if (!inside) continue;

        const height = Number(props.height) || (Number(props['building:levels']) || 1.5) * 3.2;
        const extrude = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
        extrude.rotateX(-Math.PI / 2);
        const mesh = new THREE.Mesh(extrude, [buildingWallMat, buildingRoofMat]);
        mesh.position.y = 0.12;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        scene.add(mesh);
      }
    }
  }

  const missionEl = document.getElementById('mission');
  if (missionEl) {
    missionEl.textContent = `Puebla de Obando (${roadCount} tramos OSM) — WASD / Flechas`;
  }

  const keys = {};
  window.addEventListener('keydown', (e) => (keys[e.key.toLowerCase()] = true));
  window.addEventListener('keyup', (e) => (keys[e.key.toLowerCase()] = false));

  let speed = 0;
  const speedEl = document.getElementById('speed');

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
}

init().catch(showError);
