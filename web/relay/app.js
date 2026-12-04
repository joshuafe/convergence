import { createVoice } from './voice.js';

const api = location.hostname.endsWith('.github.io') ? 'https://convergence-family-table.joshuaf.chatgpt.site' : '';
const root = document.querySelector('#relay-app');
const notice = document.querySelector('#notice');
const announcement = document.querySelector('#relay-announcement');
const key = 'parallax-relay-seat';
const esc = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
let seatGeneration = 0;
let code = new URL(location.href).searchParams.get('room')?.toUpperCase() || '';
let name = '', token, room, busy = false, polling = false;
const voice = createVoice(send, renderVoice);

async function request(path, body, keepalive = false) {
  const response = await fetch(api + '/api/rooms' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(8000), keepalive,
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data;
}

function accept(data) {
  if (!data.room || data.room.mode !== 'relay') throw new Error('That code belongs to a different game.');
  const previous = room;
  if (previous && data.room.revision < previous.revision) return;
  room = data.room;
  code = room.code;
  token = data.token || token;
  sessionStorage.setItem(key, JSON.stringify({ code, token }));
  const newBoard = !previous || room.code !== previous.code || room.epoch !== previous.epoch;
  const newMove = !newBoard && room.relay?.step !== previous.relay?.step;
  if (newBoard || newMove || room.phase !== previous.phase || room.host !== previous.host ||
      JSON.stringify(room.players) !== JSON.stringify(previous.players)) {
    render({
      dealt: newBoard && room.phase === 'clue' && room.relay.step === 0,
      arriving: newMove && previous.phase === 'clue' && room.phase === 'guess',
      revealed: newMove ? room.relay?.last?.word : undefined,
      earned: newMove && (room.relay?.sweep ?? 0) > (previous.relay?.sweep ?? 0),
      shuffled: newMove && room.relay?.tiles.some((tile, index) => tile.word !== previous.relay?.tiles[index]?.word),
    });
  }
  voice.sync(room);
  renderVoice();
}

async function send(type, fields = {}) {
  const generation = seatGeneration;
  const body = { type, epoch: room.epoch, step: room.relay?.step, requestId: crypto.randomUUID(), ...fields };
  const path = '/' + code + '/move';
  let result;
  try {
    result = await request(path, body);
  } catch (error) {
    if (error.status) throw error;
    result = await request(path, body);
  }
  if (generation !== seatGeneration) return;
  if (result.left) {
    seatGeneration++;
    voice.stop();
    sessionStorage.removeItem(key);
    room = token = null;
    code = '';
    history.replaceState(null, '', location.pathname);
    render();
    return;
  }
  accept(result);
}

function renderVoice() {
  const panel = document.querySelector('#relay-voice');
  if (!panel) return;
  const status = panel.querySelector('span');
  const toggle = panel.querySelector('[data-action="voice-toggle"]');
  const mute = panel.querySelector('[data-action="voice-mute"]');
  const message = voice.enabled ? voice.connected + ' connected' + (voice.unavailable ? ' · A voice connection could not be established.' : voice.waiting > voice.connected ? ' · connecting to players…' : '') : 'Microphone off';
  if (status.textContent !== message) status.textContent = message;
  toggle.disabled = voice.pending;
  toggle.textContent = voice.enabled ? 'Leave voice' : 'Join voice';
  mute.hidden = !voice.enabled;
  mute.textContent = voice.muted ? 'Unmute' : 'Mute';
}

function voiceControls() {
  return `<section id="relay-voice" class="voice-panel" aria-label="Voice chat">
    <div><h2>Room voice</h2><span class="voice-status" role="status"></span></div>
    <div class="actions">
      <button class="secondary" data-action="voice-toggle">Join voice</button>
      <button class="secondary" data-action="voice-mute" hidden>Mute</button>
    </div>
  </section>`;
}

function entryMarkup() {
  return `<div class="landing">
    <section class="game-intro">
      <div class="intro-copy">
        <p class="kicker">A cooperative word game</p>
        <h1>Word Relay</h1>
        <p>Give a clue. Find five hidden words in four turns. Play together with 2–4 people.</p>
      </div>
    </section>
    <section class="entry-panel" aria-label="Create or join a room">
      <h2>Get the table together</h2>
      <form id="entry">
        <label for="nickname">Nickname</label>
        <input id="nickname" name="name" required maxlength="20" autocomplete="nickname" value="${esc(name)}">
        <button class="primary" name="mode" value="create">Create room</button>
        <div class="entry-join">
          <label for="room-code">Room code</label>
          <input id="room-code" name="code" maxlength="6" autocapitalize="characters" autocomplete="off" spellcheck="false" value="${esc(code)}">
          <button class="secondary" name="mode" value="join">Join room</button>
        </div>
      </form>
    </section>
  </div>`;
}

function lobbyMarkup(host, invite) {
  return `<div class="room-layout">
    <div class="room-heading">
      <div><p class="kicker">Room <span class="room-code">${esc(room.code)}</span></p><h1>Invite your players</h1></div>
      <p class="seat-count">${room.players.length} of 4 seats filled</p>
    </div>
    <div class="lobby-grid">
      <section class="panel">
        <h2>Players</h2>
        <ul class="roster">${Array.from({ length: 4 }, (_, index) => {
          const player = room.players[index];
          return player ? `<li><span aria-hidden="true" class="avatar">${esc([...player.name][0]?.toUpperCase())}</span>
            <span class="player-name">${esc(player.name)}${player.id === room.me.id ? ' <small>(you)</small>' : ''}</span>
            <span class="seat-label">${player.id === room.host ? 'Host' : 'Joined'}</span></li>`
            : '<li class="open-seat"><span class="avatar" aria-hidden="true">＋</span><span>Open seat</span></li>';
        }).join('')}</ul>
        <div class="actions lobby-actions">
          ${host ? `<button class="primary" data-action="start" ${room.players.length < 2 ? 'disabled' : ''}>Deal board</button>` : ''}
          <button class="quiet" data-action="leave">Leave room</button>
        </div>
        <p class="small-copy">${host ? (room.players.length < 2 ? 'Waiting for at least one more player.' : 'Ready when you are.') : 'Waiting for the host to deal.'}</p>
      </section>
      <div class="sidebar">
        <section class="panel">
          <h2>Share the invitation</h2>
          <p class="invite-code">${esc(room.code)}</p>
          <p class="small-copy">Send the link or have players enter this room code.</p>
          <div class="invite-row">
            <input id="invite" class="invite" aria-label="Invitation link" readonly value="${esc(invite.href)}">
            <button class="secondary" data-action="copy">Copy invite</button>
          </div>
        </section>
        ${voiceControls()}
      </div>
    </div>
    <details class="rules"><summary>How to play</summary>
      <p>The guide gives a clue of one or two words and says how many targets it links. Aim for at least two targets before the final clue. If you need one more target when a turn ends, the next clue is your last. A decoy or pass ends the turn.</p>
      <p>Clues can use question marks, commas, exclamation points, periods, and hyphens. Find all the targets on a clue of three or more to earn a gold seal and three points for every player.</p>
      <p>The cards shuffle after every guess. Guessed cards are replaced between clues, and some new cards can be targets.</p>
    </details>
  </div>`;
}

function tileMarkup(tile, guessing, revealed) {
  const label = tile.checked ? (tile.target ? 'Found' : 'Decoy') : tile.target ? 'Target' : '';
  const state = tile.checked ? (tile.target ? 'target found' : 'miss') : tile.target ? 'target unguessed' : '';
  const symbol = label === 'Found' ? '✓' : label === 'Decoy' ? '×' : '◆';
  return `<button class="tile ${state}${revealed ? ' just-revealed' : ''}" data-word="${esc(tile.word)}" ${!guessing || tile.checked ? 'disabled' : ''}>
    <span class="tile-word">${esc(tile.word)}</span>${label ? `<small><span aria-hidden="true">${symbol}</span> ${label}</small>` : ''}
  </button>`;
}

function boardMarkup(host, { dealt, arriving, revealed, earned, shuffled }) {
  const relay = room.relay;
  const guide = room.players.find(player => player.id === relay.guide);
  const guiding = guide.id === room.me.id;
  const finished = ['won', 'lost'].includes(room.phase);
  const guessing = !guiding && room.phase === 'guess';
  const finalClue = relay.turn === relay.turns;
  const minimum = relay.minimumTargets ?? 1;
  const last = relay.last?.word ? `${relay.last.word} was ${relay.last.type === 'target' ? 'a target' : 'a decoy'}.` :
    relay.last?.type === 'pass' ? 'The group passed.' : '';
  const status = finished ? (room.phase === 'won' ? 'You found five targets.' : 'You ran out of clues.') :
    room.phase === 'guess' ? (guiding ? 'Your teammates are guessing.' : `${relay.remaining} ${relay.remaining === 1 ? 'guess' : 'guesses'} left this turn.`) :
    guiding ? (finalClue ? 'Use your final clue to find the targets you still need.' : 'Link at least two highlighted targets.') : `Waiting for ${guide.name} to give a clue.`;
  const targetsFound = 5 - relay.targetsLeft;
  const clue = room.phase === 'guess' ? `<div class="clue-dock">
    <div class="clue clue-live${arriving ? ' clue-arriving' : ''}">
      <div><span class="kicker">Current clue</span><strong>${esc(relay.clue.word)}</strong></div>
      <span class="clue-count"><b>${relay.clue.count}</b> ${relay.clue.count === 1 ? 'target' : 'targets'}</span>
    </div>
  </div>` : '';
  return `<div class="room-layout playing">
    <div class="room-heading">
      <div><p class="kicker">Room <span class="room-code">${esc(room.code)}</span></p>
      <h1>Board ${room.round}</h1></div>
    </div>
    <div class="play-grid">
      <section class="game-board" aria-label="Word board">
        <div class="city-card${finalClue ? ' final-clue' : ''}">
          <div class="board-progress">
            <span class="clue-stage">${finalClue ? 'Final clue' : `Clue ${relay.turn} of ${relay.turns}`}</span>
            <span class="progress-dots" aria-hidden="true">${Array.from({ length: 5 }, (_, index) =>
              `<i class="${index < targetsFound ? 'filled' : ''}"></i>`).join('')}</span>
            <span>${targetsFound} of 5 found</span>
            ${relay.sweep ? `<span class="sweep-seal${earned ? ' earned' : ''}">${relay.sweep}-card sweep · +${relay.sweepBonus} each</span>` : ''}
          </div>
          ${clue}
        </div>
        <div class="board-status ${finished ? `finished ${room.phase}` : ''}">
          <p class="guide-name">Guide <strong>${esc(guide.name)}${guiding ? ' (you)' : ''}</strong></p>
          <p id="game-status" tabindex="-1">${last ? `<strong>${esc(last)}</strong> ` : ''}${esc(status)}</p>
        </div>
        <div class="board${dealt ? ' dealing' : ''}${shuffled ? ' reshuffling' : ''}">${relay.tiles.map(tile => tileMarkup(tile, guessing, tile.word === revealed)).join('')}</div>
        ${guiding && room.phase === 'clue' ? `<form id="clue-form" class="clue-form">
          <div class="clue-input"><label for="clue">Clue (1–2 words)</label><input id="clue" name="clue" required maxlength="32" autocomplete="off"></div>
          <div><label for="count">Linked targets</label><select id="count" name="count">${Array.from({ length: relay.targetsLeft - minimum + 1 }, (_, i) => `<option>${i + minimum}</option>`).join('')}</select></div>
          <button class="primary">Give clue</button></form>` : ''}
        <div class="actions board-actions">
          ${guessing ? '<button class="secondary" data-action="pass">Pass remaining guesses</button>' : ''}
          ${finished && host ? '<button class="primary" data-action="next">Deal next board</button>' : ''}
          ${host ? '<button class="quiet" data-action="lobby">Return to lobby</button>' : ''}
        </div>
      </section>
      <aside class="sidebar" aria-label="Your group">
        ${voiceControls()}
        <section class="panel table-panel"><h2>Bonus points</h2><p>${room.players.map(p => `${esc(p.name)} <strong>${p.bonusPoints ?? 0}</strong>`).join(' · ')}</p></section>
      </aside>
    </div>
  </div>`;
}

function render(effects = {}) {
  const focus = document.activeElement;
  const within = root.contains(focus);
  const selection = within && focus.tagName === 'INPUT' && focus.selectionStart !== null
    ? [focus.selectionStart, focus.selectionEnd, focus.selectionDirection] : null;
  const oldDraft = root.querySelector('#clue')?.value;
  const oldCount = root.querySelector('#count')?.value;
  const entry = root.querySelector('#entry');
  const oldName = entry?.elements.namedItem('name').value;
  const oldCode = entry?.elements.namedItem('code').value;
  document.body.dataset.scene = room ? 'library' : 'entry';
  document.body.dataset.turn = room?.relay?.turn ?? 1;
  if (!room) root.innerHTML = entryMarkup();
  else if (room.phase === 'lobby') {
    const invite = new URL(location.pathname, location.origin);
    invite.searchParams.set('room', room.code);
    root.innerHTML = lobbyMarkup(room.host === room.me.id, invite);
  } else root.innerHTML = boardMarkup(room.host === room.me.id, effects);
  if (!room) {
    if (oldName !== undefined) root.querySelector('#nickname').value = oldName;
    if (oldCode !== undefined) root.querySelector('#room-code').value = oldCode;
  }
  const input = root.querySelector('#clue');
  const count = root.querySelector('#count');
  if (input && oldDraft !== undefined) input.value = oldDraft;
  if (count && [...count.options].some(option => option.value === oldCount)) count.value = oldCount;
  const status = root.querySelector('#game-status')?.textContent;
  const activeClue = room?.phase === 'guess' ? room.relay.clue : null;
  const message = [activeClue && `Clue: ${activeClue.word}, ${activeClue.count} ${activeClue.count === 1 ? 'target' : 'targets'}.`, status,
    effects.earned && `${room.relay.sweep}-card sweep. ${room.relay.sweepBonus} bonus points earned by every player.`].filter(Boolean).join(' ');
  if (announcement && announcement.textContent !== message) announcement.textContent = message;
  if (!within) return;
  const replacement = focus.id ? document.getElementById(focus.id) :
    [...root.querySelectorAll('button')].find(button =>
      (focus.dataset.action && focus.dataset.action === button.dataset.action) ||
      (focus.dataset.word && focus.dataset.word === button.dataset.word) ||
      (focus.name && focus.name === button.name && focus.value === button.value));
  const next = replacement && !replacement.disabled && !replacement.hidden ? replacement :
    focus.dataset.word ? root.querySelector('.tile:not(:disabled)') || root.querySelector('#game-status') :
    root.querySelector('#game-status');
  next?.focus({ preventScroll: true });
  if (selection && next === replacement && next.tagName === 'INPUT') next.setSelectionRange(...selection);
}

async function run(action) {
  if (busy) return;
  busy = true;
  notice.textContent = '';
  try { await action(); } catch (error) { notice.textContent = error.message; }
  finally { busy = false; }
}

root.addEventListener('submit', event => {
  event.preventDefault();
  const values = new FormData(event.target);
  void run(async () => {
    if (event.target.id === 'clue-form') {
      await send('clue', { clue: values.get('clue'), count: Number(values.get('count')) });
      return;
    }
    name = values.get('name').trim();
    code = values.get('code').trim().toUpperCase();
    const joining = (event.submitter?.value || (code ? 'join' : 'create')) === 'join';
    if (joining && !/^[A-Z2-9]{6}$/.test(code)) throw new Error('Enter the six-character room code.');
    accept(await request(joining ? '/' + code + '/join' : '', { name, mode: 'relay', requestId: crypto.randomUUID() }));
    history.replaceState(null, '', '?room=' + code);
  });
});

root.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || button.disabled || !room) return;
  const { action, word } = button.dataset;
  if (!action && !word) return;
  if (action === 'voice-mute') { voice.mute(); return; }
  if (action === 'voice-toggle') {
    notice.textContent = '';
    (voice.enabled ? voice.leave() : voice.join()).catch(error => {
      notice.textContent = 'Voice could not start or update. ' + error.message;
    });
    return;
  }
  if (action === 'lobby' && !confirm('Return to the lobby and discard this board?')) return;
  void run(async () => {
    if (word) await send('guess', { word });
    else if (action === 'copy') {
      const invite = root.querySelector('.invite');
      try {
        await navigator.clipboard.writeText(invite.value);
        notice.textContent = 'Invitation copied.';
      } catch {
        invite.focus();
        invite.select();
        notice.textContent = 'Select and copy the invitation link.';
      }
    } else if (action) await send(action);
  });
});

async function poll() {
  if (!token || polling) return;
  polling = true;
  const generation = seatGeneration;
  try {
    const result = await request('/' + code);
    if (generation === seatGeneration) accept(result);
  } catch (error) {
    if (generation !== seatGeneration) return;
    if ([401, 404].includes(error.status)) {
      seatGeneration++;
      room = token = null;
      voice.stop();
      sessionStorage.removeItem(key);
      render();
    }
    notice.textContent = error.message;
  } finally { polling = false; }
}

render();
const saved = JSON.parse(sessionStorage.getItem(key) || 'null');
if (saved && (!code || saved.code === code)) {
  ({ code, token } = saved);
  void poll();
}
setInterval(poll, 900);
window.addEventListener('pagehide', () => {
  if (!token || !voice.session) return;
  const body = { type: 'voice-leave', session: voice.session, requestId: crypto.randomUUID() };
  voice.stop();
  request('/' + code + '/move', body, true).catch(() => {});
});
