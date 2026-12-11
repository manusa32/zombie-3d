const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
const ROOM_IDLE_MS = 30 * 60 * 1000;
const MAX_MESSAGE_BYTES = 64 * 1024;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400'
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' }
  });
}

function validCode(code) {
  return /^[A-HJ-NP-Z2-9]{6}$/.test(code);
}

function randomCode() {
  const values = new Uint8Array(CODE_LENGTH);
  crypto.getRandomValues(values);
  return [...values].map((value) => CODE_ALPHABET[value % CODE_ALPHABET.length]).join('');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    if (url.pathname === '/api/rooms' && request.method === 'POST') {
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const code = randomCode();
        const room = env.ROOMS.get(env.ROOMS.idFromName(code));
        const created = await room.fetch('https://room.internal/create', { method: 'POST' });
        if (created.status === 201) return json({ code }, 201);
      }
      return json({ error: 'Could not reserve a room code. Try again.' }, 503);
    }

    const match = url.pathname.match(/^\/api\/rooms\/([A-HJ-NP-Z2-9]{6})$/);
    if (match && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const code = match[1];
      if (!validCode(code)) return json({ error: 'Invalid room code.' }, 400);
      const room = env.ROOMS.get(env.ROOMS.idFromName(code));
      return room.fetch(request);
    }

    return json({ error: 'Not found.' }, 404);
  }
};

export class Room {
  constructor(state) {
    this.state = state;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/create' && request.method === 'POST') {
      const createdAt = await this.state.storage.get('createdAt');
      const active = this.state.getWebSockets().length > 0;
      if (createdAt && Date.now() - createdAt < ROOM_IDLE_MS && active) {
        return new Response('Room already exists.', { status: 409 });
      }
      await this.state.storage.put('createdAt', Date.now());
      await this.state.storage.setAlarm(Date.now() + ROOM_IDLE_MS);
      return new Response('Created.', { status: 201 });
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket upgrade required.', { status: 426 });
    }
    const createdAt = await this.state.storage.get('createdAt');
    if (!createdAt || Date.now() - createdAt >= ROOM_IDLE_MS) {
      return new Response('Room not found or expired.', { status: 404 });
    }

    const role = url.searchParams.get('role');
    if (role !== 'host' && role !== 'guest') return new Response('Invalid role.', { status: 400 });
    const peers = this.state.getWebSockets();
    const currentRoles = peers.map((socket) => socket.deserializeAttachment()?.role);
    if (role === 'guest' && !currentRoles.includes('host')) {
      return new Response('Waiting for the room host.', { status: 409 });
    }
    if (currentRoles.includes(role)) return new Response('That player slot is occupied.', { status: 409 });

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.serializeAttachment({ role });
    this.state.acceptWebSocket(server);
    server.send(JSON.stringify({ type: 'welcome', role }));
    for (const peer of peers) {
      try { peer.send(JSON.stringify({ type: 'peer-joined', role })); } catch {}
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(socket, message) {
    const role = socket.deserializeAttachment()?.role;
    const text = typeof message === 'string' ? message : new TextDecoder().decode(message);
    if (text.length > MAX_MESSAGE_BYTES) {
      socket.close(1009, 'Message too large');
      return;
    }
    let packet;
    try { packet = JSON.parse(text); } catch { return; }
    const hostOnly = new Set(['state']);
    const guestOnly = new Set(['input', 'upgrade', 'restart', 'pause']);
    if (hostOnly.has(packet.type) && role !== 'host') return;
    if (guestOnly.has(packet.type) && role !== 'guest') return;

    for (const peer of this.state.getWebSockets()) {
      if (peer === socket) continue;
      try { peer.send(text); } catch {}
    }
  }

  webSocketClose(socket, code, reason) {
    const role = socket.deserializeAttachment()?.role;
    for (const peer of this.state.getWebSockets()) {
      try { peer.send(JSON.stringify({ type: 'peer-left', role })); } catch {}
    }
    if (this.state.getWebSockets().length === 0) {
      this.state.storage.setAlarm(Date.now() + ROOM_IDLE_MS);
    }
  }

  webSocketError(socket) {
    this.webSocketClose(socket, 1011, 'Socket error');
  }

  async alarm() {
    if (this.state.getWebSockets().length > 0) {
      await this.state.storage.setAlarm(Date.now() + ROOM_IDLE_MS);
      return;
    }
    await this.state.storage.deleteAll();
  }
}
