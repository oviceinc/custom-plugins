// Client for the ovice Custom Plugin postMessage protocol. Plain ES module, no dependencies.
// See the ovice-plugin-api skill for the protocol and its gotchas.
//
//   import { OviceClient } from './ovice-client.js';
//   const client = new OviceClient();
//   client.subscribe(snapshot => render(snapshot));   // participants, self, data, roles
//   client.onMessage('my-plugin:wave', message => ...);
//   client.start();
//   client.broadcast('my-plugin:wave', { from: client.snapshot.self.id });

const PARTICIPANT_EVENT_TYPES = [
  'ovice_participant_subscribed',
  'ovice_participant_unsubscribed',
  'ovice_participant_joined',
  'ovice_participant_left',
];

/** ovice may send ids as numbers: normalise them to strings. */
export function normalizeParticipant(p) {
  return {
    ...p,
    id: String(p.id),
    objectId: p.objectId == null ? '' : String(p.objectId),
    workspaceId: p.workspaceId == null ? '' : String(p.workspaceId),
    name: String(p.name || '').replace(/\s+/g, ' '),
  };
}

export class OviceClient {
  /**
   * @param {object} [options]
   * @param {boolean} [options.loadData]   also request the object data store on start
   *                                       (production ovice ignores the data store)
   * @param {number}  [options.refreshDelayMs] re-request participants this long after a
   *                                       participant event
   * @param {number}  [options.pollMs]     re-request participants periodically, since
   *                                       newcomers produce no event (0 disables)
   * @param {boolean} [options.debug]      log every message in the console
   */
  constructor(options = {}) {
    this.options = { loadData: false, refreshDelayMs: 1000, pollMs: 5000, debug: false, ...options };
    /** Current state. Replaced (never mutated) on every change. */
    this.snapshot = {
      self: undefined, // the user running this iframe, once ovice_participants arrives
      participants: [], // everyone on the object, in ovice's order (same for every user)
      data: {}, // object data store (dev builds of ovice only)
      isStaticObject: false, // placed in the space: nobody is host
      isJoined: false, // self is linked to the object
      isLeader: false, // dynamic-object owner, or first participant on a static object
    };
    this._handlers = new Map();
    this._listeners = new Set();
    this._stop = null;
  }

  /** Start listening and ask ovice for the participants. Returns a stop function. */
  start() {
    if (this._stop) return this._stop;
    const onWindowMessage = e => this._handle(e.data);
    window.addEventListener('message', onWindowMessage);
    this.requestParticipants();
    if (this.options.loadData) this.requestData();
    const poll = this.options.pollMs > 0
      ? setInterval(() => this.requestParticipants(), this.options.pollMs)
      : undefined;
    this._stop = () => {
      window.removeEventListener('message', onWindowMessage);
      clearTimeout(this._refreshTimer);
      clearInterval(poll);
      this._stop = null;
    };
    return this._stop;
  }

  /** Call `listener(snapshot)` on every change. Returns an unsubscribe function. */
  subscribe(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  /** Listen to a raw ovice event type (e.g. 'ovice_participant_joined'). Returns an unsubscribe function. */
  on(type, handler) {
    if (!this._handlers.has(type)) this._handlers.set(type, new Set());
    this._handlers.get(type).add(handler);
    return () => this._handlers.get(type).delete(handler);
  }

  /** Listen to one custom broadcast/emit event name. `handler(message, raw)`. */
  onMessage(event, handler) {
    return this.on('ovice_message', raw => {
      if (raw && raw.event === event) handler(raw.message, raw);
    });
  }

  requestParticipants() {
    this._post({ type: 'ovice_get_participants' });
  }

  /** Ask for the object data store. Production ovice ignores this. */
  requestData() {
    this._post({ type: 'ovice_get_data' });
  }

  /**
   * Send to everyone else on the object. You never get your own copy, and receivers
   * don't learn who sent it: put `from: self.id` in `message` when they need it.
   * `message`: string, number, boolean, object, or array of those (no null, no nested
   * arrays), up to 2 MB. Max 100 broadcast/emit/save requests per minute per iframe.
   */
  broadcast(event, message = {}) {
    this._post({ type: 'ovice_broadcast_message', payload: { event, message: message == null ? {} : message } });
  }

  /** Send to one user (not yourself). Same rules as broadcast. */
  emit(to, event, message = {}) {
    this._post({ type: 'ovice_emit_message', payload: { event, message: message == null ? {} : message, to: String(to) } });
  }

  /**
   * Replace the object data (max 50 KB, last write wins) and push it to the others.
   * Production ovice ignores this: never rely on it for sync.
   */
  saveData(data) {
    this._update({ data });
    this._post({ type: 'ovice_save_and_emit_data', payload: data });
  }

  _post(message) {
    if (this.options.debug) console.debug('[ovice →]', message);
    // '*' is required: the plugin does not know ovice's origin.
    window.parent.postMessage(message, '*');
  }

  _handle(data) {
    // ovice also posts each event as JSON-RPC ({ jsonrpc, method, params }): ignore those,
    // and anything else that is not an ovice_* event.
    if (!data || typeof data.type !== 'string' || !data.type.startsWith('ovice_')) return;
    if (this.options.debug) console.debug('[ovice ←]', data);

    switch (data.type) {
      case 'ovice_participants': {
        const participants = (Array.isArray(data.payload) ? data.payload : [])
          .filter(p => p && p.id != null && p.workspaceId != null)
          .map(normalizeParticipant);
        this._update({
          participants,
          self: participants.find(p => p.isSelf) || this.snapshot.self,
        });
        break;
      }
      case 'ovice_saved_data':
      case 'ovice_shared_data':
        this._update({ data: data.payload || {} });
        break;
      case 'ovice_errors':
        console.warn('[ovice] request rejected:', data.payload);
        break;
      case 'ovice_confirmation':
        // ovice does not send this today; answered for compatibility with the examples.
        this._post({ type: 'ovice_ready_confirmed' });
        break;
      default:
        if (PARTICIPANT_EVENT_TYPES.includes(data.type) && data.payload) {
          const p = normalizeParticipant(data.payload);
          if (p.isSelf) this._update({ self: { ...this.snapshot.self, ...p } });
          this._scheduleRefresh();
        }
    }

    const handlers = this._handlers.get(data.type);
    if (handlers) handlers.forEach(h => h(data.payload));
  }

  _scheduleRefresh() {
    clearTimeout(this._refreshTimer);
    this._refreshTimer = setTimeout(() => this.requestParticipants(), this.options.refreshDelayMs);
  }

  _update(patch) {
    const next = { ...this.snapshot, ...patch };
    const { self, participants } = next;
    next.isStaticObject = participants.length > 0 && participants.every(p => !p.isHost);
    next.isJoined = !!self && participants.some(p => p.id === self.id && p.status === 'joined');
    next.isLeader = !!self &&
      (self.isHost === true || (next.isStaticObject && participants[0] && participants[0].id === self.id));
    this.snapshot = next;
    this._listeners.forEach(l => l(next));
  }
}
