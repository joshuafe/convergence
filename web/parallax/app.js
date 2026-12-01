const app = document.querySelector('#app');
const notice = document.querySelector('#notice');
const storageKey = 'parallax-seat';
const roomsPath = '/api/parallax/rooms';
const apiBase = location.hostname === 'joshuafe.github.io'
  ? 'https://convergence-family-table.joshuaf.chatgpt.site' + roomsPath
  : roomsPath;
const seatNames = {
  ua: 'U.S. agent', uh: 'U.S. handler', sa: 'Soviet agent', sh: 'Soviet handler',
};
const teams = [
  { name: 'United States', seats: ['ua', 'uh'] },
  { name: 'Soviet Union', seats: ['sa', 'sh'] },
];
const siteArt = {
  station: ['street', 62, 29, 'Station'], riverside: ['city', 67, 74, 'Riverside'],
  bench: ['bench', 34, 61, 'Bench'], locker: ['depot', 83, 45, 'Locker'],
  hill: ['city', 19, 37, 'Hill'], archive: ['tech', 47, 40, 'Archive'],
  consulate: ['desk', 38, 78, 'Consulate'],
};
const inviteCode = cleanCode(new URL(location.href).searchParams.get('room'));
let form = { name: '', code: inviteCode, seat: '' };
let room, token, code, publicRoom, pickedSite, pickedOrder, orderText = '';
let busy = false, polling = false;

const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const button = (action, label, variant = 'secondary', disabled = false) =>
  `<button type="button" class="${variant}" data-action="${action}" ${disabled ? 'disabled' : ''}>${escape(label)}</button>`;

function cleanCode(value) {
  return (value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

function setNotice(message = '') {
  notice.textContent = message;
  notice.hidden = !message;
}

function roomLink() {
  const invite = new URL(location.pathname, location.origin);
  invite.searchParams.set('room', code);
  return invite.href;
}

async function request(path, body, bearer = token) {
  const payload = body && JSON.stringify({
    ...body,
    requestId: crypto.randomUUID?.() ??
      Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join(''),
  });
  const maxAttempts = payload ? 2 : 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await fetch(apiBase + path, {
        method: payload ? 'POST' : 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          ...(payload ? { 'Content-Type': 'application/json' } : {}),
          ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}),
        },
        body: payload || undefined,
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw Object.assign(new Error(data.error || 'The room service is unavailable.'), { status: response.status });
      }
      return await response.json();
    } catch (error) {
      const retryable = !error.status || [408, 429, 500, 502, 503, 504].includes(error.status);
      if (attempt === maxAttempts || !retryable) throw error;
      await new Promise(resolve => setTimeout(resolve, 400));
    }
  }
}

function saveSeat() {
  try { sessionStorage.setItem(storageKey, JSON.stringify({ code, token })); } catch {}
}

function clearRoom() {
  try { sessionStorage.removeItem(storageKey); } catch {}
  room = token = code = publicRoom = pickedSite = pickedOrder = undefined;
  form = { name: form.name, code: '', seat: '' };
  history.replaceState(null, '', location.pathname);
  render();
}

function accept(next) {
  const before = room;
  if (before && next.code === before.code) {
    if (Number.isFinite(next.revision) && Number.isFinite(before.revision)) {
      if (next.revision <= before.revision) return;
    } else if (JSON.stringify(next) === JSON.stringify(before)) return;
  }
  room = next;
  if (!before || next.phase !== before.phase || next.round !== before.round) {
    pickedOrder = undefined;
    orderText = '';
  }
  if (!before || next.phase !== before.phase || next.position !== before.position) {
    pickedSite = next.position || next.sites?.[0]?.id;
  }
  render();
}

