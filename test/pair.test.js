'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const ROOT = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(ROOT, name), 'utf8');

const SEND_URL = 'https://europe-west1-coolplayer-4aad3.cloudfunctions.net/pairSend';
const MAILBOX = 'https://firestore.googleapis.com/v1/projects/coolplayer-4aad3/databases/(default)/documents/pairings/';
const TOPIC = 'cp-AAAAAAAAAAAAAAAAAAAAAAAA';
const KEY = Buffer.alloc(32, 7).toString('base64url');
const HASH = '#v=1&t=' + TOPIC + '&k=' + KEY;
const PLAY = { server: 'http://tv.example:8080', username: 'ann', password: 's3cret' };

const aad = new TextEncoder().encode(TOPIC);
const aesKey = () => webcrypto.subtle.importKey('raw', Buffer.from(KEY, 'base64url'), 'AES-GCM', false, ['encrypt', 'decrypt']);
async function seal(obj) {
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const ct = await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, await aesKey(), Buffer.from(JSON.stringify(obj)));
  return Buffer.concat([iv, Buffer.from(ct)]).toString('base64url');
}
async function open(message) {
  const buf = Buffer.from(message, 'base64url');
  const pt = await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.subarray(0, 12), additionalData: aad }, await aesKey(), buf.subarray(12));
  return JSON.parse(Buffer.from(pt).toString());
}

function world() {
  const w = { now: 1000000, timers: [], seq: 0, pending: 0, requests: [], box: {}, ntfy: [], sends: [], reads: [], tv: null, stored: [] };

  w.setTimeout = (fn, ms) => { const id = ++w.seq; w.timers.push({ id, at: w.now + (ms || 0), fn }); return id; };
  w.clearTimeout = id => { w.timers = w.timers.filter(timer => timer.id !== id); };

  const tracked = fn => (...args) => { w.pending++; return fn(...args).finally(() => { w.pending--; }); };
  w.cryptoStub = {
    getRandomValues: a => webcrypto.getRandomValues(a),
    subtle: {
      importKey: tracked((...a) => webcrypto.subtle.importKey(...a)),
      encrypt: tracked((...a) => webcrypto.subtle.encrypt(...a)),
      decrypt: tracked((...a) => webcrypto.subtle.decrypt(...a))
    }
  };

  w.settle = async () => {
    for (let quiet = 0; quiet < 5;) {
      await new Promise(setImmediate);
      quiet = w.pending ? 0 : quiet + 1;
    }
  };
  w.advance = async ms => {
    const end = w.now + ms;
    await w.settle();
    for (;;) {
      const next = w.timers.filter(timer => timer.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!next) break;
      w.timers = w.timers.filter(timer => timer !== next);
      w.now = next.at;
      next.fn();
      await w.settle();
    }
    w.now = end;
  };

  const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  const hang = signal => new Promise((resolve, reject) => {
    if (signal) signal.addEventListener('abort', () => reject(new Error('aborted')));
  });

  const answered = tracked(async message => w.tv(message));

  function deliver(data) {
    if (data.relay === 'cp') {
      w.box[data.from] = data.message;
      delete w.box[data.from === 'phone' ? 'tv' : 'phone'];
    } else w.ntfy.push(data.message);
    w.stored.push(data.message);
    if (w.tv) w.setTimeout(() => answered(data.message), 1000);
  }

  w.fetch = async (url, options = {}) => {
    const request = { url: String(url), method: options.method || 'GET', headers: options.headers || {}, body: options.body || '', at: w.now };
    w.requests.push(request);
    if (request.url === SEND_URL) {
      const data = JSON.parse(request.body).data;
      const how = w.sends.shift() || 'ok';
      if (how === 'offline') throw new TypeError('Failed to fetch');
      if (how === 'hang') return hang(options.signal);
      if (how === 'stored-hang') { deliver(data); return hang(options.signal); }
      if (how === 'hang-body') { deliver(data); return { ok: true, status: 200, json: () => hang(options.signal) }; }
      if (how === 'busy') return json(429, { error: { status: 'RESOURCE_EXHAUSTED' } });
      if (how === 'unavailable') return json(503, { error: { status: 'UNAVAILABLE' } });
      if (how === 'stored-busy') { deliver(data); return json(429, { error: { status: 'RESOURCE_EXHAUSTED' } }); }
      if (how === 'stored-lost') { deliver(data); throw new TypeError('Failed to fetch'); }
      deliver(data);
      return json(200, { result: { id: 'msg' + w.seq } });
    }
    if (request.url === MAILBOX + TOPIC + '/messages/tv') {
      const how = w.reads.shift();
      if (how === 'offline') throw new TypeError('Failed to fetch');
      if (how === 'hang') return hang(options.signal);
      if (how) return json(how, { error: { code: how } });
      return w.box.tv ? json(200, { fields: { message: { stringValue: w.box.tv } } }) : json(404, { error: { code: 404 } });
    }
    if (request.url.startsWith('https://ntfy.sh/' + TOPIC + '/json')) {
      const lines = w.replies.map(message => JSON.stringify({ event: 'message', message })).join('\n');
      return { ok: true, status: 200, text: async () => lines };
    }
    throw new Error('unexpected request ' + request.url);
  };
  w.replies = [];

  w.answer = (...oks) => {
    w.tv = async message => {
      const got = await open(message);
      if (got.type === 'ack' || !oks.length) return;
      const ok = oks.shift();
      if (ok === null) return;
      const reply = await seal({ v: 1, type: 'ack', ok, ts: w.now });
      if (w.box.phone === message) { w.box.tv = reply; delete w.box.phone; }
      else w.replies.push(reply);
    };
  };

  w.sendBodies = () => w.requests.filter(r => r.url === SEND_URL).map(r => JSON.parse(r.body).data);
  w.tvReads = () => w.requests.filter(r => r.url.startsWith(MAILBOX));
  w.ntfyRequests = () => w.requests.filter(r => r.url.includes('ntfy.sh'));
  return w;
}

