import assert from 'node:assert/strict';
import test from 'node:test';
import { relayWordGroups, relayWords } from '../worker/relay-words.js';
import { dealRelay, viewRelay } from '../worker/relay.js';

test('Word Relay uses a large, deduplicated bank of short single words', () => {
  assert(relayWords.length >= 1000);
  assert.equal(new Set(relayWords).size, relayWords.length);
  for (const word of relayWords) assert.match(word, /^[A-Z]{3,12}$/);
  for (const word of ['ANCHOR', 'BARK', 'ECHO', 'MARBLE', 'ROCKET', 'WAVE']) {
    assert(relayWords.includes(word), 'Retain familiar board words: ' + word);
  }
});

test('boards have varied topics, fresh words, and five targets visible only to the guide', () => {
  const catalog = new Map(relayWordGroups.flatMap((group, index) => group.map(word => [word, index])));
  const players = [{ id: 'first', name: 'First' }, { id: 'second', name: 'Second' }];
  const room = { code: 'ABC234', host: players[0].id, players, round: 0, epoch: 0, history: [] };
  let previous = new Set();
  for (let board = 0; board < 30; board++) {
    room.round = board;
    dealRelay(room);
    const words = room.relay.tiles.map(tile => tile.word);
    assert.equal(words.length, 16);
    assert.equal(new Set(words).size, 16);
    assert(words.every(word => catalog.has(word) && !previous.has(word)));
    const themes = new Map();
    for (const word of words) {
      const group = catalog.get(word);
      themes.set(group, (themes.get(group) ?? 0) + 1);
    }
    assert([...themes.values()].every(count => count <= 2));
    const guide = players[board % players.length];
    const guesser = players[(board + 1) % players.length];
    assert.equal(viewRelay(room, guide).relay.tiles.filter(tile => tile.target).length, 5);
    assert(viewRelay(room, guesser).relay.tiles.every(tile => !Object.hasOwn(tile, 'target')));
    previous = new Set(words);
  }
});
