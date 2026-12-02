// A JSON value kept in sync for everyone on the object (plain ES module, no dependencies).
//
// - The owner is the first user in ovice_participants (all users see the same order).
//   It applies every change and broadcasts the full value with a revision number.
// - Others send their change to the owner (and show it at once); everyone keeps a copy,
//   so when the owner leaves, the next user simply takes over.
// - A newcomer asks for the value (ovice sends no event when someone arrives) and retries
//   until it gets an answer.
// - Optional backup to the object data store when the last user is alone or leaves.
//   Development builds of ovice only: production ovice ignores the data store.
//
//   const state = new SharedState(client, { name: 'my-plugin:counter', initial: { count: 0 } });
//   state.subscribe(value => render(value));
//   state.start();
//   state.set({ ...state.value, count: state.value.count + 1 });
//
// Send full values, not deltas, and only on user actions (ovice allows 100 sends a minute).

export class SharedState {
  /**
   * @param {import('./ovice-client.js').OviceClient} client
   * @param {object} options
   * @param {string} options.name     event prefix, e.g. '<plugin-id>:counter' (namespace it)
   * @param {*} [options.initial]     value before anyone changed it (JSON, no null)
   * @param {boolean} [options.backup] save to / restore from the object data store
   * @param {number} [options.retryMs] how often a newcomer re-asks for the value
   */
  constructor(client, { name, initial = {}, backup = false, retryMs = 3000 }) {
    this.client = client;
    this.events = { state: `${name}:state`, update: `${name}:update`, request: `${name}:request` };
    this.value = initial;
    this.rev = 0; // bumped by the owner on every change
    this.synced = false; // got the current value from someone (or nobody else is here)
    this.options = { backup, retryMs };
    this._listeners = new Set();
  }

  /** `listener(value)` on every change. Returns an unsubscribe function. */
  subscribe(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  /** Replace the value for everyone. */
  set(value) {
    const self = this.client.snapshot.self;
    if (!self) return;
    this._apply(value, this.rev);
    if (this._isOwner()) {
      this.rev += 1;
      this.client.broadcast(this.events.state, { from: self.id, rev: this.rev, value });
      this._scheduleBackup();
    } else {
      this.client.broadcast(this.events.update, { from: self.id, value });
    }
  }

  /** Start syncing (call after creating the client, before or after client.start()). */
  start() {
    const c = this.client;
    const offs = [
      c.onMessage(this.events.state, m => this._onState(m)),
      c.onMessage(this.events.update, m => this._onUpdate(m)),
      c.onMessage(this.events.request, m => this._onRequest(m)),
      c.subscribe(() => this._tick()),
      c.on('ovice_participant_unsubscribed', p => {
        // About to leave: if nobody else keeps a copy, back it up (dev builds only).
        if (p && p.isSelf) this._backupNow();
      }),
      c.on('ovice_saved_data', data => this._restore(data)),
    ];
    if (this.options.backup) c.requestData();
    this._tick();
    return () => {
      offs.forEach(off => off());
      clearInterval(this._retry);
      clearTimeout(this._backupTimer);
    };
  }

  _isOwner() {
    const { self, participants } = this.client.snapshot;
    return !!self && participants.length > 0 && participants[0].id === self.id;
  }

  _others() {
    const { self, participants } = this.client.snapshot;
    return participants.filter(p => !self || p.id !== self.id);
  }

  _apply(value, rev) {
    this.value = value;
    this.rev = rev;
    this._listeners.forEach(l => l(value));
  }

  // Runs on every participants change: ask for the value until someone answers.
  _tick() {
    const { self } = this.client.snapshot;
    if (!self || this.synced) return;
    if (this._others().length === 0) {
      this.synced = true; // alone: our value is the value
      clearInterval(this._retry);
      return;
    }
    if (this._retry) return;
    const ask = () => this.client.broadcast(this.events.request, { from: self.id });
    ask();
    this._retry = setInterval(ask, this.options.retryMs);
  }

  _onState(m) {
    if (!m || typeof m.rev !== 'number') return;
    if (this.synced && m.rev < this.rev) return; // older than what we have
    this.synced = true;
    clearInterval(this._retry);
    this._apply(m.value, m.rev);
    this._scheduleBackup();
  }

  _onUpdate(m) {
    // Only the owner applies changes; it ignores them until it has the current value.
    if (!m || !this._isOwner() || !this.synced) return;
    this.rev += 1;
    this._apply(m.value, this.rev);
    this.client.broadcast(this.events.state, { from: this.client.snapshot.self.id, rev: this.rev, value: m.value });
  }

  _onRequest(m) {
    if (!m || m.from == null) return;
    const from = String(m.from);
    const self = this.client.snapshot.self;
    // One answer per request: the first participant other than the requester (normally
    // the owner; someone else when the newcomer is listed first).
    const responder = this.client.snapshot.participants.find(p => p.id !== from);
    if (!self || !responder || responder.id !== self.id) return;
    this.client.emit(from, this.events.state, { from: self.id, rev: this.rev, value: this.value });
  }

  _restore(data) {
    if (!this.options.backup || this.rev > 0) return;
    if (!data || typeof data !== 'object' || !('value' in data)) return;
    this.rev = typeof data.rev === 'number' ? data.rev : 1;
    this._apply(data.value, this.rev);
  }

  _scheduleBackup() {
    if (!this.options.backup) return;
    clearTimeout(this._backupTimer);
    this._backupTimer = setTimeout(() => this._backupNow(), 5000);
  }

  _backupNow() {
    if (!this.options.backup || !this._isOwner() || this._others().length > 0) return;
    const saved = this.client.snapshot.data;
    if (saved && saved.rev === this.rev) return; // nothing new
    this.client.saveData({ rev: this.rev, value: this.value }); // max 50 KB
  }
}
