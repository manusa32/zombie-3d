// The game itself: a night town, a survivor with a machine gun and a flashlight,
// and waves of zombies that come in faster, tougher and in greater numbers.
// Restarting is game.start(GameScene), which builds a fresh scene with nothing
// left over.

import * as THREE from 'three';
import { Scene } from '../scene.js';
import { addButton, addText, clearHUD } from '../hud.js';
import { registerIcons } from '../icons.js';
import { haptic } from '../haptics.js';
import { sfx, startAmbience, stopAmbience } from '../audio.js';
import { Input, hasTouch } from '../input.js';
import { addFullscreenButton } from '../fullscreen.js';
import { ARENA, buildTown, clamp, pushOut, rayDistance } from '../world.js';
import { ZOMBIES, animate, animateViewmodel, createViewmodel, createZombie } from '../characters.js';
import { readBest, saveBest } from '../records.js';
import { readChallenge, shareRun, submitRun } from '../online.js';
import { CoopState } from '../coop.js';

const MAX_HP = 100;
const SPEED = 5.4;
const TURN_RATE = 2.4; // radians a second, from Q and E or the right stick
const LOOK = 0.0035;   // radians a pixel of mouse or drag
const EYE = 1.62;      // the eye's height, in metres
const MAX_ZOMBIES = 40;
const HIT_ASSIST = 1.25;    // a bullet counts this much wider than a zombie's body
const SNAP_AIM = 0.12;      // radians: a touch shot turns onto a zombie this close
const STEP_DISTANCE = 1.9;  // metres walked between footfalls
const WINDUP = 0.6;         // seconds a zombie raises its arms before a bite
const MAX_EFFECTS = 160;
const MAX_HUNGER = 100;
const HUNGER_RATE = 0.5;    // hunger lost a second standing still; walking costs up to 50% more
const STARVE_DAMAGE = 2;    // health lost a second once hunger has run out
const FOOD_GAIN = 35;       // hunger a tin of food gives back
const MAX_STAMINA = 100;
const SPRINT_DRAIN = 26;    // stamina lost a second running
const STAMINA_REGEN = 16;   // stamina gained a second walking
const SPRINT_SPEED = 1.6;   // how much faster running is
const NIGHT_VISION = 20;    // seconds the goggles last
const BOSS_WAVE = 5;        // every fifth wave brings the big one
// The flashlight: a strong beam that reaches most of the way down a street, so
// the town can be read before the dead step out of the dark.
const FLASH_INTENSITY = 340;
const FLASH_DISTANCE = 64;
const FLASH_ANGLE = 0.6;

// The two guns. A shot from the shotgun is five pellets in a wide cone: short
// reach, a long break between shots and a slow reload.
const WEAPONS = {
  mg: {
    name: 'Machine gun', mag: 100, reload: 3.4, gap: 0.075, pellets: 1,
    spread: 0.055, range: 55, noise: 28, kick: 0.7
  },
  shotgun: {
    name: 'Shotgun', mag: 6, reload: 2.6, gap: 0.62, pellets: 5,
    spread: 0.17, range: 22, noise: 34, kick: 2.4
  }
};

// One of the three cards offered between waves.
const UPGRADES = [
  {
    icon: 'zap', title: 'Heavier rounds', detail: '+25% damage',
    apply(p) { p.damage *= 1.25; }
  },
  {
    icon: 'refresh-cw', title: 'Quick hands', detail: '20% faster reload',
    apply(p) { p.reloadMul *= 0.8; }
  },
  {
    icon: 'heart', title: 'Field dressing', detail: '+25 max health',
    apply(p) {
      p.maxHp += 25;
      p.hp = Math.min(p.maxHp, p.hp + 25);
    }
  }
];
const TEXT = { color: '#eef2ff', textShadow: '0 1px 4px rgba(0,0,0,0.85)' };

export class GameScene extends Scene {
  constructor(game, roomSession = null) {
    super(game);
    this.roomSession = roomSession;
  }

  create() {
    const { root } = this;
    registerIcons(['crosshair', 'flashlight', 'refresh-cw', 'pause', 'play', 'target', 'zap', 'heart', 'share-2', 'copy']);

    // Close, dark fog: the town fades into the night, and the dead come out of it.
    root.background = new THREE.Color(0x030409);
    root.fog = new THREE.Fog(0x030409, 9, 34);
    this.hemi = new THREE.HemisphereLight(0x6f86c4, 0x1a2214, 0.55);
    this.moon = new THREE.DirectionalLight(0x9fb0ee, 0.45);
    this.moon.position.set(-18, 30, 12);
    root.add(this.hemi, this.moon);

    this.obstacles = buildTown(root);

    // The survivor is seen through their own eyes: the arms and the gun are a
    // viewmodel the camera carries, and the flashlight and the muzzle light hang
    // from it, so they point wherever the view does. Both guns are built and the
    // one in hand is shown.
    this.viewmodels = { mg: createViewmodel('mg'), shotgun: createViewmodel('shotgun') };
    this.viewmodels.shotgun.root.visible = false;
    this.vm = this.viewmodels.mg;
    root.add(this.vm.root, this.viewmodels.shotgun.root);
    // The flashlight rides the camera rather than a gun, so it keeps lighting the
    // way ahead whichever weapon is in hand. A hidden gun still lights nothing.
    this.lightRig = new THREE.Group();
    root.add(this.lightRig);
    this.flash = new THREE.SpotLight(0xfff0c8, FLASH_INTENSITY, FLASH_DISTANCE, FLASH_ANGLE, 0.3, 1.3);
    this.flashTarget = new THREE.Object3D();
    this.flashTarget.position.set(0, -0.15, -12);
    this.lightRig.add(this.flash, this.flashTarget);
    this.flash.target = this.flashTarget;

    // The machine gun's own flash, lit for a few hundredths of a second a shot.
    this.muzzleLight = new THREE.PointLight(0xffd68a, 0, 9, 2);
    this.vm.muzzle.add(this.muzzleLight);

    this.p = {
      x: 0, z: 0, angle: Math.PI, hp: MAX_HP, maxHp: MAX_HP,
      ammo: WEAPONS.mg.mag, reload: 0, cooldown: 0,
      hurt: 0, flashOn: true, alive: true, fall: 0, moving: 0, hunger: MAX_HUNGER,
      weapon: 'mg', damage: 1, reloadMul: 1, stamina: MAX_STAMINA
    };
    // A full magazine for each gun, kept while the other is in hand.
    this.ammoStore = { mg: WEAPONS.mg.mag, shotgun: WEAPONS.shotgun.mag };
    this.reloadFor = WEAPONS.mg.reload;
    this.best = readBest();
    // The run a friend sent in a link to beat, if this game was opened from one.
    this.challenge = readChallenge();
    this.choices = [];
    this.boss = null;
    this.nightVision = 0;
    this.nvOn = false;
    this.gogglesT = 40;
    this.shake = 0;
    this.recoil = 0;
    this.grip = 0;    // how tight the survivor holds on after a grab
    this.boltIn = 0;  // seconds until the bolt clicks back after a shot
    this.time = 0;
    this.zombies = [];
    this.pickups = [];
    this.particles = [];
    this.tracers = [];
    this.casings = [];
    this.stepDist = 0; // metres walked since the last footfall
    this.score = 0;
    this.kills = 0;
    this.nextEntityId = 1;
    this.coopIntent = { forward: 0, strafe: 0 };

    this.wave = 0;
    this.intermission = 2;
    this.toSpawn = 0;
    this.spawnTimer = 0;
    this.spawnGap = 1.6;
    this.groan = 2;
    this.phase = 'playing';
    this.overlay = [];
    this.last = {};
    this.bannerT = 0;
    this.pools = [];      // blood on the road, kept for the run
    this.flicker = 0;     // seconds the flashlight is out
    this.beatT = 0;       // seconds until the next heartbeat
    this.beatPulse = 0;   // 1 on each beat, fading
    this.screamT = 0;     // seconds before a zombie may scream again

    // Shared resources for effects and pickups. Idle ones are not in the scene
    // graph, so dispose() frees them explicitly.
    this.owned = [];
    const own = (resource) => {
      this.owned.push(resource);
      return resource;
    };
    this.bloodGeo = own(new THREE.BoxGeometry(0.1, 0.1, 0.1));
    this.bloodMat = own(new THREE.MeshStandardMaterial({ color: 0x6e0b0e, roughness: 0.6 }));
    this.tracerGeo = own(new THREE.BoxGeometry(0.03, 0.03, 1));
    this.tracerMat = own(new THREE.MeshBasicMaterial({ color: 0xffe3a0 }));
    this.pickupGeo = own(new THREE.BoxGeometry(0.6, 0.12, 0.6));
    this.barGeo = own(new THREE.BoxGeometry(0.42, 0.13, 0.12));
    this.whiteMat = own(new THREE.MeshStandardMaterial({ color: 0xe9ecef, roughness: 0.7 }));
    this.redMat = own(new THREE.MeshStandardMaterial({ color: 0xc62828, roughness: 0.7 }));
    this.ammoMat = own(new THREE.MeshStandardMaterial({ color: 0xb08d3a, roughness: 0.6 }));
    this.darkMat = own(new THREE.MeshStandardMaterial({ color: 0x2a2116, roughness: 0.8 }));
    this.poolGeo = own(new THREE.CircleGeometry(0.6, 14));
    this.poolMat = own(new THREE.MeshStandardMaterial({
      color: 0x3a0709, roughness: 0.3, transparent: true, opacity: 0.85, depthWrite: false
    }));

    // The soft dark disc under each zombie, made once and shared by all of them.
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 64;
    shadowCanvas.height = 64;
    const sg = shadowCanvas.getContext('2d');
    const fade = sg.createRadialGradient(32, 32, 0, 32, 32, 32);
    fade.addColorStop(0, 'rgba(0,0,0,0.8)');
    fade.addColorStop(1, 'rgba(0,0,0,0)');
    sg.fillStyle = fade;
    sg.fillRect(0, 0, 64, 64);
    this.shadowGeo = own(new THREE.PlaneGeometry(1.3, 1.3).rotateX(-Math.PI / 2));
    this.shadowMat = own(new THREE.MeshBasicMaterial({
      map: own(new THREE.CanvasTexture(shadowCanvas)), transparent: true, depthWrite: false
    }));

    // Spent brass and the dust a bullet kicks off a wall.
    this.casingGeo = own(new THREE.BoxGeometry(0.018, 0.018, 0.045));
    this.casingMat = own(new THREE.MeshStandardMaterial({ color: 0xb8924a, metalness: 0.7, roughness: 0.35 }));
    this.dustGeo = own(new THREE.BoxGeometry(0.09, 0.09, 0.09));
    this.dustMat = own(new THREE.MeshStandardMaterial({ color: 0x8a847a, roughness: 1, transparent: true, opacity: 0.7 }));

    // Food: a tin with a paper band, dropped by the dead and left about the town.
    this.canGeo = own(new THREE.CylinderGeometry(0.1, 0.1, 0.22, 10));
    this.canMat = own(new THREE.MeshStandardMaterial({ color: 0x7a9bb0, metalness: 0.5, roughness: 0.4 }));
    this.canBandGeo = own(new THREE.CylinderGeometry(0.106, 0.106, 0.09, 10));
    // The paper band of a tin glows a little, so food can be found in the dark.
    this.canBandMat = own(new THREE.MeshBasicMaterial({ color: 0xe8bb52 }));

    // Night vision goggles: a strap and two lenses that glow in the dark.
    this.lensGeo = own(new THREE.CylinderGeometry(0.11, 0.11, 0.06, 10).rotateX(Math.PI / 2));
    this.lensMat = own(new THREE.MeshBasicMaterial({ color: 0x7ef0a0 }));
    this.strapGeo = own(new THREE.BoxGeometry(0.46, 0.07, 0.08));
    this.strapMat = own(new THREE.MeshStandardMaterial({ color: 0x24241f, roughness: 0.9 }));

    // A zombie's health, drawn above it once it has been hit.
    this.healthBarGeo = own(new THREE.PlaneGeometry(0.7, 0.09));
    this.barBackMat = own(new THREE.MeshBasicMaterial({
      color: 0x120a0c, transparent: true, opacity: 0.72, depthWrite: false
    }));
    this.barFillMat = own(new THREE.MeshBasicMaterial({ color: 0xd6452f, depthWrite: false }));

    this.muzzlePos = new THREE.Vector3();

    this.input = new Input({
      sticks: true,
      onUnlock: () => {
        // Releasing the mouse pauses the game, as a touch screen's pause does.
        if (this.phase === 'playing') this.togglePause();
      }
    });
    this.coopDefs = { WEAPONS, SPEED, ARENA };
    this.coop = this.roomSession ? new CoopState(this, this.roomSession) : null;
    this.buildHUD();
    startAmbience();

    // Tins are already lying about the town when the night starts, so the first
    // minutes are not spent with an empty stomach.
    if (this.coop?.role !== 'guest') {
      for (let i = 0; i < 12; i++) this.spawnFood();
    }
  }

