// Encrypted phone → TV channel used by account.html (same protocol as index.html, see README).
const RELAY = 'https://ntfy.sh/';
const SEND_URL = 'https://europe-west1-coolplayer-4aad3.cloudfunctions.net/pairSend';
const MAILBOX_URL = 'https://firestore.googleapis.com/v1/projects/coolplayer-4aad3/databases/(default)/documents/pairings/';
const ACK_TIMEOUT_MS = 90000;
const MAILBOX_EVERY_MS = 3000, MAILBOX_MIN_MS = 5000;
const FIRST_READ_MS = 5000, READ_MS = 10000, SEND_MS = 20000;
const RETRY_MS = [5000, 10000, 15000];

const FR = {
  title: 'Connecter votre TV à votre compte',
  subtitle: 'Vos playlists, votre historique, vos favoris et vos réglages vous suivront sur toutes vos TV.',
  google: 'Continuer avec Google',
  privacy: 'Votre TV reçoit votre connexion chiffrée avec une clé qu’elle seule connaît (elle est dans le QR code). Le relais ne voit que des données illisibles. Vous pouvez vous déconnecter à tout moment dans les réglages de la TV.',
  source: 'Code source',
  badLink: 'Ce lien est incomplet. Scannez à nouveau le QR code affiché sur la TV.',
  noCrypto: 'Ce navigateur ne permet pas le chiffrement. Essayez avec Chrome ou Safari à jour.',
  notConfigured: 'Le compte cloud n’est pas configuré pour cette version de CoolPlayer.',
  sending: 'Envoi à la TV…',
  done: 'C’est fait ! Votre TV est connectée à {email}. Vous pouvez fermer cette page.',
  rejected: 'La TV n’a pas pu se connecter à votre compte. Réessayez.',
  busyRetry: 'Le relais est occupé. Nouvel essai dans quelques secondes…',
  busy: 'Le relais est occupé. Rien n’a été envoyé. Attendez une minute, puis réessayez.',
  relayErr: 'Le relais n’a pas répondu correctement. Regardez la TV : si elle n’est pas connectée, réessayez.',
  netErr: 'Connexion impossible. Vérifiez la connexion du téléphone et réessayez.',
  noAck: 'Envoyé. Regardez la TV : si elle est connectée, c’est terminé. Sinon, vérifiez que le QR code est toujours affiché, puis réessayez.',
  signInFailed: 'La connexion Google a échoué.',
  oldApp: 'Cette version de CoolPlayer sur votre TV ne permet plus la configuration par téléphone. Mettez l\'application à jour, ou saisissez vos informations avec la télécommande.',
  planTitle: 'Synchro multi-TV', perYear: '/ an', perMonth: '/ mois',
  yearly: 'Annuel', monthly: 'Mensuel', saveYear: '58 % d’économie',
  bTrial: '7 jours gratuits, prélevé seulement après l’essai',
  startTrial: 'Commencer l’essai gratuit de 7 jours', subscribeYear: 'S’abonner pour 10 € / an', subscribeMonth: 'S’abonner pour 2 € / mois',
  b1: 'Playlists, historique, reprise de lecture, favoris et réglages sur toutes vos TV',
  b2: 'Résiliable à tout moment', subscribe: 'S’abonner', manage: 'Gérer mon abonnement',
  doneNoSub: 'Votre TV est connectée à {email}, mais la synchro demande un abonnement.',
  confirming: 'Paiement reçu, activation en cours…',
  notYet: 'Le paiement n’est pas encore confirmé. Patientez un instant puis réessayez, ou utilisez « Check again » sur la TV.',
  cancelled: 'Paiement annulé. Vous pouvez vous abonner quand vous voulez.',
  toStripe: 'Ouverture du paiement sécurisé…',
  payErr: 'Le service de paiement n’a pas répondu. Réessayez.',
  manageHint: 'Votre abonnement est actif. Touchez « Gérer mon abonnement » pour le résilier, changer de carte ou obtenir vos factures.'
};
const EN = {
  badLink: 'This link is incomplete. Scan the QR code on your TV again.',
  noCrypto: 'This browser cannot encrypt. Try an up-to-date Chrome or Safari.',
  notConfigured: 'The cloud account is not set up for this CoolPlayer build.',
  sending: 'Sending to your TV…',
  done: 'Done! Your TV is signed in to {email}. You can close this page.',
  rejected: 'The TV could not sign in to your account. Please try again.',
  busyRetry: 'The relay is busy. Trying again in a few seconds…',
  busy: 'The relay is busy. Nothing was sent. Wait a minute, then try again.',
  relayErr: 'The relay did not answer correctly. Look at the TV: if it is not connected, try again.',
  netErr: 'Could not connect. Check your phone’s connection and try again.',
  noAck: 'Sent. Look at the TV: if it is connected, you are done. If not, make sure the QR code is still on screen, then try again.',
  signInFailed: 'Google sign-in failed.',
  oldApp: 'This version of CoolPlayer on your TV no longer supports setup by phone. Update the app, or type your details with the remote.',
  doneNoSub: 'Your TV is signed in to {email}, but sync needs a subscription.',
  confirming: 'Payment received, activating…',
  notYet: 'The payment is not confirmed yet. Wait a moment and try again, or use “Check again” on the TV.',
  cancelled: 'Payment cancelled. You can subscribe whenever you like.',
  toStripe: 'Opening secure payment…',
  payErr: 'The payment service did not answer. Please try again.',
  subscribeYear: 'Subscribe for 10 € / year',
  subscribeMonth: 'Subscribe for 2 € / month',
  manageHint: 'Your subscription is active. Tap “Manage subscription” to cancel, change your card or get invoices.'
};
const isFr = /^fr\b/i.test(navigator.language || '');
export function t(k) { return (isFr && FR[k]) || EN[k] || k; }
export function applyI18n() {
  if (!isFr) return;
  document.documentElement.lang = 'fr';
  document.querySelectorAll('[data-i18n]').forEach(el => { const k = el.getAttribute('data-i18n'); if (FR[k]) el.textContent = FR[k]; });
}
export function show(kind, text) {
  const el = document.getElementById('msg');
  el.className = 'msg show ' + kind; el.textContent = text;
}

