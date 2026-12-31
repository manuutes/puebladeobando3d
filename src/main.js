import * as THREE from 'three';
import './style.css';

const scene = new THREE.Scene();
scene.background = new THREE.Color('#e8b288');
scene.fog = new THREE.FogExp2('#e8b288', 0.0085);

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 300);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);

// Luz de atardecer extremeño
const hemi = new THREE.HemisphereLight('#fff2dc', '#8c6d53', 0.85);
scene.add(hemi);

const sun = new THREE.DirectionalLight('#ffbe73', 1.6);
sun.position.set(45, 32, -25);
sun.castShadow = true;
scene.add(sun);

// Suelo y calles básicas
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(240, 240),
  new THREE.MeshStandardMaterial({ color: '#c9b382', roughness: 0.95 })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const roadMat = new THREE.MeshStandardMaterial({ color: '#464340', roughness: 0.9 });
const roadX = new THREE.Mesh(new THREE.PlaneGeometry(240, 12), roadMat);
roadX.rotation.x = -Math.PI / 2;
roadX.position.y = 0.03;
scene.add(roadX);

const roadZ = new THREE.Mesh(new THREE.PlaneGeometry(12, 240), roadMat);
roadZ.rotation.x = -Math.PI / 2;
roadZ.position.y = 0.03;
scene.add(roadZ);

// Casas blancas con tejado de teja (base procedural)
const wallMat = new THREE.MeshStandardMaterial({ color: '#f4efe6', roughness: 0.85 });
const roofMat = new THREE.MeshStandardMaterial({ color: '#b85d3b', roughness: 0.85 });

function addHouse(x, z, w = 8, d = 8, h = 5) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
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
  addHouse(i * 14, -14, 8, 7, 4.5 + (Math.abs(i) % 2) * 1.5);
  addHouse(i * 14, 14, 8, 7, 4.5 + ((i + 1) % 2) * 1.2);
}

// Vehículo provisional (luego lo cambiamos por tu tractor.glb)
const player = new THREE.Group();
const chassis = new THREE.Mesh(
  new THREE.BoxGeometry(2.2, 1.3, 4.2),
  new THREE.MeshStandardMaterial({ color: '#2b7a3d', roughness: 0.6 })
);
chassis.position.y = 1.2;
chassis.castShadow = true;
player.add(chassis);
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

  speedEl.textContent = `${Math.round(Math.abs(speed) * 4)} km/h`;
  renderer.render(scene, camera);
}
animate();

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