  buildHUD() {
    const top = 'calc(env(safe-area-inset-top) + 14px)';
    const bottom = 'calc(env(safe-area-inset-bottom) + 24px)';
    const hud = document.getElementById('hud');

    this.vignette = document.createElement('div');
    Object.assign(this.vignette.style, {
      position: 'absolute', top: '0', right: '0', bottom: '0', left: '0',
      pointerEvents: 'none', opacity: '0',
      background: 'radial-gradient(ellipse at center, rgba(0,0,0,0) 45%, rgba(190,20,20,0.9) 100%)'
    });
    // A permanent darkness at the edges of the view, under the red hurt flash.
    this.dark = document.createElement('div');
    Object.assign(this.dark.style, {
      position: 'absolute', top: '0', right: '0', bottom: '0', left: '0',
      pointerEvents: 'none',
      background: 'radial-gradient(ellipse at center, rgba(0,0,0,0) 35%, rgba(0,0,0,0.85) 100%)'
    });
    hud.appendChild(this.dark);
    hud.appendChild(this.vignette);

    this.hpText = addText('', { ...TEXT, top, left: '16px' });
    this.hpBar = document.createElement('div');
    Object.assign(this.hpBar.style, {
      position: 'absolute', top: 'calc(env(safe-area-inset-top) + 42px)', left: '16px',
      width: '180px', height: '10px', borderRadius: '6px', overflow: 'hidden',
      background: 'rgba(255,255,255,0.18)'
    });
    this.hpFill = document.createElement('div');
    Object.assign(this.hpFill.style, {
      width: '100%', height: '100%', background: '#e0463c', transition: 'width 0.15s'
    });
    this.hpBar.appendChild(this.hpFill);
    hud.appendChild(this.hpBar);

    // Stamina for running, above the food, with the health bar at the top.
    this.staminaText = addText('', {
      ...TEXT, top: 'calc(env(safe-area-inset-top) + 58px)', left: '16px', fontSize: '13px'
    });
    this.staminaBar = document.createElement('div');
    Object.assign(this.staminaBar.style, {
      position: 'absolute', top: 'calc(env(safe-area-inset-top) + 78px)', left: '16px',
      width: '180px', height: '10px', borderRadius: '6px', overflow: 'hidden',
      background: 'rgba(255,255,255,0.18)'
    });
    this.staminaFill = document.createElement('div');
    Object.assign(this.staminaFill.style, {
      width: '100%', height: '100%', background: '#7ec8f0', transition: 'width 0.1s'
    });
    this.staminaBar.appendChild(this.staminaFill);
    hud.appendChild(this.staminaBar);

    this.foodText = addText('', {
      ...TEXT, top: 'calc(env(safe-area-inset-top) + 94px)', left: '16px', fontSize: '13px'
    });
    this.foodBar = document.createElement('div');
    Object.assign(this.foodBar.style, {
      position: 'absolute', top: 'calc(env(safe-area-inset-top) + 114px)', left: '16px',
      width: '180px', height: '10px', borderRadius: '6px', overflow: 'hidden',
      background: 'rgba(255,255,255,0.18)'
    });
    this.foodFill = document.createElement('div');
    Object.assign(this.foodFill.style, {
      width: '100%', height: '100%', background: '#d9a441', transition: 'width 0.3s'
    });
    this.foodBar.appendChild(this.foodFill);
    hud.appendChild(this.foodBar);

    // The thing that comes every fifth wave, with its health across the top.
    this.bossWrap = document.createElement('div');
    Object.assign(this.bossWrap.style, {
      position: 'absolute', top: 'calc(env(safe-area-inset-top) + 44px)', left: '50%',
      marginLeft: '-110px', width: '220px', height: '12px', borderRadius: '7px',
      overflow: 'hidden', background: 'rgba(255,255,255,0.16)',
      border: '1px solid rgba(255,120,60,0.7)', display: 'none'
    });
    this.bossFill = document.createElement('div');
    Object.assign(this.bossFill.style, {
      width: '100%', height: '100%', background: '#ff6a2a', transition: 'width 0.15s'
    });
    this.bossWrap.appendChild(this.bossFill);
    hud.appendChild(this.bossWrap);
    this.bossText = addText('', {
      ...TEXT, top: 'calc(env(safe-area-inset-top) + 60px)', left: '0', right: '0',
      textAlign: 'center', fontSize: '13px', color: '#ffb083', display: 'none'
    });

    this.nvText = addText('', {
      ...TEXT, bottom: 'calc(env(safe-area-inset-bottom) + 72px)', left: '0', right: '0',
      textAlign: 'center', fontSize: '16px', color: '#9bf0b0'
    });

    this.scoreText = addText('', { ...TEXT, top, left: '0', right: '0', textAlign: 'center' });
    if (this.roomSession) {
      this.roomHudText = addText(`ROOM ${this.roomSession.code} · ${this.roomSession.role.toUpperCase()}`, {
        ...TEXT, top: 'calc(env(safe-area-inset-top) + 198px)', right: '18px',
        textAlign: 'right', fontSize: '12px', color: '#9bf0b0'
      });
    }
    this.ammoText = addText('', {
      ...TEXT, bottom, left: '0', right: '0', textAlign: 'center', fontSize: '22px'
    });
    this.bannerText = addText('', {
      ...TEXT, top: '24%', left: '0', right: '0', textAlign: 'center',
      fontSize: '30px', fontWeight: '800'
    });

    // The radar: zombies and pickups the view from above cuts off at the edge
    // of the panel. A canvas, redrawn a few times a second.
    this.radar = document.createElement('canvas');
    this.radar.width = 208;
    this.radar.height = 208;
    Object.assign(this.radar.style, {
      position: 'absolute', top: 'calc(env(safe-area-inset-top) + 88px)', right: '18px',
      width: '104px', height: '104px', borderRadius: '50%',
      background: 'rgba(6,10,18,0.62)',
      border: '1px solid rgba(150,180,240,0.3)',
      pointerEvents: 'none'
    });
    hud.appendChild(this.radar);
    this.radarCtx = this.radar.getContext('2d');
    this.radarTimer = 0;

    // Hit sparks where a bullet landed, from a fixed ring of elements so a
    // burst of fire does not make and throw away elements every frame.
    this.marks = [];
    for (let i = 0; i < 10; i++) {
      const el = document.createElement('div');
      Object.assign(el.style, {
        position: 'absolute', left: '0', top: '0', width: '16px', height: '16px',
        margin: '-8px 0 0 -8px', borderRadius: '50%',
        border: '2px solid #eaf2ff', opacity: '0', pointerEvents: 'none'
      });
      hud.appendChild(el);
      this.marks.push({ el, x: 0, y: 0, life: 0, size: 16 });
    }
    this.markIndex = 0;
    this.screen = new THREE.Vector3();

    // The crosshair, where the gun points. It opens up while the gun kicks.
    this.crosshair = document.createElement('div');
    Object.assign(this.crosshair.style, {
      position: 'absolute', left: '50%', top: '50%', width: '18px', height: '18px',
      marginLeft: '-9px', marginTop: '-9px', borderRadius: '50%',
      border: '2px solid rgba(240,246,255,0.85)',
      boxShadow: '0 0 0 1px rgba(0,0,0,0.35)',
      background: 'radial-gradient(circle, #ffffff 0 1.5px, transparent 2.5px)',
      pointerEvents: 'none'
    });
    hud.appendChild(this.crosshair);

    addButton({
      icon: 'pause',
      label: 'Pause',
      onPress: () => this.togglePause(),
      style: { position: 'absolute', top, right: '16px' }
    });
    this.releaseFullscreen = addFullscreenButton({ position: 'absolute', top, right: '88px' });

    if (hasTouch()) {
      const low = 'calc(env(safe-area-inset-bottom) + 170px)';
      addButton({
        icon: 'crosshair',
        label: 'Fire',
        onPress: () => { this.input.fireHeld = true; },
        onRelease: () => { this.input.fireHeld = false; },
        style: { position: 'absolute', right: '36px', bottom: low, width: '96px', height: '96px' }
      });
      addButton({
        icon: 'refresh-cw',
        label: 'Reload',
        onPress: () => this.reload(),
        style: { position: 'absolute', right: '140px', bottom: low, width: '72px', height: '72px' }
      });
      addButton({
        icon: 'flashlight',
        label: 'Flashlight',
        onPress: () => this.toggleFlash(),
        style: { position: 'absolute', left: '36px', bottom: low, width: '72px', height: '72px' }
      });
      // Running: held down, the survivor runs until the stamina is spent.
      addButton({
        icon: 'zap',
        label: 'Sprint',
        onPress: () => { this.input.sprintHeld = true; },
        onRelease: () => { this.input.sprintHeld = false; },
        style: { position: 'absolute', left: '120px', bottom: low, width: '72px', height: '72px' }
      });
      // The other gun, above the reload.
      addButton({
        icon: 'target',
        label: 'Weapon',
        onPress: () => this.switchWeapon(this.p.weapon === 'mg' ? 'shotgun' : 'mg'),
        style: {
          position: 'absolute', right: '140px',
          bottom: 'calc(env(safe-area-inset-bottom) + 250px)', width: '72px', height: '72px'
        }
      });
    }
  }

