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
import {
  createRoom as createOnlineRoom, fetchBoard, joinRoom as joinOnlineRoom, onlineReady,
  playerName, readChallenge, roomServerUrl, saveRoomServerUrl, shareRun
} from '../online.js';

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
    registerIcons(['play', 'book-open', 'globe', 'chevron-left', 'share-2', 'refresh-cw', 'users', 'copy', 'door-open', 'log-in']);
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
        icon: 'users',
        label: 'Room co-op',
        onPress: () => this.showRooms(),
        style: centred('55%')
      }),
      addButton({
        icon: 'share-2',
        label: 'Share my run',
        onPress: () => this.share(),
        style: centred('68%')
      }),
      addButton({
        icon: 'chevron-left',
        label: 'Back',
        onPress: () => this.showMain(),
        style: centred('84%')
      })
    );
    if (onlineReady()) {
      this.menu.push(addButton({
        icon: 'refresh-cw',
        label: 'Refresh',
        onPress: () => this.loadBoard(),
        style: { position: 'absolute', right: '20px', top: '48%', width: '48px', height: '48px' }
      }));
    }
    this.loadBoard();
  }

  showRooms() {
    this.panel = 'rooms';
    this.clearMenu();
    this.roomStatusText = addText('Paste the room relay URL, then host or join.', {
      ...TEXT, top: '69%', left: '18px', right: '18px', fontSize: '14px', lineHeight: '1.5'
    });
    this.roomServerInput = document.createElement('input');
    Object.assign(this.roomServerInput.style, {
      position: 'absolute', left: '50%', top: '32%', transform: 'translateX(-50%)',
      width: 'min(84vw, 380px)', height: '48px', padding: '0 14px', borderRadius: '10px',
      border: '1px solid rgba(220,230,255,0.45)', background: 'rgba(9,13,22,0.92)',
      color: '#eef2ff', font: '14px -apple-system, system-ui, sans-serif',
      userSelect: 'text', WebkitUserSelect: 'text', touchAction: 'manipulation'
    });
    this.roomServerInput.type = 'url';
    this.roomServerInput.placeholder = 'Relay URL (Cloudflare Worker)';
    this.roomServerInput.value = roomServerUrl();
    this.roomServerInput.setAttribute('aria-label', 'Room relay URL');

    this.roomCodeInput = document.createElement('input');
    Object.assign(this.roomCodeInput.style, {
      position: 'absolute', left: '50%', top: '42%', transform: 'translateX(-50%)',
      width: 'min(84vw, 380px)', height: '48px', padding: '0 14px', borderRadius: '10px',
      border: '1px solid rgba(220,230,255,0.45)', background: 'rgba(9,13,22,0.92)',
      color: '#eef2ff', font: '700 20px -apple-system, system-ui, sans-serif',
      textAlign: 'center', letterSpacing: '5px', textTransform: 'uppercase',
      userSelect: 'text', WebkitUserSelect: 'text', touchAction: 'manipulation'
    });
    this.roomCodeInput.type = 'text';
    this.roomCodeInput.maxLength = 6;
    this.roomCodeInput.autocomplete = 'off';
    this.roomCodeInput.spellcheck = false;
    this.roomCodeInput.placeholder = 'ROOM CODE';
    this.roomCodeInput.setAttribute('aria-label', 'Six-character room code');
    this.roomCodeInput.addEventListener('input', () => {
      this.roomCodeInput.value = this.roomCodeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    });
    this.roomCodeInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') this.joinRoomFromMenu();
    });

    this.menu.push(
      addText('Room co-op', { ...TEXT, top: '10%', fontSize: '34px', fontWeight: '800' }),
      addText('Both players use the same relay URL; share the six-character room code.', {
        ...TEXT, top: '19%', left: '16px', right: '16px', fontSize: '14px', opacity: '0.82'
      }),
      this.roomServerInput,
      this.roomCodeInput,
      this.roomStatusText,
      addButton({
        icon: 'door-open', label: 'Create room', onPress: () => this.createRoomFromMenu(),
        style: centred('53%')
      }),
      addButton({
        icon: 'log-in', label: 'Join room', onPress: () => this.joinRoomFromMenu(),
        style: centred('63%')
      }),
      addButton({
        icon: 'copy', label: 'Share room code', onPress: () => this.copyRoomCode(),
        style: { ...centred('76%'), width: '48px', height: '48px', marginLeft: '-24px', marginTop: '-24px', display: 'none' }
      }),
      addButton({
        icon: 'play', label: 'Start co-op', onPress: () => this.startRoom(),
        style: { ...centred('84%'), width: '48px', height: '48px', marginLeft: '-24px', marginTop: '-24px', display: 'none' }
      }),
      addButton({
        icon: 'chevron-left', label: 'Back', onPress: () => this.leaveRoomMenu(),
        style: { ...centred('92%'), width: '48px', height: '48px', marginLeft: '-24px', marginTop: '-24px' }
      })
    );
    this.roomCopyButton = this.menu[this.menu.length - 3];
    this.roomStartButton = this.menu[this.menu.length - 2];
  }

  async createRoomFromMenu() {
    if (this.roomSession) return;
    const server = saveRoomServerUrl(this.roomServerInput.value);
    if (!server) {
      this.roomStatusText.textContent = 'Deploy the room relay first, then paste its HTTPS URL here.';
      return;
    }
    this.roomStatusText.textContent = 'Creating a room...';
    try {
      this.roomSession = await createOnlineRoom(server);
      if (this.panel !== 'rooms') {
        this.roomSession.close();
        this.roomSession = null;
        return;
      }
      this.roomCodeInput.value = this.roomSession.code;
      this.roomStatusText.textContent = `Room ${this.roomSession.code} is ready. Share the code, then start.`;
      this.roomCopyButton.style.display = 'block';
      this.roomStartButton.style.display = 'block';
      this.roomMessageUnsub = this.roomSession.onMessage((packet) => {
        if (this.panel !== 'rooms') return;
        if (packet.type === 'peer-joined' && packet.role === 'guest') {
          this.roomStatusText.textContent = `Room ${this.roomSession.code}: teammate joined. Start when ready.`;
        }
      });
    } catch (error) {
      this.roomStatusText.textContent = error.message;
    }
  }

  async joinRoomFromMenu() {
    if (this.roomSession) return;
    const server = saveRoomServerUrl(this.roomServerInput.value);
    if (!server) {
      this.roomStatusText.textContent = 'Paste the room relay HTTPS URL first.';
      return;
    }
    this.roomStatusText.textContent = 'Joining room...';
    try {
      this.roomSession = await joinOnlineRoom(this.roomCodeInput.value, server);
      this.startRoom();
    } catch (error) {
      this.roomStatusText.textContent = error.message;
    }
  }

  async copyRoomCode() {
    if (!this.roomSession) return;
    const text = `Join my Zombie 3D room: ${this.roomSession.code}`;
    try {
      if (navigator.share) await navigator.share({ title: 'Zombie 3D room', text });
      else await navigator.clipboard.writeText(text);
      this.roomStatusText.textContent = `Room code ${this.roomSession.code} shared.`;
    } catch {
      this.roomStatusText.textContent = `Room code: ${this.roomSession.code}`;
    }
  }

  startRoom() {
    if (!this.roomSession) return;
    this.roomMessageUnsub?.();
    unlockAudio();
    this.game.start(GameScene, this.roomSession);
  }

  leaveRoomMenu() {
    this.roomMessageUnsub?.();
    this.roomSession?.close();
    this.roomSession = null;
    this.showOnline();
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
