import { createVoice } from './voice.js';

const api = location.hostname.endsWith('.github.io') ? 'https://convergence-family-table.joshuaf.chatgpt.site' : '';
const root = document.querySelector('#relay-app');
const notice = document.querySelector('#notice');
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
  if (previous?.revision !== room.revision) render();
  voice.sync(room);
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
  status.textContent = voice.enabled ? voice.connected + ' connected' + (voice.unavailable ? ' · A voice connection could not be established.' : voice.waiting > voice.connected ? ' · connecting to players…' : '') : 'Microphone off';
  toggle.disabled = voice.pending;
  toggle.textContent = voice.enabled ? 'Leave voice' : 'Join voice';
  mute.hidden = !voice.enabled;
  mute.textContent = voice.muted ? 'Unmute' : 'Mute';
}

function render() {
  const focus = document.activeElement;
  const oldDraft = root.querySelector('#clue')?.value;
  const oldCount = root.querySelector('#count')?.value;
  if (!room) {
    root.innerHTML = `<p>Find five hidden words in four clue turns. Play with 2–4 people, with optional in-room voice.</p>
      <form id="entry">
        <label>Nickname<input name="name" required maxlength="20" value="${esc(name)}"></label>
        <button name="mode" value="create">Create room</button>
        <label>Room code<input name="code" maxlength="6" autocapitalize="characters" value="${esc(code)}"></label>
        <button name="mode" value="join">Join room</button>
      </form>`;
    return;
  }
  const host = room.host === room.me.id;
  const invite = new URL(location.pathname, location.origin);
  invite.searchParams.set('room', room.code);
  const controls = `<p>Room <strong>${room.code}</strong> · ${room.players.map(p => esc(p.name)).join(', ')}</p>
    <div id="relay-voice" class="controls"><span></span>
      <button data-action="voice-toggle">Join voice</button><button data-action="voice-mute" hidden>Mute</button>
    </div>`;
  if (room.phase === 'lobby') {
    root.innerHTML = controls + `<h2>Invite your players</h2><p>${room.players.length} of 4 seats filled</p>
      <p>One player guides each board. The guide gives a clue and a number, then listens while the group discusses and guesses. A decoy or pass ends the turn.</p>
      <label>Invitation link<input class="invite" readonly value="${esc(invite.href)}"></label>
      <div class="controls"><button data-action="copy">Copy invite</button>
      ${host ? `<button data-action="start" ${room.players.length < 2 ? 'disabled' : ''}>Deal board</button>` : '<span>Waiting for the host to deal.</span>'}
      <button data-action="leave">Leave room</button></div>`;
  } else {
    const relay = room.relay;
    const guide = room.players.find(p => p.id === relay.guide);
    const guiding = guide.id === room.me.id;
    const finished = ['won', 'lost'].includes(room.phase);
    const guessing = !guiding && room.phase === 'guess';
    const last = relay.last?.word ? `${relay.last.word} was ${relay.last.type === 'target' ? 'a target' : 'a decoy'}.` :
      relay.last?.type === 'pass' ? 'The group passed.' : '';
    const status = finished ? (room.phase === 'won' ? 'You found all five words.' : 'You ran out of clues.') :
      room.phase === 'guess' ? (guiding ? 'Your teammates are guessing.' : `Discuss the clue, then select a word. ${relay.remaining} guesses left this turn.`) :
      guiding ? 'Give a one-word clue for one or more highlighted targets.' : `Waiting for ${esc(guide.name)} to give a clue.`;
    root.innerHTML = controls + `<h2>Board ${room.round} · Clue ${relay.turn} of ${relay.turns}</h2>
      <p>Guide: ${esc(guide.name)}${guiding ? ' (you)' : ''} · ${relay.targetsLeft} targets left</p>
      <p role="status">${last} ${status}</p>
      ${room.phase === 'guess' ? `<p class="clue"><strong>${esc(relay.clue.word)}</strong> · ${relay.clue.count}</p>` : ''}
      <div class="board">${relay.tiles.map(tile => {
        const label = tile.checked ? (tile.target ? 'Found' : 'Decoy') : tile.target ? 'Target' : '';
        return `<button class="tile ${tile.target ? 'target' : tile.checked ? 'miss' : ''}" data-word="${tile.word}"
          ${!guessing || tile.checked ? 'disabled' : ''}>${tile.word}${label ? `<small>${label}</small>` : ''}</button>`;
      }).join('')}</div>
      ${guiding && room.phase === 'clue' ? `<form id="clue-form">
        <label>One-word clue<input id="clue" name="clue" required maxlength="32" autocomplete="off"></label>
        <label>Linked targets<select id="count" name="count">${Array.from({ length: relay.targetsLeft }, (_, i) => `<option>${i + 1}</option>`).join('')}</select></label>
        <button>Give clue</button></form>` : ''}
      <div class="controls">
        ${guessing ? '<button data-action="pass">Pass remaining guesses</button>' : ''}
        ${finished && host ? '<button data-action="next">Deal next board</button>' : ''}
        ${host ? '<button data-action="lobby">Return to lobby</button>' : ''}
      </div>`;
  }
  const input = root.querySelector('#clue');
  if (input && oldDraft !== undefined) input.value = oldDraft;
  if (input && oldCount) root.querySelector('#count').value = oldCount;
  if (focus?.id) document.getElementById(focus.id)?.focus();
  renderVoice();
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
      await navigator.clipboard.writeText(root.querySelector('.invite').value);
      notice.textContent = 'Invitation copied.';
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