  update(dt) {
    const { input } = this;
    this.time += dt;
    this.p.hurt = Math.max(0, this.p.hurt - dt);

    if (this.coop?.role === 'guest') {
      this.stepGuest(dt);
      this.coop.update(dt);
      this.updateCamera(dt);
      this.updateHUD(dt);
      input.endFrame();
      return;
    }

    if (this.phase === 'over') {
      this.updateDeath(dt);
      // Wait for the fall to finish, so a shot held through the death does not restart the game.
      const ready = this.p.fall >= 1 &&
        (input.tapped || input.pressed.has('Enter') || input.pressed.has('Space') || input.pressed.has('KeyR'));
      if (ready) {
        this.game.start(this.constructor, this.roomSession);
        return;
      }
    } else if (this.phase === 'paused') {
      if (input.pressed.has('Escape') || input.pressed.has('KeyP') || input.pressed.has('Enter')) this.resume();
    } else if (this.phase === 'upgrade') {
      if (input.pressed.has('Digit1')) this.chooseUpgrade(0);
      else if (input.pressed.has('Digit2')) this.chooseUpgrade(1);
      else if (input.pressed.has('Digit3')) this.chooseUpgrade(2);
    } else {
      this.step(dt);
    }

    this.updateCamera(dt);
    this.updateHUD(dt);
    this.coop?.update(dt);
    input.endFrame();
  }

  stepGuest(dt) {
    const { input, p } = this;
    if (this.phase === 'upgrade') {
      if (input.pressed.has('Digit1')) this.chooseUpgrade(0);
      else if (input.pressed.has('Digit2')) this.chooseUpgrade(1);
      else if (input.pressed.has('Digit3')) this.chooseUpgrade(2);
      return;
    }
    if (this.phase === 'over') {
      if (input.tapped || input.pressed.has('Enter') || input.pressed.has('Space') || input.pressed.has('KeyR')) {
        this.roomSession.send({ type: 'restart' });
      }
      return;
    }
    if (this.phase === 'paused') {
      if (input.pressed.has('Escape') || input.pressed.has('KeyP') || input.pressed.has('Enter')) this.togglePause();
      return;
    }
    if (input.pressed.has('Escape') || input.pressed.has('KeyP')) {
      this.togglePause();
      return;
    }
    this.updateAtmosphere(dt);
    this.updateNightVision(dt);
    if (input.pressed.has('KeyF')) this.toggleFlash();
    if (input.pressed.has('KeyR')) this.reload();
    if (input.pressed.has('Digit1')) this.switchWeapon('mg');
    if (input.pressed.has('Digit2')) this.switchWeapon('shotgun');

    p.angle -= input.look * LOOK + input.turnAxis() * TURN_RATE * dt;
    p.angle = Math.atan2(Math.sin(p.angle), Math.cos(p.angle));
    const move = input.move();
    this.coopIntent.forward = move.forward;
    this.coopIntent.strafe = move.strafe;
    p.moving = Math.min(1, Math.hypot(move.forward, move.strafe));
    const sprinting = input.sprint() && p.stamina > 1 && p.moving > 0.1;
    p.stamina = clamp(p.stamina + (sprinting ? -SPRINT_DRAIN : STAMINA_REGEN) * dt, 0, MAX_STAMINA);
    const speed = SPEED * (sprinting ? SPRINT_SPEED : 1);
    const fx = Math.sin(p.angle);
    const fz = Math.cos(p.angle);
    p.x = clamp(p.x + (fx * move.forward - fz * move.strafe) * speed * dt, -ARENA, ARENA);
    p.z = clamp(p.z + (fz * move.forward + fx * move.strafe) * speed * dt, -ARENA, ARENA);
    pushOut(this.obstacles, p, 0.4);

    p.cooldown -= dt;
    this.recoil = Math.max(0, this.recoil - dt * 7);
    if (this.muzzleLight.intensity > 0) this.muzzleLight.intensity = Math.max(0, this.muzzleLight.intensity - dt * 1400);
    if (input.firing() && p.cooldown <= 0 && p.reload <= 0) {
      const weapon = WEAPONS[p.weapon];
      p.cooldown = weapon.gap;
      this.recoil = weapon.kick;
      this.muzzleLight.intensity = 90;
      if (p.weapon === 'shotgun') sfx.shotgun(); else sfx.mg();
    }
    animateViewmodel(this.vm, this.time, p.moving, this.recoil, this.grip);
  }

