// The zombies, and the survivor's arms and gun as the player sees them.
//
// Each zombie is geometry under canvas-painted cloth and skin, jointed at the
// hips, knees, ankles, shoulders, elbows and neck. animate() poses it from a
// phase, so a walk, a lunge and a collapse each cost one call a frame.
//
// The player looks out of the survivor's own eyes, so the survivor is never drawn
// whole: createViewmodel() builds only the arms and the gun in the camera's
// space, and animateViewmodel() moves them with the stride, the breath and the
// recoil.
//
// Textures and materials are built once per look and shared by every rig of that
// kind, so a street of forty zombies still carries three sets of maps.

import * as THREE from 'three';

// ------------------------------------------------------------------- paint

const painted = new Map();

function hex(color) {
  return `#${color.toString(16).padStart(6, '0')}`;
}

// A tiny seeded generator, so one look always paints the same way.
function noise(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/// A cloth or skin surface: a base colour, a weave, wear patches, grime at the
/// hem, and blood where the look asks for it.
function surface(name, color, { wear = 34, blood = 0, weave = true, roughness = 0.9, seed = 11 } = {}) {
  const cached = painted.get(name);
  if (cached) return cached;

  const rand = noise(seed);
  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d');

  g.fillStyle = hex(color);
  g.fillRect(0, 0, size, size);

  if (weave) {
    g.globalAlpha = 0.05;
    g.fillStyle = '#ffffff';
    for (let x = 0; x < size; x += 4) g.fillRect(x, 0, 1, size);
    g.fillStyle = '#000000';
    for (let y = 0; y < size; y += 4) g.fillRect(0, y, size, 1);
  }

  for (let i = 0; i < wear; i++) {
    g.globalAlpha = 0.05 + rand() * 0.14;
    g.fillStyle = rand() < 0.55 ? '#000000' : '#ffffff';
    const w = 4 + rand() * 20;
    g.fillRect(rand() * size, rand() * size, w, w * (0.3 + rand() * 0.8));
  }

  // Grime and mud collect at the hem.
  g.globalAlpha = 0.2;
  g.fillStyle = '#0a0a08';
  g.fillRect(0, size * 0.84, size, size * 0.16);

  const tints = ['#5e0d10', '#43080c', '#7a1416', '#2a0508'];
  for (let i = 0; i < blood; i++) {
    g.globalAlpha = 0.35 + rand() * 0.4;
    g.fillStyle = tints[Math.floor(rand() * tints.length)];
    g.beginPath();
    g.arc(rand() * size, rand() * size, 2 + rand() * 8, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshStandardMaterial({ map, roughness });
  painted.set(name, material);
  return material;
}

const glows = new Map();
function glow(color) {
  let material = glows.get(color);
  if (!material) {
    material = new THREE.MeshBasicMaterial({ color });
    glows.set(color, material);
  }
  return material;
}

const GUNMETAL = surface('gunmetal', 0x1f242c, { weave: false, wear: 8, roughness: 0.45, seed: 31 });
const LEATHER = surface('leather', 0x4a3524, { weave: false, wear: 22, seed: 47 });
const ZOMBIE_WOUND = surface('wound', 0x4a0a0c, { weave: false, wear: 10, blood: 6, seed: 53 });
const SOLE = surface('sole', 0x17130f, { weave: false, wear: 6, roughness: 0.95, seed: 61 });
const MOUTH = surface('mouth', 0x2a0a0a, { weave: false, wear: 0, roughness: 0.7, seed: 71 });
const TEETH = surface('teeth', 0xcfc6a8, { weave: false, wear: 4, roughness: 0.6, seed: 73 });

// ---------------------------------------------------------------- geometry

/// A box with its own pivot: `drop` moves the box down inside its group, so a
/// limb hangs from its joint rather than from its middle.
function box(w, h, d, drop = 0) {
  const geometry = new THREE.BoxGeometry(w, h, d);
  if (drop) geometry.translate(0, drop, 0);
  return geometry;
}

const GEO = {
  pelvis: box(0.36, 0.26, 0.27),
  waist: box(0.37, 0.2, 0.26),
  torso: box(0.46, 0.5, 0.29),
  collar: box(0.32, 0.1, 0.3),
  neck: box(0.13, 0.14, 0.13),
  skull: new THREE.SphereGeometry(0.152, 16, 12),
  jaw: box(0.17, 0.09, 0.15),
  brow: box(0.26, 0.05, 0.07),
  eye: new THREE.SphereGeometry(0.026, 8, 6),
  hair: new THREE.SphereGeometry(0.16, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.58),
  upperArm: box(0.135, 0.32, 0.135, -0.16),
  foreArm: box(0.115, 0.3, 0.115, -0.15),
  hand: box(0.12, 0.14, 0.14),
  thigh: box(0.2, 0.46, 0.22, -0.23),
  shin: box(0.16, 0.44, 0.17, -0.22),
  foot: box(0.18, 0.1, 0.3),
  wound: box(0.2, 0.15, 0.03),
  gun: box(0.07, 0.11, 0.62),
  barrel: box(0.045, 0.05, 0.4),
  stock: box(0.06, 0.12, 0.24),
  mag: box(0.05, 0.17, 0.09),
  scope: box(0.05, 0.06, 0.18),
  nose: box(0.05, 0.07, 0.05),
  mouth: box(0.1, 0.022, 0.02),
  teeth: box(0.1, 0.03, 0.02),
  ear: new THREE.SphereGeometry(0.035, 8, 6),
  finger: box(0.024, 0.1, 0.024),
  sole: box(0.19, 0.04, 0.32),
  belt: box(0.4, 0.05, 0.29)
};

/// The machine gun: a long body, a heavy barrel with a heat shroud, a box of
/// rounds under it and a bipod folded under the shroud. It lies along +z with
/// its muzzle at the far end, so it can be turned into the hands.
function makeMachineGun() {
  const gun = new THREE.Group();
  const body = new THREE.Mesh(box(0.11, 0.15, 0.66), GUNMETAL);
  const shroud = new THREE.Mesh(box(0.15, 0.15, 0.34), GUNMETAL);
  shroud.position.set(0, 0.02, 0.4);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.5, 8).rotateX(Math.PI / 2), GUNMETAL);
  barrel.position.set(0, 0.02, 0.72);
  const boxMag = new THREE.Mesh(box(0.16, 0.2, 0.22), GUNMETAL);
  boxMag.position.set(0, -0.16, 0.05);
  const stock = new THREE.Mesh(box(0.07, 0.13, 0.3), LEATHER);
  stock.position.set(0, -0.01, -0.45);
  const grip = new THREE.Mesh(box(0.06, 0.14, 0.08), LEATHER);
  grip.position.set(0, -0.12, -0.22);
  const sight = new THREE.Mesh(box(0.04, 0.06, 0.06), GUNMETAL);
  sight.position.set(0, 0.11, 0.1);
  for (const side of [-0.09, 0.09]) {
    const leg = new THREE.Mesh(box(0.03, 0.18, 0.03), GUNMETAL);
    leg.position.set(side, -0.16, 0.36);
    leg.rotation.z = side * 0.4;
    gun.add(leg);
  }
  gun.add(body, shroud, barrel, boxMag, stock, grip, sight);
  return gun;
}

// -------------------------------------------------------------- zombie rig

function buildZombie(look) {
  const root = new THREE.Group();

  // `body` sits on the ground and is what tips a corpse over; `spine` pivots at
  // the hips, so a zombie can hunch without its legs leaving the pavement.
  const body = new THREE.Group();
  const spine = new THREE.Group();
  spine.position.y = 0.94;
  root.add(body);
  body.add(spine);

  const blood = look.blood ?? 0;
  const skin = surface(`skin:${look.skin}`, look.skin, {
    wear: 26, blood, weave: false, roughness: 0.86, seed: 5
  });
  const shirt = surface(`shirt:${look.shirt}`, look.shirt, { blood, seed: 13 });
  const pants = surface(`pants:${look.pants}`, look.pants, { blood, seed: 17, wear: 30 });
  const boots = surface(`boots:${look.boots}`, look.boots, { weave: false, wear: 18, roughness: 0.8, seed: 23 });

  const pelvis = new THREE.Mesh(GEO.pelvis, pants);
  const waist = new THREE.Mesh(GEO.waist, shirt);
  waist.position.y = 0.2;
  const torso = new THREE.Mesh(GEO.torso, shirt);
  torso.position.y = 0.42;
  const collar = new THREE.Mesh(GEO.collar, shirt);
  collar.position.y = 0.62;
  spine.add(pelvis, waist, torso, collar);
  const belt = new THREE.Mesh(GEO.belt, LEATHER);
  belt.position.y = 0.13;
  spine.add(belt);

  const neck = new THREE.Mesh(GEO.neck, skin);
  neck.position.y = 0.68;
  const head = new THREE.Group();
  head.position.y = 0.78;
  spine.add(neck, head);

  const skull = new THREE.Mesh(GEO.skull, skin);
  skull.scale.set(1, 1.06, 1.05);
  const jaw = new THREE.Mesh(GEO.jaw, skin);
  jaw.position.set(0, -0.09, 0.07);
  const brow = new THREE.Mesh(GEO.brow, skin);
  brow.position.set(0, 0.055, 0.135);
  head.add(skull, jaw, brow);

  // The face: a nose, a slack mouth with teeth showing, and ears.
  const nose = new THREE.Mesh(GEO.nose, skin);
  nose.position.set(0, -0.02, 0.15);
  const mouth = new THREE.Mesh(GEO.mouth, MOUTH);
  mouth.position.set(0, -0.078, 0.15);
  const teeth = new THREE.Mesh(GEO.teeth, TEETH);
  teeth.position.set(0, -0.07, 0.158);
  head.add(nose, mouth, teeth);
  for (const x of [-0.15, 0.15]) {
    const ear = new THREE.Mesh(GEO.ear, skin);
    ear.position.set(x, 0.01, 0);
    ear.scale.set(0.5, 1, 0.8);
    head.add(ear);
  }

  const eyes = glow(look.eye);
  for (const x of [-0.062, 0.062]) {
    const eye = new THREE.Mesh(GEO.eye, eyes);
    eye.position.set(x, 0.025, 0.132);
    head.add(eye);
  }
  const hair = new THREE.Mesh(
    GEO.hair,
    surface(`hair:${look.hair}`, look.hair, { weave: false, wear: 14, seed: 29 })
  );
  hair.position.y = 0.025;
  head.add(hair);

  // Arms: the sleeves are torn off, so the forearms are bare skin.
  const arms = [];
  const elbows = [];
  for (let i = 0; i < 2; i++) {
    const shoulder = new THREE.Group();
    shoulder.position.set((i === 0 ? -1 : 1) * 0.27, 0.58, 0);
    const upper = new THREE.Mesh(GEO.upperArm, shirt);
    const elbow = new THREE.Group();
    elbow.position.y = -0.32;
    const fore = new THREE.Mesh(GEO.foreArm, skin);
    const hand = new THREE.Mesh(GEO.hand, skin);
    hand.position.y = -0.32;
    elbow.add(fore, hand);
    for (const x of [-0.045, -0.015, 0.015, 0.045]) {
      const finger = new THREE.Mesh(GEO.finger, skin);
      finger.position.set(x, -0.12, 0);
      hand.add(finger);
    }
    shoulder.add(upper, elbow);
    spine.add(shoulder);
    arms.push(shoulder);
    elbows.push(elbow);
  }

  // Legs: the trousers are torn away below the knee.
  const legs = [];
  const knees = [];
  const feet = [];
  for (let i = 0; i < 2; i++) {
    const hip = new THREE.Group();
    hip.position.set((i === 0 ? -1 : 1) * 0.12, 0.92, 0);
    const thigh = new THREE.Mesh(GEO.thigh, pants);
    const knee = new THREE.Group();
    knee.position.y = -0.46;
    const shin = new THREE.Mesh(GEO.shin, skin);
    const foot = new THREE.Mesh(GEO.foot, boots);
    foot.position.set(0, -0.42, 0.06);
    const sole = new THREE.Mesh(GEO.sole, SOLE);
    sole.position.set(0, -0.07, 0);
    foot.add(sole);
    knee.add(shin, foot);
    hip.add(thigh, knee);
    body.add(hip);
    legs.push(hip);
    knees.push(knee);
    feet.push(foot);
  }

  // Two gashes across the torso and the side.
  const patch = new THREE.Mesh(GEO.wound, ZOMBIE_WOUND);
  patch.position.set(0.06, 0.44, 0.15);
  patch.rotation.z = 0.32;
  const second = new THREE.Mesh(GEO.wound, ZOMBIE_WOUND);
  second.position.set(-0.1, 0.18, 0.14);
  second.rotation.z = -0.6;
  second.scale.setScalar(0.7);
  const third = new THREE.Mesh(GEO.wound, ZOMBIE_WOUND);
  third.position.set(0.14, 0.52, 0.16);
  third.rotation.z = -0.2;
  third.scale.setScalar(0.5);
  const fourth = new THREE.Mesh(GEO.wound, ZOMBIE_WOUND);
  fourth.position.set(-0.16, 0.3, -0.14);
  fourth.rotation.set(0.3, 0, 0.5);
  fourth.scale.setScalar(0.8);
  spine.add(patch, second, third, fourth);

  return { root, body, spine, head, arms, elbows, legs, knees, feet, hunch: look.lean ?? 0 };
}

// ------------------------------------------------------------------- kinds
//
// `hp` is how many machine-gun rounds a body takes. A plain walker takes six,
// so a belt of a hundred is worth about sixteen of them; the runner and the
// fresh are quicker to drop, and the big ones take a lot of stopping.

export const ZOMBIES = {
  walker: {
    hp: 6, speed: 1.7, damage: 10, score: 10, scale: 1, lean: 0.2, radius: 0.42,
    look: {
      skin: 0x7c8b6a, shirt: 0x3b4a5c, pants: 0x2a2732, boots: 0x211d1a,
      hair: 0x241f1a, eye: 0xc8ff3a, blood: 4, lean: 0.2
    }
  },
  runner: {
    hp: 4, speed: 3.6, damage: 10, score: 15, scale: 0.95, lean: 0.34, radius: 0.4,
    look: {
      skin: 0x9aa586, shirt: 0x6b3b2c, pants: 0x33333a, boots: 0x27242a,
      hair: 0x171412, eye: 0xffee66, blood: 5, lean: 0.34
    }
  },
  brute: {
    hp: 26, speed: 1.2, damage: 26, score: 50, scale: 1.45, lean: 0.1, radius: 0.62,
    bulk: 1.16,
    look: {
      skin: 0x5f7160, shirt: 0x2e3b38, pants: 0x3b3328, boots: 0x241d16,
      hair: 0x100d0b, eye: 0xffcc33, blood: 8, lean: 0.1
    }
  },
  bloater: {
    hp: 14, speed: 1.0, damage: 22, score: 40, scale: 1.3, lean: 0.05, radius: 0.6,
    bulk: 1.28,
    look: {
      skin: 0x9aa88a, shirt: 0x5a5a3a, pants: 0x2c2a24, boots: 0x1a1714,
      hair: 0x2a2a20, eye: 0xa8ff40, blood: 9, lean: 0.05
    }
  },
  fresh: {
    hp: 5, speed: 2.5, damage: 12, score: 20, scale: 1, lean: 0.12, radius: 0.42,
    look: {
      skin: 0xb0a08a, shirt: 0xb8b4a8, pants: 0x2f3440, boots: 0x222222,
      hair: 0x3a2a1c, eye: 0xff5533, blood: 7, lean: 0.12
    }
  },
  hazmat: {
    hp: 10, speed: 1.5, damage: 14, score: 25, scale: 1.02, lean: 0.18, radius: 0.45,
    look: {
      skin: 0x6f8060, shirt: 0xc9b43a, pants: 0xc2ad33, boots: 0x2b2b2b,
      hair: 0x14110d, eye: 0xfff27a, blood: 5, lean: 0.18
    }
  },
  // The thing that comes every fifth wave: huge, fast once it is close, and it
  // knocks the survivor off their feet with one swing.
  boss: {
    hp: 60, speed: 2.2, damage: 30, score: 250, scale: 1.9, lean: 0.06, radius: 0.8,
    bulk: 1.3, boss: true,
    look: {
      skin: 0x6b6f52, shirt: 0x3a2020, pants: 0x241f22, boots: 0x1b1712,
      hair: 0x0d0b09, eye: 0xff3b1f, blood: 12, lean: 0.06
    }
  }
};

export function createZombie(kind) {
  const def = ZOMBIES[kind];
  const rig = buildZombie(def.look);
  const bulk = def.bulk ?? 1;
  rig.root.scale.set(def.scale * bulk, def.scale, def.scale * bulk);
  return rig;
}

// --------------------------------------------------------- zombie animation

/// Poses a zombie for one frame. `time` drives the stride, `amount` (0 to 1) how
/// much it is walking, and `action` how far it is into a lunge.
export function animate(rig, time, amount, action = 0) {
  const stride = Math.sin(time);
  const lift = Math.cos(time);

  // The leading leg swings forward while the other pushes back, and each knee
  // bends on the way through.
  rig.legs[0].rotation.x = -stride * 0.55 * amount;
  rig.legs[1].rotation.x = stride * 0.55 * amount;
  rig.knees[0].rotation.x = Math.max(0, -lift) * 1.05 * amount + 0.06;
  rig.knees[1].rotation.x = Math.max(0, lift) * 1.05 * amount + 0.06;
  rig.feet[0].rotation.x = -rig.knees[0].rotation.x * 0.45;
  rig.feet[1].rotation.x = -rig.knees[1].rotation.x * 0.45;

  // The hips rise on each step, and the shoulders rock with them.
  rig.body.position.y = Math.abs(lift) * 0.045 * amount;
  rig.body.rotation.z = stride * 0.03 * amount;

  // Hunched, arms out in front, and thrown higher on a lunge.
  rig.spine.rotation.set(
    -rig.hunch + Math.sin(time * 2) * 0.02 * amount,
    0,
    Math.sin(time * 0.7) * 0.06 + action * 0.08
  );
  rig.head.rotation.set(rig.hunch * 0.7 + Math.sin(time) * 0.05, 0, Math.sin(time * 0.8) * 0.12);
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? -1 : 1;
    rig.arms[i].rotation.set(
      -1.45 + Math.sin(time * 0.9 + i) * 0.12 - action * 0.35,
      side * 0.1,
      side * (0.18 + action * 0.12)
    );
    rig.elbows[i].rotation.x = -0.3 - action * 0.3;
  }
}

