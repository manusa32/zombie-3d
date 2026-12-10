// The title screen: the game's name and one way in. Any tap, Enter or Space
// starts the game, and the sound is unlocked on that same press, which iOS
// requires before any audio can play.

import * as THREE from 'three';
import { Scene } from '../scene.js';
import { addButton, addText, clearHUD } from '../hud.js';
import { registerIcons } from '../icons.js';
import { unlockAudio } from '../audio.js';
import { addFullscreenButton } from '../fullscreen.js';
import { Input, hasTouch } from '../input.js';
import { GameScene } from './GameScene.js';
import { readBest } from '../records.js';

export class BootScene extends Scene {
  create() {
    registerIcons(['play']);
    this.root.background = new THREE.Color(0x070a12);
    this.input = new Input();
    this.releaseFullscreen = addFullscreenButton({
      position: 'absolute', top: 'calc(env(safe-area-inset-top) + 14px)', right: '16px'
    });

    const text = {
      color: '#eef2ff',
      textShadow: '0 2px 8px rgba(0,0,0,0.85)',
      left: '0',
      right: '0',
      textAlign: 'center'
    };
    addText('ZOMBIE 3D', {
      ...text, top: '26%', fontSize: '44px', fontWeight: '900', letterSpacing: '4px'
    });
    addText('Hold the town. Keep moving.', {
      ...text, top: 'calc(26% + 60px)', fontSize: '16px', opacity: '0.8'
    });
    addButton({
      icon: 'play',
      label: 'Start',
      onPress: () => this.start(),
      style: { position: 'absolute', left: '50%', top: '50%', marginLeft: '-32px', marginTop: '-32px' }
    });
    addText(hasTouch() ? 'Tap to start' : 'Press Enter to start', {
      ...text, top: 'calc(50% + 48px)', fontSize: '15px', opacity: '0.75'
    });

    // What the last good run reached, and what this one can try.
    const best = readBest();
    if (best.score > 0) {
      addText(`Best  ${best.score}  ·  wave ${best.wave}`, {
        ...text, top: 'calc(50% + 76px)', fontSize: '16px', color: '#ffd24a'
      });
    }
    addText(
      hasTouch()
        ? 'Two guns · Run · A card between waves'
        : 'WASD move · Mouse look · Shift run · 1 / 2 guns · Space fire · R reload',
      { ...text, top: 'calc(26% + 92px)', fontSize: '13px', opacity: '0.62', left: '24px', right: '24px' }
    );
  }

  update() {
    const { input } = this;
    if (input.tapped || input.pressed.has('Enter') || input.pressed.has('Space')) {
      this.start();
      return;
    }
    input.endFrame();
  }

  start() {
    unlockAudio();
    this.game.start(GameScene);
  }

  dispose() {
    this.input.dispose();
    this.releaseFullscreen?.();
    clearHUD();
  }
}
