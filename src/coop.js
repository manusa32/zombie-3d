// Co-op transport and host-authoritative room snapshots.
import { clamp, pushOut, rayDistance } from './world.js';
import { animate } from './characters.js';

const SNAPSHOT_INTERVAL = 0.08;
const INPUT_INTERVAL = 0.05;
const PLAYER_RADIUS = 0.4;

function makeRemotePlayer() {
  return {
    x: 0, z: 0, angle: Math.PI, moving: 0, hp: 100, maxHp: 100,
    ammo: 100, weapon: 'mg', cooldown: 0, reload: 0, reloadMul: 1,
    damage: 1, stamina: 100, hunger: 100, alive: true,
    ammoStore: { mg: 100, shotgun: 6 }
  };
}

export class CoopState {
  constructor(scene, room) {
    this.scene = scene;
    this.room = room;
    this.role = room.role;
    this.remotePlayer = null;
    this.remoteInput = null;
    this.snapshotTimer = 0;
    this.inputTimer = 0;
    this.reloadRequested = false;
    this.unsubscribe = room.onMessage((packet) => this.receive(packet));
  }

  ensureRemotePlayer() {
    if (!this.remotePlayer) {
      const player = this.scene.p;
      this.remotePlayer = makeRemotePlayer();
      this.remotePlayer.x = player.x - Math.cos(player.angle) * 1.4;
      this.remotePlayer.z = player.z + Math.sin(player.angle) * 1.4;
      pushOut(this.scene.obstacles, this.remotePlayer, PLAYER_RADIUS);
    }
    return this.remotePlayer;
  }

  dispose() {
    this.unsubscribe?.();
  }

  receive(packet) {
    if (this.role === 'host') {
      if (packet.type === 'peer-joined' && packet.role === 'guest') {
        this.ensureRemotePlayer();
      } else if (packet.type === 'peer-left' && packet.role === 'guest') {
        this.remotePlayer = null;
        this.remoteInput = null;
      } else if (packet.type === 'input' && packet.input && typeof packet.input === 'object') {
        this.ensureRemotePlayer();
        this.remoteInput = packet.input;
      } else if (packet.type === 'upgrade' && Number.isInteger(packet.index)) {
        this.scene.chooseUpgrade(packet.index);
      } else if (packet.type === 'pause') {
        this.scene.togglePause();
      } else if (packet.type === 'restart' && this.scene.phase === 'over') {
        this.scene.game.start(this.scene.constructor, this.room);
      }
    } else if (packet.type === 'state') {
      this.applyState(packet.state);
    }
  }

  update(dt) {
    if (this.role === 'host') this.updateRemotePlayer(dt);
    else this.sendInput(dt);

    this.snapshotTimer -= dt;
    if (this.role === 'host' && this.snapshotTimer <= 0) {
      this.snapshotTimer = SNAPSHOT_INTERVAL;
      this.room.send({ type: 'state', state: this.makeState() });
    }
  }

  updateRemotePlayer(dt) {
    const player = this.remotePlayer;
    if (!player || !player.alive || this.scene.phase !== 'playing') return;
    const input = this.remoteInput ?? {};
    const defs = this.scene.coopDefs;
    const weapon = defs.WEAPONS[input.weapon] ? input.weapon : player.weapon;
    if (weapon !== player.weapon) {
      player.weapon = weapon;
      player.ammo = player.ammoStore[weapon];
    }
    player.angle = Number.isFinite(input.angle) ? input.angle : player.angle;
    const forward = Number.isFinite(input.forward) ? clamp(input.forward, -1, 1) : 0;
    const strafe = Number.isFinite(input.strafe) ? clamp(input.strafe, -1, 1) : 0;
    player.moving = Math.min(1, Math.hypot(forward, strafe));
    const sprinting = Boolean(input.sprint) && player.stamina > 1 && player.moving > 0.1;
    player.stamina = clamp(player.stamina + (sprinting ? -26 : 16) * dt, 0, 100);
    const speed = defs.SPEED * (sprinting ? 1.6 : 1);
    const fx = Math.sin(player.angle);
    const fz = Math.cos(player.angle);
    player.x = clamp(player.x + (fx * forward - fz * strafe) * speed * dt, -defs.ARENA, defs.ARENA);
    player.z = clamp(player.z + (fz * forward + fx * strafe) * speed * dt, -defs.ARENA, defs.ARENA);
    pushOut(this.scene.obstacles, player, PLAYER_RADIUS);

    player.hunger = Math.max(0, player.hunger - 0.5 * (1 + player.moving * 0.5) * dt);
    if (player.hunger <= 0) player.hp = Math.max(0, player.hp - 2 * dt);
    if (player.hp <= 0) player.alive = false;

    if (input.reload && player.reload <= 0 && player.ammo < defs.WEAPONS[weapon].mag) {
      player.reload = defs.WEAPONS[weapon].reload * player.reloadMul;
    }
    if (player.reload > 0) {
      player.reload -= dt;
      if (player.reload <= 0) {
        player.reload = 0;
        player.ammo = defs.WEAPONS[weapon].mag;
        player.ammoStore[weapon] = player.ammo;
      }
    }
    player.cooldown -= dt;
    if (input.fire && player.cooldown <= 0 && player.reload <= 0) this.fireRemote(player, defs.WEAPONS[weapon]);
  }

