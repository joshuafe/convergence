import { relayWordGroups } from './relay-words.js';

const relayBoardSize = 16;
const relayTurns = 4;
const relayTargetCount = 5;
const relayClueWord = /^\p{L}+(?:[-’']\p{L}+)*$/u;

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
  const previousWords = new Set(room.relay?.tiles?.map(tile => tile.word));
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
    remaining: 0,
    last: null,
  };
}

function countRelayTargets(relay) {
  return relay.tiles.filter(tile => tile.target && !tile.checked).length;
}

function currentRelayTurn(room, targetsLeft) {
  // Older rooms may already be waiting for a clue with only one target left.
  return room.phase === 'clue' && targetsLeft === 1 ? relayTurns : room.relay.turn;
}

function minimumRelayTargets(turn) {
  return turn === relayTurns ? 1 : 2;
}

function endRelayTurn(room) {
  const relay = room.relay;
  relay.remaining = 0;
  if (relay.turn === relayTurns) {
    room.phase = 'lost';
    return;
  }
  relay.turn = countRelayTargets(relay) === 1 ? relayTurns : relay.turn + 1;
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
    const words = word.split(' ');
    requireMove(word.length <= 32 && words.length <= 2 && words.every(token => relayClueWord.test(token)),
      'Enter one or two words, up to 32 characters in total.');
    const clueTokens = words.map(token => token.toUpperCase());
    requireMove(!relay.tiles.some(tile => clueTokens.includes(tile.word)), 'Choose a clue without any words on the board.');
    const targetsLeft = countRelayTargets(relay);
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
      relay.remaining--;
      if (relay.tiles.every(candidate => !candidate.target || candidate.checked)) {
        room.phase = 'won';
        relay.remaining = 0;
        room.history.push({ round: room.round, turns: relay.turn });
      } else if (!tile.target || relay.remaining === 0) {
        endRelayTurn(room);
      }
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
  const targetsLeft = relay && countRelayTargets(relay);
  const turn = relay && currentRelayTurn(room, targetsLeft);
  const showKey = relay && (relay.guide === player.id || ['won', 'lost'].includes(room.phase));
  return {
    mode: 'relay', code: room.code, host: room.host, revision, epoch: room.epoch,
    phase: room.phase, round: room.round + 1, wins: room.history.length,
    me: { id: player.id, name: player.name },
    players: room.players.map(({ id, name }) => ({ id, name })),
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
      targetsLeft,
      tiles: relay.tiles.map(({ word, target, checked }) => ({
        word, checked, ...(showKey || checked ? { target } : {}),
      })),
    },
  };
}
