// Online: the part of the game that leaves the device.
//
// The game plays entirely offline. On top of that, a leaderboard can be
// connected: one small REST endpoint that answers GET with a list of runs and
// takes a POST of one. `leaderboard.url` holds its address; while it is empty
// the start screen says so instead of pretending, and everything else still
// works.
//
// Nothing here throws to the caller: an unreachable leaderboard is a line on a
// screen, never a game that stops.

export const leaderboard = {
  url: '',
  key: ''
};

const NAME_KEY = 'zombie3d.name';

export function onlineReady() {
  return leaderboard.url.length > 0;
}

/// The name this player's runs are posted under. It is made once and kept; a
/// private window that refuses storage still gets one for this session.
export function playerName() {
  let name = null;
  try {
    name = localStorage.getItem(NAME_KEY);
  } catch {
    name = null;
  }
  if (!name) {
    name = `Survivor-${Math.floor(1000 + Math.random() * 9000)}`;
    try {
      localStorage.setItem(NAME_KEY, name);
    } catch {
      // Forgetting the name is fine: the run still has one to show.
    }
  }
  return name;
}

function headers(extra = {}) {
  return {
    Accept: 'application/json',
    ...(leaderboard.key ? { 'X-Master-Key': leaderboard.key } : {}),
    ...extra
  };
}

/// Reads the best runs, newest first, as { name, score, wave }.
export async function fetchBoard(limit = 8) {
  const response = await fetch(`${leaderboard.url}?limit=${limit}`, { headers: headers() });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  // A plain list, or one wrapped by the service in `scores` or `records`.
  const rows = Array.isArray(data) ? data : data.scores ?? data.records ?? [];
  return rows
    .filter((row) => row && typeof row.score === 'number')
    .map((row) => ({
      name: String(row.name ?? 'someone'),
      score: Math.round(row.score),
      wave: Math.round(row.wave ?? 0)
    }))
    .slice(0, limit);
}

/// Sends one run. A leaderboard that cannot be reached is silent: the run is
/// still shown on the game-over card.
export async function submitRun(score, wave) {
  if (!onlineReady()) return false;
  try {
    const response = await fetch(leaderboard.url, {
      method: 'POST',
      headers: headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ name: playerName(), score, wave })
    });
    return response.ok;
  } catch {
    return false;
  }
}

/// Shares a run with anyone, through whatever the device has: the share sheet,
/// or the clipboard. The link carries the run, so a friend who opens it is
/// given a score to beat, with no server between them at all.
export async function shareRun(score, wave) {
  const text =
    `ZOMBIE 3D — I held the town to wave ${wave} for ${score} points. ` +
    `Beat it: ${challengeLink(score, wave)}`;
  try {
    if (navigator.share) {
      await navigator.share({ title: 'Zombie 3D', text });
      return true;
    }
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/// The link that carries a run to a friend.
export function challengeLink(score, wave) {
  const url = new URL(window.location.href);
  url.search = `?c=${Math.round(score)}-${Math.round(wave)}`;
  url.hash = '';
  return url.toString();
}

/// The run a friend sent to beat, if this game was opened from such a link.
export function readChallenge() {
  try {
    const value = new URLSearchParams(window.location.search).get('c');
    if (!value) return null;
    const [score, wave] = value.split('-').map((part) => Math.round(Number(part)));
    if (!Number.isFinite(score) || !Number.isFinite(wave)) return null;
    return { score, wave };
  } catch {
    return null;
  }
}




const ROOM_SERVER_KEY = 'zombie3d.roomServer';
const ROOM_CODE = /^[A-HJ-NP-Z2-9]{6}$/;

export function roomServerUrl() {
  try { return localStorage.getItem(ROOM_SERVER_KEY) ?? ''; } catch { return ''; }
}

export function saveRoomServerUrl(value) {
  const cleaned = String(value ?? '').trim().replace(/\/$/, '');
  try {
    if (cleaned) localStorage.setItem(ROOM_SERVER_KEY, cleaned);
    else localStorage.removeItem(ROOM_SERVER_KEY);
  } catch {}
  return cleaned;
}

function roomEndpoint(value) {
  const url = new URL(String(value ?? '').trim());
  if (url.protocol !== 'https:') throw new Error('Use the HTTPS URL of the room relay.');
  return url.toString().replace(/\/$/, '');
}

function openRoom(url, code, role) {
  return new Promise((resolve, reject) => {
    const socketUrl = new URL(`${url}/api/rooms/${code}`);
    socketUrl.protocol = socketUrl.protocol === 'https:' ? 'wss:' : 'ws:';
    socketUrl.searchParams.set('role', role);
    const socket = new WebSocket(socketUrl);
    const messageListeners = new Set();
    const statusListeners = new Set();
    const queued = [];
    let welcomed = false;
    let settled = false;
    const room = {
      code, role, status: 'connecting',
      onMessage(callback) {
        messageListeners.add(callback);
        while (queued.length) callback(queued.shift());
        return () => messageListeners.delete(callback);
      },
      onStatus(callback) {
        statusListeners.add(callback);
        callback(room.status);
        return () => statusListeners.delete(callback);
      },
      send(packet) {
        if (socket.readyState !== WebSocket.OPEN) return false;
        socket.send(JSON.stringify(packet));
        return true;
      },
      close() { socket.close(1000, 'Player left'); }
    };
    const setStatus = (status) => {
      room.status = status;
      for (const callback of statusListeners) callback(status);
    };
    const timeout = window.setTimeout(() => {
      if (!welcomed) {
        settled = true;
        socket.close();
        reject(new Error('The room relay did not respond. Check its URL and try again.'));
      }
    }, 12000);

    socket.addEventListener('message', (event) => {
      let packet;
      try { packet = JSON.parse(event.data); } catch { return; }
      if (packet.type === 'welcome' && !welcomed) {
        welcomed = true;
        settled = true;
        window.clearTimeout(timeout);
        setStatus('connected');
        resolve(room);
        return;
      }
      if (messageListeners.size) {
        for (const callback of messageListeners) callback(packet);
      } else {
        queued.push(packet);
      }
    });
    socket.addEventListener('close', (event) => {
      window.clearTimeout(timeout);
      setStatus('disconnected');
      if (!settled) {
        settled = true;
        reject(new Error(event.code === 1006
          ? 'Could not connect. Check the relay URL and room code.'
          : 'Room unavailable. The host may have left or the code may be wrong.'));
      }
    });
    socket.addEventListener('error', () => {
      setStatus('error');
      if (!settled) {
        settled = true;
        window.clearTimeout(timeout);
        reject(new Error('Could not reach the room relay.'));
      }
    });
  });
}

export async function createRoom(server = roomServerUrl()) {
  const endpoint = roomEndpoint(server);
  const response = await fetch(`${endpoint}/api/rooms`, { method: 'POST' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !ROOM_CODE.test(data.code ?? '')) {
    throw new Error(data.error ?? `Room creation failed (HTTP ${response.status}).`);
  }
  return openRoom(endpoint, data.code, 'host');
}

export async function joinRoom(code, server = roomServerUrl()) {
  const cleaned = String(code ?? '').trim().toUpperCase();
  if (!ROOM_CODE.test(cleaned)) throw new Error('Enter the six-character room code.');
  return openRoom(roomEndpoint(server), cleaned, 'guest');
}