  step(dt) {
    const { input, p } = this;
    if (input.pressed.has('Escape') || input.pressed.has('KeyP')) {
      this.togglePause();
      return;
    }
    if (input.pressed.has('KeyF')) this.toggleFlash();
    if (input.pressed.has('KeyR')) this.reload();
    if (input.pressed.has('Digit1')) this.switchWeapon('mg');
    if (input.pressed.has('Digit2')) this.switchWeapon('shotgun');
    this.updateAtmosphere(dt);
    this.updateNightVision(dt);
    this.updateSurvival(dt);

    // Turning: the mouse, a drag, the right stick, or Q and E. The view turns
    // about the survivor's own eyes. Facing is (sin a, cos a), and turning right
    // means a smaller angle.
    p.angle -= input.look * LOOK + input.turnAxis() * TURN_RATE * dt;
    p.angle = Math.atan2(Math.sin(p.angle), Math.cos(p.angle));

    // Walking: forward is where the view faces, strafing is across it, and the
    // town's walls and the edge of the arena stop the survivor.
    const move = input.move();
    const fx = Math.sin(p.angle);
    const fz = Math.cos(p.angle);
    const rx = -fz;
    const rz = fx;
    p.moving = Math.min(1, Math.hypot(move.forward, move.strafe));
    // Running is faster, and spends the stamina that fills up again when it stops.
    const sprinting = input.sprint() && p.stamina > 1 && p.moving > 0.1;
    p.stamina = clamp(p.stamina + (sprinting ? -SPRINT_DRAIN : STAMINA_REGEN) * dt, 0, MAX_STAMINA);
    const speed = SPEED * (sprinting ? SPRINT_SPEED : 1);
    p.x = clamp(p.x + (fx * move.forward + rx * move.strafe) * speed * dt, -ARENA, ARENA);
    p.z = clamp(p.z + (fz * move.forward + rz * move.strafe) * speed * dt, -ARENA, ARENA);
    pushOut(this.obstacles, p, 0.4);
    if (p.moving > 0.1) {
      this.stepDist += speed * p.moving * dt;
      if (this.stepDist >= STEP_DISTANCE) {
        this.stepDist = 0;
        sfx.step();
      }
    }
    animateViewmodel(this.vm, this.time, p.moving, this.recoil, this.grip);

    if (p.reload > 0) {
      const before = p.reload;
      p.reload -= dt;
      // The sounds of the reload, at the moments the hands make them: the old mag
      // comes out at the start, the new one goes in near the end.
      if (before > this.reloadFor * 0.85 && p.reload <= this.reloadFor * 0.85) sfx.magOut();
      if (before > this.reloadFor * 0.3 && p.reload <= this.reloadFor * 0.3) {
        sfx.magIn();
        if (p.weapon === 'shotgun') sfx.pump();
      }
      if (p.reload <= 0) {
        p.reload = 0;
        p.ammo = WEAPONS[p.weapon].mag;
        this.ammoStore[p.weapon] = p.ammo;
        sfx.bolt();
      }
    }
    p.cooldown -= dt;
    this.recoil = Math.max(0, this.recoil - dt * 7);
    this.grip = Math.max(0, this.grip - dt * 2.5);
    if (this.boltIn > 0) {
      this.boltIn -= dt;
      if (this.boltIn <= 0) sfx.bolt();
    }
    if (this.muzzleLight.intensity > 0) {
      this.muzzleLight.intensity = Math.max(0, this.muzzleLight.intensity - dt * 1400);
    }
    if (input.firing() && p.cooldown <= 0) this.fire();

    this.updateZombies(dt);
    this.updatePickups(dt);
    this.updateWaves(dt);
    this.updateEffects(dt);

    this.groan -= dt;
    if (this.groan <= 0) {
      this.groan = 1.5 + Math.random() * 2;
      if (this.zombies.some((z) => !z.dead && Math.hypot(z.x - p.x, z.z - p.z) < 22)) sfx.groan();
    }
  }

  fire() {
    const p = this.p;
    const def = WEAPONS[p.weapon];
    if (p.reload > 0) return;
    if (p.ammo <= 0) {
      this.reload();
      p.cooldown = 0.25;
      sfx.empty();
      return;
    }
    p.ammo -= 1;
    this.ammoStore[p.weapon] = p.ammo;
    p.cooldown = def.gap;
    this.recoil = def.kick;
    this.muzzleLight.intensity = 90;
    if (p.weapon === 'shotgun') sfx.shotgun();
    else sfx.mg();
    // The action cycles back a moment after the round leaves the barrel; the
    // machine gun cycles too fast for a sound of its own on every round.
    this.boltIn = p.weapon === 'shotgun' ? 0.24 : 0;

    // The shots start at the muzzle, so the rays and the tracers leave the gun.
    this.vm.muzzle.getWorldPosition(this.muzzlePos);
    const ox = this.muzzlePos.x;
    const oz = this.muzzlePos.z;
    // A shot is loud: every zombie within earshot turns towards the survivor.
    this.makeNoise(ox, oz, def.noise);

    for (let pellet = 0; pellet < def.pellets; pellet += 1) {
      const spread = (Math.random() - 0.5) * def.spread;
      const angle = this.input.fireHeld ? this.snapAim(p.angle + spread) : p.angle + spread;
      this.shootRay(ox, oz, angle, def);
    }
    this.ejectCasing();
  }

  /// One bullet or pellet: the nearest zombie the ray passes through, unless a
  /// wall comes first.
  shootRay(ox, oz, angle, def) {
    const p = this.p;
    const dx = Math.sin(angle);
    const dz = Math.cos(angle);
    let range = rayDistance(this.obstacles, ox, oz, dx, dz, def.range);
    const wall = range;
    let target = null;
    for (const zombie of this.zombies) {
      if (zombie.dead) continue;
      const rx = zombie.x - ox;
      const rz = zombie.z - oz;
      const along = rx * dx + rz * dz;
      if (along <= 0 || along >= range) continue;
      if (Math.abs(rx * dz - rz * dx) < zombie.radius * HIT_ASSIST) {
        target = zombie;
        range = along;
      }
    }
    this.spawnTracer(ox, oz, angle, Math.max(0.4, range), this.muzzlePos.y);
    if (target) {
      this.hitZombie(target, ox + dx * range, oz + dz * range, dx, dz, p.damage);
    } else if (wall < def.range) {
      this.spawnDebris(ox + dx * wall, this.muzzlePos.y, oz + dz * wall, 4, this.dustGeo, this.dustMat, 0.9, 0.5);
    }
  }

  /// Puts the other gun in the hands. Each gun keeps its own magazine, so a swap
  /// in the middle of a fight costs the moment it takes.
  switchWeapon(name) {
    const p = this.p;
    if (p.weapon === name || p.reload > 0) return;
    p.weapon = name;
    p.ammo = this.ammoStore[name];
    p.cooldown = 0.3;
    this.recoil = 0.4;
    this.vm.root.visible = false;
    this.vm = this.viewmodels[name];
    this.vm.root.visible = true;
    this.muzzleLight.removeFromParent();
    this.vm.muzzle.add(this.muzzleLight);
    sfx.magIn();
    haptic('tick');
  }

  /// Touch aim assist: a shot that is almost on a zombie turns onto it, so a thumb
  /// on a small screen does not have to be exact.
  snapAim(angle) {
    const p = this.p;
    let best = angle;
    let bestDiff = SNAP_AIM;
    for (const z of this.zombies) {
      if (z.dead) continue;
      const bearing = Math.atan2(z.x - p.x, z.z - p.z);
      const diff = Math.abs(Math.atan2(Math.sin(bearing - angle), Math.cos(bearing - angle)));
      if (diff < bestDiff && Math.hypot(z.x - p.x, z.z - p.z) < WEAPONS[p.weapon].range) {
        best = bearing;
        bestDiff = diff;
      }
    }
    return best;
  }

  /// The spent brass kicks out of the right side of the gun and bounces on the road.
  ejectCasing() {
    const cam = this.game.camera;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const at = cam.position.clone()
      .addScaledVector(right, 0.16)
      .addScaledVector(up, -0.08)
      .addScaledVector(forward, 0.35);
    const mesh = new THREE.Mesh(this.casingGeo, this.casingMat);
    mesh.position.copy(at);
    mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    this.root.add(mesh);
    this.casings.push({
      mesh,
      vel: right.multiplyScalar(1.4 + Math.random() * 0.6).addScaledVector(up, 1.6 + Math.random() * 0.8),
      spin: (Math.random() - 0.5) * 30,
      life: 1.6
    });
    if (this.casings.length > 12) this.root.remove(this.casings.shift().mesh);
  }

  reload() {
    const p = this.p;
    if (this.coop?.role === 'guest') {
      this.coop.reloadRequested = true;
      return;
    }
    const def = WEAPONS[p.weapon];
    if (p.reload > 0 || p.ammo === def.mag) return;
    this.reloadFor = def.reload * p.reloadMul;
    p.reload = this.reloadFor;
  }

  toggleFlash() {
    this.p.flashOn = !this.p.flashOn;
    this.flash.intensity = this.p.flashOn ? FLASH_INTENSITY : 0;
  }

  hitZombie(zombie, x, z, dx, dz, damage = 1) {
    zombie.hp -= damage;
    zombie.x += dx * 0.25;
    zombie.z += dz * 0.25;
    this.spawnBlood(x, 1.4, z, 5);
    const killed = zombie.hp <= 0;
    this.hitMark(x, 1.5 * zombie.def.scale, z, killed);
    if (killed) {
      this.killZombie(zombie, dx, dz);
    } else {
      zombie.stagger = 0.18;
      if (Math.random() < 0.3) this.spawnPool(zombie.x, zombie.z, 0.4);
      sfx.hit();
      haptic('tick');
    }
  }

  killZombie(zombie, dx, dz) {
    // It drops away from the shot: a bullet from the left tips it to the right.
    const yaw = zombie.rig.root.rotation.y;
    zombie.fallSide = dx * Math.cos(yaw) - dz * Math.sin(yaw) >= 0 ? 1 : -1;
    zombie.dead = true;
    zombie.bar.visible = false;
    zombie.age = 0;
    zombie.fall = 0;
    this.kills += 1;
    this.score += zombie.def.score;
    sfx.kill();
    haptic('impact');
    this.spawnBlood(zombie.x, 1, zombie.z, 14);
    this.spawnPool(zombie.x, zombie.z, 0.9);
    // The big one always leaves something behind to heal with.
    if (zombie.def.boss) {
      this.boss = null;
      this.spawnPickup(zombie.x, zombie.z, 'health', 60);
      this.spawnPickup(zombie.x + 1.2, zombie.z, 'ammo', 60);
      this.showBanner('Boss down', 2.5);
    } else if (Math.random() < 0.09) {
      const roll = Math.random();
      this.spawnPickup(zombie.x, zombie.z, roll < 0.35 ? 'health' : roll < 0.65 ? 'ammo' : 'food');
    }
  }

