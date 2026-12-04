import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createRoom, joinRoom, view } from '../worker/game.js';

const targets = ['HILL', 'RIVER', 'LAMP', 'SHELL', 'WAVE'];
const decoys = ['BELL', 'FOG', 'GLOVE', 'CLOUD', 'PAPER', 'KITE', 'MARBLE', 'WALNUT', 'MIRROR', 'KETTLE', 'RUG'];

function relayFixture() {
  const room = createRoom('ABC234', 'Guide', 'relay');
  const guide = room.players[0].token;
  const guesser = joinRoom(room, 'Guesser').token;
  act(room, guide, { type: 'start' });
  room.relay.tiles = [...targets, ...decoys].map(word => ({ word, target: targets.includes(word), checked: false }));
  room.relay.usedWords = [...targets, ...decoys];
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
  for (const invalid of [
    'far too long', 'one.two.three', 'one, two! three?', 'point 2', 'leading _',
    '!!.', '.red', '-blue', 'red-', '<b>word</b>', 'l’été', "runner's", 'jump🐈', '',
    'a'.repeat(32) + ' x',
  ]) {
    assert.throws(() => clue(invalid, 2), /one or two words/);
  }
  for (const usingBoardWord of ['sHeLl', 'RiVeR depth', 'night WAVE', 'RIVER-bank', 'storm-WAVE?', 'jump,PAPER.']) {
    assert.throws(() => clue(usingBoardWord, 2), /words on the board/);
  }
  assert.equal(snapshot().step, 0);
  assert.equal(room.phase, 'clue');
  clue('  été\t  criss-cross \n', 2);
  assert.deepEqual(snapshot().clue, { word: 'été criss-cross', count: 2 });

  const edge = relayFixture();
  const longest = 'a'.repeat(16) + ' ' + 'b'.repeat(15);
  edge.clue(longest, 2);
  assert.equal(edge.snapshot().clue.word, longest);

  for (const punctuated of ['run, jump!', 'red-blue?', 'wake.up']) {
    const game = relayFixture();
    game.clue(punctuated, 2);
    assert.equal(game.snapshot().clue.word, punctuated);
  }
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
  assert.equal(snapshot().sweep, 5);
  assert.equal(room.history[0].turns, 1);
});

test('a clean three-target clue earns shared points without changing the next miss', () => {
  const { room, guide, guesser, move, clue, guess, pass, snapshot } = relayFixture();
  const points = () => view(room, guide).players.map(player => player.bonusPoints);
  assert.deepEqual(points(), [0, 0]);
  assert.equal(snapshot().sweepBonus, 3);
  clue('connections', 3);
  guess('HILL');
  guess('RIVER');
  assert.equal(snapshot().sweep, 0);
  assert.deepEqual(points(), [0, 0]);
  guess('LAMP');
  assert.equal(snapshot().sweep, 3);
  assert.deepEqual(points(), [3, 3]);
  assert.deepEqual(view(room, guesser).players.map(player => player.bonusPoints), [3, 3]);
  assert.equal(snapshot().turn, 2);
  clue('connections', 2);
  guess('BELL');
  assert.equal(room.phase, 'clue');
  assert.equal(snapshot().turn, 3);
  assert.equal(snapshot().remaining, 0);
  assert.deepEqual(snapshot().last, { type: 'miss', word: 'BELL' });
  assert.equal(snapshot().sweep, 3);
  assert.deepEqual(points(), [3, 3]);

  clue('connections', 2);
  pass();
  clue('connections', 2);
  pass();
  move(guide, { type: 'next' });
  assert.equal(snapshot().sweep, 0);
  assert.deepEqual(points(), [3, 3]);

  const rematchTargets = view(room, guesser).relay.tiles.filter(tile => tile.target);
  const clueWord = ['connections', 'salutation', 'proposition'].find(word =>
    !room.relay.tiles.some(tile => tile.word === word.toUpperCase()));
  move(guesser, { type: 'clue', clue: clueWord, count: 3 });
  for (const { word } of rematchTargets.slice(0, 3)) move(guide, { type: 'guess', word });
  assert.deepEqual(points(), [6, 6]);

  move(guide, { type: 'lobby' });
  assert.deepEqual(points(), [6, 6]);
  move(guesser, { type: 'leave' });
  joinRoom(room, 'Guesser');
  assert.deepEqual(points(), [6, 0]);
});

