// The town the fight happens in: a grid of houses with streets between them,
// wrecked cars, trees and street lamps, all built from geometry. Every solid
// piece is also listed as a flat box, which is what everything collides with.

import * as THREE from 'three';

export const ARENA = 40; // players and zombies stay within this distance of the middle

const CELL = 14;   // distance between house centres
const BLOCKS = 3;  // houses run from -BLOCKS to BLOCKS on both axes
const ROAD = 6;    // street width

export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/// Pushes a circle out of every box it overlaps, so walls slide rather than stop.
export function pushOut(obstacles, point, radius) {
  for (const box of obstacles) {
    const nearX = clamp(point.x, box.minX, box.maxX);
    const nearZ = clamp(point.z, box.minZ, box.maxZ);
    const dx = point.x - nearX;
    const dz = point.z - nearZ;
    const distance2 = dx * dx + dz * dz;
    if (distance2 >= radius * radius) continue;
    if (distance2 > 1e-8) {
      const distance = Math.sqrt(distance2);
      const push = (radius - distance) / distance;
      point.x += dx * push;
      point.z += dz * push;
    } else {
      // The centre is inside the box: leave by the nearest side.
      const left = point.x - box.minX;
      const right = box.maxX - point.x;
      const back = point.z - box.minZ;
      const front = box.maxZ - point.z;
      const least = Math.min(left, right, back, front);
      if (least === left) point.x = box.minX - radius;
      else if (least === right) point.x = box.maxX + radius;
      else if (least === back) point.z = box.minZ - radius;
      else point.z = box.maxZ + radius;
    }
  }
}

/// How far a ray from (x, z) along (dx, dz) travels before it meets a box, up to maxT.
export function rayDistance(obstacles, x, z, dx, dz, maxT) {
  let best = maxT;
  const ix = 1 / dx;
  const iz = 1 / dz;
  for (const box of obstacles) {
    const x0 = (box.minX - x) * ix;
    const x1 = (box.maxX - x) * ix;
    const z0 = (box.minZ - z) * iz;
    const z1 = (box.maxZ - z) * iz;
    const enter = Math.max(Math.min(x0, x1), Math.min(z0, z1), 0);
    const exit = Math.min(Math.max(x0, x1), Math.max(z0, z1));
    if (enter <= exit && enter < best) best = enter;
  }
  return best;
}

// A seeded generator, so the town is the same on every run.
function random(seed) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

function texture(size, paint, repeat = 1) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  paint(canvas.getContext('2d'), size);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(repeat, repeat);
  return map;
}

function speckle(g, size, colours, count, rand) {
  for (let i = 0; i < count; i++) {
    g.fillStyle = colours[Math.floor(rand() * colours.length)];
    g.fillRect(rand() * size, rand() * size, 2 + rand() * 4, 2 + rand() * 4);
  }
}

function facade(base, rand) {
  return texture(256, (g, s) => {
    g.fillStyle = base;
    g.fillRect(0, 0, s, s);
    speckle(g, s, ['#00000022', '#ffffff10'], 300, rand);
    for (let row = 0; row < 6; row++) {
      for (let col = 0; col < 4; col++) {
        g.fillStyle = rand() < 0.2 ? '#f0c66e' : '#0b0f16';
        g.fillRect(12 + col * 60, 14 + row * 40, 34, 22);
      }
    }
  });
}