// ------------------------------------------------------------- viewmodel

const v = (x, y, z) => new THREE.Vector3(x, y, z);
const FORWARD = v(0, 0, 1);

/// A straight limb between two points: a box that lies along the line joining them.
function limb(from, to, thickness, material) {
  const direction = v(0, 0, 0).subVectors(to, from);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(thickness, thickness, direction.length()), material);
  mesh.position.copy(from).addScaledVector(direction, 0.5);
  mesh.quaternion.setFromUnitVectors(FORWARD, direction.normalize());
  return mesh;
}

/// The shotgun, in place of the machine gun: a fat barrel, a wooden stock and
/// the pump the off hand works between shots.
function makeShotgun() {
  const gun = new THREE.Group();
  const body = new THREE.Mesh(box(0.09, 0.13, 0.5), GUNMETAL);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.62, 8).rotateX(Math.PI / 2), GUNMETAL);
  barrel.position.set(0, 0.045, 0.5);
  const stock = new THREE.Mesh(GEO.stock, LEATHER);
  stock.position.set(0, -0.04, -0.42);
  const pump = new THREE.Mesh(box(0.1, 0.09, 0.16), LEATHER);
  pump.position.set(0, -0.07, 0.24);
  const shell = new THREE.Mesh(box(0.02, 0.05, 0.02), TEETH);
  shell.position.set(0.06, 0.0, 0.1);
  gun.add(body, barrel, stock, pump, shell);
  return gun;
}

