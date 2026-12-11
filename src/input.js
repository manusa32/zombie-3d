// Keyboard, mouse, touch drag and the two on-screen sticks, merged into the few
// things the game reads: where to walk, how far to turn, whether to fire and
// single presses. Gameplay never asks which device the player is using.
//
// Looking around is the mouse, moving with or without a button held, a finger
// dragged across the screen, the right stick, or Q and E. A click on the play area
// locks the pointer so the cursor stays in the game; releasing it (Escape) pauses.

const GAME_KEYS = new Set([
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyR', 'KeyF', 'KeyP',
  'Digit1', 'Digit2', 'Digit3', 'ShiftLeft', 'ShiftRight',
  'Space', 'Enter', 'Escape'
]);

export function hasTouch() {
  return window.matchMedia('(any-pointer: coarse)').matches;
}

// An on-screen stick, 120px across. x and y run from -1 to 1, with y positive downwards.
class Stick {
  constructor(side) {
    this.x = 0;
    this.y = 0;
    this.pointerId = null;
    this.radius = 56;

    this.base = document.createElement('div');
    this.base.className = 'stick';
    this.base.style[side] = '24px';

    this.knob = document.createElement('div');
    this.knob.className = 'stick-knob';
    this.base.appendChild(this.knob);
    document.getElementById('hud').appendChild(this.base);

    this.base.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      // Captured, so a thumb that slides off the stick still reports its release.
      this.pointerId = event.pointerId;
      this.base.setPointerCapture(event.pointerId);
      this.track(event);
    });
    this.base.addEventListener('pointermove', (event) => {
      if (event.pointerId === this.pointerId) this.track(event);
    });
    for (const type of ['pointerup', 'pointercancel']) {
      this.base.addEventListener(type, (event) => {
        if (event.pointerId !== this.pointerId) return;
        this.pointerId = null;
        this.x = 0;
        this.y = 0;
        this.knob.style.transform = 'translate(0px, 0px)';
      });
    }
  }

  get active() {
    return this.pointerId !== null;
  }

  track(event) {
    const rect = this.base.getBoundingClientRect();
    let dx = event.clientX - (rect.left + rect.width / 2);
    let dy = event.clientY - (rect.top + rect.height / 2);
    const distance = Math.hypot(dx, dy);
    // Clamped to a circle, so diagonals are not faster than the axes.
    if (distance > this.radius) {
      dx = (dx / distance) * this.radius;
      dy = (dy / distance) * this.radius;
    }
    this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    this.x = dx / this.radius;
    this.y = dy / this.radius;
  }

  dispose() {
    this.base.remove();
  }
}

export class Input {
  constructor({ sticks = false, onUnlock = null } = {}) {
    this.stage = document.getElementById('stage');
    this.keys = new Set();
    this.pressed = new Set();  // single presses this frame
    this.tapped = false;       // a press on the play area this frame
    this.look = 0;             // sideways look this frame, in pixels, positive to the right
    this.mouseDown = false;
    this.fireHeld = false;     // the on-screen fire button
    this.sprintHeld = false;   // the on-screen sprint button
    this.drag = null;          // the pointer turning the view, if any
    this.lastX = 0;
    this.onUnlock = onUnlock;
    this.moveVector = { forward: 0, strafe: 0 };
    this.left = null;
    this.right = null;
    if (sticks && hasTouch()) {
      this.left = new Stick('left');
      this.right = new Stick('right');
    }

    this.onKeyDown = (event) => {
      // Text and buttons need their normal keyboard behaviour for room setup and
      // accessible HUD actions; gameplay still reads keys when the stage has focus.
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, button, a, [contenteditable="true"]')) return;
      if (GAME_KEYS.has(event.code)) event.preventDefault();
      this.keys.add(event.code);
      if (!event.repeat) this.pressed.add(event.code);
    };
    this.onKeyUp = (event) => this.keys.delete(event.code);
    // A key held as the page loses the keyboard would stay down for ever.
    this.onBlur = () => {
      this.keys.clear();
      this.mouseDown = false;
      this.drag = null;
    };
    this.onPointerMove = (event) => {
      // A mouse turns the view wherever it moves, pressed or not, locked or not.
      // A finger turns it while it drags.
      if (event.pointerType === 'mouse') {
        this.look += event.movementX;
      } else if (event.pointerId === this.drag) {
        this.look += event.clientX - this.lastX;
        this.lastX = event.clientX;
      }
    };
    this.onPointerDown = (event) => {
      this.tapped = true;
      this.drag = event.pointerId;
      this.lastX = event.clientX;
      if (event.pointerType === 'mouse') {
        this.mouseDown = true;
        // Locking the pointer keeps the cursor in the game and makes the mouse the look.
        if (!this.locked()) this.stage.requestPointerLock?.()?.catch?.(() => {});
      }
    };
    this.onPointerUp = (event) => {
      if (event.pointerType === 'mouse') this.mouseDown = false;
      if (event.pointerId === this.drag) this.drag = null;
    };
    this.onLockChange = () => {
      if (!this.locked() && this.onUnlock) this.onUnlock();
    };

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    document.addEventListener('pointerlockchange', this.onLockChange);
    this.stage.addEventListener('pointerdown', this.onPointerDown);
  }

  locked() {
    return document.pointerLockElement === this.stage;
  }

  held(...codes) {
    return codes.some((code) => this.keys.has(code)) ? 1 : 0;
  }

  /// Where the player walks: forward and strafe, each from -1 to 1, normalised.
  move() {
    let forward = this.held('KeyW', 'ArrowUp') - this.held('KeyS', 'ArrowDown');
    let strafe = this.held('KeyD', 'ArrowRight') - this.held('KeyA', 'ArrowLeft');
    if (this.left && this.left.active) {
      forward -= this.left.y;
      strafe += this.left.x;
    }
    const length = Math.hypot(forward, strafe);
    if (length > 1) {
      forward /= length;
      strafe /= length;
    }
    this.moveVector.forward = forward;
    this.moveVector.strafe = strafe;
    return this.moveVector;
  }

  /// How fast the view turns from Q and E and the right stick: -1 to 1, positive to the right.
  turnAxis() {
    let turn = this.held('KeyE') - this.held('KeyQ');
    if (this.right && this.right.active) turn += this.right.x;
    return Math.max(-1, Math.min(1, turn));
  }

  /// Whether the gun should be firing this frame.
  firing() {
    return this.keys.has('Space') || this.mouseDown || this.fireHeld;
  }

  /// Whether the survivor is asking to run: either shift key, or the button.
  sprint() {
    return this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.sprintHeld;
  }

  endFrame() {
    this.pressed.clear();
    this.tapped = false;
    this.look = 0;
  }

  dispose() {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    document.removeEventListener('pointerlockchange', this.onLockChange);
    this.stage.removeEventListener('pointerdown', this.onPointerDown);
    this.left?.dispose();
    this.right?.dispose();
    if (this.locked()) document.exitPointerLock();
  }
}
