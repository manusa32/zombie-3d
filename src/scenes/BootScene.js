// The start screen: the game's name and everything reached from it, all inside
// the game itself. Play starts a run, How to play lists the controls, and
// Online shows the leaderboard and shares a run. Nothing here needs another app:
// the game plays with no connection, and a leaderboard is a bonus on top.
//
// The sound is unlocked on the first press, which iOS requires before any audio
// can play.

import * as THREE from 'three';
import { Scene } from '../scene.js';
import { addButton, addText, clearHUD } from '../hud.js';
import { registerIcons } from '../icons.js';
import { unlockAudio } from '../audio.js';
import { addFullscreenButton } from '../fullscreen.js';
import { Input, hasTouch } from '../input.js';
import { GameScene } from './GameScene.js';
import { readBest } from '../records.js';
import { fetchBoard, onlineReady, playerName, readChallenge, shareRun } from '../online.js';

const TEXT = {
  color: '#eef2ff',
  textShadow: '0 2px 8px rgba(0,0,0,0.85)',
  left: '0',
  right: '0',
  textAlign: 'center'
};

// A button of the default size, centred on the middle of the panel.
const centred = (top) => ({
  position: 'absolute', left: '50%', top, marginLeft: '-32px', marginTop: '-32px'
});

export class BootScene extends Scene {
  create() {
    registerIcons(['play', 'book-open', 'globe', 'chevron-left', 'share-2', 'refresh-cw']);
    this.root.background = new THREE.Color(0x070a12);
    this.input = new Input();
    this.releaseFullscreen = addFullscreenButton({
      position: 'absolute', top: 'calc(env(safe-area-inset-top) + 14px)', right: '16px'
    });
    this.menu = [];
    this.showMain();
  }

  /// Empties the layer, so the next panel draws on nothing but itself.
  clearMenu() {
    for (const element of this.menu) element.remove();
    this.menu = [];
  }

  showMain() {
    this.panel = 'main';
    this.clearMenu();
    const best = readBest();
    const challenge = readChallenge();
    this.menu.push(
      addText('ZOMBIE 3D', {
        ...TEXT, top: '15%', fontSize: '46px', fontWeight: '900', letterSpacing: '5px'
      }),
      addText('Hold the town. Keep moving.', {
        ...TEXT, top: 'calc(15% + 60px)', fontSize: '16px', opacity: '0.8'
      }),
      addButton({
        icon: 'play',
        label: 'Play',
        onPress: () => this.start(),
        style: centred('44%')
      }),
      addButton({
        icon: 'book-open',
        label: 'How to play',
        onPress: () => this.showHelp(),
        style: centred('56%')
      }),
      addButton({
        icon: 'globe',
        label: 'Online',
        onPress: () => this.showOnline(),
        style: centred('68%')
      }),
      addText(best.score > 0 ? `Best  ${best.score}  ·  wave ${best.wave}` : 'No run recorded yet', {
        ...TEXT, top: 'calc(68% + 50px)', fontSize: '16px', color: '#ffd24a'
      }),
      addText(
        challenge
          ? `A friend's run to beat: ${challenge.score}  ·  wave ${challenge.wave}`
          : hasTouch() ? 'Tap Play to start' : 'Press Enter to play',
        {
          ...TEXT,
          top: 'calc(68% + 78px)',
          fontSize: challenge ? '16px' : '13px',
          color: challenge ? '#9bf0b0' : '#eef2ff',
          opacity: challenge ? '1' : '0.6',
          left: '16px',
          right: '16px'
        }
      )
    );
  }