  hurtPlayer(amount) {
    const p = this.p;
    p.hp = Math.max(0, p.hp - amount);
    p.hurt = 0.45;
    this.shake = 0.35;
    this.grip = 1;
    sfx.gasp();
    sfx.hurt();
    haptic('impact');
    if (p.hp <= 0) this.die();
  }

  die() {
    this.p.alive = false;
    this.p.fall = 0;
    this.phase = 'over';
    const record = saveBest(this.score, this.wave);
    this.best = record;
    // A connected leaderboard gets the run; an unreachable one changes nothing.
    submitRun(this.score, this.wave);
    if (this.challenge &&
      (this.score > this.challenge.score || this.wave > this.challenge.wave)) {
      sfx.upgrade();
      this.showBanner('Challenge beaten!', 3);
    }
    if (record.isNew) {
      sfx.wave();
      this.showBanner('New best!', 3);
    }
    this.showOverlay(
      'You died',
      this.summary(),
      'refresh-cw',
      () => this.game.start(this.constructor, this.roomSession),
      hasTouch() ? 'Tap to try again' : 'Press Enter to try again',
      `Best  ${record.score}  ·  wave ${record.wave}`
    );
    // The run can be sent to a friend from here, with a link to beat.
    this.overlay.push(addButton({
      icon: 'share-2',
      label: 'Share run',
      onPress: () => { shareRun(this.score, this.wave); },
      style: { position: 'absolute', left: '50%', top: 'calc(44% + 116px)', marginLeft: '-32px' }
    }));
  }

  updateDeath(dt) {
    this.p.fall = Math.min(1, this.p.fall + dt * 1.5);
    this.updateEffects(dt);
  }

  togglePause() {
    if (this.coop?.role === 'guest') {
      this.roomSession.send({ type: 'pause' });
      return;
    }
    if (this.phase === 'playing') {
      this.phase = 'paused';
      this.showOverlay(
        'Paused',
        this.summary(),
        'play',
        () => this.resume(),
        hasTouch() ? 'Tap to resume' : 'Press Escape or Enter to resume'
      );
    } else if (this.phase === 'paused') {
      this.resume();
    }
  }

  resume() {
    this.clearOverlay();
    this.phase = 'playing';
  }

  showOverlay(title, detail, icon, onPress, hint, extra = '') {
    this.clearOverlay();
    // The overlay's buttons need the cursor, so let go of the mouse.
    document.exitPointerLock?.();
    const style = { ...TEXT, left: '0', right: '0', textAlign: 'center' };
    this.overlay.push(
      addText(title, { ...style, top: '28%', fontSize: '36px', fontWeight: '800' }),
      addText(detail, { ...style, top: 'calc(28% + 52px)', fontSize: '16px' }),
      addButton({
        icon,
        label: title,
        onPress,
        style: { position: 'absolute', left: '50%', top: '44%', marginLeft: '-32px' }
      }),
      addText(hint, { ...style, top: 'calc(44% + 84px)', fontSize: '15px', opacity: '0.75' })
    );
    if (extra) {
      this.overlay.push(addText(extra, {
        ...style, top: 'calc(28% + 78px)', fontSize: '16px', color: '#ffd24a'
      }));
    }
  }

  clearOverlay() {
    for (const element of this.overlay) element.remove();
    this.overlay = [];
  }

  summary() {
    return `Wave ${this.wave}  ·  Score ${this.score}  ·  Kills ${this.kills}`;
  }

  showBanner(text, seconds) {
    this.bannerT = seconds;
    this.setText(this.bannerText, 'banner', text);
  }

  updateZombies(dt) {
    const p = this.p;
    for (const z of this.zombies) {
      if (z.dead) {
        z.age += dt;
        z.fall = Math.min(1, z.fall + dt * 3);
        // It tips forward over its own feet, then sinks into the road.
        z.rig.body.rotation.set(-(Math.PI / 2) * z.fall * 0.9, 0, -z.fallSide * (Math.PI / 2) * z.fall * 0.4);
        z.rig.root.position.y = -Math.max(0, z.age - 3) * 0.5;
        continue;
      }

      const remote = this.coop?.role === 'host' && this.coop.remotePlayer?.alive
        ? this.coop.remotePlayer : null;
      const target = remote && Math.hypot(remote.x - z.x, remote.z - z.z) < Math.hypot(p.x - z.x, p.z - z.z)
        ? remote : p;
      const dx = target.x - z.x;
      const dz = target.z - z.z;
      const distance = Math.hypot(dx, dz);
      this.notice(z, distance, dx, dz, dt, target);
      let mx = distance > 0.001 ? dx / distance : 0;
      let mz = distance > 0.001 ? dz / distance : 0;
      // Pace: a zombie that has not noticed you drifts about slowly, and one that
      // is winding up to bite, or is staggering from a hit, does not move at all.
      let pace = 1;
      if (!z.alert) {
        z.wanderT -= dt;
        if (z.wanderT <= 0) {
          z.wanderT = 1.5 + Math.random() * 2.5;
          z.wander = Math.random() * Math.PI * 2;
        }
        mx = Math.sin(z.wander);
        mz = Math.cos(z.wander);
        pace = 0.3;
      }
      if (z.windup > 0 || z.stagger > 0) pace = 0;
      // Stuck on a corner: swing sideways for a moment, then head in again.
      if (z.turn > 0) {
        z.turn -= dt;
        const side = z.turnSide;
        const nx = mx * 0.3 - mz * side;
        const nz = mz * 0.3 + mx * side;
        mx = nx;
        mz = nz;
      }

      const startX = z.x;
      const startZ = z.z;
      // The big one charges the last few metres at a run.
      const charge = z.def.boss && z.alert && distance > 2 && distance < 9 ? 1.9 : 1;
      z.x += mx * z.speed * pace * charge * dt;
      z.z += mz * z.speed * pace * charge * dt;
      pushOut(this.obstacles, z, z.radius);
      if (Math.hypot(z.x - startX, z.z - startZ) < z.speed * pace * charge * dt * 0.25) {
        z.stuck += dt;
      } else {
        z.stuck = 0;
      }
      if (z.stuck > 0.5) {
        z.stuck = 0;
        z.turn = 1.2;
        z.turnSide = Math.random() < 0.5 ? -1 : 1;
      }
      z.x = clamp(z.x, -ARENA, ARENA);
      z.z = clamp(z.z, -ARENA, ARENA);
      // Facing the survivor once alerted, otherwise the way it is drifting.
      z.rig.root.rotation.y = z.alert ? Math.atan2(dx, dz) : Math.atan2(mx, mz);

      // Its health, above it only once it has been hit.
      const health = Math.max(0, z.hp / z.def.hp);
      z.bar.visible = health < 1;
      if (health < 1) {
        z.barFill.scale.x = health;
        z.barFill.position.x = -(1 - health) * 0.35;
      }

      z.cooldown -= dt;
      z.stagger = Math.max(0, z.stagger - dt);
      if (z.windup > 0) {
        // The wind-up: the arms come up, and the bite lands only if the survivor
        // is still close when it ends.
        z.windup -= dt;
        if (z.windup <= 0) {
          z.cooldown = 1.2;
          if (distance < 1.7 && target.alive) {
            sfx.grab();
            sfx.bite();
            haptic('bite');
            if (target === p) {
              this.hurtPlayer(z.def.damage);
            } else {
              target.hp = Math.max(0, target.hp - z.def.damage);
              target.alive = target.hp > 0;
            }
            // The big one throws its target off their feet and back.
            if (z.def.boss) {
              const away = Math.max(0.001, distance);
              target.x = clamp(target.x + (dx / away) * 2.4, -ARENA, ARENA);
              target.z = clamp(target.z + (dz / away) * 2.4, -ARENA, ARENA);
              pushOut(this.obstacles, target, 0.4);
              if (target === p) this.shake = 0.9;
            }
          }
        }
      } else if (z.alert && distance < 1.9 && z.cooldown <= 0 && target.alive && z.stagger <= 0) {
        z.windup = WINDUP;
      }
      const action = z.windup > 0 ? 1 - z.windup / WINDUP : 0;
      animate(z.rig, z.phase + this.time * z.speed * 2.5, pace, action);
    }

    // Zombies push each other apart so they do not stack into one body.
    const live = this.zombies.filter((z) => !z.dead);
    for (let i = 0; i < live.length; i++) {
      for (let j = i + 1; j < live.length; j++) {
        const a = live[i];
        const b = live[j];
        const ex = b.x - a.x;
        const ez = b.z - a.z;
        const min = a.radius + b.radius;
        const d2 = ex * ex + ez * ez;
        if (d2 > 1e-6 && d2 < min * min) {
          const d = Math.sqrt(d2);
          const push = ((min - d) * 0.5) / d;
          a.x -= ex * push;
          a.z -= ez * push;
          b.x += ex * push;
          b.z += ez * push;
        }
      }
    }
    for (const z of live) z.rig.root.position.set(z.x, 0, z.z);

    this.zombies = this.zombies.filter((z) => {
      if (!z.dead || z.age < 4) return true;
      this.root.remove(z.rig.root);
      return false;
    });
  }

