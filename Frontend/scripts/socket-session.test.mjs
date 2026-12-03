import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const source = readFileSync(new URL('../src/socket.js', import.meta.url), 'utf8')
  .replace(/^import .*;\r?\n/gm, '')
  .replace('import.meta.env.VITE_SOCKET_URL', '"https://chat.example.test"')
  .replace('export const getSocket', 'const getSocket');
const settle = () => new Promise(resolve => setImmediate(resolve));
function fixture() {
  const listeners = new Map();
  const state = { user: null, token: null, pending: null, options: null, connects: 0, disconnects: 0 };
  const socket = {
    connected: false,
    on() { return this; },
    connect() { this.connected = true; state.connects++; return this; },
    disconnect() { this.connected = false; state.disconnects++; return this; },
  };
  const context = {
    USE_MOCK_DATA: false,
    io(_url, options) { state.options = options; return socket; },
    identityApi: {
      me() { return state.pending || (state.user ? Promise.resolve(state.user) : Promise.reject(Error('Unauthorized'))); },
      getAccessToken() { return state.token; },
    },
    window: { addEventListener(event, handler) { listeners.set(event, handler); } },
    console,
  };
  vm.runInNewContext(`${source}\nglobalThis.getSocket = getSocket;`, context);
  return { state, socket, getSocket: context.getSocket, emit: event => listeners.get(event)?.() };
}

test('anonymous visitors do not open an unauthorized socket', async () => {
  const f = fixture();
  f.getSocket(); await settle();
  assert.equal(f.state.options.autoConnect, false);
  assert.equal(f.state.connects, 0);
});

test('login connects with the current token and logout disconnects', async () => {
  const f = fixture();
  f.getSocket(); await settle();
  f.state.user = { id: 'buyer-one' }; f.state.token = 'first-token';
  f.emit('identityUpdated'); await settle();
  assert.equal(f.state.connects, 1);
  let sent;
  f.socket.auth(value => { sent = value; });
  assert.equal(sent.token, 'first-token');
  f.state.token = 'renewed-token';
  f.socket.auth(value => { sent = value; });
  assert.equal(sent.token, 'renewed-token');
  f.state.user = null; f.state.token = null;
  f.emit('adminSessionCleared');
  assert.equal(f.socket.connected, false);
});

test('a pending identity lookup cannot reconnect after logout', async () => {
  const f = fixture();
  let resolve;
  f.state.pending = new Promise(done => { resolve = done; });
  f.getSocket();
  f.emit('adminSessionCleared');
  f.state.token = 'stale-token'; resolve({ id: 'signed-out-user' });
  await settle();
  assert.equal(f.state.connects, 0);
});

test('switching users disconnects the previous socket before reconnecting', async () => {
  const f = fixture();
  f.state.user = { id: 'buyer-one' }; f.state.token = 'one';
  f.getSocket(); await settle();
  f.state.user = { id: 'buyer-two' }; f.state.token = 'two';
  f.emit('identityUpdated'); await settle();
  assert.equal(f.state.disconnects, 1);
  assert.equal(f.state.connects, 2);
});