/// The survivor's arms and gun, in the camera's space. Forward is -z, so the
/// gun is held out in front of the eye and a little below it. The camera carries
/// `root` every frame; `muzzle` is where the shot and its light begin. `kind` is
/// 'mg' or 'shotgun', the weapon the hands hold.
export function createViewmodel(kind = 'mg') {
  const root = new THREE.Group();
  const bob = new THREE.Group();
  root.add(bob);

  const sleeve = surface('survivor-sleeve', 0x465636, { seed: 13, wear: 30 });
  const skin = surface('survivor-skin', 0xc08a63, { weave: false, wear: 20, roughness: 0.86, seed: 5 });

  const weapon = kind === 'shotgun' ? makeShotgun() : makeMachineGun();
  weapon.rotation.y = Math.PI;
  weapon.position.set(0.2, -0.2, -0.5);
  bob.add(weapon);

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.02, kind === 'shotgun' ? 0.8 : 0.95);
  weapon.add(muzzle);

  // The flash out of the barrel: a cone, shown for the first moments of a shot.
  const flash = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.22, 8), glow(0xffc866));
  flash.position.set(0, 0, 0.12);
  flash.rotation.x = Math.PI / 2;
  flash.visible = false;
  muzzle.add(flash);

  // Both arms, shoulder to elbow to hand: a jacket's sleeves and bare hands.
  const arms = [
    { shoulder: v(0.24, -0.36, 0.1), elbow: v(0.34, -0.5, -0.14), hand: v(0.2, -0.24, -0.5) },
    { shoulder: v(-0.22, -0.36, 0.1), elbow: v(-0.14, -0.52, -0.12), hand: v(0.2, -0.2, -0.7) }
  ];
  for (const arm of arms) {
    bob.add(limb(arm.shoulder, arm.elbow, 0.13, sleeve), limb(arm.elbow, arm.hand, 0.11, sleeve));
    const fist = new THREE.Mesh(GEO.hand, skin);
    fist.position.copy(arm.hand);
    bob.add(fist);
  }

  return { root, bob, muzzle, flash };
}

/// Moves the viewmodel for one frame. The stride rocks it, the breath lifts it,
/// the recoil kicks the gun back and up, and the sway drifts it while the
/// survivor holds their breath or is grabbed. `walk`, `recoil` and `grip` run 0 to 1.
export function animateViewmodel(vm, time, walk, recoil, grip = 0) {
  const step = Math.sin(time * 8) * walk;
  const lift = Math.abs(Math.cos(time * 8)) * walk;
  const breath = Math.sin(time * 1.7) * 0.004;
  // A slow sway that a steady hand barely shows, and a jerk when the grip is lost.
  const sway = Math.sin(time * 0.9) * 0.006 + Math.sin(time * 3.1) * 0.002 * (1 - walk);
  const shake = grip * (Math.sin(time * 40) * 0.01);
  vm.bob.position.set(step * 0.016 + shake, breath - lift * 0.02 + sway, recoil * 0.035);
  vm.bob.rotation.set(recoil * 0.12 + grip * 0.06, sway * 2, step * 0.025);
  vm.flash.visible = recoil > 0.45;
  if (vm.flash.visible) vm.flash.scale.setScalar(0.8 + Math.random() * 0.5);
}

