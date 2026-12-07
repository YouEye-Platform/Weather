import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// A plain click on an <a target="_top"> inside a frame: the dashboard's frames may not
// navigate the top window, so the embed asks the host to open the link (youeye:open).
const root = join(import.meta.dirname, '..');
const layout = readFileSync(join(root, 'src/app/embed/layout.tsx'), 'utf8');

function runEmbedScript() {
  const script = layout.match(/const EMBED_PROTOCOL_SCRIPT = `([\s\S]*?)`;/)[1];
  const posted = [];
  const listeners = {};
  const window = {
    parent: { postMessage: (m) => posted.push(m) },
    addEventListener() {},
    setTimeout: () => 0,
    clearTimeout() {},
  };
  const document = {
    readyState: 'complete',
    documentElement: { scrollHeight: 100 },
    body: {},
    addEventListener: (type, fn) => { listeners[type] = fn; },
  };
  new Function('window', 'document', script)(window, document);
  const click = (link, extra = {}) => {
    let prevented = false;
    const event = {
      button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false,
      target: { closest: (selector) => (link && selector === 'a[target="_top"]' && link.target === '_top' ? link : null) },
      preventDefault: () => { prevented = true; },
      ...extra,
    };
    listeners.click(event);
    return prevented;
  };
  return { posted, click };
}

test('embed script posts youeye:open with the absolute URL of a _top link', () => {
  const { posted, click } = runEmbedScript();
  const link = { target: '_top', href: 'https://weather.example.test/forecast' };
  assert.equal(click(link), true);
  assert.deepEqual(posted.filter((m) => m.type === 'youeye:open'), [{ type: 'youeye:open', url: link.href }]);
});

test('embed script ignores modified clicks, prevented clicks and other links', () => {
  const { posted, click } = runEmbedScript();
  const link = { target: '_top', href: 'https://weather.example.test/' };
  for (const extra of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }, { defaultPrevented: true }]) {
    assert.equal(click(link, extra), false, JSON.stringify(extra));
  }
  assert.equal(click({ target: '_blank', href: 'https://weather.example.test/' }), false);
  assert.equal(click(null), false);
  assert.deepEqual(posted.filter((m) => m.type === 'youeye:open'), []);
  assert.match(layout, /\{ type: "youeye:open", url \}/, 'the header comment names the message');
});