function element(attrs = {}) {
  const listeners = {};
  return {
    value: '', textContent: '', className: '', disabled: false, style: {}, type: 'password', attrs,
    getAttribute: name => attrs[name],
    addEventListener: (name, fn) => { listeners[name] = fn; },
    fire(name) { return (listeners[name] || this['on' + name]).call(this, { preventDefault() {} }); },
    classList: {
      set: new Set(),
      add(c) { this.set.add(c); },
      remove(c) { this.set.delete(c); },
      contains(c) { return this.set.has(c); }
    }
  };
}

function browser(w, page, { hash, lang = 'en-GB', search = '', storage = new Map() }) {
  const html = read(page);
  const elements = {};
  for (const [, id] of html.matchAll(/\sid="([^"]+)"/g)) elements[id] = element();
  const translated = [...html.matchAll(/data-i18n="([^"]+)"/g)].map(([, key]) => element({ 'data-i18n': key }));
  const document = {
    documentElement: {},
    getElementById: id => elements[id] || (elements[id] = element()),
    querySelector: () => ({ value: 'yearly' }),
    querySelectorAll: selector => selector === '[data-i18n]' ? translated : []
  };
  const location = { hash, search, origin: 'https://mew22.github.io', pathname: '/coolplayer-pair/' + page, href: '' };
  const context = vm.createContext({
    document, location, navigator: { language: lang },
    history: { replaceState: () => { location.hash = ''; } },
    sessionStorage: { getItem: k => storage.has(k) ? storage.get(k) : null, setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) },
    fetch: w.fetch, setTimeout: w.setTimeout, clearTimeout: w.clearTimeout, AbortController,
    Date: class extends Date { static now() { return w.now; } },
    crypto: w.cryptoStub, TextEncoder, TextDecoder, URL, URLSearchParams, atob, btoa, console
  });
  context.window = context;
  return { context, elements, storage, location, msg: () => elements.msg.textContent, kind: () => elements.msg.className };
}

