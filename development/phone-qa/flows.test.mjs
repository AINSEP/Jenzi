// The Maestro flows against a stand-in phone that loses short taps the way the CI iPhone simulator does: Maestro
// reports the tap done and nothing happens. A held press lands. A dead control reacts to neither.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const flow = (path) => JSON.parse(execFileSync('python3', ['-I', '-c',
  'import json,sys,yaml; print(json.dumps(list(yaml.safe_load_all(sys.stdin))[-1]))'],
{ input: readFileSync(new URL('./flows/' + path, import.meta.url)), encoding: 'utf8' }));

const matcher = (selector) => {
  const wanted = typeof selector === 'string' ? { text: selector } : selector;
  const pattern = new RegExp('^(?:' + (wanted.id ?? wanted.text) + ')$');
  return (node) => pattern.test((wanted.id === undefined ? node.text : node.id) ?? '');
};

/** `screen()` lists the visible nodes; `press(node)` is a press that landed. */
function run(commands, phone, { dead = [] } = {}) {
  const lost = new Set();
  const find = (selector) => phone.screen().find(matcher(selector));
  const press = (selector, held) => {
    const node = find(selector);
    if (!node) return assert.ok(selector.optional, `nothing to press: ${JSON.stringify(selector)}`);
    const name = node.id ?? node.text;
    if (dead.includes(name)) return;
    if (!held && !lost.has(name)) return void lost.add(name);
    phone.press(node);
  };
  const holds = (condition) => (condition.platform === undefined || condition.platform === phone.platform)
    && (condition.visible === undefined || Boolean(find(condition.visible)))
    && (condition.notVisible === undefined || !find(condition.notVisible));
  for (const step of commands) {
    const [name, value] = typeof step === 'string' ? [step] : Object.entries(step)[0];
    if (name === 'tapOn') press(value, false);
    else if (name === 'longPressOn') press(value, true);
    else if (name === 'runFlow') {
      if (typeof value !== 'string' && holds(value.when)) run(value.commands, phone, { dead });
    } else if (name === 'assertVisible') assert.ok(find(value), `not visible: ${JSON.stringify(value)}`);
    else if (name === 'assertNotVisible') assert.ok(!find(value), `still visible: ${JSON.stringify(value)}`);
    else if (name === 'extendedWaitUntil') assert.ok(value.optional || find(value.visible), `never visible: ${JSON.stringify(value.visible)}`);
    else if (name === 'back') phone.back();
    else if (name === 'inputText') phone.type?.(value);
    else if (name === 'eraseText') phone.erase?.();
  }
}

const text = (...values) => values.map((value) => ({ text: value }));

function starter() {
  let quiet = false;
  return { platform: 'iOS', press: () => { quiet = !quiet; }, screen: () => text('Quiet mode', quiet ? 'Sounds off' : 'Sounds on') };
}

function board(platform = 'iOS') {
  const state = { filter: 'All tasks', theme: 'glass', draft: '', focused: false, tasks: [['Write the launch brief', false], ['Share kickoff notes', true]], added: 0 };
  return {
    state,
    platform,
    type: (value) => { if (state.focused) state.draft += value; },
    erase: () => { if (state.focused) state.draft = ''; },
    press({ text: label }) {
      if (['All tasks', 'To do', 'Done'].includes(label)) state.filter = label;
      else if (label === 'What needs doing?') state.focused = true;
      else if (label === 'Add task' && state.draft) { state.tasks.push([state.draft, false]); state.draft = ''; state.added += 1; }
      else if (['Dark', 'Light', 'Bold', 'Pastel'].includes(label)) state.theme = label === 'Dark' ? 'glass' : label.toLowerCase();
      else { const task = state.tasks.find(([title]) => title === label); if (task) task[1] = !task[1]; }
    },
    screen() {
      const shown = state.tasks.filter(([, done]) => state.filter === 'All tasks' || done === (state.filter === 'Done'));
      const done = state.tasks.filter(([, finished]) => finished).length;
      return [...text('All tasks', 'To do', 'Done', state.draft || 'What needs doing?', 'Add task', 'Dark', 'Light', 'Bold', 'Pastel',
        `${done} of ${state.added ? 5 : 4} complete`, ...shown.map(([title]) => title)), { id: 'theme-' + state.theme }];
    },
  };
}

test('the Quiet mode flow gets through a lost tap and still fails a dead switch', () => {
  run(flow('starter/02-switch.yaml'), starter());
  assert.throws(() => run(flow('starter/02-switch.yaml'), starter(), { dead: ['Quiet mode'] }), /not visible/);
});

test('the Fieldnotes flows get through lost taps, adding the task once', () => {
  for (const name of ['02-filters', '03-add-task', '04-complete-task']) {
    const phone = board();
    if (name === '04-complete-task') phone.state.added = 1;
    run(flow(`fieldnotes/${name}.yaml`), phone);
    if (name === '03-add-task') assert.equal(phone.state.tasks.filter(([title]) => title === 'Phone QA task').length, 1);
  }
});

test('a dead filter button still fails its flow', () => {
  assert.throws(() => run(flow('fieldnotes/02-filters.yaml'), board(), { dead: ['To do'] }), /still visible/);
});

test('the appearance flow proves each theme: a button that changes nothing fails it', () => {
  const phone = board();
  run(flow('fieldnotes/05-appearance.yaml'), phone);
  assert.equal(phone.state.theme, 'glass');
  for (const dead of ['Light', 'Bold', 'Pastel']) {
    assert.throws(() => run(flow('fieldnotes/05-appearance.yaml'), board(), { dead: [dead] }), /never visible/);
  }
});

test('the appearance flow sends Android no keyboard command, which is Back there', () => {
  const sent = [];
  for (const step of flow('fieldnotes/05-appearance.yaml')) {
    if (step === 'hideKeyboard') sent.push('unconditional');
    else if (step.runFlow?.commands.includes('hideKeyboard')) sent.push(step.runFlow.when.platform);
  }
  assert.deepEqual(sent, ['iOS']);
});

test('the lost "Open in Expo Go?" tap is pressed again, and a prompt that stays fails the flow', () => {
  const prompt = () => {
    let open = true;
    return { platform: 'iOS', press: (node) => { if (node.text === 'Open') open = false; }, screen: () => (open ? text('Open in “Expo Go”?', 'Open') : []) };
  };
  run(flow('common/dismiss.yaml'), prompt());
  assert.throws(() => run(flow('common/dismiss.yaml'), prompt(), { dead: ['Open'] }), /still visible/);
});

test('leaving a probe screen gets through a lost Back tap', () => {
  let open = true;
  run(flow('common/back.yaml'), { platform: 'iOS', press: () => { open = false; }, screen: () => [{ id: open ? 'probe-back' : 'probe-list' }] });
});

test("Expo Go's developer menu on Android is closed with Back", () => {
  let open = true;
  run(flow('common/dismiss.yaml'), { platform: 'Android', press: () => {}, back: () => { open = false; },
    screen: () => (open ? text('Toggle performance monitor') : []) });
  assert.equal(open, false);
});