function entryMarkup() {
  const seatOptions = Object.entries(seatNames).map(([id, title]) => {
    const taken = publicRoom?.seats?.find(seat => seat.id === id)?.name;
    return `<option value="${id}" ${form.seat === id ? 'selected' : ''} ${taken ? 'disabled' : ''}>${title}${taken ? ' (occupied)' : ''}</option>`;
  }).join('');
  return `<div class="entry">
    <section class="hero">
      <p class="eyebrow">Budapest · Autumn 1979</p>
      <h1>The missing reel</h1>
      <p class="intro">A Hungarian radio engineer has disappeared with the only reliable record of a border incident. Two rival services are looking for it. Your briefing is incomplete.</p>
    </section>
    <section class="entry-column panel stack">
      <h2>Take a seat</h2>
      <p class="muted">Four players on two teams. Talk in the room or use one shared call. Plans and evidence stay on each player’s screen.</p>
      <form id="entry-form" class="stack">
        <label>Nickname<input id="entry-name" name="name" required maxlength="24" autocomplete="nickname" value="${escape(form.name)}"></label>
        <label>Seat<select id="entry-seat" name="seat"><option value="">Next available</option>${seatOptions}</select></label>
        <button type="submit" class="action" name="entry" value="create">Create room</button>
        <div class="divider action-row">
          <label>Room code<input id="entry-code" name="code" maxlength="8" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${escape(form.code)}"></label>
          <button type="submit" class="secondary" name="entry" value="join">Join room</button>
        </div>
      </form>
    </section>
  </div>`;
}

function seatList() {
  return teams.map(team => `<section class="panel stack-tight">
    <h3>${team.name}</h3>
    <dl class="seat-list">${team.seats.map(id => {
      const name = room.seats.find(seat => seat.id === id)?.name;
      return `<div class="seat"><dt>${seatNames[id].endsWith('agent') ? 'Agent' : 'Handler'}</dt>
        <dd class="${name ? '' : 'empty'}">${name ? escape(name) + (room.me.seat === id ? ' <span class="seat-label">(you)</span>' : '') : 'Open seat'}</dd></div>`;
    }).join('')}</dl>
  </section>`).join('');
}

function lobbyMarkup() {
  const filled = room.seats.filter(seat => seat.name).length;
  return `<div class="shell stack">
    <div class="banner"><div><p class="eyebrow">Room <span class="room-code">${escape(room.code)}</span></p><h1>Assemble both teams</h1></div>
      <p class="status-row">${filled} of 4 seats filled</p></div>
    <div class="teams">${seatList()}</div>
    <section class="panel stack">
      <h2>Invite your table</h2>
      <p class="muted">Send the invitation to all four players. Each player should open it on a separate device or browser session.</p>
      <label>Invitation link<input id="invite" type="url" readonly value="${escape(roomLink())}"></label>
      <div class="row">${button('copy', 'Copy invite')}
        ${room.host === room.me.seat ? button('start', 'Start mission', 'action', filled !== 4) : '<p class="muted">Waiting for the host to start.</p>'}
        ${button('leave', 'Leave room', 'text-button')}
      </div>
    </section>
    <section class="panel stack-tight">
      <h2>The tapped line</h2>
      <p>Talk in the room or use one shared call. Both teams should be able to hear. Your written orders stay private, and a written note can be read by anyone who checks its drop site.</p>
    </section>
  </div>`;
}

function movementTurns(start, destination, sites) {
  if (!start || start === destination) return 0;
  const byId = new Map(sites.map(site => [site.id, site]));
  const seen = new Set([start]);
  const queue = [{ id: start, turns: 0 }];
  for (const current of queue) {
    for (const next of byId.get(current.id)?.links || []) {
      if (seen.has(next) || byId.get(next)?.restricted) continue;
      if (next === destination) return current.turns + 1;
      seen.add(next);
      queue.push({ id: next, turns: current.turns + 1 });
    }
  }
  return null;
}

