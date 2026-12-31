import * as THREE from 'three';
import './style.css';

function showError(err) {
  const box = document.createElement('div');
  box.style.cssText =
    'position:fixed;inset:60px 16px auto;z-index:99;background:#3b1111;color:#ffd6d6;padding:14px;border-radius:10px;font-family:monospace;font-size:13px;white-space:pre-wrap;';
  box.textContent = 'Error en main.js:\n' + (err && err.stack ? err.stack : String(err));
  document.body.appendChild(box);
}

try {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#e8b288');
  scene.fog = new THREE.FogExp2('#e8b288', 0.008);

  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 300);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  document.body.appendChild(renderer.domElement);

  // Luz de atardecer extremeño
  const hemi = new THREE.HemisphereLight('#fff2dc', '#8c6d53', 0.9);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight('#ffbe73', 1.6);
  sun.position.set(45, 35, -25);
  sun.castShadow = true;
  scene.add(sun);

  // Suelo base
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(240, 240),
    new THREE.MeshStandardMaterial({ color: '#c9b382', roughness: 0.95 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // Carreteras y aceras
  const roadMat = new THREE.MeshStandardMaterial({ color: '#3f3d3a', roughness: 0.9 });
  const sidewalkMat = new THREE.MeshStandardMaterial({ color: '#d8d0c3', roughness: 0.85 });
  const lineMat = new THREE.MeshStandardMaterial({ color: '#f5efe6', roughness: 0.8 });

  const roadX = new THREE.Mesh(new THREE.PlaneGeometry(240, 12), roadMat);
  roadX.rotation.x = -Math.PI / 2;
  roadX.position.y = 0.03;
  roadX.receiveShadow = true;
  scene.add(roadX);

  const roadZ = new THREE.Mesh(new THREE.PlaneGeometry(12, 240), roadMat);
  roadZ.rotation.x = -Math.PI / 2;
  roadZ.position.y = 0.03;
  roadZ.receiveShadow = true;
  scene.add(roadZ);

  function addSidewalk(w, d, x, z) {
    const sw = new THREE.Mesh(new THREE.BoxGeometry(w, 0.25, d), sidewalkMat);
    sw.position.set(x, 0.125, z);
    sw.receiveShadow = true;
    scene.add(sw);
  }
  addSidewalk(240, 2.5, 0, -7.25);
  addSidewalk(240, 2.5, 0, 7.25);
  addSidewalk(2.5, 240, -7.25, 0);
  addSidewalk(2.5, 240, 7.25, 0);

  // Líneas discontinuas
  const dashGeoX = new THREE.PlaneGeometry(3.8, 0.35);
  const dashGeoZ = new THREE.PlaneGeometry(0.35, 3.8);
  for (let i = -110; i <= 110; i += 8) {
    if (Math.abs(i) < 10) continue;
    const dashX = new THREE.Mesh(dashGeoX, lineMat);
    dashX.rotation.x = -Math.PI / 2;
    dashX.position.set(i, 0.05, 0);
    scene.add(dashX);

    const dashZ = new THREE.Mesh(dashGeoZ, lineMat);
    dashZ.rotation.x = -Math.PI / 2;
    dashZ.position.set(0, 0.05, i);
    scene.add(dashZ);
  }

  // Cache de texturas para no crear decenas de canvas
  const texCache = new Map();
  function getFacadeTexture(zocaloColor, hasDoor) {
    const key = `${zocaloColor}_${hasDoor ? 1 : 0}`;
    if (texCache.has(key)) return texCache.get(key);

    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#f4efe6';
    ctx.fillRect(0, 0, 256, 256);

    ctx.fillStyle = zocaloColor;
    ctx.fillRect(0, 196, 256, 60);

    if (hasDoor) {
      ctx.fillStyle = '#5c3a21';
      ctx.fillRect(102, 140, 52, 116);
      ctx.strokeStyle = '#3b2413';
      ctx.lineWidth = 4;
      ctx.strokeRect(102, 140, 52, 116);
      ctx.fillStyle = '#e0c068';
      ctx.beginPath();
      ctx.arc(142, 200, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    const windows = hasDoor ? [[28, 72], [176, 72]] : [[44, 72], [156, 72]];
    windows.forEach(([x, y]) => {
      ctx.fillStyle = '#3a4f5c';
      ctx.fillRect(x, y, 52, 62);
      ctx.strokeStyle = '#d9d2c5';
      ctx.lineWidth = 5;
      ctx.strokeRect(x, y, 52, 62);
      ctx.beginPath();
      ctx.moveTo(x + 26, y);
      ctx.lineTo(x + 26, y + 62);
      ctx.moveTo(x, y + 31);
      ctx.lineTo(x + 52, y + 31);
      ctx.stroke();
    });

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    texCache.set(key, tex);
    return tex;
  }

  const roofMat = new THREE.MeshStandardMaterial({ color: '#b85d3b', roughness: 0.85 });
  const topMat = new THREE.MeshStandardMaterial({ color: '#f4efe6', roughness: 0.9 });
  const zocalos = ['#8d7b68', '#5e7a8c', '#b08968', '#a0937d'];

  function addHouse(x, z, w = 8, d = 8, h = 5, faceZ = 1) {
    const g = new THREE.Group();
    const zColor = zocalos[Math.abs(Math.round(x + z)) % zocalos.length];

    const frontMat = new THREE.MeshStandardMaterial({ map: getFacadeTexture(zColor, true), roughness: 0.85 });
    const sideMat = new THREE.MeshStandardMaterial({ map: getFacadeTexture(zColor, false), roughness: 0.85 });

    const materials = [
      sideMat, sideMat, topMat, topMat,
      faceZ > 0 ? frontMat : sideMat,
      faceZ < 0 ? frontMat : sideMat,
    ];

    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), materials);
    body.position.y = h / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);

    const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.72, 3.2, 4), roofMat);
    roof.position.y = h + 1.6;
    roof.rotation.y = Math.PI / 4;
    roof.castShadow = true;
    g.add(roof);

    g.position.set(x, 0, z);
    scene.add(g);
  }

  for (let i = -4; i <= 4; i++) {
    if (i === 0) continue;
    addHouse(i * 14, -14, 8, 7, 4.8 + (Math.abs(i) % 2) * 1.4, 1);
    addHouse(i * 14, 14, 8, 7, 4.8 + ((i + 1) % 2) * 1.2, -1);
  }

  // Vehículo provisional con ruedas
  const player = new THREE.Group();
  const chassis = new THREE.Mesh(
    new THREE.BoxGeometry(2.2, 1.3, 4.2),
    new THREE.MeshStandardMaterial({ color: '#2b7a3d', roughness: 0.6 })
  );
  chassis.position.y = 1.2;
  chassis.castShadow = true;
  player.add(chassis);

  const wheelGeo = new THREE.CylinderGeometry(0.55, 0.55, 0.45, 16);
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

  let speed = 0;
  const speedEl = document.getElementById('speed');

  function animate() {
    requestAnimationFrame(animate);

    const accel = (keys['w'] || keys['arrowup']) ? 0.35 : (keys['s'] || keys['arrowdown']) ? -0.25 : 0;
    speed = THREE.MathUtils.clamp((speed + accel) * 0.96, -12, 24);

    const turn = ((keys['a'] || keys['arrowleft']) ? 1 : 0) - ((keys['d'] || keys['arrowright']) ? 1 : 0);
    if (Math.abs(speed) > 0.2) {
      player.rotation.y += turn * 0.035 * Math.sign(speed);
    }

    player.position.x += Math.sin(player.rotation.y) * speed * 0.06;
    player.position.z += Math.cos(player.rotation.y) * speed * 0.06;

    const camOffset = new THREE.Vector3(0, 8, -14).applyAxisAngle(new THREE.Vector3(0, 1, 0), player.rotation.y);
    camera.position.lerp(player.position.clone().add(camOffset), 0.1);
    camera.lookAt(player.position.x, player.position.y + 2, player.position.z);

    if (speedEl) speedEl.textContent = `${Math.round(Math.abs(speed) * 4)} km/h`;
    renderer.render(scene, camera);
  }
  animate();

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
} catch (err) {
  showError(err);
}
