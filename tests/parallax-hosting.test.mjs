import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { api } from '../worker/api.js';
import { createGame } from '../worker/parallax-engine.js';

const seats = ['ua', 'uh', 'sa', 'sh'];
const browserOrigin = 'https://joshuafe.github.io';
const roomBase = '/api/parallax/rooms';

function testDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync('drizzle/0000_rooms.sql', 'utf8'));
  const DB = {
    prepare(sql) {
      return {
        bind(...parameters) {
          return {
            async first() { return sqlite.prepare(sql).get(...parameters); },
            async run() {
              // Give concurrent requests an opportunity to read the same revision.
              await new Promise(resolve => setTimeout(resolve, 0));
              const result = sqlite.prepare(sql).run(...parameters);
              return { meta: { changes: Number(result.changes) } };
            },
          };
        },
      };
    },
  };
  return { sqlite, DB };
}

test('hosted Parallax serves four cross-origin private views, resolves concurrent orders, and replays', async () => {
  const { sqlite, DB } = testDb();
  const tokens = {};

  async function send(path, { body, token, method, status = 200, origin = browserOrigin } = {}) {
    const fullBody = body && { requestId: crypto.randomUUID(), ...body };
    const request = new Request('https://example.test' + path, {
      method: method || (fullBody ? 'POST' : 'GET'),
      headers: {
        Origin: origin,
        ...(fullBody ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      ...(fullBody ? { body: JSON.stringify(fullBody) } : {}),
    });
    const response = await api(request, { DB });
    const data = response.status === 204 ? null : await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin === browserOrigin ? origin : null);
    return data;
  }
  await send(roomBase, { method: 'OPTIONS', status: 204 });
  await send(roomBase, { method: 'OPTIONS', origin: 'https://unrelated.example', status: 204 });
  const created = await send(roomBase, { body: { name: 'U.S. Agent', seat: 'ua' }, status: 201 });
  tokens.ua = created.token;
  const { code } = created.room;
  const path = roomBase + '/' + code;
  const storedCode = 'parallax:' + code;

  const joinIds = Object.fromEntries(seats.slice(1).map(seat => [seat, crypto.randomUUID()]));
  const joined = await Promise.all(seats.slice(1).map(seat =>
    send(path + '/join', { body: { name: 'Player ' + seat, seat, requestId: joinIds[seat] } })));
  for (const data of joined) tokens[data.room.me.seat] = data.token;
  assert.equal(new Set(Object.values(tokens)).size, 4);
  const resumedJoin = await send(path + '/join', {
    body: { name: 'Player uh', seat: 'uh', requestId: joinIds.uh },
  });
  assert.equal(resumedJoin.token, tokens.uh);
  await send('/api/rooms/' + code, { token: tokens.ua, status: 404 });
  await send(path + '/move', { token: tokens.sa, body: { type: 'start' }, status: 403 });
  const started = await send(path + '/move', { token: tokens.ua, body: { type: 'start' } });
  assert.equal(started.room.phase, 'playing');
  const gameId = started.room.gameId;
  assert.equal(typeof gameId, 'string');

  const stored = JSON.parse(sqlite.prepare('SELECT state FROM rooms WHERE code = ?').get(storedCode).state);
  stored.game = createGame(0);
  sqlite.prepare('UPDATE rooms SET state = ? WHERE code = ?').run(JSON.stringify(stored), storedCode);
  const unauthenticated = (await send(path)).room;
  for (const field of ['intel', 'replay', 'orders', 'position']) assert(!Object.hasOwn(unauthenticated, field));
  assert.equal(unauthenticated.me, null);
  const us = (await send(path, { token: tokens.uh })).room;
  const soviet = (await send(path, { token: tokens.sh })).room;
  assert.match(us.intel[0], /car 614/);
  assert.match(soviet.intel[0], /crane stamp/);
  assert.doesNotMatch(soviet.intel[0], /614/);
  assert.equal(us.replay, null);

  const firstOrder = { type: 'order', gameId, round: 1, order: { type: 'inspect' }, requestId: crypto.randomUUID() };
  await send(path + '/move', { token: tokens.ua, body: firstOrder });
  await send(path + '/move', { token: tokens.ua, body: firstOrder });
  const stillLocked = (await send(path, { token: tokens.sa })).room;
  assert.equal(stillLocked.round, 1);
  assert.equal(stillLocked.ready.ua, true);
  assert(!stillLocked.orders.some(item => item.type === 'claim'));

  const pathToVictory = [
    { type: 'inspect' },
    { type: 'move', target: 'hill' },
    { type: 'inspect' },
    { type: 'claim' },
    { type: 'verify', target: 'wax' },
    { type: 'move', target: 'consulate' },
    { type: 'deliver', target: 'consulate' },
  ];
  for (const [index, agentOrder] of pathToVictory.entries()) {
    const round = index + 1;
    const moving = round === 1 ? seats.slice(1) : seats;
    await Promise.all(moving.map(seat => send(path + '/move', {
      token: tokens[seat],
      body: {
        type: 'order', gameId, round,
        order: seat === 'ua' ? agentOrder : seat === 'uh' && round === 1 ? { type: 'check', target: 'records' } : { type: 'wait' },
      },
    })));
  }
  const finished = (await send(path, { token: tokens.sa })).room;
  assert.equal(finished.result.team, 'us');
  assert.equal(finished.replay.length, 7);
  const restarted = (await send(path + '/move', { token: tokens.ua, body: { type: 'restart', gameId } })).room;
  assert.notEqual(restarted.gameId, gameId);
  await send(path + '/move', {
    token: tokens.ua, status: 409,
    body: { type: 'order', gameId, round: 1, order: { type: 'wait' } },
  });
  sqlite.prepare('UPDATE rooms SET expires = 0 WHERE code = ?').run(storedCode);
  await send(path, { token: tokens.ua, status: 404 });
  sqlite.close();
});
