import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createRoom, joinRoom, view } from '../worker/game.js';

const targets = ['HILL', 'RIVER', 'LAMP', 'SHELL', 'WAVE'];
const decoys = ['BELL', 'SMOKE', 'GLOVE', 'CLOUD', 'PAPER', 'KITE', 'MARBLE', 'WALNUT', 'MIRROR', 'KETTLE', 'RUG'];

function relayFixture() {
  const room = createRoom('ABC234', 'Guide', 'relay');
  const guide = room.players[0].token;
  const guesser = joinRoom(room, 'Guesser').token;
  act(room, guide, { type: 'start' });
  room.relay.tiles = [...targets, ...decoys].map(word => ({ word, target: targets.includes(word), checked: false }));
  function move(token, action) {
    act(room, token, { epoch: room.epoch, step: room.relay.step, ...action });
  }
  return {
    room, guide, guesser, move,
    snapshot: () => view(room, guesser).relay,
    clue: (clue, count) => move(guide, { type: 'clue', clue, count }),
    guess: word => move(guesser, { type: 'guess', word }),
    pass: () => move(guesser, { type: 'pass' }),
  };
}

test('a clue can be a normalized one- or two-word phrase with no board words', () => {
  const { room, clue, snapshot } = relayFixture();
  for (const invalid of ['far too long', 'point 2', 'has,punctuation', '', 'a'.repeat(32) + ' x']) {
    assert.throws(() => clue(invalid, 2), /one or two words/);
  }
  for (const usingBoardWord of ['sHeLl', 'RiVeR depth', 'night WAVE']) {
    assert.throws(() => clue(usingBoardWord, 2), /words on the board/);
  }
  assert.equal(snapshot().step, 0);
  assert.equal(room.phase, 'clue');
  clue("  l’été\t  criss-cross \n", 2);
  assert.deepEqual(snapshot().clue, { word: "l’été criss-cross", count: 2 });

  const edge = relayFixture();
  const longest = 'a'.repeat(16) + ' ' + 'b'.repeat(15);
  edge.clue(longest, 2);
  assert.equal(edge.snapshot().clue.word, longest);
});

test('the first three clues require at least two targets and the fourth can link one', () => {
  const { room, clue, pass, guess, snapshot } = relayFixture();
  for (const turn of [1, 2, 3]) {
    assert.equal(snapshot().turn, turn);
    assert.equal(snapshot().minimumTargets, 2);
    assert.throws(() => clue('connections', 1), /at least two targets/);
    clue('connections', 2);
    pass();
  }
  assert.equal(snapshot().turn, 4);
  assert.equal(snapshot().minimumTargets, 1);
  assert.equal(snapshot().targetsLeft, 5);
  clue('connections', 1);
  guess('HILL');
  assert.equal(room.phase, 'lost');
  assert.equal(snapshot().targetsLeft, 4);
});

test('ending a clue with one target left advances to the fourth clue', () => {
  for (const finish of ['allowance', 'miss', 'pass']) {
    const { room, clue, pass, guess, snapshot } = relayFixture();
    const epoch = room.epoch;
    clue('connections', finish === 'allowance' ? 4 : 5);
    for (const word of targets.slice(0, 4)) guess(word);
    if (finish === 'miss') guess('BELL');
    if (finish === 'pass') pass();
    assert.equal(room.phase, 'clue');
    assert.equal(snapshot().turn, 4);
    assert.equal(snapshot().minimumTargets, 1);
    assert.equal(snapshot().targetsLeft, 1);
    assert.equal(snapshot().step, finish === 'allowance' ? 5 : 6);
    assert.equal(room.epoch, epoch);
    clue('last chance', 1);
    guess('WAVE');
    assert.equal(room.phase, 'won');
    assert.equal(room.history[0].turns, 4);
  }
});

test('an active clue can still win when its last guess is the last target', () => {
  const { room, clue, guess, snapshot } = relayFixture();
  clue('connections', 5);
  for (const word of targets.slice(0, 4)) guess(word);
  assert.equal(room.phase, 'guess');
  assert.equal(snapshot().turn, 1);
  assert.equal(snapshot().remaining, 1);
  guess('WAVE');
  assert.equal(room.phase, 'won');
  assert.equal(room.history[0].turns, 1);
});

test('stored rooms see the logical final clue without rewriting a live clue', () => {
  for (const turn of [2, 3]) {
    const { room, clue, guess, snapshot } = relayFixture();
    for (const tile of room.relay.tiles.slice(0, 4)) tile.checked = true;
    room.relay.turn = turn;
    room.relay.step = 12;
    const epoch = room.epoch;
    assert.equal(snapshot().turn, 4);
    assert.equal(room.relay.turn, turn);
    assert.equal(snapshot().minimumTargets, 1);
    assert.equal(snapshot().step, 12);
    clue('last chance', 1);
    assert.equal(snapshot().turn, 4);
    assert.equal(snapshot().step, 13);
    assert.equal(room.epoch, epoch);
    guess('BELL');
    assert.equal(room.phase, 'lost');
  }

  const { room, guess, snapshot } = relayFixture();
  for (const tile of room.relay.tiles.slice(0, 4)) tile.checked = true;
  room.phase = 'guess';
  room.relay.turn = 2;
  room.relay.clue = { word: 'connections', count: 1 };
  room.relay.remaining = 1;
  room.relay.step = 12;
  assert.equal(snapshot().turn, 2);
  assert.equal(snapshot().clue.count, 1);
  guess('WAVE');
  assert.equal(room.phase, 'won');
  assert.equal(room.history[0].turns, 2);
  assert.equal(snapshot().step, 13);
});