function locationMarkup() {
  const site = room.sites.find(item => item.id === pickedSite) || room.sites[0];
  if (!site) return '';
  const shortName = item => siteArt[item.id]?.[3] || item.name;
  const siteButton = item => `<button class="secondary" type="button" data-site="${escape(item.id)}" aria-pressed="${item.id === site.id}">${escape(shortName(item))}</button>`;
  const artwork = siteArt[site.id]?.[0] || 'city';
  const turns = movementTurns(room.position, site.id, room.sites);
  return `<section class="stack" aria-label="Budapest map">
    <div class="map-frame">
      <span class="map-title">Budapest · Browse the city</span>
      ${room.sites.filter(item => siteArt[item.id]).map(item => {
        const [, x, y] = siteArt[item.id];
        const here = item.id === room.position;
        return `<button type="button" class="map-pin ${item.id === site.id ? 'is-selected' : ''} ${here ? 'is-current' : ''}" style="left:${x}%;top:${y}%" data-site="${escape(item.id)}" aria-label="${escape(item.name)}${here ? ', your location' : ''}" aria-pressed="${item.id === site.id}"><span>${escape(shortName(item))}</span>${here ? '<strong class="current-chip">You</strong>' : ''}</button>`;
      }).join('')}
    </div>
    <ul class="location-list" aria-label="Map locations">${room.sites.map(item => `<li>${siteButton(item)}</li>`).join('')}</ul>
    <article class="panel location-card" aria-labelledby="site-name">
      <div class="location-image" style="background-image:url('./assets/${artwork}.webp')" aria-hidden="true"></div>
      <div class="location-content stack-tight">
        <h2 id="site-name">${escape(site.name)}</h2>
        <p>${escape(site.description)}</p>
        ${site.links?.length ? `<p class="muted">Links to ${site.links.map(id => escape(room.sites.find(item => item.id === id)?.name || id)).join(', ')}</p>` : ''}
        ${site.restricted ? '<p class="restricted">Closed by state security</p>' : ''}
        ${site.watch ? `<p class="muted">Surveillance · ${escape(site.watch)}</p>` : ''}
        ${room.position === site.id ? '<p class="locked">Your current location</p>' : room.position
          ? `<p class="locked">${turns === null ? 'Unreachable on open routes' : turns + ' movement ' + (turns === 1 ? 'turn' : 'turns') + ' from your location'}</p>` : ''}
        <p class="muted">Browsing costs no turn. Each move along one link uses your whole turn.</p>
      </div>
    </article>
  </section>`;
}

function intelligenceMarkup() {
  const noteSite = id => room.sites.find(item => item.id === id)?.name || id;
  const paragraphs = items => items.length ? `<ul class="intel-list stack-tight">${items.map(item => `<li class="intel-card">${escape(item)}</li>`).join('')}</ul>` : '';
  return `<section class="panel stack">
    <div class="stack-tight">
      <p class="eyebrow">Private · ${escape(seatNames[room.me.seat])}</p>
      <h2>${room.role === 'agent' ? 'Field brief' : 'Handler brief'}</h2>
      <p>${escape(room.briefing)}</p>
      <p class="muted">${escape(room.instruction)}</p>
    </div>
    ${room.observation ? `<div class="stack-tight"><h3>${escape(noteSite(room.position))}</h3><p class="intel-card">${escape(room.observation)}</p></div>` : ''}
    ${room.sightings?.length ? `<div class="stack-tight"><h3>Sightings</h3>${paragraphs(room.sightings)}</div>` : ''}
    ${room.intel?.length ? `<div class="stack-tight"><h3>Your evidence</h3>${paragraphs(room.intel)}</div>` : ''}
    ${room.notes?.length ? `<div class="stack-tight"><h3>Recovered notes</h3><ul class="intel-list stack-tight">${room.notes.map(note =>
      `<li class="intel-card"><p>${escape(note.text)}</p><p class="muted">${escape(noteSite(note.site))}${note.from ? ' · ' + escape(note.from) : ''}</p></li>`
    ).join('')}</ul></div>` : ''}
  </section>`;
}

