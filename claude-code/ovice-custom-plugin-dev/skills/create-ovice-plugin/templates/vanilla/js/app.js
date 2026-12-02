// Starter ovice Custom Plugin: plain HTML, CSS and JavaScript, no libraries, no build.
// - OviceClient: participants, self, roles, broadcast/emit, object data store
// - SharedState: a value kept in sync for everyone on the object
// Replace the demo below (shared counter, broadcast "wave", participant list) with your plugin.
import { OviceClient } from './ovice-client.js';
import { SharedState } from './shared-state.js';

const EVENT_PREFIX = '__PLUGIN_ID__:'; // namespace for every custom event name

const client = new OviceClient();
const counter = new SharedState(client, {
  name: EVENT_PREFIX + 'counter',
  initial: { count: 0 },
  // backup: true also saves the value to the object data store when the last user leaves
  // (development builds of ovice only: production ovice ignores the data store).
});

const $ = id => document.getElementById(id);
let lastWave = '';

// Who may control the plugin: the owner of a dynamic object, or anyone linked to a static one.
function canControl({ self, isStaticObject, isJoined }) {
  return !!self && (self.isHost === true || (isStaticObject && isJoined));
}

function render() {
  const snapshot = client.snapshot;
  const { self, participants, isLeader } = snapshot;
  $('status').hidden = !!self;
  $('main').hidden = !self;
  if (!self) return;

  const allowed = canControl(snapshot);
  $('count').textContent = String(counter.value.count || 0);
  $('plus').disabled = !allowed;
  $('reset').disabled = !allowed;
  $('last-wave').textContent = lastWave ? `${lastWave} waved` : '';
  $('role').textContent = `${isLeader ? 'Leader' : 'Follower'} · ${allowed ? 'can control' : 'view only'}`;

  // Build the list with textContent only: names come from other users, never use innerHTML.
  $('participants-count').textContent = String(participants.length);
  $('participants').replaceChildren(
    ...participants.map(p => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = p.name || 'unknown';
      li.append(name);
      if (p.isSelf) li.append(tag('you', 'tag-self'));
      if (p.isHost) li.append(tag('host', 'tag-host'));
      if (p.isVisitor) li.append(tag('visitor', 'tag-muted'));
      if (p.status) li.append(tag(p.status, 'tag-muted'));
      return li;
    })
  );
}

function tag(text, className) {
  const span = document.createElement('span');
  span.className = `tag ${className}`;
  span.textContent = text;
  return span;
}

$('plus').addEventListener('click', () => {
  counter.set({ ...counter.value, count: (counter.value.count || 0) + 1 });
});
$('reset').addEventListener('click', () => {
  counter.set({ ...counter.value, count: 0 });
});

// Fire-and-forget event. Receivers don't learn the sender: it travels inside `message`.
$('wave').addEventListener('click', () => {
  const self = client.snapshot.self;
  if (!self) return;
  lastWave = self.name; // update yourself first: broadcasts never come back to the sender
  render();
  client.broadcast(EVENT_PREFIX + 'wave', { from: self.id, name: self.name });
});
client.onMessage(EVENT_PREFIX + 'wave', message => {
  lastWave = String((message && message.name) || 'someone');
  render();
});

client.subscribe(render);
counter.subscribe(render);
counter.start();
client.start();
render();