function b64uDecode(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '=';
  return Uint8Array.from(atob(s), c => c.charCodeAt(0));
}
function b64uEncode(bytes) {
  let bin = ''; bytes.forEach(b => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const failure = reason => Object.assign(new Error(reason), { reason });
const STORE = 'cp-pair-' + location.pathname;

/* Reads #v=1&t=<topic>&k=<key>[&a=android][&r=cp] (or what was saved before a redirect sign-in), then
   removes it from the address bar. a=android: the link comes from the Android app (no purchase
   on this page for it: Google Play payment rules). */
export function channelFromHash(type) {
  const params = {};
  location.hash.replace(/^#/, '').split('&').forEach(kv => {
    const i = kv.indexOf('='); if (i > 0) params[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1));
  });
  if (!params.t) { try { Object.assign(params, JSON.parse(sessionStorage.getItem(STORE) || '{}')); } catch (e) { /* none */ } }
  try { sessionStorage.removeItem(STORE); } catch (e) { /* ignore */ }
  try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ }

  let key = null;
  try { key = params.k ? b64uDecode(params.k) : null; } catch (e) { /* bad */ }
  if (!(params.v === '1' && (params.r === undefined || params.r === 'cp') && /^[A-Za-z0-9_-]{16,64}$/.test(params.t || '') && key && key.length === 32)) return { ok: false, error: 'badLink' };
  if (!(window.crypto && crypto.subtle)) return { ok: false, error: 'noCrypto' };

  const topic = params.t, aad = new TextEncoder().encode(topic);
  const mailbox = params.r === 'cp';
  let unconfirmed = null;
  const keyP = crypto.subtle.importKey('raw', key, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);

  async function encrypt(obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, await keyP, new TextEncoder().encode(JSON.stringify(obj))));
    const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
    return b64uEncode(out);
  }
  async function decrypt(payload) {
    const buf = b64uDecode(payload);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12), additionalData: aad }, await keyP, buf.slice(12));
    return JSON.parse(new TextDecoder().decode(pt));
  }
  async function ackFrom(message) {
    try { const m = await decrypt(message); return m && m.type === 'ack' ? m : null; } catch (e) { return null; }
  }
  async function readMailbox(timeoutMs) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    try {
      const r = await fetch(MAILBOX_URL + topic + '/messages/tv', { cache: 'no-store', signal: abort.signal });
      return r.ok ? await ackFrom((await r.json()).fields.message.stringValue) : null;
    } catch (e) { return null; } finally { clearTimeout(timer); }
  }
  async function post(data) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), SEND_MS);
    try {
      const r = await fetch(SEND_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data }), signal: abort.signal });
      const body = await r.json().catch(() => null);
      if (abort.signal.aborted) throw failure('netErr');
      return { r, body };
    } catch (e) { throw failure('netErr'); } finally { clearTimeout(timer); }
  }
  async function publish(message, onStatus) {
    const data = mailbox ? { topic, message, from: 'phone', relay: 'cp' } : { topic, message };
    for (let attempt = 0; ; attempt++) {
      if (attempt && mailbox) {
        const ack = await readMailbox(READ_MS);
        if (ack && ack.ok) return { ack };
      }
      const { r, body } = await post(data);
      if (r.ok && body && body.result && body.result.id) return { id: body.result.id };
      if (!mailbox) throw failure('oldApp');
      if (!(body && body.error && body.error.status === 'RESOURCE_EXHAUSTED')) throw failure('relayErr');
      if (attempt === RETRY_MS.length) throw failure('busy');
      onStatus('busyRetry');
      await sleep(RETRY_MS[attempt]);
    }
  }
  async function waitForMailbox() {
    const deadline = Date.now() + ACK_TIMEOUT_MS;
    while (Date.now() < deadline) {
      await sleep(Math.min(MAILBOX_EVERY_MS, deadline - Date.now()));
      const ack = await readMailbox(Math.min(READ_MS, Math.max(MAILBOX_MIN_MS, deadline - Date.now())));
      if (ack) return ack;
    }
    return null;
  }
  async function waitForAck(sinceId) {
    const deadline = Date.now() + ACK_TIMEOUT_MS;
    for (let delay = FIRST_READ_MS, last = false; !last; delay = READ_MS * (0.8 + Math.random() * 0.4)) {
      const left = deadline - Date.now();
      last = delay >= left;
      await sleep(Math.max(0, Math.min(delay, left)));
      try {
        const r = await fetch(RELAY + topic + '/json?poll=1&since=' + encodeURIComponent(sinceId), { cache: 'no-store' });
        const lines = r.ok ? (await r.text()).split('\n').filter(Boolean) : [];
        for (const line of lines) {
          let ev; try { ev = JSON.parse(line); } catch (e) { continue; }
          if (ev.event !== 'message' || !ev.message) continue;
          const ack = await ackFrom(ev.message);
          if (ack) return ack;
        }
      } catch (e) { /* retry */ }
    }
    return null;
  }

  return {
    ok: true,
    /* Which app showed the QR code: "android", or "" for the TV web apps. */
    app: params.a || '',
    /* Sends {type, ...fields} and resolves with the TV's ack ({ok}) or null on timeout. A failed send
       rejects with reason busy, relayErr, netErr or oldApp. onStatus gets busyRetry, then sent. */
    async send(fields, onStatus) {
      const content = JSON.stringify(type === 'account' ? [type, fields.uid] : [type, fields]);
      if (unconfirmed === content) {
        const earlier = await readMailbox(READ_MS);
        if (earlier && earlier.ok) return earlier;
      }
      let sent;
      try {
        sent = await publish(await encrypt(Object.assign({ v: 1, ts: Date.now() }, fields, { type })), onStatus);
      } catch (e) {
        if (mailbox && (e.reason === 'netErr' || e.reason === 'relayErr')) unconfirmed = content;
        throw e;
      }
      unconfirmed = null;
      if (sent.ack) return sent.ack;
      onStatus('sent');
      if (!mailbox) return waitForAck(sent.id);
      const ack = await waitForMailbox();
      if (!ack) unconfirmed = content;
      return ack;
    },
    /* Keeps the channel across a redirect sign-in (same tab, sessionStorage only). */
    saveForRedirect() {
      try { sessionStorage.setItem(STORE, JSON.stringify({ v: params.v, t: params.t, k: params.k, a: params.a, r: params.r })); } catch (e) { /* ignore */ }
    }
  };
}