const orderKey = order => JSON.stringify([order.type, order.target ?? null]);

function orderMarkup() {
  if (room.submitted) return `<section class="panel stack-tight">
    <h2>Your order is locked</h2>
    <p class="muted">The turn resolves after all four players commit. Take the time you need to discuss on the tapped line.</p>
  </section>`;
  const order = room.orders.find(option => orderKey(option) === pickedOrder);
  return `<section class="panel stack" id="orders">
    <h2>Choose an order</h2>
    <p class="muted">One order per turn. You can take as long as you need to decide.</p>
    <form id="order-form" class="stack-tight">
      <label>Action<select id="order-choice" name="order" required>
        <option value="">Choose move, inspect, or another order</option>
        ${room.orders.map(option => `<option value="${escape(orderKey(option))}" ${order === option ? 'selected' : ''}>${escape(option.label)}${option.type === 'move' ? ' · 1 turn' : ''}</option>`).join('')}
      </select></label>
      ${order?.detail ? `<p class="order-preview">${escape(order.detail)}</p>` : ''}
      ${order?.textRequired ? `<label>Note<textarea id="order-note" name="text" required maxlength="100" rows="2">${escape(orderText)}</textarea></label><p class="muted">Anyone who checks this drop can read this note.</p>` : ''}
      <button type="submit" class="action" ${!order ? 'disabled' : ''}>Lock order</button>
    </form>
  </section>`;
}

function gameMarkup() {
  const readyCount = Object.values(room.ready || {}).filter(Boolean).length;
  const finished = room.phase === 'finished';
  return `<div class="shell stack">
    <div class="banner">
      <div><p class="eyebrow">${escape(seatNames[room.me.seat])} · Room ${escape(room.code)}</p>
        <h1>${finished ? 'Mission debrief' : 'The missing reel'}</h1></div>
      ${finished ? '' : `<div class="row"><p class="status-row">Turn ${room.round} · ${readyCount} of 4 orders locked</p>
        ${room.submitted ? '' : '<a class="text-button jump-order" href="#orders">Orders</a>'}</div>`}
    </div>
    ${finished ? `<section class="panel stack">
      <h2>${escape(room.result?.title || 'The mission has ended.')}</h2>
      <p>${escape(room.result?.detail)}</p>
      ${room.host === room.me.seat ? `<div>${button('restart', 'Start a new case', 'action')}</div>` : '<p class="muted">The host can start a new case with the same team assignments.</p>'}
      ${room.replay?.length ? `<details><summary>Reveal the turn-by-turn replay</summary>
        <ol class="log-list">${room.replay.map(entry => `<li><strong>Turn ${entry.round}</strong><ul>${entry.events.map(event =>
          `<li>${escape(event)}</li>`
        ).join('')}</ul></li>`).join('')}</ol></details>` : ''}
    </section>` : `<section class="panel compact row voice"><strong>Tapped line</strong><p class="muted">Talk in the room or use one shared call with both teams.</p></section>`}
    <div class="game-layout">
      ${locationMarkup()}
      <div class="stack">${intelligenceMarkup()}${finished ? '' : orderMarkup()}</div>
    </div>
  </div>`;
}

function render() {
  const active = document.activeElement;
  const focusID = app.contains(active) ? active.id : '';
  app.innerHTML = room ? (room.phase === 'lobby' ? lobbyMarkup() : gameMarkup()) : entryMarkup();
  if (focusID) document.getElementById(focusID)?.focus({ preventScroll: true });
}

async function run(operation) {
  if (busy) return;
  busy = true;
  app.setAttribute('aria-busy', 'true');
  setNotice();
  try {
    await operation();
  } catch (error) {
    setNotice(error.message);
  } finally {
    busy = false;
    app.removeAttribute('aria-busy');
  }
}