/// Builds the town into `root` and returns the solid boxes it made.
export function buildTown(root) {
  const rand = random(20240917);
  const obstacles = [];
  const block = (minX, maxX, minZ, maxZ) => obstacles.push({ minX, maxX, minZ, maxZ });

  // Lawn and streets.
  const lawn = texture(256, (g, s) => {
    g.fillStyle = '#1d2a20';
    g.fillRect(0, 0, s, s);
    speckle(g, s, ['#24352a', '#16221a', '#2b3d2e', '#121a14'], 900, rand);
  }, 60);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(260, 260),
    new THREE.MeshStandardMaterial({ map: lawn, roughness: 1 })
  );
  ground.rotation.x = -Math.PI / 2;
  root.add(ground);

  const asphalt = new THREE.MeshStandardMaterial({
    map: texture(256, (g, s) => {
      g.fillStyle = '#262a31';
      g.fillRect(0, 0, s, s);
      speckle(g, s, ['#1d2026', '#31363e', '#2a2e36'], 700, rand);
    }, 12),
    roughness: 0.95
  });
  for (let i = -BLOCKS; i < BLOCKS; i++) {
    const at = (i + 0.5) * CELL;
    const roadZ = new THREE.Mesh(new THREE.PlaneGeometry(ROAD, 120), asphalt);
    roadZ.rotation.x = -Math.PI / 2;
    roadZ.position.set(at, 0.02, 0);
    const roadX = new THREE.Mesh(new THREE.PlaneGeometry(120, ROAD), asphalt);
    roadX.rotation.x = -Math.PI / 2;
    roadX.position.set(0, 0.02, at);
    root.add(roadZ, roadX);
  }

  // Houses, with a gap in the middle where the survivor starts.
  const roof = new THREE.MeshStandardMaterial({ color: 0x23262e, roughness: 1 });
  const walls = ['#4b4f5a', '#5a4e46', '#3e4a52', '#5b5c52'].map((base) => {
    return new THREE.MeshStandardMaterial({ map: facade(base, rand), roughness: 0.95 });
  });
  for (let i = -BLOCKS; i <= BLOCKS; i++) {
    for (let j = -BLOCKS; j <= BLOCKS; j++) {
      if (i === 0 && j === 0) continue;
      if (rand() < 0.12) continue; // an empty lot
      const w = 6 + rand() * 3;
      const d = 6 + rand() * 3;
      const h = 5 + rand() * 16;
      const cx = i * CELL + (rand() - 0.5) * 1.6;
      const cz = j * CELL + (rand() - 0.5) * 1.6;
      const wall = walls[Math.floor(rand() * walls.length)];
      // Box faces: +x, -x, +y, -y, +z, -z. The roof and floor take the plain material.
      const house = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [wall, wall, roof, roof, wall, wall]);
      house.position.set(cx, h / 2, cz);
      root.add(house);
      block(cx - w / 2, cx + w / 2, cz - d / 2, cz + d / 2);
    }
  }

  // Abandoned cars, parked along the streets.
  const glass = new THREE.MeshStandardMaterial({ color: 0x0c1218, roughness: 0.2, metalness: 0.3 });
  const tyre = new THREE.MeshStandardMaterial({ color: 0x0d0d0d, roughness: 0.9 });
  const wheel = new THREE.CylinderGeometry(0.36, 0.36, 0.3, 12).rotateZ(Math.PI / 2);
  const paints = ['#6e2121', '#2b4a66', '#5f5f55', '#3a5a3a', '#7d6b3f', '#8a8f96'];
  for (let n = 0; n < 18; n++) {
    const at = (Math.floor(rand() * BLOCKS * 2) - BLOCKS + 0.5) * CELL;
    const along = (rand() - 0.5) * 70;
    if (Math.abs(along) < 10) continue;
    const onRoadZ = rand() < 0.5;
    const offset = (rand() - 0.5) * 2;
    const x = onRoadZ ? at + offset : along;
    const z = onRoadZ ? along : at + offset;

    const car = new THREE.Group();
    const paint = new THREE.MeshStandardMaterial({
      color: paints[Math.floor(rand() * paints.length)],
      roughness: 0.6,
      metalness: 0.2
    });
    const body = new THREE.Mesh(new THREE.BoxGeometry(2, 0.9, 4.2), paint);
    body.position.y = 0.6;
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.7, 2.2), glass);
    cabin.position.set(0, 1.35, -0.2);
    car.add(body, cabin);
    for (const sx of [-1, 1]) {
      for (const sz of [-1.4, 1.4]) {
        const tire = new THREE.Mesh(wheel, tyre);
        tire.position.set(sx * 0.95, 0.36, sz);
        car.add(tire);
      }
    }
    car.position.set(x, 0, z);
    car.rotation.y = onRoadZ ? 0 : Math.PI / 2;
    root.add(car);

    const halfLong = 2.1;
    const halfWide = 1.0;
    const hx = onRoadZ ? halfWide : halfLong;
    const hz = onRoadZ ? halfLong : halfWide;
    block(x - hx, x + hx, z - hz, z + hz);
  }

  // Trees and street lamps at some of the crossings.
  const trunk = new THREE.CylinderGeometry(0.25, 0.32, 2.4, 8);
  const bark = new THREE.MeshStandardMaterial({ color: 0x3b2a1e, roughness: 1 });
  const crown = new THREE.SphereGeometry(1.6, 10, 8);
  const leaves = new THREE.MeshStandardMaterial({ color: 0x1e3324, roughness: 1 });
  const pole = new THREE.CylinderGeometry(0.07, 0.09, 4.2, 6);
  const iron = new THREE.MeshStandardMaterial({ color: 0x20242b, roughness: 0.6, metalness: 0.5 });
  const lampHead = new THREE.BoxGeometry(0.5, 0.12, 0.5);
  const bulbGeo = new THREE.SphereGeometry(0.22, 10, 8);
  const glow = new THREE.MeshBasicMaterial({ color: 0xffd9a0 });

  const crossings = [];
  for (let i = -BLOCKS; i < BLOCKS; i++) {
    for (let j = -BLOCKS; j < BLOCKS; j++) crossings.push([(i + 0.5) * CELL, (j + 0.5) * CELL]);
  }
  for (let i = crossings.length - 1; i > 0; i--) {
    const k = Math.floor(rand() * (i + 1));
    [crossings[i], crossings[k]] = [crossings[k], crossings[i]];
  }
  let placed = 0;
  for (const [x, z] of crossings) {
    if (Math.hypot(x, z) < 9) continue;
    placed++;
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    if (placed <= 16) {
      const t = new THREE.Mesh(trunk, bark);
      t.position.y = 1.2;
      const c = new THREE.Mesh(crown, leaves);
      c.position.y = 3.3;
      group.add(t, c);
      block(x - 0.3, x + 0.3, z - 0.3, z + 0.3);
    } else if (placed <= 26) {
      const p = new THREE.Mesh(pole, iron);
      p.position.y = 2.1;
      const head = new THREE.Mesh(lampHead, iron);
      head.position.y = 4.25;
      const bulb = new THREE.Mesh(bulbGeo, glow);
      bulb.position.y = 4.1;
      group.add(p, head, bulb);
      block(x - 0.15, x + 0.15, z - 0.15, z + 0.15);
    } else {
      break;
    }
    root.add(group);
  }

  return obstacles;
}