test('three correct guesses do not earn a sweep if a larger clue falls short', () => {
  for (const ending of ['miss', 'pass']) {
    const { room, guide, clue, guess, pass, snapshot } = relayFixture();
    clue('connections', 4);
    for (const word of targets.slice(0, 3)) guess(word);
    if (ending === 'miss') guess('BELL');
    else pass();
    assert.equal(room.phase, 'clue');
    assert.equal(snapshot().sweep, 0);
    assert.deepEqual(view(room, guide).players.map(player => player.bonusPoints), [0, 0]);
  }
});

test('each accepted guess shuffles the board, and a pass refills only checked places', t => {
  const { room, guide, guesser, move, clue, guess, pass, snapshot } = relayFixture();
  // Return an identity shuffle to exercise the fallback that still changes the arrangement.
  t.mock.method(crypto, 'getRandomValues', values => {
    values.forEach((_, index) => { values[index] = index; });
    return values;
  });
  const words = () => snapshot().tiles.map(tile => tile.word);
  const initial = words();
  clue('connections', 3);
  guess('HILL');
  const afterFirst = words();
  assert.notDeepEqual(afterFirst, initial);
  assert.deepEqual([...afterFirst].sort(), [...initial].sort());
  assert.deepEqual(snapshot().tiles.find(tile => tile.word === 'HILL'), { word: 'HILL', checked: true, target: true });
  assert.equal(room.phase, 'guess');
  assert.equal(snapshot().remaining, 2);
  assert.equal(snapshot().targetsLeft, 4);

  assert.throws(() => move(guesser, { type: 'guess', step: 1, word: 'HILL' }), /board changed/);
  assert.throws(() => guess('HILL'), /unchecked word/);
  move(guide, { type: 'voice-join', session: 'a'.repeat(36) });
  assert.deepEqual(words(), afterFirst);
  guess('RIVER');
  const beforePass = words();
  assert.notDeepEqual(beforePass, afterFirst);
  assert.deepEqual([...beforePass].sort(), [...initial].sort());
  pass();
  assert.equal(room.phase, 'clue');
  const afterPass = words();
  for (const [index, word] of beforePass.entries()) {
    if (['HILL', 'RIVER'].includes(word)) assert(!initial.includes(afterPass[index]));
    else assert.equal(afterPass[index], word);
  }
  assert.equal(new Set(afterPass).size, 16);
  assert(snapshot().tiles.every(tile => !tile.checked && !Object.hasOwn(tile, 'target')));
  assert.equal(view(room, guide).relay.tiles.filter(tile => tile.target).length, 4);
});

