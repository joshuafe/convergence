import test from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import {readFileSync} from 'node:fs';import {api} from '../worker/api.js';
function db(){const sqlite=new DatabaseSync(':memory:');sqlite.exec(readFileSync('drizzle/0000_rooms.sql','utf8'));return {sqlite,prepare(sql){return {bind(...args){return {async first(){return sqlite.prepare(sql).get(...args)||null;},async run(){await new Promise(r=>setTimeout(r,Math.random()*3));const r=sqlite.prepare(sql).run(...args);return {meta:{changes:Number(r.changes)}};}};}};}};}
async function call(DB,path,body,token){const r=await api(new Request('https://test.local'+path,{method:body?'POST':'GET',headers:{Origin:'https://joshuafe.github.io',...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}),{DB});return {status:r.status,headers:r.headers,data:await r.json()};}
test('actual SQL CAS survives simultaneous joins, clues and votes; retries are idempotent and private',async()=>{const DB=db(),made=await call(DB,'/api/rooms',{name:'Parent'});assert.equal(made.status,201);const code=made.data.room.code;const path='/api/rooms/'+code;
  const joins=await Promise.all([1,2,3].map(i=>call(DB,path+'/join',{name:'Child '+i,requestId:crypto.randomUUID()})));assert(joins.every(j=>j.status===200));const sessions=[made.data,...joins.map(j=>j.data)];const tokens=sessions.map(s=>s.token);assert.equal((await call(DB,path,undefined,tokens[0])).data.room.players.length,4);assert.equal((await call(DB,path)).status,401);
  await call(DB,path+'/move',{type:'start',requestId:crypto.randomUUID()},tokens[0]);const active=(await call(DB,path,undefined,tokens[0])).data.room;
  const posted=await Promise.all(tokens.map((token,i)=>call(DB,path+'/move',{type:'clue',clue:'Original '+i,pins:['BANK','NOTE'],epoch:active.epoch,requestId:crypto.randomUUID()},token)));assert(posted.every(x=>x.status===200));const v=(await call(DB,path,undefined,tokens[1])).data.room;assert.equal(v.phase,'discuss');assert(v.players.every(x=>x.clue));assert(!JSON.stringify(v).includes(tokens[0]));assert.equal(v.solution,null);assert(v.players.every(x=>!x.evidence));assert.equal(posted[0].headers.get('Access-Control-Allow-Origin'),'https://joshuafe.github.io');
  const proposal={type:'propose',word:'BANK',epoch:active.epoch,requestId:crypto.randomUUID()};const first=await call(DB,path+'/move',proposal,tokens[0]);const again=await call(DB,path+'/move',proposal,tokens[0]);assert.equal(first.data.room.revision,again.data.room.revision);
  const votes=await Promise.all(tokens.slice(1).map(t=>call(DB,path+'/move',{type:'vote',epoch:active.epoch,requestId:crypto.randomUUID()},t)));assert(votes.every(x=>x.status===200));assert.equal((await call(DB,path,undefined,tokens[0])).data.room.phase,'solved');
});
test('duplicate join retry uses the same seat; expiry and cross-room credentials are enforced',async()=>{const DB=db(),made=await call(DB,'/api/rooms',{name:'One'}),code=made.data.room.code,path='/api/rooms/'+code;const body={name:'Two',requestId:crypto.randomUUID()};const a=await call(DB,path+'/join',body),b=await call(DB,path+'/join',body);assert.equal(a.data.token,b.data.token);assert.equal(b.data.room.players.length,2);const other=await call(DB,'/api/rooms',{name:'Other'});assert.equal((await call(DB,path,undefined,other.data.token)).status,401);DB.sqlite.prepare('UPDATE rooms SET expires=0 WHERE code=?').run(code);assert.equal((await call(DB,path,undefined,made.data.token)).status,404);});

test('Word Relay keeps target words and voice signaling private to their intended seats', async () => {
  const DB = db();
  const { data: host } = await call(DB, '/api/rooms', { name: 'Guide', mode: 'relay' });
  const path = '/api/rooms/' + host.room.code;
  const join = name => call(DB, path + '/join', { name, mode: 'relay', requestId: crypto.randomUUID() });
  const move = (token, type, fields = {}) => call(DB, path + '/move', {
    requestId: crypto.randomUUID(), type, ...fields,
  }, token);
  const read = async token => (await call(DB, path, undefined, token)).data.room;
  const { data: guesser } = await join('Guesser');
  const { data: teammate } = await join('Teammate');
  const { data: { room } } = await move(host.token, 'start');
  const targets = room.relay.tiles.filter(tile => tile.target);
  assert.equal(targets.length, 5);
  assert((await read(guesser.token)).relay.tiles.every(tile => !Object.hasOwn(tile, 'target')));
  const action = { epoch: room.epoch, step: room.relay.step, clue: 'association', count: 5 };
  assert.equal((await move(guesser.token, 'clue', action)).status, 403);
  assert.equal((await move(host.token, 'clue', action)).status, 200);
  const guess = { epoch: room.epoch, step: room.relay.step + 1, word: targets[0].word };
  const results = await Promise.all([move(guesser.token, 'guess', guess), move(teammate.token, 'guess', guess)]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
  assert.equal((await read(teammate.token)).relay.targetsLeft, 4);

  const hostSession = crypto.randomUUID(), guesserSession = crypto.randomUUID();
  await move(host.token, 'voice-join', { session: hostSession });
  await move(guesser.token, 'voice-join', { session: guesserSession });
  const description = { type: 'offer', sdp: 'test description' };
  assert.equal((await move(host.token, 'voice-signal', {
    session: hostSession, to: guesser.room.me.id, toSession: guesserSession, description,
  })).status, 200);
  assert.deepEqual((await read(guesser.token)).voice.find(peer => peer.id === host.room.me.id).description, description);
  assert((await read(teammate.token)).voice.every(peer => !peer.description));
  await move(guesser.token, 'voice-join', { session: crypto.randomUUID() });
  assert((await read(guesser.token)).voice.every(peer => !peer.description));
});