  showHelp() {
    this.panel = 'help';
    this.clearMenu();
    const lines = hasTouch()
      ? [
        'Left stick: walk',
        'Right stick: aim and turn',
        'Fire: shoot · Reload: new magazine',
        'Flashlight: light the way ahead',
        'Zap: run, which spends stamina',
        'Target: machine gun or shotgun',
        '',
        'Food, ammo and goggles lie about the town.',
        'Pick one card between the waves.',
        'Every fifth wave brings something big.'
      ]
      : [
        'WASD: walk · Shift: run',
        'Mouse: look around',
        'Space or left click: fire',
        'R: reload · F: flashlight',
        'Q / E: turn · 1 / 2: swap guns',
        'Esc or P: pause',
        '',
        'Food, ammo and goggles lie about the town.',
        'Pick one card between the waves.',
        'Every fifth wave brings something big.'
      ];
    this.menu.push(
      addText('How to play', { ...TEXT, top: '14%', fontSize: '34px', fontWeight: '800' }),
      addText(lines.join('\n'), {
        ...TEXT,
        top: '25%',
        fontSize: '15px',
        lineHeight: '1.75',
        whiteSpace: 'pre-line',
        left: '18px',
        right: '18px'
      }),
      addButton({
        icon: 'chevron-left',
        label: 'Back',
        onPress: () => this.showMain(),
        style: centred('76%')
      })
    );
  }

  showOnline() {
    this.panel = 'online';
    this.clearMenu();
    const best = readBest();
    this.boardText = addText('', {
      ...TEXT, top: '40%', fontSize: '15px', lineHeight: '1.7', whiteSpace: 'pre-line',
      left: '18px', right: '18px'
    });
    this.menu.push(
      addText('Online', { ...TEXT, top: '13%', fontSize: '36px', fontWeight: '800' }),
      addText(`You are ${playerName()}`, {
        ...TEXT, top: 'calc(13% + 48px)', fontSize: '15px', color: '#9bf0b0'
      }),
      addText(`Your best  ${best.score}  ·  wave ${best.wave}`, {
        ...TEXT, top: 'calc(13% + 74px)', fontSize: '15px', color: '#ffd24a'
      }),
      this.boardText,
      addButton({
        icon: 'share-2',
        label: 'Share my run',
        onPress: () => this.share(),
        style: centred('62%')
      }),
      addButton({
        icon: 'chevron-left',
        label: 'Back',
        onPress: () => this.showMain(),
        style: centred('76%')
      })
    );
    if (onlineReady()) {
      this.menu.push(addButton({
        icon: 'refresh-cw',
        label: 'Refresh',
        onPress: () => this.loadBoard(),
        style: centred('50%')
      }));
    }
    this.loadBoard();
  }

  /// Fills the leaderboard, or says plainly that none is connected. A run can
  /// still be shared with anyone, which needs no server at all.
  async loadBoard() {
    if (!onlineReady()) {
      this.boardText.textContent =
        'A leaderboard is not connected to this game yet.\n' +
        'Share a run with a friend instead: it needs no server.';
      return;
    }
    this.boardText.textContent = 'Loading the leaderboard...';
    try {
      const rows = await fetchBoard();
      if (this.panel !== 'online') return;
      this.boardText.textContent = rows.length
        ? rows.map((row, i) => `${i + 1}.  ${row.name}   ${row.score}  (wave ${row.wave})`).join('\n')
        : 'No runs on the leaderboard yet.\nYours could be the first.';
    } catch {
      if (this.panel !== 'online') return;
      this.boardText.textContent = 'The leaderboard could not be reached.\nThe game still plays.';
    }
  }

  async share() {
    const best = readBest();
    const sent = await shareRun(best.score, best.wave);
    if (this.panel === 'online' && this.boardText) {
      this.boardText.textContent = sent
        ? 'Your run is copied, ready to send to anyone.'
        : 'The run could not be shared from here.';
    }
  }

  update() {
    const { input } = this;
    if (this.panel === 'main') {
      if (input.pressed.has('Enter') || input.pressed.has('Space')) {
        this.start();
        return;
      }
    } else if (input.pressed.has('Escape')) {
      this.showMain();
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
    this.clearMenu();
    clearHUD();
  }
}