  fireRemote(player, weapon) {
    if (player.ammo <= 0) {
      player.reload = weapon.reload * player.reloadMul;
      player.cooldown = 0.25;
      return;
    }
    player.ammo -= 1;
    player.ammoStore[player.weapon] = player.ammo;
    player.cooldown = weapon.gap;
    const ox = player.x;
    const oz = player.z;
    this.scene.makeNoise(ox, oz, weapon.noise);
    for (let pellet = 0; pellet < weapon.pellets; pellet += 1) {
      const angle = player.angle + (Math.random() - 0.5) * weapon.spread;
      const dx = Math.sin(angle);
      const dz = Math.cos(angle);
      let range = rayDistance(this.scene.obstacles, ox, oz, dx, dz, weapon.range);
      let target = null;
      for (const zombie of this.scene.zombies) {
        if (zombie.dead) continue;
        const rx = zombie.x - ox;
        const rz = zombie.z - oz;
        const along = rx * dx + rz * dz;
        if (along <= 0 || along >= range) continue;
        if (Math.abs(rx * dz - rz * dx) < zombie.radius * 1.25) {
          target = zombie;
          range = along;
        }
      }
      this.scene.spawnTracer(ox, oz, angle, Math.max(0.4, range), 1.35);
      if (target) this.scene.hitZombie(target, ox + dx * range, oz + dz * range, dx, dz, player.damage);
    }
  }

  sendInput(dt) {
    this.inputTimer -= dt;
    if (this.inputTimer > 0) return;
    this.inputTimer = INPUT_INTERVAL;
    const scene = this.scene;
    const intent = scene.coopIntent ?? { forward: 0, strafe: 0 };
    this.room.send({
      type: 'input',
      input: {
        forward: intent.forward,
        strafe: intent.strafe,
        angle: scene.p.angle,
        fire: scene.input.firing(),
        sprint: scene.input.sprint(),
        weapon: scene.p.weapon,
        reload: this.reloadRequested || scene.input.pressed.has('KeyR')
      }
    });
    this.reloadRequested = false;
  }

  makeState() {
    const scene = this.scene;
    return {
      wave: scene.wave, score: scene.score, kills: scene.kills, phase: scene.phase,
      nightVision: scene.nightVision,
      host: {
        x: scene.p.x, z: scene.p.z, angle: scene.p.angle, hp: scene.p.hp,
        maxHp: scene.p.maxHp, hunger: scene.p.hunger, stamina: scene.p.stamina,
        alive: scene.p.alive
      },
      guest: this.remotePlayer ? { ...this.remotePlayer, ammoStore: undefined } : null,
      zombies: scene.zombies.map((z) => ({
        id: z.id, kind: z.kind, x: z.x, z: z.z, hp: z.hp, dead: z.dead,
        alert: z.alert, yaw: z.rig.root.rotation.y, fall: z.fall,
        fallSide: z.fallSide, age: z.age, phase: z.phase, windup: z.windup,
        pace: z.windup > 0 || z.stagger > 0 ? 0 : z.alert ? 1 : 0.3,
        speed: z.speed
      })),
      pickups: scene.pickups.map((pickup) => ({
        id: pickup.id, kind: pickup.kind, x: pickup.x, z: pickup.z,
        age: pickup.age, ttl: pickup.ttl
      }))
    };
  }

