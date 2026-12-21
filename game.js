import * as THREE from "three";
import { STLLoader } from "https://cdn.jsdelivr.net/npm/three@0.165.0/examples/jsm/loaders/STLLoader.js";

const viewport = document.querySelector("#viewport");
const startScreen = document.querySelector("#start-screen");
const resultScreen = document.querySelector("#result-screen");
const startButton = document.querySelector("#start-button");
const loadError = document.querySelector("#load-error");
const message = document.querySelector("#message");
const healthValue = document.querySelector("#health-value");
const healthBar = document.querySelector("#health-bar");
const damageFlash = document.querySelector("#damage-flash");
const cpuStatus = document.querySelector("#cpu-status");
const MAX_HEALTH = 150;
const PLAYER_RADIUS = 0.7;
const MAX_STEP_HEIGHT = 0.55;
const PLAYER_SPAWN = new THREE.Vector3(-12, 0, 7.5);
const CPU_SPAWN = new THREE.Vector3(12, 0, -7.5);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x10151c);
scene.fog = new THREE.Fog(0x10151c, 28, 62);

const camera = new THREE.PerspectiveCamera(76, window.innerWidth / window.innerHeight, 0.1, 100);
camera.rotation.order = "YXZ";

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
viewport.appendChild(renderer.domElement);

scene.add(new THREE.HemisphereLight(0xc8e1ff, 0x30313d, 2.1));
const keyLight = new THREE.DirectionalLight(0xffdfb1, 3.2);
keyLight.position.set(-8, 18, 8);
scene.add(keyLight);

const arenaRaycaster = new THREE.Raycaster();
const shotRaycaster = new THREE.Raycaster();
const cpuShotRaycaster = new THREE.Raycaster();
const collisionTargets = [];
const cpuTargets = [];
const clock = new THREE.Clock();
const keys = new Set();
const player = {
  position: PLAYER_SPAWN.clone(),
  velocity: new THREE.Vector3(),
  velocityY: 0,
  yaw: 0,
  pitch: 0,
  health: MAX_HEALTH,
  score: 0,
  fireCooldown: 0,
  respawnTimer: 0,
  slideTimer: 0,
  slideCooldown: 0,
  slideAmount: 0
};
const cpu = {
  position: CPU_SPAWN.clone(),
  velocityY: 0,
  health: MAX_HEALTH,
  score: 0,
  fireCooldown: 1.1,
  respawnTimer: 0,
  root: null
};

let arena = null;
let playing = false;
let messageTimer = 0;
let flashTimer = 0;
let jumpQueued = false;
let jumpConsumed = false;
let slideQueued = false;

function showMessage(text, seconds = 1.8) {
  message.textContent = text;
  messageTimer = seconds;
}

function getKeyCode(event) {
  const fallback = {
    w: "KeyW",
    a: "KeyA",
    s: "KeyS",
    d: "KeyD",
    c: "KeyC",
    " ": "Space"
  };
  return event.code || fallback[event.key.toLowerCase()] || event.key;
}

Object.defineProperty(window, "test", {
  configurable: true,
  get() {
    const position = {
      x: Number(player.position.x.toFixed(2)),
      y: Number(player.position.y.toFixed(2)),
      z: Number(player.position.z.toFixed(2)),
      sliding: player.slideTimer > 0
    };
    console.info("Player position:", position);
    return position;
  }
});