async function formPage(w, options = {}) {
  const b = browser(w, 'index.html', { hash: HASH + '&r=cp', ...options });
  const scripts = [...read('index.html').matchAll(/<script>([\s\S]*?)<\/script>/g)];
  vm.runInContext(scripts.at(-1)[1], b.context);
  await w.settle();
  b.button = b.elements.send;
  b.submit = async (fields = PLAY) => {
    for (const [name, value] of Object.entries(fields)) b.elements[name].value = value;
    b.elements.f.fire('submit');
    await w.settle();
  };
  return b;
}

async function accountPage(w, { user = { uid: 'u1', email: 'ann@example.com', refreshToken: 'r'.repeat(40) }, plan = true, signedIn = false, ...options } = {}) {
  const b = browser(w, 'account.html', { hash: HASH + '&r=cp', ...options });
  const auth = { currentUser: signedIn ? user : null, authStateReady: async () => {} };
  user.getIdToken = async () => 'token';
  b.signedOut = 0;
  const modules = {
    'firebase-app.js': { initializeApp: () => ({}) },
    'firebase-auth.js': {
      getAuth: () => auth, getRedirectResult: async () => null, signOut: async () => { b.signedOut++; },
      GoogleAuthProvider: class { setCustomParameters() {} }, signInWithPopup: async () => ({ user })
    },
    'firebase-functions.js': {
      getFunctions: () => ({}),
      httpsCallable: (fns, name) => async () => ({ data: name === 'createCheckoutSession' ? { url: 'https://checkout.stripe.example/s' } : {} })
    }
  };
  b.context.__import = async url => modules[url.split('/').pop()];
  b.context.COOLPLAYER_FIREBASE = { apiKey: 'test', projectId: 'demo-coolplayer' };
  b.context.fetch = async (url, opts) => String(url).includes('/entitlements/')
    ? { ok: plan, status: plan ? 200 : 404, json: async () => ({ fields: { active: { booleanValue: true } } }) }
    : w.fetch(url, opts);
  vm.runInContext(read('channel.js').replace(/^export /gm, ''), b.context);
  const script = read('account.html').match(/<script type="module">([\s\S]*?)<\/script>/)[1]
    .replace(/^\s*import \{[^}]*\} from '\.\/channel\.js';/m, '')
    .replace(/\bimport\(SDK/g, '__import(SDK');
  b.done = vm.runInContext('(async () => {' + script + '\n})()', b.context).catch(e => { b.error = e; });
  await w.settle();
  b.user = user;
  b.button = b.elements.go;
  b.submit = async () => { b.elements.go.fire('click'); await w.settle(); };
  return b;
}

const TEXT = {
  en: {
    lang: 'en-GB',
    oldApp: 'This version of CoolPlayer on your TV no longer supports setup by phone. Update the app, or type your details with the remote.',
    form: {
      done: 'Done! Your TV is connected. You can close this page.',
      rejected: 'The TV could not log in with these details. Check them and send again.'
    },
    account: {
      done: 'Done! Your TV is signed in to ann@example.com. You can close this page.',
      rejected: 'The TV could not sign in to your account. Please try again.'
    },
    badLink: 'This link is incomplete. Scan the QR code on your TV again.',
    noAck: 'Sent. Look at the TV: if it is connected, you are done. If not, make sure the QR code is still on screen, then try again.',
    busy: 'The relay is busy. Nothing was sent. Wait a minute, then try again.',
    netErr: 'Could not connect. Check your phone’s connection and try again.'
  },
  fr: {
    lang: 'fr-FR',
    oldApp: 'Cette version de CoolPlayer sur votre TV ne permet plus la configuration par téléphone. Mettez l\'application à jour, ou saisissez vos informations avec la télécommande.',
    form: {
      done: 'C’est fait ! Votre TV est connectée. Vous pouvez fermer cette page.',
      rejected: 'La TV n’a pas pu se connecter avec ces informations. Vérifiez-les et renvoyez.'
    },
    account: {
      done: 'C’est fait ! Votre TV est connectée à ann@example.com. Vous pouvez fermer cette page.',
      rejected: 'La TV n’a pas pu se connecter à votre compte. Réessayez.'
    },
    badLink: 'Ce lien est incomplet. Scannez à nouveau le QR code affiché sur la TV.',
    noAck: 'Envoyé. Regardez la TV : si elle est connectée, c’est terminé. Sinon, vérifiez que le QR code est toujours affiché, puis réessayez.',
    busy: 'Le relais est occupé. Rien n’a été envoyé. Attendez une minute, puis réessayez.',
    netErr: 'Connexion impossible. Vérifiez la connexion du téléphone et réessayez.'
  }
};