  applyState(state) {
    if (!state || !Array.isArray(state.zombies) || !Array.isArray(state.pickups)) return;
    const scene = this.scene;
    const own = state.guest;
    if (own) {
      scene.p.x = own.x;
      scene.p.z = own.z;
      scene.p.angle = own.angle;
      scene.p.weapon = own.weapon;
      scene.p.ammo = own.ammo;
      scene.p.reload = own.reload;
      scene.p.hp = own.hp ?? scene.p.hp;
      scene.p.maxHp = own.maxHp ?? scene.p.maxHp;
      scene.p.hunger = own.hunger ?? scene.p.hunger;
      scene.p.stamina = own.stamina;
      scene.p.alive = own.alive;
      scene.p.moving = own.moving;
    }
    this.remotePlayer = state.host ?? null;
    scene.nightVision = state.nightVision ?? scene.nightVision;
    scene.wave = state.wave ?? scene.wave;
    scene.score = state.score ?? scene.score;
    scene.kills = state.kills ?? scene.kills;
    this.syncZombies(state.zombies);
    this.syncPickups(state.pickups);
    this.syncPhase(state.phase);
  }

  syncZombies(items) {
    const scene = this.scene;
    const ids = new Set(items.map((item) => item.id));
    for (const item of items) {
      let zombie = scene.zombies.find((candidate) => candidate.id === item.id);
      if (!zombie) {
        zombie = scene.spawnZombie(item.kind);
        zombie.id = item.id;
        scene.nextEntityId = Math.max(scene.nextEntityId, item.id + 1);
      }
      zombie.kind = item.kind;
      zombie.x = item.x;
      zombie.z = item.z;
      zombie.hp = item.hp;
      zombie.speed = item.speed;
      zombie.dead = item.dead;
      zombie.alert = item.alert;
      zombie.fall = item.fall;
      zombie.fallSide = item.fallSide;
      zombie.age = item.age;
      zombie.phase = item.phase;
      zombie.windup = item.windup;
      zombie.rig.root.position.set(item.x, item.dead ? -Math.max(0, item.age - 3) * 0.5 : 0, item.z);
      zombie.rig.root.rotation.y = item.yaw;
      zombie.bar.visible = !item.dead && item.hp < zombie.def.hp;
      const health = Math.max(0, item.hp / zombie.def.hp);
      zombie.barFill.scale.x = health;
      zombie.barFill.position.x = -(1 - health) * 0.35;
      if (item.dead) {
        zombie.rig.body.rotation.set(-(Math.PI / 2) * item.fall * 0.9, 0, -item.fallSide * (Math.PI / 2) * item.fall * 0.4);
      } else {
        animate(zombie.rig, item.phase + scene.time * item.speed * 2.5, item.pace, item.windup > 0 ? 1 - item.windup / 0.6 : 0);
      }
    }
    scene.zombies = scene.zombies.filter((zombie) => {
      if (ids.has(zombie.id)) return true;
      scene.root.remove(zombie.rig.root);
      return false;
    });
    scene.boss = scene.zombies.find((zombie) => zombie.def.boss && !zombie.dead) ?? null;
  }

  syncPickups(items) {
    const scene = this.scene;
    const ids = new Set(items.map((item) => item.id));
    for (const item of items) {
      let pickup = scene.pickups.find((candidate) => candidate.id === item.id);
      if (!pickup) {
        pickup = scene.spawnPickup(item.x, item.z, item.kind, item.ttl);
        pickup.id = item.id;
        scene.nextEntityId = Math.max(scene.nextEntityId, item.id + 1);
      }
      pickup.kind = item.kind;
      pickup.x = item.x;
      pickup.z = item.z;
      pickup.age = item.age;
      pickup.ttl = item.ttl;
      pickup.mesh.position.set(item.x, 0, item.z);
    }
    scene.pickups = scene.pickups.filter((pickup) => {
      if (ids.has(pickup.id)) return true;
      scene.root.remove(pickup.mesh);
      return false;
    });
  }

  syncPhase(phase) {
    const scene = this.scene;
    if (!phase || phase === scene.phase) return;
    if (phase === 'upgrade') {
      scene.phase = phase;
      scene.showUpgrade();
    } else if (phase === 'paused') {
      scene.phase = phase;
      scene.showOverlay('Paused', scene.summary(), 'play', () => this.room.send({ type: 'pause' }), 'Waiting for the host');
    } else if (phase === 'over') {
      scene.phase = phase;
      scene.showOverlay('Run ended', scene.summary(), 'refresh-cw', () => this.room.send({ type: 'restart' }), 'Ask the host to restart');
    } else if (phase === 'playing') {
      scene.clearOverlay();
      scene.phase = phase;
    }
  }
}