function createCpu() {
  const root = new THREE.Group();
  const bodyMaterial = new THREE.MeshStandardMaterial({ color: 0xe94f61, roughness: 0.68 });
  const darkMaterial = new THREE.MeshStandardMaterial({ color: 0x283244, roughness: 0.8 });
  const visorMaterial = new THREE.MeshStandardMaterial({ color: 0xffc15c, emissive: 0x442300, roughness: 0.3 });
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.9, 0.45), bodyMaterial);
  torso.position.y = 1.18;
  torso.userData.cpu = true;
  root.add(torso);
  cpuTargets.push(torso);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.52, 0.5), darkMaterial);
  head.position.y = 1.9;
  head.userData.cpu = true;
  root.add(head);
  cpuTargets.push(head);
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.37, 0.09, 0.04), visorMaterial);
  visor.position.set(0, 1.92, 0.27);
  root.add(visor);
  const legs = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.4, 0.4), darkMaterial);
  legs.position.y = 0.52;
  legs.userData.cpu = true;
  root.add(legs);
  cpuTargets.push(legs);
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.86), darkMaterial);
  arm.position.set(0.43, 1.25, 0.36);
  arm.rotation.x = -0.08;
  root.add(arm);
  root.position.copy(cpu.position);
  scene.add(root);
  cpu.root = root;
}

function moveOnMap(position, displacement, bodyHeight = 1.8) {
  const moved = new THREE.Vector3();
  for (const axis of ["x", "z"]) {
    const amount = displacement[axis];
    if (Math.abs(amount) < 0.0001) continue;

    const groundHeight = getGroundHeight(position.x, position.z);
    const nextX = position.x + (axis === "x" ? amount : 0);
    const nextZ = position.z + (axis === "z" ? amount : 0);
    const nextGroundHeight = getGroundHeight(nextX, nextZ);
    if (nextGroundHeight === null) continue;

    const onGround = groundHeight !== null && position.y <= groundHeight + 0.12;
    if (onGround && nextGroundHeight - groundHeight > MAX_STEP_HEIGHT) continue;
    if (blockedByArena(position, axis, amount, bodyHeight)) continue;

    position[axis] += amount;
    if (onGround && nextGroundHeight >= groundHeight - MAX_STEP_HEIGHT) {
      position.y = nextGroundHeight;
    }
    moved[axis] = amount;
  }
  return moved;
}

function blockedByArena(position, axis, amount, bodyHeight) {
  const direction = new THREE.Vector3(
    axis === "x" ? Math.sign(amount) : 0,
    0,
    axis === "z" ? Math.sign(amount) : 0
  );
  const side = new THREE.Vector3(-direction.z, 0, direction.x);
  const offsets = [-PLAYER_RADIUS, 0, PLAYER_RADIUS];
  const heights = bodyHeight < 1.2 ? [0.2, bodyHeight - 0.12] : [0.2, 0.9, bodyHeight - 0.15];

  for (const offset of offsets) {
    for (const height of heights) {
      const origin = new THREE.Vector3(position.x, position.y + height, position.z)
        .addScaledVector(side, offset);
      arenaRaycaster.set(origin, direction);
      arenaRaycaster.far = Math.abs(amount) + PLAYER_RADIUS;
      const hits = arenaRaycaster.intersectObjects(collisionTargets, false);
      if (hits.some((hit) => (
        hit.distance < Math.abs(amount) + PLAYER_RADIUS
        && hit.face
        && Math.abs(hit.face.normal.y) < 0.65
      ))) return true;
    }
  }
  return false;
}

function getGroundHeight(x, z) {
  if (!arena) return 0;
  arenaRaycaster.set(new THREE.Vector3(x, 10, z), new THREE.Vector3(0, -1, 0));
  arenaRaycaster.far = 20;
  const hits = arenaRaycaster.intersectObject(arena, false);
  const ground = hits.find((hit) => hit.face?.normal.y > 0.5);
  return ground ? ground.point.y : null;
}

function setPlayerHealth(value) {
  player.health = THREE.MathUtils.clamp(value, 0, MAX_HEALTH);
  healthValue.textContent = String(Math.ceil(player.health));
  healthBar.style.width = `${(player.health / MAX_HEALTH) * 100}%`;
  healthBar.style.background = player.health <= 30 ? "#fb6470" : "#75d6b3";
}

function updateScore() {
  document.querySelector("#player-score").textContent = String(player.score);
  document.querySelector("#cpu-score").textContent = String(cpu.score);
}

