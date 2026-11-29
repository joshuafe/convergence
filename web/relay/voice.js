const iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];

function gatherIce(connection) {
  if (connection.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise(resolve => {
    const finish = () => {
      clearTimeout(timeout);
      connection.removeEventListener('icegatheringstatechange', changed);
      resolve();
    };
    const changed = () => {
      if (connection.iceGatheringState === 'complete') finish();
    };
    const timeout = setTimeout(finish, 4000);
    connection.addEventListener('icegatheringstatechange', changed);
  });
}

export function createVoice(send, update) {
  const peers = new Map();
  let stream, session, room;
  let pending = false;

  function closePeer(id) {
    const peer = peers.get(id);
    peer.connection.close();
    peer.audio.remove();
    peers.delete(id);
  }

  function stop() {
    for (const id of peers.keys()) closePeer(id);
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    session = null;
    update();
  }

  async function signal(connection, peer, description) {
    const fromSession = session;
    await connection.setLocalDescription(description);
    await gatherIce(connection);
    if (session !== fromSession || peers.get(peer.id)?.connection !== connection) return;
    if (!connection.localDescription.sdp.includes('a=candidate:')) {
      const entry = peers.get(peer.id);
      if (entry?.connection === connection) entry.noCandidates = true;
    }
    await send('voice-signal', {
      session, to: peer.id, toSession: peer.session,
      description: connection.localDescription.toJSON(),
    });
  }

  async function connect(remote) {
    let peer = peers.get(remote.id);
    if (peer && peer.session !== remote.session) {
      closePeer(remote.id);
      peer = null;
    }
    const offering = room.me.id < remote.id;
    if (!peer) {
      if (!offering && remote.description?.type !== 'offer') return;
      const connection = new RTCPeerConnection({ iceServers });
      const audio = document.createElement('audio');
      audio.autoplay = true;
      document.body.append(audio);
      peer = { session: remote.session, connection, audio, working: false, decided: false };
      peers.set(remote.id, peer);
      connection.onconnectionstatechange = update;
      connection.ontrack = event => {
        audio.srcObject = event.streams[0];
        audio.play().catch(update);
      };
      stream.getAudioTracks().forEach(track => connection.addTrack(track, stream));
    }
    if (peer.working || peer.decided) return;
    const { connection } = peer;
    peer.working = true;
    try {
      if (!offering) {
        await connection.setRemoteDescription(remote.description);
        await signal(connection, remote, await connection.createAnswer());
        peer.decided = true;
      } else if (!connection.localDescription) {
        await signal(connection, remote, await connection.createOffer());
      } else if (remote.description?.type === 'answer') {
        await connection.setRemoteDescription(remote.description);
        peer.decided = true;
      }
    } catch {
      if (peers.get(remote.id) === peer) closePeer(remote.id);
    } finally {
      peer.working = false;
      update();
    }
  }

  return {
    get session() { return session; },
    get enabled() { return Boolean(stream); },
    get pending() { return pending; },
    get muted() { return stream && !stream.getAudioTracks()[0].enabled; },
    get connected() {
      return [...peers.values()].filter(peer => peer.connection.connectionState === 'connected').length;
    },
    get unavailable() {
      return [...peers.values()].some(peer => peer.noCandidates || peer.connection.connectionState === 'failed');
    },
    get waiting() { return Math.max(0, (room?.voice?.length || 0) - 1); },
    async join() {
      if (pending || stream) return;
      pending = true;
      update();
      try {
        if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
          throw new Error('Voice needs a supported browser and a secure (HTTPS) page.');
        }
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        session = crypto.randomUUID();
        await send('voice-join', { session });
      } catch (error) {
        stop();
        throw error;
      } finally {
        pending = false;
        update();
      }
    },
    mute() {
      stream?.getAudioTracks().forEach(track => { track.enabled = !track.enabled; });
      for (const peer of peers.values()) peer.audio.play().catch(update);
      update();
    },
    async leave() {
      const previous = session;
      stop();
      if (previous) await send('voice-leave', { session: previous });
    },
    stop,
    sync(nextRoom) {
      room = nextRoom;
      if (!stream || !nextRoom.voice.some(peer => peer.id === room.me.id && peer.session === session)) return;
      const active = nextRoom.voice.filter(peer => peer.id !== room.me.id);
      for (const id of peers.keys()) {
        if (!active.some(peer => peer.id === id)) closePeer(id);
      }
      for (const peer of active) void connect(peer);
    },
  };
}