  /// Whether a zombie notices the survivor. It sees them when they are close and
  /// in front of it, and hears them very close. Noticing takes a moment, so a
  /// zombie that spots you is not instant, and it sometimes screams as it does.
  notice(z, distance, dx, dz, dt, target = this.p) {
    if (z.alert) return;
    // Cosine of the angle between the selected survivor's view and the zombie.
    const inView = (-dx * Math.sin(target.angle) - dz * Math.cos(target.angle)) / (distance || 1);
    const seen = distance < 14 && inView > 0.2;
    const heard = distance < 5;
    if ((seen && Math.random() < dt) || (heard && Math.random() < dt * 2)) {
      z.alert = true;
      if (distance < 14 && this.screamT <= 0 && Math.random() < 0.35) {
        this.screamT = 5;
        sfx.scream();
      }
    }
  }

  /// A gunshot wakes every zombie within range of it.
  makeNoise(x, z, range) {
    for (const zombie of this.zombies) {
      if (!zombie.dead && Math.hypot(zombie.x - x, zombie.z - z) < range) zombie.alert = true;
    }
  }

  /// Blood on the road where something died or was hit. The newest stay; the
  /// oldest are taken away once there are too many.
  spawnPool(x, z, size) {
    const mesh = new THREE.Mesh(this.poolGeo, this.poolMat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 0.02 + Math.random() * 0.01, z);
    mesh.scale.setScalar(size * (0.7 + Math.random() * 0.6));
    this.root.add(mesh);
    this.pools.push(mesh);
    if (this.pools.length > 60) this.root.remove(this.pools.shift());
  }

  /// What makes the town feel close: a flashlight that stutters, and a heartbeat
  /// that quickens as the survivor weakens.
  updateAtmosphere(dt) {
    const p = this.p;
    this.screamT -= dt;

    if (p.flashOn) {
      // A dying bulb stutters now and then, but it no longer goes right out.
      this.flicker = Math.max(0, this.flicker - dt);
      if (this.flicker === 0 && Math.random() < dt * 0.12) this.flicker = 0.06 + Math.random() * 0.1;
    }
    this.flash.intensity = p.flashOn ? (this.flicker > 0 ? FLASH_INTENSITY * 0.35 : FLASH_INTENSITY) : 0;

    this.beatPulse = Math.max(0, this.beatPulse - dt * 3);
    if (p.alive && p.hp < 40) {
      this.beatT -= dt;
      if (this.beatT <= 0) {
        this.beatT = 0.45 + (p.hp / 40) * 0.5;
        this.beatPulse = 1;
        sfx.heartbeat();
        haptic('heartbeat');
      }
    }
  }

  /// The goggles: the night turns green and bright, the dark edge of the town
  /// pulls back and the view widens. It all goes back when they run out.
  applyNightVision(on) {
    if (this.nvOn === on) return;
    this.nvOn = on;
    this.hemi.intensity = on ? 2.2 : 0.55;
    this.moon.intensity = on ? 1.5 : 0.45;
    this.moon.color.set(on ? 0xa8ffb0 : 0x9fb0ee);
    this.root.fog.near = on ? 22 : 9;
    this.root.fog.far = on ? 74 : 34;
    this.root.fog.color.set(on ? 0x0b1a10 : 0x030409);
    this.root.background.set(on ? 0x0b1a10 : 0x030409);
    this.crosshair.style.borderColor = on ? 'rgba(150,255,170,0.95)' : 'rgba(240,246,255,0.85)';
  }

  updateNightVision(dt) {
    if (this.nightVision <= 0) {
      this.applyNightVision(false);
      return;
    }
    this.nightVision = Math.max(0, this.nightVision - dt);
    this.applyNightVision(true);
  }

  pickKind() {
    const roll = Math.random();
    const w = this.wave;
    if (w >= 3 && roll < 0.08) return 'brute';
    if (w >= 4 && roll < 0.14) return 'bloater';
    if (w >= 5 && roll < 0.2) return 'hazmat';
    if (w >= 2 && roll < 0.2 + Math.min(0.2, w * 0.03)) return 'runner';
    if (w >= 2 && roll < 0.42) return 'fresh';
    return 'walker';
  }

  spawnZombie(kind = this.pickKind()) {
    const def = ZOMBIES[kind];
    const angle = Math.random() * Math.PI * 2;
    const reach = 26 + Math.random() * 4;
    const x = clamp(this.p.x + Math.cos(angle) * reach, -ARENA + 1, ARENA - 1);
    const z = clamp(this.p.z + Math.sin(angle) * reach, -ARENA + 1, ARENA - 1);
    const rig = createZombie(kind);
    rig.root.position.set(x, 0, z);

    // Its health, drawn above it once it has been hit.
    const bar = new THREE.Group();
    bar.position.y = 2.02;
    bar.rotation.x = -0.8;
    bar.visible = false;
    const back = new THREE.Mesh(this.healthBarGeo, this.barBackMat);
    const fill = new THREE.Mesh(this.healthBarGeo, this.barFillMat);
    fill.position.z = 0.01;
    bar.add(back, fill);
    rig.root.add(bar);

    // A dark pool under the feet, so each zombie sits on the road rather than floating.
    const blob = new THREE.Mesh(this.shadowGeo, this.shadowMat);
    blob.position.y = 0.02;
    rig.root.add(blob);

    this.root.add(rig.root);
    const zombie = {
      id: this.nextEntityId++, kind, def, rig, x, z, bar, barFill: fill,
      hp: def.hp,
      speed: def.speed * (0.9 + Math.random() * 0.2),
      radius: def.radius,
      lean: def.lean,
      phase: Math.random() * 6,
      cooldown: 0.4,
      windup: 0,
      stagger: 0,
      // Most zombies notice at once; the rest have to see or hear you first.
      alert: Math.random() < 0.6,
      wander: Math.random() * Math.PI * 2,
      wanderT: Math.random() * 3,
      stuck: 0,
      turn: 0,
      turnSide: 1,
      dead: false,
      fallSide: 1,
      fall: 0,
      age: 0
    };
    this.zombies.push(zombie);
    if (def.boss) {
      this.boss = zombie;
      zombie.alert = true;
    }
    return zombie;
  }

  /// The big one, every fifth wave.
  spawnBoss() {
    this.spawnZombie('boss');
    sfx.boss();
    this.showBanner(`Wave ${this.wave}  ·  something big`, 3);
  }