function respawnPlayer() {
  player.position.copy(PLAYER_SPAWN);
  player.position.y = getGroundHeight(player.position.x, player.position.z) ?? 0;
  player.velocity.set(0, 0, 0);
  player.velocityY = 0;
  player.respawnTimer = 0;
  player.slideTimer = 0;
  player.slideAmount = 0;
  setPlayerHealth(MAX_HEALTH);
  showMessage("YOU'RE BACK IN — FIGHT!", 1.5);
}

function respawnCpu() {
  cpu.position.copy(CPU_SPAWN);
  cpu.position.y = getGroundHeight(cpu.position.x, cpu.position.z) ?? 0;
  cpu.velocityY = 0;
  cpu.health = MAX_HEALTH;
  cpu.respawnTimer = 0;
  cpu.fireCooldown = 1;
  cpu.root.visible = true;
  cpuStatus.textContent = "ACTIVE";
}

function finishMatch(won) {
  playing = false;
  keys.clear();
  jumpQueued = false;
  jumpConsumed = false;
  slideQueued = false;
  player.position.copy(PLAYER_SPAWN);
  player.position.y = getGroundHeight(player.position.x, player.position.z) ?? 0;
  player.velocity.set(0, 0, 0);
  player.velocityY = 0;
  player.slideTimer = 0;
  player.slideCooldown = 0;
  player.slideAmount = 0;
  player.respawnTimer = 0;
  player.yaw = -Math.PI / 2;
  player.pitch = 0;
  setPlayerHealth(MAX_HEALTH);
  cpu.position.copy(CPU_SPAWN);
  cpu.position.y = getGroundHeight(cpu.position.x, cpu.position.z) ?? 0;
  cpu.velocityY = 0;
  cpu.health = MAX_HEALTH;
  cpu.respawnTimer = 0;
  cpu.fireCooldown = 1;
  cpu.root.position.copy(cpu.position);
  cpu.root.visible = true;
  cpuStatus.textContent = "READY";
  camera.position.set(player.position.x, player.position.y + 1.62, player.position.z);
  camera.rotation.set(player.pitch, player.yaw, 0, "YXZ");
  document.exitPointerLock?.();
  document.querySelector("#result-title").textContent = won ? "VICTORY" : "DEFEAT";
  document.querySelector("#result-title").style.color = won ? "#f3a83b" : "#fb6470";
  document.querySelector("#result-score").textContent = `${player.score} — ${cpu.score}`;
  resultScreen.hidden = false;
}

function damageCpu(amount) {
  cpu.health = Math.max(0, cpu.health - amount);
  if (cpu.health > 0) return;
  player.score += 1;
  updateScore();
  cpu.root.visible = false;
  cpuStatus.textContent = "RESPAWNING";
  cpu.respawnTimer = 1.3;
  showMessage("ELIMINATION", 1.5);
  if (player.score >= 5) finishMatch(true);
}

function damagePlayer(amount) {
  if (!playing || player.respawnTimer > 0) return;
  setPlayerHealth(player.health - amount);
  damageFlash.style.opacity = "1";
  flashTimer = 0.13;
  if (player.health > 0) return;
  cpu.score += 1;
  updateScore();
  player.respawnTimer = 1.25;
  showMessage("ELIMINATED — RESPAWNING", 1.25);
  if (cpu.score >= 5) finishMatch(false);
}

function shoot() {
  if (!playing || player.fireCooldown > 0 || !document.pointerLockElement) return;
  player.fireCooldown = 0.24;
  shotRaycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
  shotRaycaster.far = 60;
  const hits = shotRaycaster.intersectObjects([...collisionTargets, ...cpuTargets], false);
  if (!hits.length) return;
  const target = hits[0].object;
  if (target.userData.cpu && cpu.respawnTimer <= 0) {
    damageCpu(34);
    showMessage("HIT", 0.35);
  }
}