async function enter(action) {
  const isJoin = action === 'join';
  if (isJoin && !form.code) throw new Error('Enter the room code from your invitation.');
  const data = await request(isJoin ? '/' + form.code + '/join' : '', {
    name: form.name.trim(), ...(form.seat ? { seat: form.seat } : {}),
  }, null);
  code = data.room.code;
  token = data.token;
  saveSeat();
  history.replaceState(null, '', roomLink());
  accept(data.room);
}

async function move(type, fields = {}) {
  const gameId = type === 'order' || type === 'restart' ? room.gameId : undefined;
  const data = await request('/' + code + '/move', { type, ...fields, gameId });
  if (data.left) clearRoom();
  else accept(data.room);
}

async function openInvite() {
  const codeToLoad = form.code;
  if (room || codeToLoad.length < 4) return;
  try {
    const data = await request('/' + codeToLoad, null, null);
    if (room || codeToLoad !== form.code) return;
    publicRoom = data.room;
    if (publicRoom.seats?.find(seat => seat.id === form.seat)?.name) form.seat = '';
    render();
  } catch {
    // The submit handler reports an invalid room code if the player tries to join it.
  }
}

async function poll() {
  if (!token || !code || busy || polling) return;
  polling = true;
  const seatToken = token;
  const knownRevision = room?.revision;
  try {
    const data = await request('/' + code);
    if (token === seatToken && !busy) accept(data.room);
  } catch (error) {
    if (token !== seatToken || busy || room?.revision !== knownRevision) return;
    if ([401, 404].includes(error.status)) clearRoom();
    setNotice(error.message);
  } finally {
    polling = false;
  }
}

app.addEventListener('input', event => {
  const { id, value } = event.target;
  if (id === 'entry-name') form.name = value;
  if (id === 'entry-code') {
    const next = cleanCode(value);
    if (next !== value) event.target.value = next;
    if (form.code !== next) publicRoom = undefined;
    form.code = next;
  }
  if (id === 'order-note') orderText = value;
});

app.addEventListener('change', event => {
  const { id, value } = event.target;
  if (id === 'entry-seat') form.seat = value;
  if (id === 'entry-code') void openInvite();
  if (id === 'order-choice') {
    pickedOrder = value;
    render();
  }
});

app.addEventListener('submit', event => {
  event.preventDefault();
  if (event.target.id === 'entry-form') {
    void run(() => enter(event.submitter?.value || (form.code ? 'join' : 'create')));
    return;
  }
  const order = room?.orders?.find(option => orderKey(option) === pickedOrder);
  if (!order) return;
  void run(() => move('order', {
    round: room.round,
    order: {
      type: order.type, ...(order.target !== undefined ? { target: order.target } : {}),
      ...(order.textRequired ? { text: orderText.trim() } : {}),
    },
  }));
});

app.addEventListener('click', event => {
  const clicked = event.target.closest('button');
  if (!clicked || clicked.disabled) return;
  const { site, action } = clicked.dataset;
  if (site) {
    pickedSite = site;
    const pin = clicked.classList.contains('map-pin');
    render();
    const next = [...app.querySelectorAll('[data-site]')].find(el => el.dataset.site === site && el.classList.contains('map-pin') === pin);
    next?.focus({ preventScroll: true });
    return;
  }
  if (action === 'copy') {
    void run(async () => {
      try {
        await navigator.clipboard.writeText(roomLink());
        setNotice('Invitation copied.');
      } catch {
        const field = document.querySelector('#invite');
        field.focus();
        field.select();
        setNotice('Select and copy the invitation link.');
      }
    });
    return;
  }
  if (action) void run(() => move(action));
});

document.getElementById('open-context').addEventListener('click', () =>
  document.getElementById('context').showModal());
render();
let saved;
try { saved = JSON.parse(sessionStorage.getItem(storageKey)); } catch {}
if (saved && (!inviteCode || saved.code === inviteCode)) {
  ({ token, code } = saved);
  void poll();
} else if (inviteCode) void openInvite();
setInterval(poll, 1075);