  updateWaves(dt) {
    // Goggles turn up now and then, wherever the survivor is.
    this.gogglesT -= dt;
    if (this.gogglesT <= 0) {
      this.gogglesT = 55 + Math.random() * 40;
      this.spawnGoggles();
    }

    if (this.intermission > 0) {
      this.intermission -= dt;
      if (this.intermission <= 0) this.startWave();
    } else if (this.toSpawn > 0) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0 && this.zombies.length < MAX_ZOMBIES) {
        this.spawnZombie();
        this.toSpawn -= 1;
        this.spawnTimer = this.spawnGap;
      }
    } else if (!this.zombies.some((z) => !z.dead)) {
      // The wave is cleared: a choice of one card before the next begins.
      this.phase = 'upgrade';
      this.showUpgrade();
    }
  }

  /// The three cards offered between waves. A click or a key picks one.
  showUpgrade() {
    this.clearOverlay();
    document.exitPointerLock?.();
    const style = { ...TEXT, left: '0', right: '0', textAlign: 'center' };
    this.overlay.push(addText(`Wave ${this.wave} cleared`, {
      ...style, top: '18%', fontSize: '30px', fontWeight: '800'
    }));
    const tops = ['34%', '50%', '66%'];
    UPGRADES.forEach((item, i) => {
      const top = tops[i];
      this.overlay.push(
        addText(`${i + 1}.  ${item.title}`, {
          ...style, top, fontSize: '22px', fontWeight: '700'
        }),
        addText(item.detail, {
          ...style, top: `calc(${top} + 30px)`, fontSize: '15px', opacity: '0.82'
        }),
        addButton({
          icon: item.icon,
          label: `${item.title}: ${item.detail}`,
          onPress: () => this.chooseUpgrade(i),
          style: {
            position: 'absolute', left: '18px', top: `calc(${top} - 8px)`,
            width: '52px', height: '52px'
          }
        })
      );
    });
    this.overlay.push(addText(hasTouch() ? 'Tap a card' : 'Press 1, 2 or 3', {
      ...style, top: 'calc(66% + 96px)', fontSize: '15px', opacity: '0.72'
    }));
  }

  chooseUpgrade(index) {
    if (this.coop?.role === 'guest') {
      this.roomSession.send({ type: 'upgrade', index });
      return;
    }
    if (this.phase !== 'upgrade') return;
    const item = UPGRADES[index];
    if (!item) return;
    item.apply(this.p);
    if (this.coop?.remotePlayer) item.apply(this.coop.remotePlayer);
    this.clearOverlay();
    this.phase = 'playing';
    this.intermission = 3;
    sfx.upgrade();
    haptic('tick');
    this.showBanner(`${item.title}  ·  ${item.detail}`, 2.5);
  }

  startWave() {
    this.wave += 1;
    this.toSpawn = 5 + this.wave * 3;
    this.spawnGap = Math.max(0.45, 1.4 - this.wave * 0.1);
    this.spawnTimer = 0.5;
    // Food turns up all over the town before each wave, so a long night can be survived.
    for (let i = 0; i < 6 + Math.floor(this.wave * 1.5); i++) this.spawnFood();
    this.showBanner(`Wave ${this.wave}`, 2.5);
    sfx.wave();
    if (this.wave % BOSS_WAVE === 0) this.spawnBoss();
  }

  spawnPickup(x, z, kind, ttl = 25) {
    const group = new THREE.Group();
    if (kind === 'food') {
      const can = new THREE.Mesh(this.canGeo, this.canMat);
      can.position.y = 0.16;
      const band = new THREE.Mesh(this.canBandGeo, this.canBandMat);
      band.position.y = 0.16;
      group.add(can, band);
    } else if (kind === 'goggles') {
      const strap = new THREE.Mesh(this.strapGeo, this.strapMat);
      strap.position.y = 0.2;
      group.add(strap);
      for (const x of [-0.12, 0.12]) {
        const lens = new THREE.Mesh(this.lensGeo, this.lensMat);
        lens.position.set(x, 0.2, 0.1);
        group.add(lens);
      }
    } else {
      const base = new THREE.Mesh(this.pickupGeo, kind === 'health' ? this.whiteMat : this.ammoMat);
      base.position.y = 0.06;
      group.add(base);
      if (kind === 'health') {
        const bar = new THREE.Mesh(this.barGeo, this.redMat);
        bar.position.y = 0.13;
        const cross = bar.clone();
        cross.rotation.y = Math.PI / 2;
        group.add(bar, cross);
      } else {
        const stripe = new THREE.Mesh(this.barGeo, this.darkMat);
        stripe.position.y = 0.13;
        group.add(stripe);
      }
    }
    group.position.set(x, 0, z);
    this.root.add(group);
    const pickup = { id: this.nextEntityId++, kind, mesh: group, x, z, age: 0, ttl };
    this.pickups.push(pickup);
    return pickup;
  }

  /// A tin of food somewhere in the town, 10 to 34 metres out and never in a wall.
  spawnFood() {
    // The town holds only so many tins at once.
    if (this.pickups.length > 45) return;
    const angle = Math.random() * Math.PI * 2;
    const reach = 10 + Math.random() * 24;
    const at = {
      x: clamp(this.p.x + Math.cos(angle) * reach, -ARENA + 1, ARENA - 1),
      z: clamp(this.p.z + Math.sin(angle) * reach, -ARENA + 1, ARENA - 1)
    };
    pushOut(this.obstacles, at, 0.5);
    this.spawnPickup(at.x, at.z, 'food', 150);
  }

  /// Goggles somewhere in the town, 10 to 20 metres from the survivor.
  spawnGoggles() {
    const angle = Math.random() * Math.PI * 2;
    const reach = 10 + Math.random() * 10;
    const at = {
      x: clamp(this.p.x + Math.cos(angle) * reach, -ARENA + 1, ARENA - 1),
      z: clamp(this.p.z + Math.sin(angle) * reach, -ARENA + 1, ARENA - 1)
    };
    pushOut(this.obstacles, at, 0.5);
    this.spawnPickup(at.x, at.z, 'goggles', 70);
  }

  /// Hunger falls with time, faster when walking. Once it runs out, it eats away at health.
  updateSurvival(dt) {
    const p = this.p;
    if (!p.alive) return;
    p.hunger = Math.max(0, p.hunger - HUNGER_RATE * (1 + p.moving * 0.5) * dt);
    if (p.hunger <= 0) {
      p.hp = Math.max(0, p.hp - STARVE_DAMAGE * dt);
      if (p.hp <= 0) this.die();
    }
  }

  updatePickups(dt) {
    const p = this.p;
    this.pickups = this.pickups.filter((pickup) => {
      pickup.age += dt;
      pickup.mesh.rotation.y += dt * 1.5;
      const hostDistance = Math.hypot(pickup.x - p.x, pickup.z - p.z);
      const remote = this.coop?.role === 'host' ? this.coop.remotePlayer : null;
      const guestDistance = remote ? Math.hypot(pickup.x - remote.x, pickup.z - remote.z) : Infinity;
      const collectedByGuest = guestDistance < 1.1 && guestDistance < hostDistance;
      const near = hostDistance < 1.1 || collectedByGuest;
      if (!near && pickup.age <= pickup.ttl) return true;
      if (near) {
        if (pickup.kind === 'health') {
          if (collectedByGuest && remote) {
            remote.hp = Math.min(remote.maxHp, remote.hp + 25);
            remote.alive = remote.hp > 0;
          } else {
            p.hp = Math.min(p.maxHp, p.hp + 25);
          }
        } else if (pickup.kind === 'food') {
          if (collectedByGuest && remote) remote.hunger = Math.min(MAX_HUNGER, remote.hunger + FOOD_GAIN);
          else p.hunger = Math.min(MAX_HUNGER, p.hunger + FOOD_GAIN);
        } else if (pickup.kind === 'goggles') {
          this.nightVision = NIGHT_VISION;
          sfx.goggles();
          haptic('impact');
        } else {
          // Ammunition fills both guns for both survivors.
          this.ammoStore.mg = WEAPONS.mg.mag;
          this.ammoStore.shotgun = WEAPONS.shotgun.mag;
          p.ammo = this.ammoStore[p.weapon];
          if (remote) {
            remote.ammoStore.mg = WEAPONS.mg.mag;
            remote.ammoStore.shotgun = WEAPONS.shotgun.mag;
            remote.ammo = remote.ammoStore[remote.weapon];
          }
        }
        sfx.pickup();
      }
      this.root.remove(pickup.mesh);
      return false;
    });
  }

  /// Small pieces thrown out from one point: dust off a wall, blood, brass.
  spawnDebris(x, y, z, count, geo, mat, speed = 2, life = 0.6) {
    for (let i = 0; i < count && this.particles.length < MAX_EFFECTS; i++) {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.scale.setScalar(0.6 + Math.random() * 0.8);
      this.root.add(mesh);
      this.particles.push({
        mesh,
        vx: (Math.random() - 0.5) * speed,
        vy: 0.5 + Math.random() * speed,
        vz: (Math.random() - 0.5) * speed,
        life: life * (0.7 + Math.random() * 0.6)
      });
    }
  }

  spawnBlood(x, y, z, count) {
    for (let i = 0; i < count && this.particles.length < MAX_EFFECTS; i++) {
      const mesh = new THREE.Mesh(this.bloodGeo, this.bloodMat);
      mesh.position.set(x, y, z);
      mesh.scale.setScalar(0.5 + Math.random());
      this.root.add(mesh);
      this.particles.push({
        mesh,
        vx: (Math.random() - 0.5) * 4,
        vy: 2 + Math.random() * 3,
        vz: (Math.random() - 0.5) * 4,
        life: 0.8 + Math.random() * 0.6
      });
    }
  }

  spawnTracer(x, z, angle, length, y = 1.35) {
    const mesh = new THREE.Mesh(this.tracerGeo, this.tracerMat);
    mesh.scale.z = length;
    mesh.position.set(x + Math.sin(angle) * length / 2, y, z + Math.cos(angle) * length / 2);
    mesh.rotation.y = angle;
    this.root.add(mesh);
    this.tracers.push({ mesh, life: 0.05 });
  }

  updateEffects(dt) {
    this.casings = this.casings.filter((c) => {
      c.life -= dt;
      c.vel.y -= 9.8 * dt;
      c.mesh.position.addScaledVector(c.vel, dt);
      if (c.mesh.position.y < 0.02) {
        c.mesh.position.y = 0.02;
        c.vel.y *= -0.35;
        c.vel.x *= 0.6;
        c.vel.z *= 0.6;
      }
      c.mesh.rotation.y += c.spin * dt;
      if (c.life > 0) return true;
      this.root.remove(c.mesh);
      return false;
    });
    this.particles = this.particles.filter((q) => {
      q.life -= dt;
      q.vy -= 14 * dt;
      const m = q.mesh.position;
      m.x += q.vx * dt;
      m.y += q.vy * dt;
      m.z += q.vz * dt;
      if (m.y < 0.05) {
        m.y = 0.05;
        q.vx = 0;
        q.vy = 0;
        q.vz = 0;
      }
      if (q.life > 0) return true;
      this.root.remove(q.mesh);
      return false;
    });
    this.tracers = this.tracers.filter((t) => {
      t.life -= dt;
      if (t.life > 0) return true;
      this.root.remove(t.mesh);
      return false;
    });
  }

  updateCamera(dt) {
    const cam = this.game.camera;
    const p = this.p;
    this.shake = Math.max(0, this.shake - dt);

    // The eye is at the survivor's head. A hit jolts the view, and a fall drops
    // the eye to the pavement and rolls it over.
    // Head bob on each step, a jolt on a hit, and a slow drop and tilt on a fall.
    const eye = EYE - p.fall * 1.1;
    const step = Math.abs(Math.sin(this.time * 8)) * p.moving;
    const bob = Math.sin(this.time * 8) * 0.03 * p.moving;
    const jolt = this.shake * 0.08;
    cam.position.set(
      p.x + (Math.random() - 0.5) * jolt,
      eye + bob - step * 0.02 + (Math.random() - 0.5) * jolt,
      p.z + (Math.random() - 0.5) * jolt
    );
    cam.lookAt(p.x + Math.sin(p.angle) * 10, eye - 0.15, p.z + Math.cos(p.angle) * 10);
    cam.rotateZ(Math.sin(this.time * 4) * 0.01 * p.moving + p.fall * 1.3);

    // The guns and the arms ride the camera, and so does the flashlight.
    for (const rig of [this.viewmodels.mg.root, this.viewmodels.shotgun.root, this.lightRig]) {
      rig.position.copy(cam.position);
      rig.quaternion.copy(cam.quaternion);
    }

    // Goggles widen the view, and the town comes closer when they run out.
    const fov = this.baseFov + (this.nvOn ? 7 : 0);
    if (cam.fov !== fov) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
  }

  updateHUD(dt) {
    const p = this.p;
    let alive = 0;
    for (const z of this.zombies) if (!z.dead) alive += 1;

    this.setText(this.hpText, 'hp', `HP ${Math.ceil(p.hp)} / ${p.maxHp}`);
    this.hpFill.style.width = `${(p.hp / p.maxHp) * 100}%`;
    this.setText(this.staminaText, 'stamina', `Stamina ${Math.ceil(p.stamina)}`);
    this.staminaFill.style.width = `${(p.stamina / MAX_STAMINA) * 100}%`;
    this.staminaFill.style.background = p.stamina <= 15 ? '#e0463c' : '#7ec8f0';
    this.setText(this.foodText, 'food', `Food ${Math.ceil(p.hunger)}`);
    this.foodFill.style.width = `${(p.hunger / MAX_HUNGER) * 100}%`;
    this.foodFill.style.background = p.hunger <= 20 ? '#e0463c' : '#d9a441';
    this.setText(this.scoreText, 'score', `Wave ${this.wave}  ·  ${alive} left  ·  ${this.score}`);
    if (this.roomHudText) {
      const partner = this.coop?.remotePlayer;
      const partnerText = partner ? `Partner HP ${Math.ceil(partner.hp)}` : 'Waiting for teammate';
      this.setText(this.roomHudText, 'room', `ROOM ${this.roomSession.code} · ${partnerText}`);
    }
    const gun = WEAPONS[p.weapon];
    this.setText(this.ammoText, 'ammo',
      p.reload > 0 ? `Reloading ${gun.name}...` : `${gun.name}  ${p.ammo} / ${gun.mag}`);
    this.ammoText.style.color = p.ammo <= Math.ceil(gun.mag * 0.15) && p.reload <= 0 ? '#ff8a6a' : TEXT.color;
    // The boss's health across the top, while it is up.
    if (this.boss && !this.boss.dead) {
      this.bossWrap.style.display = 'block';
      this.bossText.style.display = 'block';
      this.bossFill.style.width = `${Math.max(0, this.boss.hp / this.boss.def.hp) * 100}%`;
      this.setText(this.bossText, 'boss', 'THE BIG ONE');
    } else {
      if (this.bossWrap.style.display !== 'none') {
        this.bossWrap.style.display = 'none';
        this.bossText.style.display = 'none';
        this.setText(this.bossText, 'boss', '');
      }
    }
    this.setText(this.nvText, 'nv', this.nightVision > 0 ? `Night vision ${Math.ceil(this.nightVision)}s` : '');
    // The red edge flashes when hit, and stays faintly on, pulsing with each
    // heartbeat, while the survivor is badly hurt.
    const low = p.hp < 40 ? 1 - p.hp / 40 : 0;
    const hurt = (p.hurt / 0.45) * 0.85;
    this.vignette.style.opacity = String(Math.min(1, Math.max(hurt, low * 0.4 + this.beatPulse * low * 0.35)));
    this.crosshair.style.transform = `scale(${(1 + this.recoil * 0.6).toFixed(3)})`;

    this.updateMarks(dt);
    this.radarTimer -= dt;
    if (this.radarTimer <= 0) {
      this.radarTimer = 0.08;
      this.drawRadar();
    }

    if (this.bannerT > 0) {
      this.bannerT -= dt;
      if (this.bannerT <= 0) this.setText(this.bannerText, 'banner', '');
    }
  }

  /// A ring where a bullet landed, on the spot in the world it hit: small and
  /// white for a hit, wide and gold for a kill.
  hitMark(x, y, z, killed) {
    this.screen.set(x, y, z).project(this.game.camera);
    const stage = this.game.stage;
    const mark = this.marks[this.markIndex];
    this.markIndex = (this.markIndex + 1) % this.marks.length;
    mark.x = (this.screen.x * 0.5 + 0.5) * stage.clientWidth;
    mark.y = (-this.screen.y * 0.5 + 0.5) * stage.clientHeight;
    mark.size = killed ? 24 : 15;
    mark.life = 1;
    Object.assign(mark.el.style, {
      width: `${mark.size}px`,
      height: `${mark.size}px`,
      margin: `${-mark.size / 2}px 0 0 ${-mark.size / 2}px`,
      borderColor: killed ? '#ffd24a' : '#eaf2ff'
    });
  }

  updateMarks(dt) {
    for (const mark of this.marks) {
      if (mark.life <= 0) {
        if (mark.el.style.opacity !== '0') mark.el.style.opacity = '0';
        continue;
      }
      mark.life -= dt * 3.5;
      const left = Math.max(0, mark.life);
      mark.el.style.opacity = String(left);
      const grow = 1 + (1 - left) * 1.1;
      mark.el.style.transform = `translate(${mark.x}px, ${mark.y}px) scale(${grow.toFixed(3)})`;
    }
  }

  /// Where a point in the world lands on the radar. Forward is up, so the radar
  /// turns with the view and the survivor stays at its middle.
  radarSpot(x, z) {
    const half = this.radar.width / 2;
    const scale = (half - 4) / 24;
    const dx = x - this.p.x;
    const dz = z - this.p.z;
    const a = this.p.angle;
    const forward = dx * Math.sin(a) + dz * Math.cos(a);
    const right = -dx * Math.cos(a) + dz * Math.sin(a);
    return [half + right * scale, half - forward * scale];
  }

  drawRadar() {
    const g = this.radarCtx;
    const size = this.radar.width;
    const half = size / 2;

    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, size, size);

    g.save();
    g.beginPath();
    g.arc(half, half, half - 3, 0, Math.PI * 2);
    g.clip();

    g.strokeStyle = 'rgba(140,180,240,0.2)';
    g.lineWidth = 2;
    for (const radius of [half - 3, (half - 3) * 0.6]) {
      g.beginPath();
      g.arc(half, half, radius, 0, Math.PI * 2);
      g.stroke();
    }
    g.beginPath();
    g.moveTo(half, 4);
    g.lineTo(half, size - 4);
    g.moveTo(4, half);
    g.lineTo(size - 4, half);
    g.strokeStyle = 'rgba(140,180,240,0.12)';
    g.stroke();

    for (const pickup of this.pickups) {
      if (pickup.kind === 'health') g.fillStyle = '#7ef0a0';
      else if (pickup.kind === 'goggles') g.fillStyle = '#9bf0b0';
      else g.fillStyle = '#e8c766';
      g.beginPath();
      const [sx, sy] = this.radarSpot(pickup.x, pickup.z);
      g.arc(sx, sy, 5, 0, Math.PI * 2);
      g.fill();
    }

    for (const z of this.zombies) {
      if (z.dead) continue;
      // Anything much bigger than a person is a danger worth its own colour.
      const big = z.def.scale > 1.2;
      g.fillStyle = z.def.boss ? '#ff2a1a' : big ? '#ff8a3d' : '#ff4b4b';
      g.beginPath();
      const [sx, sy] = this.radarSpot(z.x, z.z);
      g.arc(sx, sy, z.def.boss ? 9 : big ? 7 : 5, 0, Math.PI * 2);
      g.fill();
    }

    // The other survivor is a bright blue marker on the shared radar.
    const partner = this.coop?.remotePlayer;
    if (partner) {
      const [px, py] = this.radarSpot(partner.x, partner.z);
      g.fillStyle = '#58d8ff';
      g.beginPath();
      g.arc(px, py, 7, 0, Math.PI * 2);
      g.fill();
    }

    // The survivor, at the middle and pointing up the radar, where the view points.
    g.fillStyle = '#dff2ff';
    g.beginPath();
    g.moveTo(half, half - 13);
    g.lineTo(half - 8, half + 8);
    g.lineTo(half + 8, half + 8);
    g.closePath();
    g.fill();

    g.restore();
  }

  setText(element, key, value) {
    if (this.last[key] === value) return;
    this.last[key] = value;
    element.textContent = value;
  }

  resize(width, height) {
    // The vertical field of view widens on a tall phone so the sides stay in view,
    // within limits, so a wide window is not fish-eyed. The goggles widen it a
    // little further while they last (see updateCamera).
    const cam = this.game.camera;
    const vertical = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(36)) / (width / height));
    this.baseFov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(vertical), 55, 80);
    cam.fov = this.baseFov + (this.nvOn ? 7 : 0);
    cam.updateProjectionMatrix();
  }

  dispose() {
    this.coop?.dispose();
    this.input.dispose();
    this.releaseFullscreen?.();
    stopAmbience();
    clearHUD();
    for (const resource of this.owned) resource.dispose();
    this.overlay = [];
  }
}
