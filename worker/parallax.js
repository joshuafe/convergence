import { createGame, viewGame, commitOrder } from './parallax-engine.js';

export const parallaxApi = (() => {
  const seats = ['ua', 'uh', 'sa', 'sh'];
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const allowed = new Set(['https://joshuafe.github.io', 'https://convergence-family-table.joshuaf.chatgpt.site']);
  const basePath = '/api/parallax/rooms';
  const bodyLimit = 4096;
  const expiryMs = 86400000;
  const requestIdPattern = /^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;

  class RoomError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }

  function response(req, data, status = 200) {
    const origin = req.headers.get('Origin');
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Vary': 'Origin',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    };
    if (allowed.has(origin)) headers['Access-Control-Allow-Origin'] = origin;
    return new Response(status === 204 ? null : JSON.stringify(data), { status, headers });
  }

  async function payload(req) {
    const tooLarge = () => new RoomError(413, 'That request is too long.');
    if (Number(req.headers.get('Content-Length')) > bodyLimit) throw tooLarge();
    const chunks = [];
    let size = 0;
    if (req.body) {
      const reader = req.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > bodyLimit) {
            await reader.cancel();
            throw tooLarge();
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    let body;
    try {
      body = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new RoomError(400, 'Send a valid JSON request.');
    }
    if (!body || Array.isArray(body) || typeof body !== 'object') throw new RoomError(400, 'Send a valid JSON object.');
    if (body.requestId !== undefined && (typeof body.requestId !== 'string' || !requestIdPattern.test(body.requestId))) {
      throw new RoomError(400, 'Send a valid request ID.');
    }
    return body;
  }

  const storageCode = code => 'parallax:' + code;
  const read = (db, code) => db.prepare('SELECT state, revision, expires FROM rooms WHERE code = ?').bind(storageCode(code)).first();

  function snapshot(room, player, revision) {
    const view = player && room.game ? viewGame(room.game, player.seat) : null;
    return {
      ...view,
      code: room.code,
      phase: room.game ? (room.game.phase === 'finished' ? 'finished' : 'playing') : 'lobby',
      host: room.host,
      me: player ? { seat: player.seat, name: player.name } : null,
      seats: seats.map(id => ({ id, name: room.players[id]?.name ?? null })),
      revision,
      gameId: player ? room.gameId : null,
    };
  }

  function seatIntent(body) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 24) throw new RoomError(400, 'Use a nickname between 1 and 24 characters.');
    if (body.seat && !seats.includes(body.seat)) throw new RoomError(400, 'Choose a valid role.');
    return { name, seat: body.seat || null };
  }

  function sit(room, intent, requestId) {
    const seat = intent.seat || seats.find(id => !room.players[id]);
    if (!seat || room.players[seat]) throw new RoomError(409, 'That seat is taken. Choose another role.');
    if (Object.values(room.players).some(player => player.name.toLowerCase() === intent.name.toLowerCase())) {
      throw new RoomError(409, 'That nickname is already in use.');
    }
    const player = {
      seat,
      name: intent.name,
      token: crypto.randomUUID() + crypto.randomUUID(),
      requestId,
      requestedSeat: intent.seat,
    };
    room.players[seat] = player;
    room.host ??= seat;
    return player;
  }

  function matchIntent(player, intent) {
    if (player.name !== intent.name || player.requestedSeat !== intent.seat) {
      throw new RoomError(409, 'That request ID was used with different details.');
    }
  }

  async function createCode(id, attempt) {
    const bytes = id
      ? new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('parallax:' + id + ':' + attempt)))
      : crypto.getRandomValues(new Uint8Array(6));
    return Array.from(bytes.subarray(0, 6), n => alphabet[n % alphabet.length]).join('');
  }

  async function create(req, db, body) {
    const intent = seatIntent(body);
    const requestId = body.requestId;
    const now = Date.now();
    await db.prepare("DELETE FROM rooms WHERE code IN (SELECT code FROM rooms WHERE code LIKE 'parallax:%' AND expires <= ? LIMIT 20)").bind(now).run();
    for (let attempt = 0; attempt < 8; attempt++) {
      const code = await createCode(requestId, attempt);
      const room = { code, host: null, players: {}, game: null, gameId: null, createId: requestId, receipts: [] };
      const player = sit(room, intent);
      room.creatorToken = player.token;
      const changed = await db.prepare('INSERT OR IGNORE INTO rooms (code, state, revision, expires) VALUES (?, ?, 0, ?)')
        .bind(storageCode(code), JSON.stringify(room), now + expiryMs).run();
      if (changed.meta.changes === 1) return response(req, { room: snapshot(room, player, 0), token: player.token }, 201);
      if (!requestId) continue;
      const row = await read(db, code);
      if (!row || row.expires <= now) continue;
      const existing = JSON.parse(row.state);
      if (existing.createId !== requestId) continue;
      const creator = authorizedPlayer(existing, existing.creatorToken);
      if (!creator) throw new RoomError(409, 'The seat for that creation request is closed.');
      matchIntent(creator, intent);
      return response(req, { room: snapshot(existing, creator, row.revision), token: creator.token }, 201);
    }
    throw new RoomError(503, 'Could not reserve a room code. Please try again.');
  }

  function authorizedPlayer(room, token) {
    return token ? Object.values(room.players).find(player => player.token === token) : null;
  }

  function applyMove(room, player, body) {
    if (room.game && ['order', 'restart'].includes(body.type) && body.gameId !== room.gameId) {
      throw new RoomError(409, 'That case has changed. Refresh the room before sending another order.');
    }
    if (body.type === 'start' || body.type === 'restart') {
      if (room.host !== player.seat) throw new RoomError(403, 'Only the host can start a case.');
      if (body.type === 'start' && room.game) throw new RoomError(409, 'The case has already started.');
      if (body.type === 'restart' && room.game?.phase !== 'finished') {
        throw new RoomError(409, 'Finish this case before starting another.');
      }
      if (Object.keys(room.players).length !== seats.length) throw new RoomError(409, 'Fill all four seats before starting.');
      room.game = createGame();
      room.gameId = crypto.randomUUID();
    } else if (body.type === 'leave') {
      if (room.game) throw new RoomError(409, 'Seats stay assigned until the case ends.');
      delete room.players[player.seat];
      if (room.host === player.seat) room.host = seats.find(id => room.players[id]) ?? null;
    } else if (body.type === 'order') {
      if (!room.game) throw new RoomError(409, 'The case has not started.');
      if (!Number.isInteger(body.round) || !body.order || typeof body.order.type !== 'string') {
        throw new RoomError(400, 'Choose an order for the current turn.');
      }
      try {
        commitOrder(room.game, player.seat, body.round, body.order);
      } catch (error) {
        throw new RoomError(409, error.message);
      }
    } else {
      throw new RoomError(400, 'Unknown action.');
    }
  }

  function moveIntent(body) {
    return JSON.stringify([body.type, body.gameId, body.round, body.order?.type, body.order?.target, body.order?.text]);
  }

  return async function parallaxApi(req, env) {
    try {
      const path = new URL(req.url).pathname;
      const match = path.match(/^\/api\/parallax\/rooms\/([A-Z2-9]{6})(?:\/(join|move))?$/);
      if (path !== basePath && !match) throw new RoomError(404, 'Page not found.');
      if (req.method === 'OPTIONS') return response(req, null, 204);
      if (!env.DB) throw new RoomError(503, 'The room service is temporarily unavailable.');
      if (path === basePath) {
        if (req.method !== 'POST') throw new RoomError(405, 'Method not allowed.');
        return await create(req, env.DB, await payload(req));
      }
      const [, code, action] = match;
      const isRead = req.method === 'GET' && !action;
      if (!isRead && req.method !== 'POST') throw new RoomError(405, 'Method not allowed.');
      if (!isRead && !action) throw new RoomError(404, 'Unknown action.');
      const body = isRead ? null : await payload(req);
      const auth = req.headers.get('Authorization');
      const token = auth?.match(/^Bearer (.+)$/)?.[1];
      if (auth && !token) throw new RoomError(401, 'This seat is no longer available.');

      for (let attempt = 0; attempt < 10; attempt++) {
        const row = await read(env.DB, code);
        if (!row || row.expires <= Date.now()) throw new RoomError(404, 'Room not found or expired. Check the code or create a room again.');
        const room = JSON.parse(row.state);
        let player = authorizedPlayer(room, token);

        if (action === 'move' && token && body.requestId) {
          const receipt = room.receipts.find(entry => entry.token === token && entry.id === body.requestId);
          if (receipt) {
            if (receipt.intent !== moveIntent(body)) throw new RoomError(409, 'That request ID was used with different details.');
            if (receipt.left) return response(req, { left: true });
            if (player) return response(req, { room: snapshot(room, player, row.revision) });
          }
        }
        if (!room.host) throw new RoomError(404, 'This room has closed.');
        if (token && !player) throw new RoomError(401, 'This seat is no longer available.');
        if (isRead) return response(req, { room: snapshot(room, player, row.revision) });

        if (action === 'join') {
          const intent = seatIntent(body);
          const previous = body.requestId && Object.values(room.players).find(candidate => candidate.requestId === body.requestId);
          if (previous) {
            matchIntent(previous, intent);
            return response(req, { room: snapshot(room, previous, row.revision), token: previous.token });
          }
          if (room.game) throw new RoomError(409, 'The case has started. Ask the host for a fresh room.');
          player = sit(room, intent, body.requestId);
        } else {
          if (!player) throw new RoomError(401, 'Take a seat before sending an order.');
          applyMove(room, player, body);
          if (body.requestId) {
            room.receipts.push({ token, id: body.requestId, intent: moveIntent(body), left: body.type === 'leave' });
            room.receipts = room.receipts.slice(-64);
          }
        }

        const saved = await env.DB.prepare('UPDATE rooms SET state = ?, revision = revision + 1 WHERE code = ? AND revision = ? AND expires = ? AND expires > ?')
          .bind(JSON.stringify(room), storageCode(code), row.revision, row.expires, Date.now()).run();
        if (saved.meta.changes !== 1) continue;
        if (action === 'move' && body.type === 'leave') return response(req, { left: true });
        const data = { room: snapshot(room, player, row.revision + 1) };
        if (action === 'join') data.token = player.token;
        return response(req, data);
      }
      throw new RoomError(409, 'The room is busy. Please try that order again.');
    } catch (error) {
      if (!(error instanceof RoomError)) console.error('Parallax room service error', error);
      return response(req, { error: error instanceof RoomError ? error.message : 'The room service hit a problem.' }, error.status || 500);
    }
  };
})();