test('a replacement can be a bonus target without increasing the five-find goal', t => {
  const { room, guide, move, clue, guess, pass, snapshot } = relayFixture();
  t.mock.method(crypto, 'getRandomValues', values => values.fill(0));
  clue('connections', 3);
  for (const word of targets.slice(0, 3)) guess(word);
  const guideTiles = () => view(room, guide).relay.tiles;
  const extraTarget = guideTiles().find(tile => tile.target && !targets.includes(tile.word));
  assert(extraTarget);
  assert.equal(snapshot().targetsLeft, 2);
  assert.equal(guideTiles().filter(tile => tile.target).length, 3);
  assert.throws(() => clue('connections', 3), /remaining targets/);
  clue('connections', 2);
  guess(extraTarget.word);
  assert.equal(snapshot().targetsLeft, 1);
  assert.equal(room.phase, 'guess');
  pass();
  assert.equal(snapshot().turn, 4);
  assert.equal(snapshot().minimumTargets, 1);
  assert.equal(guideTiles().filter(tile => tile.target).length, 2);
  assert.throws(() => clue('connections', 2), /remaining targets/);
  clue('connections', 1);
  const finalTiles = snapshot().tiles.map(tile => tile.word);
  guess('WAVE');
  assert.equal(room.phase, 'won');
  assert.equal(room.relay.found, 5);
  assert.equal(snapshot().targetsLeft, 0);
  assert.equal(guideTiles().filter(tile => tile.target && !tile.checked).length, 1);
  const finishedTiles = snapshot().tiles.map(tile => tile.word);
  assert.notDeepEqual(finishedTiles, finalTiles);
  assert.deepEqual([...finishedTiles].sort(), [...finalTiles].sort());
  assert.deepEqual(view(room, guide).players.map(player => player.bonusPoints), [3, 3]);

  const previousWords = new Set(room.relay.usedWords);
  move(guide, { type: 'next' });
  assert(snapshot().tiles.every(tile => !previousWords.has(tile.word)));
  assert.equal(room.relay.found, 0);
});

test('a decoy shuffles on every accepted guess and refills only before the final clue ends', t => {
  const { room, clue, guess, pass, snapshot } = relayFixture();
  t.mock.method(crypto, 'getRandomValues', values => values.fill(0));
  const initial = snapshot().tiles.map(tile => tile.word);
  clue('connections', 2);
  guess('BELL');
  const refill = snapshot().tiles.map(tile => tile.word);
  assert(!refill.includes('BELL'));
  assert.equal(refill.filter(word => !initial.includes(word)).length, 1);
  assert.notDeepEqual(refill.filter(word => initial.includes(word)), initial.filter(word => word !== 'BELL'));
  assert.equal(snapshot().targetsLeft, 5);
  assert.deepEqual(snapshot().last, { type: 'miss', word: 'BELL' });
  for (let turn = 2; turn < 4; turn++) {
    clue('connections', 2);
    pass();
    assert.deepEqual(snapshot().tiles.map(tile => tile.word), refill);
  }
  clue('connections', 1);
  guess('FOG');
  const finished = snapshot().tiles.map(tile => tile.word);
  assert.equal(room.phase, 'lost');
  assert.notDeepEqual(finished, refill);
  assert.deepEqual([...finished].sort(), [...refill].sort());
  assert.deepEqual(snapshot().tiles.find(tile => tile.word === 'FOG'), { word: 'FOG', checked: true, target: false });
});

test('stored rooms see the logical final clue without rewriting a live clue', () => {
  for (const turn of [2, 3]) {
    const { room, clue, guess, snapshot } = relayFixture();
    delete room.relay.found;
    delete room.relay.usedWords;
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
    const priorWords = snapshot().tiles.map(tile => tile.word);
    guess('BELL');
    assert.equal(room.phase, 'lost');
    assert.deepEqual(snapshot().tiles.map(tile => tile.word), priorWords);
  }

  const { room, guess, snapshot } = relayFixture();
  delete room.relay.found;
  delete room.relay.usedWords;
  for (const tile of room.relay.tiles.slice(0, 4)) tile.checked = true;
  room.phase = 'guess';
  room.relay.turn = 2;
  room.relay.clue = { word: "runner's", count: 1 };
  room.relay.remaining = 1;
  room.relay.step = 12;
  delete room.relay.sweep;
  assert.equal(snapshot().turn, 2);
  assert.deepEqual(snapshot().clue, { word: "runner's", count: 1 });
  assert.equal(snapshot().sweep, 0);
  guess('WAVE');
  assert.equal(room.phase, 'won');
  assert.equal(room.history[0].turns, 2);
  assert.equal(snapshot().step, 13);
});