function signInAgain(b) {
  if (b.user) b.user.refreshToken = 's'.repeat(40);
}

const PAGES = [
  { name: 'form', load: formPage, wait: 60000, type: 'creds' },
  { name: 'account', load: accountPage, wait: 90000, type: 'account' }
];

function assertPrivate(w) {
  for (const r of w.requests) {
    const everything = r.url + JSON.stringify(r.headers) + r.body;
    assert.ok(!everything.includes(KEY), 'the key left the page: ' + r.url);
    if (everything.includes(TOPIC)) assert.ok(r.url === SEND_URL || r.url === MAILBOX + TOPIC + '/messages/tv', 'topic sent to ' + r.url);
  }
}

for (const page of PAGES) {
  for (const code of ['en', 'fr']) {
    const text = TEXT[code];
    const label = page.name + ' ' + code + ': ';
    const load = (w, options) => page.load(w, { lang: text.lang, ...options });

    test(label + 'r=cp sends to the mailbox and shows the TV yes', async () => {
      const w = world();
      w.answer(true);
      const b = await load(w);
      await b.submit();
      await w.advance(6000);
      assert.equal(b.msg(), text[page.name].done);
      const [data] = w.sendBodies();
      assert.equal(data.relay, 'cp');
      assert.equal(data.from, 'phone');
      assert.equal((await open(data.message)).type, page.type);
      assert.equal(w.sendBodies().length, 1);
      assert.equal(w.tvReads()[0].at, w.sendBodies() && w.requests[0].at + 3000);
      assert.deepEqual(w.tvReads()[0].headers, {});
      assert.equal(w.ntfyRequests().length, 0);
      assertPrivate(w);
    });

    test(label + 'r=cp shows the TV no, then the new answer and never the old refusal', async () => {
      const w = world();
      w.answer(false, true);
      const b = await load(w);
      await b.submit();
      await w.advance(6000);
      assert.equal(b.msg(), text[page.name].rejected);
      assert.equal(b.button.disabled, false);
      await b.submit();
      assert.notEqual(b.msg(), text[page.name].rejected);
      await w.advance(6000);
      assert.equal(b.msg(), text[page.name].done);
      assertPrivate(w);
    });

    test(label + 'a silent TV after a refusal ends on noAck, not on the old refusal', async () => {
      const w = world();
      w.answer(false, null);
      const b = await load(w);
      await b.submit();
      await w.advance(6000);
      await b.submit();
      await w.advance(page.wait);
      assert.equal(b.msg(), text.noAck);
      assert.equal(b.button.disabled, false);
    });

    test(label + 'no reply ends on noAck after the whole wait, one read every 3 s', async () => {
      const w = world();
      const b = await load(w);
      await b.submit();
      await w.advance(page.wait - 1);
      assert.notEqual(b.msg(), text.noAck);
      assert.equal(b.button.disabled, true);
      await w.advance(1);
      assert.equal(b.msg(), text.noAck);
      assert.equal(b.button.disabled, false);
      assert.equal(w.tvReads().length, page.wait / 3000);
      await w.advance(60000);
      assert.equal(w.tvReads().length, page.wait / 3000);
    });

    test(label + 'missing, refused or failed reads are not errors while waiting', async () => {
      const w = world();
      w.reads = [404, 403, 500, 429, 'offline', 'hang'];
      const b = await load(w);
      await b.submit();
      await w.advance(24000);
      assert.ok(!b.kind().includes('err'), b.msg());
      w.box.tv = await seal({ v: 1, type: 'ack', ok: true, ts: w.now });
      await w.advance(12000);
      assert.equal(b.msg(), text[page.name].done);
    });

    test(label + 'a read that never answers does not extend the wait', async () => {
      const w = world();
      w.reads = Array(40).fill('hang');
      const b = await load(w);
      await b.submit();
      await w.advance(page.wait + 10000);
      assert.equal(b.msg(), text.noAck);
      assert.equal(b.button.disabled, false);
    });

    test(label + 'busy retries after 5, 10 and 15 s then says so', async () => {
      const w = world();
      w.sends = ['busy', 'busy', 'busy', 'busy'];
      const b = await load(w);
      await b.submit();
      await w.advance(30000);
      const sends = w.requests.filter(r => r.url === SEND_URL);
      assert.deepEqual(sends.map(r => r.at - sends[0].at), [0, 5000, 15000, 30000]);
      assert.equal(new Set(w.sendBodies().map(d => d.message)).size, 1);
      assert.equal(b.msg(), text.busy);
      assert.equal(b.button.disabled, false);
      assertPrivate(w);
    });

    test(label + 'no network says so and the button works again', async () => {
      const w = world();
      w.sends = ['offline'];
      w.answer(true);
      const b = await load(w);
      await b.submit();
      assert.equal(b.msg(), text.netErr);
      assert.equal(b.button.disabled, false);
      await b.submit();
      await w.advance(6000);
      assert.equal(b.msg(), text[page.name].done);
      assert.equal(w.sendBodies().length, 2);
    });

    test(label + 'reads the TV reply before sending the same ciphertext again', async () => {
      const w = world();
      w.sends = ['stored-busy'];
      w.answer(true);
      const b = await load(w);
      await b.submit();
      await w.advance(10000);
      assert.equal(b.msg(), text[page.name].done);
      assert.equal(w.sendBodies().length, 1);
    });

    test(label + 'sends the same ciphertext again when the TV has not replied', async () => {
      const w = world();
      w.sends = ['busy'];
      w.answer(true);
      const b = await load(w);
      await b.submit();
      await w.advance(12000);
      assert.equal(b.msg(), text[page.name].done);
      const urls = w.requests.map(r => r.url);
      assert.deepEqual(urls.slice(0, 3), [SEND_URL, MAILBOX + TOPIC + '/messages/tv', SEND_URL]);
    });

    test(label + 'refused, then a corrected send that is busy once is still delivered', async () => {
      const w = world();
      w.answer(false, true);
      const b = await load(w);
      await b.submit();
      await w.advance(6000);
      assert.equal(b.msg(), text[page.name].rejected);
      w.sends = ['busy'];
      await b.submit();
      await w.advance(12000);
      assert.equal(b.msg(), text[page.name].done);
      const messages = w.sendBodies().map(d => d.message);
      assert.equal(messages.length, 3);
      assert.equal(messages[1], messages[2]);
      assert.equal(w.stored.at(-1), messages[2]);
    });

    test(label + 'after noAck, a yes that arrived late is shown without sending over it', async () => {
      const w = world();
      const b = await load(w);
      await b.submit();
      await w.advance(page.wait);
      assert.equal(b.msg(), text.noAck);
      w.box.tv = await seal({ v: 1, type: 'ack', ok: true, ts: w.now });
      signInAgain(b);
      await b.submit();
      await w.advance(3000);
      assert.equal(b.msg(), text[page.name].done);
      assert.equal(w.sendBodies().length, 1);
    });

    for (const how of ['hang', 'hang-body']) {
      test(label + 'a send that never answers (' + how + ') ends on netErr after 20 s', async () => {
        const w = world();
        w.sends = [how];
        const b = await load(w);
        await b.submit();
        await w.advance(19999);
        assert.equal(b.button.disabled, true);
        await w.advance(1);
        assert.equal(b.msg(), text.netErr);
        assert.equal(b.button.disabled, false);
      });
    }

    test(label + 'after a send that timed out but arrived, the waiting yes is read first', async () => {
      const w = world();
      w.sends = ['stored-hang'];
      w.answer(true);
      const b = await load(w);
      await b.submit();
      await w.advance(20000);
      assert.equal(b.msg(), text.netErr);
      signInAgain(b);
      await b.submit();
      await w.advance(3000);
      assert.equal(b.msg(), text[page.name].done);
      assert.equal(w.sendBodies().length, 1);
    });

    test(label + 'after a lost answer, a yes already waiting is shown without sending over it', async () => {
      const w = world();
      w.sends = ['stored-lost'];
      w.answer(true);
      const b = await load(w);
      await b.submit();
      assert.equal(b.msg(), text.netErr);
      await w.advance(3000);
      signInAgain(b);
      await b.submit();
      await w.advance(3000);
      assert.equal(b.msg(), text[page.name].done);
      assert.equal(w.sendBodies().length, 1);
    });

    test(label + 'after a lost answer, a no already waiting does not stop the new send', async () => {
      const w = world();
      w.sends = ['stored-lost'];
      w.answer(false, true);
      const b = await load(w);
      await b.submit();
      await w.advance(3000);
      await b.submit();
      assert.notEqual(b.msg(), text[page.name].rejected);
      await w.advance(6000);
      assert.equal(b.msg(), text[page.name].done);
      assert.equal(w.sendBodies().length, 2);
    });

    for (const how of ['unavailable', 'busy']) {
      test(label + 'without r, a send refused as ' + how + ' asks to update the app at once', async () => {
        const w = world();
        w.sends = [how];
        const b = await load(w, { hash: HASH });
        await b.submit();
        assert.equal(b.msg(), text.oldApp);
        assert.equal(b.button.disabled, false);
        await w.advance(page.wait);
        assert.equal(w.requests.length, 1);
        assert.deepEqual(Object.keys(w.sendBodies()[0]).sort(), ['message', 'topic']);
        assertPrivate(w);
      });
    }

    test(label + 'without r, an accepted send works as before', async () => {
      const w = world();
      w.answer(true);
      const b = await load(w, { hash: HASH });
      await b.submit();
      await w.advance(page.wait);
      assert.equal(b.msg(), text[page.name].done);
      assert.equal(w.tvReads().length, 0);
      assert.ok(w.ntfyRequests().every(r => r.method === 'GET'));
    });

    for (const r of ['ntfy', '']) {
      test(label + 'an unknown r="' + r + '" is a bad link', async () => {
        const w = world();
        const b = await load(w, { hash: HASH + '&r=' + r });
        assert.equal(b.msg(), text.badLink);
        assert.equal(w.requests.length, 0);
      });
    }
  }
}

test('account: after a lost answer, another account is sent', async () => {
  const w = world();
  w.sends = ['stored-lost'];
  w.answer(true);
  const b = await accountPage(w);
  await b.submit();
  await w.advance(3000);
  b.user.uid = 'u2';
  await b.submit();
  assert.equal(w.sendBodies().length, 2);
});

for (const [hash, relay] of [[HASH + '&r=cp', 'cp'], [HASH, undefined]]) {
  test('account: the return from Stripe keeps r=' + relay, async () => {
    const storage = new Map();
    const before = world();
    const first = await accountPage(before, { hash, plan: false, storage });
    await first.submit();
    first.elements.pay.fire('click');
    await before.settle();
    assert.equal(first.location.href, 'https://checkout.stripe.example/s');

    const w = world();
    w.answer(true);
    const back = await accountPage(w, { hash: '', search: '?checkout=success', signedIn: true, storage });
    await w.advance(90000);
    assert.equal(back.error, undefined);
    assert.equal(back.msg(), TEXT.en.account.done);
    assert.equal(w.sendBodies()[0].relay, relay);
    assert.equal(w.tvReads().length > 0, relay === 'cp');
    assert.equal(back.signedOut, 1);
  });
}