function cpuCanSeePlayer() {
  const origin = cpu.position.clone().add(new THREE.Vector3(0, 1.45, 0));
  const target = player.position.clone().add(new THREE.Vector3(
    0,
    player.slideTimer > 0 ? 0.55 : 1.4,
    0
  ));
  const direction = target.clone().sub(origin);
  const distance = direction.length();
  arenaRaycaster.set(origin, direction.normalize());
  arenaRaycaster.far = distance;
  return arenaRaycaster.intersectObjects(collisionTargets, false).length === 0;
}

function cpuShootPlayer() {
  const origin = cpu.position.clone().add(new THREE.Vector3(0, 1.45, 0));
  const targetHeight = player.slideTimer > 0 ? 0.55 : 1.0;
  const direction = player.position.clone()
    .add(new THREE.Vector3(0, targetHeight, 0))
    .sub(origin)
    .normalize();
  direction.add(new THREE.Vector3(
    (Math.random() - 0.5) * 0.035,
    (Math.random() - 0.5) * 0.035,
    (Math.random() - 0.5) * 0.035
  )).normalize();
  cpuShotRaycaster.set(origin, direction);
  cpuShotRaycaster.far = 25;

  const sliding = player.slideTimer > 0;
  const hitSpheres = [
    new THREE.Sphere(
      player.position.clone().add(new THREE.Vector3(0, sliding ? 0.5 : 0.95, 0)),
      sliding ? 0.42 : 0.48
    )
  ];
  if (!sliding) {
    hitSpheres.push(
      new THREE.Sphere(player.position.clone().add(new THREE.Vector3(0, 1.65, 0)), 0.28)
    );
  }
  const hitPoint = new THREE.Vector3();
  if (hitSpheres.some((sphere) => cpuShotRaycaster.ray.intersectSphere(sphere, hitPoint))) {
    damagePlayer(12);
  }
}

function updateCpu(delta) {
  if (cpu.respawnTimer > 0) {
    cpu.respawnTimer -= delta;
    if (cpu.respawnTimer <= 0) respawnCpu();
    return;
  }

  const toPlayer = player.position.clone().sub(cpu.position);
  toPlayer.y = 0;
  const distance = toPlayer.length();
  if (distance > 5.5) {
    const advance = toPlayer.normalize().multiplyScalar(Math.min(delta * 2.5, distance - 4.7));
    moveOnMap(cpu.position, advance);
  } else if (distance < 3.8) {
    moveOnMap(cpu.position, toPlayer.normalize().multiplyScalar(-delta * 1.8));
  }

  const groundHeight = getGroundHeight(cpu.position.x, cpu.position.z);
  if (groundHeight !== null && cpu.position.y <= groundHeight) {
    cpu.position.y = groundHeight;
    cpu.velocityY = 0;
  } else {
    cpu.velocityY -= 18 * delta;
    cpu.position.y += cpu.velocityY * delta;
    if (groundHeight !== null && cpu.position.y <= groundHeight) {
      cpu.position.y = groundHeight;
      cpu.velocityY = 0;
    }
  }

  cpu.root.position.copy(cpu.position);
  const aimAt = player.position.clone().add(new THREE.Vector3(0, 1.1, 0));
  cpu.root.lookAt(aimAt.x, cpu.position.y + 1.1, aimAt.z);
  cpu.fireCooldown -= delta;
  if (cpu.fireCooldown <= 0 && distance < 25 && cpuCanSeePlayer()) {
    cpu.fireCooldown = 1.05 + Math.random() * 0.45;
    cpuShootPlayer();
  }
}

