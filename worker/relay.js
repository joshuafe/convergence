import { relayWordGroups } from './relay-words.js';

const relayBoardSize = 16;
const relayTurns = 4;
const relayTargetCount = 5;
const relaySweepBonus = 3;
const relayClueWord = /^\p{L}+(?:-\p{L}+)*$/u;
const relayThemeByWord = new Map(relayWordGroups.flatMap(group => group.map(word => [word, group])));

function relayShuffle(items) {
  const result = [...items];
  const random = crypto.getRandomValues(new Uint32Array(result.length));
  for (let i = result.length - 1; i > 0; i--) {
    const j = random[i] % (i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function dealRelay(room) {
  const previousWords = new Set(room.relay?.usedWords ?? room.relay?.tiles?.map(tile => tile.word));
  // Two candidates per theme keep the board varied. Targets are then drawn from
  // the board independently, so themes do not affect the chance of being a target.
  const candidates = relayWordGroups.flatMap(group => {
    const fresh = group.filter(word => !previousWords.has(word));
    return relayShuffle(fresh).slice(0, 2);
  });
  const words = relayShuffle(candidates).slice(0, relayBoardSize);
  const targets = new Set(relayShuffle(words).slice(0, relayTargetCount));
  room.epoch++;
  room.phase = 'clue';
  room.relay = {
    guide: room.players[room.round % room.players.length].id,
    tiles: words.map(word => ({ word, target: targets.has(word), checked: false })),
    turn: 1,
    step: 0,
    clue: null,
    found: 0,
    usedWords: words,
    previousWords: [...previousWords],
    remaining: 0,
    last: null,
    sweep: 0,
  };
}

function usesRelayReplacements(relay) {
  return Number.isInteger(relay.found) && Array.isArray(relay.usedWords);
}

function relayTargetsLeft(relay) {
  return usesRelayReplacements(relay) ? relayTargetCount - relay.found :
    relay.tiles.filter(tile => tile.target && !tile.checked).length;
}

function currentRelayTurn(room, targetsLeft) {
  // Older rooms may already be waiting for a clue with only one target left.
  return room.phase === 'clue' && targetsLeft === 1 ? relayTurns : room.relay.turn;
}

function minimumRelayTargets(turn) {
  return turn === relayTurns ? 1 : 2;
}

function replaceRelayGuesses(relay) {
  const checked = relay.tiles.filter(tile => tile.checked);
  if (!checked.length) return;
  let extraTarget;
  if (relayTargetsLeft(relay) > 1 && checked.some(tile => tile.target)) {
    const [chance, pick] = crypto.getRandomValues(new Uint32Array(2));
    if (chance % 4 < (checked.length > 1 ? 2 : 1)) extraTarget = checked[pick % checked.length];
  }
  const used = new Set([...(relay.previousWords ?? []), ...relay.usedWords]);
  relay.tiles = relay.tiles.map(tile => {
    if (!tile.checked) return tile;
    const unused = relayThemeByWord.get(tile.word).filter(word => !used.has(word));
    const word = unused[crypto.getRandomValues(new Uint32Array(1))[0] % unused.length];
    used.add(word);
    relay.usedWords.push(word);
    return { word, checked: false, target: tile === extraTarget };
  });
}

function shuffleRelayBoard(relay) {
  const shuffled = relayShuffle(relay.tiles);
  if (shuffled.every((tile, index) => tile === relay.tiles[index])) shuffled.push(shuffled.shift());
  relay.tiles = shuffled;
}

function endRelayTurn(room) {
  const relay = room.relay;
  relay.remaining = 0;
  if (relay.turn === relayTurns) {
    room.phase = 'lost';
    return;
  }
  if (usesRelayReplacements(relay)) replaceRelayGuesses(relay);
  relay.turn = relayTargetsLeft(relay) === 1 ? relayTurns : relay.turn + 1;
  room.phase = 'clue';
}

export function actRelay(room, player, action, requireMove) {
  const relay = room.relay;
  if (action.type === 'next') {
    requireMove(player.id === room.host, 'Only the host can deal a new board.', 403);
    requireMove(['won', 'lost'].includes(room.phase), 'Finish this board first.');
    room.round++;
    dealRelay(room);
    return;
  }
  requireMove(relay && ['clue', 'guess'].includes(room.phase), 'This board is inactive.');
  requireMove(action.step === relay.step, 'The board changed. Choose your move again.', 409);
  if (action.type === 'clue') {
    requireMove(room.phase === 'clue' && player.id === relay.guide, 'Only the guide can give a clue now.', 403);
    const word = typeof action.clue === 'string' ? action.clue.trim().replace(/\s+/g, ' ') : '';
    const words = word.split(/[ ?,.!]+/).filter(Boolean);
    requireMove(word.length <= 32 && /^\p{L}/u.test(word) && words.length <= 2 &&
      words.every(token => relayClueWord.test(token)),
      'Use one or two words, up to 32 characters. You can add question marks, commas, exclamation points, periods and hyphens.');
    const clueTokens = words.flatMap(token => token.toUpperCase().split('-'));
    requireMove(!relay.tiles.some(tile => clueTokens.includes(tile.word)), 'Choose a clue without any words on the board.');
    const targetsLeft = relayTargetsLeft(relay);
    const turn = currentRelayTurn(room, targetsLeft);
    requireMove(Number.isInteger(action.count) && action.count >= 1 && action.count <= targetsLeft, 'Choose how many remaining targets your clue points to.');
    requireMove(action.count >= minimumRelayTargets(turn), 'Link at least two targets before the final clue.');
    relay.turn = turn;
    relay.clue = { word, count: action.count };
    relay.remaining = action.count;
    relay.last = null;
    room.phase = 'guess';
  } else if (action.type === 'guess' || action.type === 'pass') {
    requireMove(room.phase === 'guess' && player.id !== relay.guide, 'Only guessers can make that move now.', 403);
    if (action.type === 'pass') {
      relay.last = { type: 'pass' };
      endRelayTurn(room);
    } else {
      const tile = relay.tiles.find(candidate => candidate.word === action.word);
      requireMove(tile && !tile.checked, 'Choose an unchecked word.');
      tile.checked = true;
      relay.last = { type: tile.target ? 'target' : 'miss', word: tile.word };
      if (tile.target && usesRelayReplacements(relay)) relay.found++;
      relay.remaining--;
      if (tile.target && relay.remaining === 0 && relay.clue.count >= 3) {
        relay.sweep = relay.clue.count;
        for (const teammate of room.players) {
          teammate.bonusPoints = (teammate.bonusPoints ?? 0) + relaySweepBonus;
        }
      }
      if (relayTargetsLeft(relay) === 0) {
        room.phase = 'won';
        relay.remaining = 0;
        room.history.push({ round: room.round, turns: relay.turn });
      } else if (!tile.target || relay.remaining === 0) {
        endRelayTurn(room);
      }
      if (usesRelayReplacements(relay)) shuffleRelayBoard(relay);
    }
  } else {
    requireMove(false, 'Unknown move.');
  }
  relay.step++;
}

export function actRelayVoice(room, player, action, requireMove) {
  const voice = room.voice ??= {};
  if (action.type === 'voice-leave') {
    if (voice[player.id]?.session === action.session) delete voice[player.id];
    return;
  }
  if (action.type === 'voice-join') {
    requireMove(typeof action.session === 'string' && /^[a-f0-9-]{36}$/.test(action.session), 'Invalid voice session.');
    if (voice[player.id]?.session !== action.session) {
      voice[player.id] = { session: action.session, signals: {} };
    }
    return;
  }
  const sender = voice[player.id];
  const recipient = room.players.find(candidate => candidate.id === action.to && candidate.id !== player.id);
  requireMove(sender?.session === action.session && sender && recipient, 'Join room voice first.');
  requireMove(voice[recipient.id]?.session === action.toSession, 'That player’s voice session changed.', 409);
  requireMove(['offer', 'answer'].includes(action.description?.type) &&
    typeof action.description.sdp === 'string' && action.description.sdp.length <= 6500, 'Invalid voice description.');
  sender.signals[recipient.id] = { toSession: action.toSession, description: action.description };
}

export function viewRelay(room, player, revision) {
  const active = room.phase !== 'lobby';
  const relay = active ? room.relay : null;
  const targetsLeft = relay && relayTargetsLeft(relay);
  const turn = relay && currentRelayTurn(room, targetsLeft);
  const showKey = relay && (relay.guide === player.id || ['won', 'lost'].includes(room.phase));
  return {
    mode: 'relay', code: room.code, host: room.host, revision, epoch: room.epoch,
    phase: room.phase, round: room.round + 1, wins: room.history.length,
    me: { id: player.id, name: player.name },
    players: room.players.map(({ id, name, bonusPoints = 0 }) => ({ id, name, bonusPoints })),
    voice: room.players.flatMap(({ id }) => {
      const peer = room.voice?.[id];
      if (!peer) return [];
      const signal = peer.signals[player.id];
      const session = room.voice[player.id]?.session;
      return [{ id, session: peer.session, ...(session && signal?.toSession === session
        ? { description: signal.description } : {}) }];
    }),
    relay: relay && {
      guide: relay.guide, turn, turns: relayTurns, step: relay.step, minimumTargets: minimumRelayTargets(turn),
      clue: relay.clue, remaining: relay.remaining, last: relay.last,
      sweep: relay.sweep ?? 0, sweepBonus: relaySweepBonus,
      targetsLeft,
      tiles: relay.tiles.map(({ word, target, checked }) => ({
        word, checked, ...(showKey || checked ? { target } : {}),
      })),
    },
  };
}
