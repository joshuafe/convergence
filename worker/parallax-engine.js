// This scope keeps the engine isolated when all Worker files are bundled together.
export const { createGame, viewGame, commitOrder } = (() => {
  const seats = ['ua', 'uh', 'sa', 'sh'];
  const agents = ['ua', 'sa'];
  const handlers = ['uh', 'sh'];
  const identity = {
    ua: { team: 'us', role: 'agent', name: 'U.S. agent' },
    uh: { team: 'us', role: 'handler', name: 'U.S. handler' },
    sa: { team: 'soviet', role: 'agent', name: 'Soviet agent' },
    sh: { team: 'soviet', role: 'handler', name: 'Soviet handler' },
  };
  const sites = [
    { id: 'station', name: 'Tram Station', description: 'Departures chalked on a blackboard. Check the dispatch board for yard assignments.', links: ['hill', 'bench', 'locker'], watch: 'high' },
    { id: 'riverside', name: 'Riverside Depot', description: 'Freight clerks tally the consignments under the bridge.', links: ['hill', 'locker', 'archive'], watch: 'medium' },
    { id: 'bench', name: 'Park Bench', description: 'A quiet pocket of the city where a folded newspaper rarely draws a second look.', links: ['station', 'hill', 'locker', 'archive'], watch: 'low' },
    { id: 'locker', name: 'Station Lockers', description: 'Drivers sometimes leave unclaimed parcels here. The station attendant watches the doors.', links: ['station', 'riverside', 'bench', 'consulate'], watch: 'high' },
    { id: 'hill', name: 'Hill Depot', description: 'Trams taken out of service roll into a workshop overlooking the river.', links: ['station', 'riverside', 'bench', 'consulate'], watch: 'low' },
    { id: 'archive', name: 'Municipal Archive', description: 'A neutral commission is receiving authenticated reports here. Both delegations receive its findings.', links: ['bench', 'riverside', 'consulate'], watch: 'medium' },
    { id: 'consulate', name: 'Diplomatic Row', description: 'Both delegations have couriers waiting. Deliver your evidence here for a private briefing.', links: ['hill', 'locker', 'archive'], watch: 'medium' },
  ];
  const siteById = new Map(sites.map(site => [site.id, site]));
  const candidates = ['hill', 'riverside', 'locker'];
  const locations = [
    ['hill', 'riverside', 'locker'],
    ['locker', 'hill', 'riverside'],
    ['riverside', 'locker', 'hill'],
  ];
  const cars = ['614', '618', '622'];
  const receiptMarks = ['crane', 'lantern', 'wheel'];
  const leadSources = {
    ua: {
      site: 'station', table: 'dispatch', key: 'car',
      initial: 'Tram bulletin', confirmed: 'Corrected dispatch',
      clue: 'tram car number',
    },
    sa: {
      site: 'bench', table: 'forwarding', key: 'receiptMark',
      initial: 'Forwarding sheet', confirmed: 'Signed forwarding log',
      clue: 'waybill stamp',
    },
  };
  const seals = {
    wax: 'Red wax',
    thread: 'Linen thread',
    ink: 'Blue ink',
    paper: 'Gummed paper',
  };
  const brief = 'Budapest, 1979. A radio engineer has disappeared after a failed handoff. He left a reel that can establish who transmitted the first order in a disputed frontier incident. Recover the reel, authenticate it, and get it to your delegation or the neutral commission before your rivals.';
  const hasRole = (seat, role) => identity[seat]?.role === role;
  const siteName = id => siteById.get(id).name;

  function createGame(seed = crypto.getRandomValues(new Uint32Array(1))[0]) {
    if (!Number.isInteger(seed)) throw new Error('A fixture seed must be an integer.');
    const seedValue = seed >>> 0;
    const variant = seedValue % 36;
    const dispatch = locations[Math.floor(variant / 12)];
    const carIndex = Math.floor(variant / 4) % 3;
    const reelSite = dispatch[carIndex];
    const receiptDestinations = locations[Math.floor(seedValue / 36) % locations.length];
    const forwarding = Object.fromEntries(receiptMarks.map((mark, index) => [mark, receiptDestinations[index]]));
    const receiptMark = receiptMarks.find(mark => forwarding[mark] === reelSite);
    const dispatchOffset = seedValue < 0x80000000 ? 1 : 2;
    return {
      round: 1,
      phase: 'orders',
      rng: seedValue || 0x50415241,
      dispatch: Object.fromEntries(cars.map((car, i) => [car, dispatch[i]])),
      car: cars[carIndex],
      reelSite,
      forwarding,
      receiptMark,
      dispatchOffset,
      seal: Object.keys(seals)[variant % 4],
      positions: Object.fromEntries(agents.map(seat => [seat, leadSources[seat].site])),
      inspections: { ua: [], sa: [] },
      claims: { ua: false, sa: false },
      authenticated: { ua: false, sa: false },
      holder: null,
      records: { uh: false, sh: false },
      orders: {},
      sightings: { ua: [], sa: [] },
      intel: Object.fromEntries(seats.map(seat => [seat, []])),
      notes: [],
      blockedSite: null,
      replay: [],
      result: null,
    };
  }

  function nextDraw(game) {
    game.rng ^= game.rng << 13;
    game.rng ^= game.rng >>> 17;
    game.rng ^= game.rng << 5;
    return (game.rng >>> 0) / 0x100000000;
  }

  function authenticateOptions() {
    return Object.entries(seals).map(([target, seal]) => ({
      type: 'verify', target, label: 'Authenticate with ' + seal.toLowerCase(),
      detail: 'Choose the seal recorded by the engineer’s office.',
    }));
  }

  function noteOption(site) {
    return {
      type: 'note', target: site.id, label: 'Leave a note at ' + site.name, textRequired: true,
      detail: 'Anyone who searches here can read it. Surveillance: ' + site.watch + '.',
    };
  }

  function availableOrders(game, seat) {
    if (game.result || game.orders[seat]) return [];
    const options = [];
    if (hasRole(seat, 'agent')) {
      const site = siteById.get(game.positions[seat]);
      for (const target of site.links) {
        if (target !== game.blockedSite) options.push({
          type: 'move', target, label: 'Move to ' + siteName(target),
          detail: siteById.get(target).description,
        });
      }
      options.push({ type: 'inspect', label: 'Inspect ' + site.name, detail: 'Check local evidence and read any notes at this site.' });
      if (candidates.includes(site.id) && game.inspections[seat].includes(site.id) && !game.claims[seat]) {
        options.push({ type: 'claim', label: 'Request the parcel', detail: 'Ask the clerk to release the parcel held here.' });
      }
      if (game.claims[seat] && !game.authenticated[seat]) options.push(...authenticateOptions());
      if (game.authenticated[seat] && ['archive', 'consulate'].includes(site.id)) {
        options.push({
          type: 'deliver', target: site.id, label: site.id === 'archive' ? 'Release to the neutral commission' : 'Brief your delegation',
          detail: 'Deliver the authenticated reel or its witnessed copy to end the mission.',
        });
      }
      options.push(noteOption(site));
    } else {
      if (!game.records[seat]) options.push({
        type: 'check', target: 'records', label: 'Check the authentication record',
        detail: 'Identify the seal that proves which reel is genuine.',
      });
      for (const site of sites) {
        options.push(noteOption(site));
        options.push({
          type: 'check', target: site.id, label: 'Send courier to search ' + site.name,
          detail: 'Your courier copies notes left here, including any from a rival.',
        });
      }
    }
    options.push({ type: 'wait', label: 'Hold position', detail: 'Wait for the other players to finish this turn.' });
    return options;
  }

  function objective(game, seat) {
    if (game.result) return 'Review the replay to see what each side did.';
    if (hasRole(seat, 'handler')) {
      const clue = seat === 'uh' ? 'tram car number' : 'waybill stamp';
      return 'Share the ' + clue + ' with your agent. You can speak on the tapped line or leave a note at a drop. Check the authentication record when you can.';
    }
    if (game.authenticated[seat]) return 'Move to Diplomatic Row or the Municipal Archive and deliver your evidence.';
    if (game.claims[seat]) return 'Ask your handler what seal proves this reel is genuine, then choose that seal to authenticate it.';
    const lead = leadSources[seat];
    if (!game.inspections[seat].includes(lead.site)) {
      return 'Ask your handler for the ' + lead.clue + '. You can investigate the possible destinations or spend a turn inspecting ' + siteName(lead.site) + ' to confirm the route.';
    }
    return 'Match your handler’s ' + lead.clue + ' to your confirmed record. Go to that destination, inspect it, and request the parcel.';
  }

  function formatLead(game, seat) {
    const lead = leadSources[seat];
    const confirmed = game.inspections[seat].includes(lead.site);
    // The teams' unconfirmed records point to different alternative destinations.
    // Sorting the pair keeps the true destination's position from giving it away.
    const offset = seat === 'ua' ? game.dispatchOffset : candidates.length - game.dispatchOffset;
    const entries = Object.entries(game[lead.table]).map(([key, destination]) => {
      const correct = siteName(destination);
      if (confirmed) return key + ' → ' + correct;
      const alternate = candidates[(candidates.indexOf(destination) + offset) % candidates.length];
      return key + ' → ' + [correct, siteName(alternate)].sort().join(' or ');
    });
    return (confirmed ? lead.confirmed : lead.initial) + ': ' + entries.join(' · ') + '.';
  }

  function viewGame(game, seat) {
    if (!Object.hasOwn(identity, seat)) throw new Error('Unknown player seat.');
    const side = identity[seat];
    const position = game.positions[seat] || null;
    const intel = [];
    let observation = null;
    if (side.role === 'handler') {
      intel.push(side.team === 'us'
        ? 'The handoff note identifies car ' + game.car + ' as the parcel’s transport.'
        : 'The recovered waybill bears a ' + game.receiptMark + ' stamp. Riverside Depot entered it in the forwarding log.');
      if (game.records[seat]) intel.push('Authentication record: the original bears a seal of ' + seals[game.seal].toLowerCase() + '.');
    } else {
      intel.push(formatLead(game, seat));
      if (seat === 'sa' && !game.inspections[seat].includes(leadSources.sa.site)) {
        intel.push('Your courier left the signed forwarding log at the park bench.');
      }
      if (game.claims[seat]) intel.push(game.holder === seat ? 'You have custody of the reel.' : 'The clerk can provide you with a witnessed copy.');
      if (game.authenticated[seat]) intel.push('Your evidence is authenticated.');
      observation = siteById.get(position).description;
      if (game.inspections[seat].includes(position) && candidates.includes(position)) {
        observation += ' You have checked the parcels at this site.';
      }
    }
    return {
      round: game.round,
      phase: game.phase,
      seat,
      team: side.team,
      role: side.role,
      briefing: brief,
      instruction: objective(game, seat),
      intel: [...intel, ...game.intel[seat]],
      sites: sites.map(site => ({ ...site, links: [...site.links], restricted: site.id === game.blockedSite })),
      position,
      observation,
      sightings: [...(game.sightings[seat] || [])],
      notes: game.notes.filter(note => note.seenBy.includes(seat)).map(note => ({
        text: note.text, site: note.site, from: note.from === seat ? side.name : 'Unsigned',
      })),
      ready: Object.fromEntries(seats.map(id => [id, Boolean(game.orders[id])])),
      submitted: Boolean(game.orders[seat]),
      orders: availableOrders(game, seat),
      result: game.result && { ...game.result },
      replay: game.result ? game.replay.map(entry => ({ round: entry.round, events: [...entry.events] })) : null,
    };
  }

  function inspectNotes(game, seat, site) {
    const notes = game.notes.filter(note => note.site === site);
    for (const note of notes) {
      if (!note.seenBy.includes(seat)) note.seenBy.push(seat);
    }
    return notes.length;
  }

  function deliver(game, deliveries, events) {
    if (!deliveries.length) return;
    if (deliveries.length === 2) {
      game.result = {
        team: 'draw',
        title: 'Both agencies delivered',
        detail: 'Both delegations received authenticated evidence on the same turn. They can challenge the false report together.',
      };
    } else {
      const [seat] = deliveries;
      const { team } = identity[seat];
      const toArchive = game.orders[seat].target === 'archive';
      game.result = {
        team,
        title: (team === 'us' ? 'U.S. team' : 'Soviet team') + ' delivered first',
        detail: toArchive
          ? 'The neutral commission released the authenticated evidence to both delegations. The false report can no longer stand.'
          : 'Your delegation can challenge the false report. It now controls how much of the record becomes public.',
      };
    }
    game.phase = 'finished';
    events.push(game.result.title + '. ' + game.result.detail);
  }

  function resolve(game) {
    const events = [];
    for (const seat of seats) game.intel[seat] = [];
    game.sightings = { ua: [], sa: [] };
    const old = { ...game.positions };
    for (const seat of agents) {
      const order = game.orders[seat];
      if (order.type !== 'move') continue;
      game.positions[seat] = order.target;
      events.push(identity[seat].name + ' moved to ' + siteName(order.target) + '.');
    }
    if (game.positions.ua === game.positions.sa || (old.ua === game.positions.sa && old.sa === game.positions.ua)) {
      for (const [seat, other] of [['ua', 'sa'], ['sa', 'ua']]) {
        game.sightings[seat].push('You saw the rival agent near ' + siteName(game.positions[other]) + '.');
      }
      events.push('The agents saw each other.');
    }
    const placed = [];
    for (const seat of seats) {
      const order = game.orders[seat];
      if (order.type !== 'note') continue;
      const note = { site: order.target, text: order.text, from: seat, seenBy: [seat] };
      game.notes.push(note);
      placed.push(note);
      events.push(identity[seat].name + ' left a note at ' + siteName(order.target) + ': “' + order.text + '”');
    }
    for (const seat of handlers) {
      const { type, target } = game.orders[seat];
      if (type !== 'check') continue;
      if (target === 'records') {
        game.records[seat] = true;
        events.push(identity[seat].name + ' confirmed the authenticating seal: ' + seals[game.seal].toLowerCase() + '.');
      } else {
        const found = inspectNotes(game, seat, target);
        game.intel[seat].push('Your courier searched ' + siteName(target) + (found ? ' and found ' + found + (found === 1 ? ' note.' : ' notes.') : ' and found no notes.'));
        events.push(identity[seat].name + ' searched ' + siteName(target) + ' and found ' + found + ' note(s).');
      }
    }
    const claims = [];
    const deliveries = [];
    for (const seat of agents) {
      const { type, target } = game.orders[seat];
      const position = game.positions[seat];
      const title = identity[seat].name;
      if (type === 'inspect') {
        const found = inspectNotes(game, seat, position);
        const firstVisit = !game.inspections[seat].includes(position);
        if (firstVisit) game.inspections[seat].push(position);
        const lead = leadSources[seat];
        if (firstVisit && position === lead.site) {
          events.push(title + ' obtained the ' + lead.confirmed.toLowerCase() + '. ' +
            (seat === 'ua' ? 'Car ' : 'Stamp ') + game[lead.key] + ' pointed to ' + siteName(game.reelSite) + '.');
        }
        game.intel[seat].push('You inspected ' + siteName(position) + (found ? ' and read ' + found + (found === 1 ? ' note.' : ' notes.') : '.'));
        events.push(title + ' inspected ' + siteName(position) + ' and found ' + found + ' note(s).');
      }
      if (type === 'claim') {
        if (position === game.reelSite) {
          game.claims[seat] = true;
          claims.push(seat);
        } else {
          game.intel[seat].push('The clerk could find no consignment matching the missing parcel.');
          events.push(title + ' asked at ' + siteName(position) + ', but the parcel was elsewhere.');
        }
      }
      if (type === 'verify') {
        game.authenticated[seat] = target === game.seal;
        game.intel[seat].push(game.authenticated[seat]
          ? 'The seal matched. You can deliver this evidence.'
          : 'The seal did not match the record. Check with your handler before trying again.');
        events.push(title + (game.authenticated[seat] ? ' authenticated the reel or its witnessed copy.' : ' tried an incorrect seal.'));
      }
      if (type === 'deliver') deliveries.push(seat);
    }
    if (claims.length > 0) {
      if (!game.holder && claims.length === 1) game.holder = claims[0];
      for (const seat of claims) {
        if (claims.length === 2) {
          game.intel[seat].push('Both agents claimed the same parcel. The clerk held the original and can provide you both with a witnessed copy.');
        } else {
          game.intel[seat].push(game.holder === seat ? 'The clerk let you take the reel.' : 'The clerk witnessed your request and can provide a copy of the reel.');
        }
      }
      events.push(claims.length === 2
        ? 'Both agents claimed the reel. The clerk kept the original and offered both witnessed copies.'
        : identity[claims[0]].name + ' located the reel.');
    }
    game.blockedSite = null;
    if (placed.length) {
      const candidates = placed.filter(note => {
        const chance = { low: 0.10, medium: 0.28, high: 0.56 }[siteById.get(note.site).watch];
        return nextDraw(game) < chance;
      });
      if (candidates.length) {
        const selected = candidates[Math.floor(nextDraw(game) * candidates.length)];
        game.blockedSite = selected.site;
        events.push('State security copied a note at ' + siteName(selected.site) + ' and closed its approaches for one turn.');
      }
    }
    deliver(game, deliveries, events);
    game.replay.push({ round: game.round, events: events.length ? events : ['All four players held position.'] });
    if (!game.result) {
      game.round++;
      game.orders = {};
    }
  }

  function commitOrder(game, seat, round, order) {
    if (!Object.hasOwn(identity, seat)) throw new Error('Unknown player seat.');
    if (game.result) throw new Error('The mission already ended.');
    if (round !== game.round) throw new Error('That turn has resolved. Refresh your orders.');
    if (game.orders[seat]) throw new Error('Your order is already locked.');
    if (!order || typeof order !== 'object') throw new Error('Choose an order first.');
    const option = availableOrders(game, seat).find(item => item.type === order.type && item.target === order.target);
    if (!option) throw new Error('That order is unavailable at your present location.');
    const text = typeof order.text === 'string' ? order.text.trim() : '';
    if (option.textRequired && (!text || text.length > 100)) throw new Error('Write a note of 1–100 characters.');
    game.orders[seat] = { type: option.type, target: option.target, ...(option.textRequired ? { text } : {}) };
    if (seats.every(id => game.orders[id])) resolve(game);
    return viewGame(game, seat);
  }

  return { createGame, viewGame, commitOrder };
})();