function updatePlayer(delta) {
  player.fireCooldown = Math.max(0, player.fireCooldown - delta);
  player.slideCooldown = Math.max(0, player.slideCooldown - delta);
  if (player.respawnTimer > 0) {
    player.respawnTimer -= delta;
    if (player.respawnTimer <= 0) respawnPlayer();
  }

  const forward = new THREE.Vector3(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  const right = new THREE.Vector3(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
  const direction = new THREE.Vector3();
  if (keys.has("KeyW")) direction.add(forward);
  if (keys.has("KeyS")) direction.sub(forward);
  if (keys.has("KeyD")) direction.add(right);
  if (keys.has("KeyA")) direction.sub(right);

  const groundHeight = getGroundHeight(player.position.x, player.position.z);
  let grounded = groundHeight !== null
    && player.position.y <= groundHeight + 0.02
    && player.velocityY <= 0;
  if (grounded) {
    player.position.y = groundHeight;
    player.velocityY = 0;
  }
  const jumpRequested = jumpQueued || (keys.has("Space") && !jumpConsumed);
  if (grounded && jumpRequested) {
    player.velocityY = 6.7;
    player.slideTimer = 0;
    jumpQueued = false;
    jumpConsumed = true;
    grounded = false;
  } else if (grounded && slideQueued && player.slideCooldown <= 0) {
    if (!direction.lengthSq()) direction.set(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
    direction.normalize();
    const speed = Math.max(player.velocity.length(), 8.2);
    player.velocity.copy(direction).multiplyScalar(speed);
    player.slideTimer = 0.72;
    player.slideCooldown = 1.1;
    showMessage("SLIDE!", 0.72);
  }
  slideQueued = false;

  player.slideAmount = THREE.MathUtils.damp(
    player.slideAmount,
    player.slideTimer > 0 ? 1 : 0,
    14,
    delta
  );
  if (player.slideTimer > 0) {
    player.slideTimer = Math.max(0, player.slideTimer - delta);
    if (direction.lengthSq()) player.velocity.addScaledVector(direction.normalize(), 2.2 * delta);
    player.velocity.multiplyScalar(Math.exp(-1.8 * delta));
    if (player.velocity.length() > 8.5) player.velocity.setLength(8.5);
  } else if (direction.lengthSq()) {
    player.velocity.addScaledVector(direction.normalize(), (grounded ? 28 : 10) * delta);
    if (player.velocity.length() > 6.4) player.velocity.setLength(6.4);
  } else {
    player.velocity.multiplyScalar(Math.exp(-(grounded ? 12 : 1.5) * delta));
  }

  const bodyHeight = player.slideTimer > 0 ? 1.05 : 1.8;
  const moved = moveOnMap(player.position, player.velocity.clone().multiplyScalar(delta), bodyHeight);
  if (Math.abs(moved.x) < 0.0001) player.velocity.x = 0;
  if (Math.abs(moved.z) < 0.0001) player.velocity.z = 0;

  player.velocityY -= 18 * delta;
  player.position.y += player.velocityY * delta;
  const landingHeight = getGroundHeight(player.position.x, player.position.z);
  if (landingHeight !== null && player.position.y <= landingHeight) {
    player.position.y = landingHeight;
    player.velocityY = 0;
  }

  const eyeHeight = THREE.MathUtils.lerp(1.62, 0.9, player.slideAmount);
  camera.position.set(player.position.x, player.position.y + eyeHeight, player.position.z);
  camera.rotation.set(player.pitch, player.yaw, 0, "YXZ");
}

function animate() {
  requestAnimationFrame(animate);
  const delta = Math.min(clock.getDelta(), 0.05);
  if (playing) {
    updatePlayer(delta);
    updateCpu(delta);
    if (messageTimer > 0) {
      messageTimer -= delta;
      if (messageTimer <= 0) message.textContent = "";
    }
  }
  if (flashTimer > 0) {
    flashTimer -= delta;
    if (flashTimer <= 0) damageFlash.style.opacity = "0";
  }
  renderer.render(scene, camera);
}

function beginMatch() {
  keys.clear();
  player.position.copy(PLAYER_SPAWN);
  player.position.y = getGroundHeight(player.position.x, player.position.z) ?? 0;
  player.velocity.set(0, 0, 0);
  player.velocityY = 0;
  player.slideTimer = 0;
  player.slideCooldown = 0;
  player.slideAmount = 0;
  jumpQueued = false;
  jumpConsumed = false;
  slideQueued = false;
  player.health = MAX_HEALTH;
  player.score = 0;
  player.yaw = -Math.PI / 2;
  player.pitch = 0;
  player.respawnTimer = 0;
  cpu.score = 0;
  respawnCpu();
  updateScore();
  setPlayerHealth(MAX_HEALTH);
  resultScreen.hidden = true;
  startScreen.hidden = true;
  playing = true;
  showMessage("FIGHT!", 1.5);
  renderer.domElement.requestPointerLock();
}

function onResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
}

window.addEventListener("resize", onResize);
window.addEventListener("keydown", (event) => {
  const code = getKeyCode(event);
  keys.add(code);
  if (code === "Space") {
    event.preventDefault();
    jumpQueued = true;
  }
  if (code === "KeyC" && !event.repeat) {
    event.preventDefault();
    slideQueued = true;
  }
}, { capture: true });
window.addEventListener("keyup", (event) => {
  const code = getKeyCode(event);
  keys.delete(code);
  if (code === "Space") {
    jumpQueued = false;
    jumpConsumed = false;
  }
}, { capture: true });
window.addEventListener("blur", () => {
  keys.clear();
  jumpQueued = false;
  jumpConsumed = false;
  slideQueued = false;
});
window.addEventListener("mousemove", (event) => {
  if (!playing || !document.pointerLockElement) return;
  player.yaw -= event.movementX * 0.0022;
  player.pitch = THREE.MathUtils.clamp(player.pitch - event.movementY * 0.0022, -1.35, 1.35);
});
window.addEventListener("mousedown", (event) => {
  if (event.button === 0) shoot();
});
document.addEventListener("pointerlockchange", () => {
  if (playing && !document.pointerLockElement && resultScreen.hidden) {
    showMessage("PAUSED — CLICK TO RESUME", 30);
  }
});
renderer.domElement.addEventListener("click", () => {
  if (playing && !document.pointerLockElement) renderer.domElement.requestPointerLock();
});
startButton.addEventListener("click", beginMatch);
document.querySelector("#restart-button").addEventListener("click", beginMatch);

new STLLoader().load(
  new URL("./data/arena.stl", import.meta.url).href,
  (geometry) => {
    geometry.computeBoundingBox();
    const size = geometry.boundingBox.getSize(new THREE.Vector3());
    if (size.z < Math.min(size.x, size.y)) {
      geometry.rotateX(-Math.PI / 2);
    }
    geometry.computeBoundingBox();
    const bounds = geometry.boundingBox;
    geometry.translate(
      -(bounds.min.x + bounds.max.x) / 2,
      -bounds.min.y,
      -(bounds.min.z + bounds.max.z) / 2
    );
    geometry.computeVertexNormals();
    const material = new THREE.MeshStandardMaterial({
      color: 0x596b7d,
      roughness: 0.86,
      metalness: 0.05,
      side: THREE.DoubleSide
    });
    arena = new THREE.Mesh(geometry, material);
    arena.name = "arena-collision-mesh";
    scene.add(arena);
    collisionTargets.push(arena);
    player.position.y = getGroundHeight(player.position.x, player.position.z) ?? 0;
    cpu.position.y = getGroundHeight(cpu.position.x, cpu.position.z) ?? 0;
    createCpu();
    camera.position.set(player.position.x, player.position.y + 1.62, player.position.z);
    startButton.disabled = false;
    startButton.textContent = "ENTER THE ARENA";
    message.textContent = "";
    animate();
  },
  undefined,
  (error) => {
    console.error("Could not load data/arena.stl", error);
    startButton.textContent = "ARENA FAILED TO LOAD";
    loadError.hidden = false;
    loadError.textContent = "The arena file could not be loaded. Check that data/arena.stl is published with the site.";
  }
);
