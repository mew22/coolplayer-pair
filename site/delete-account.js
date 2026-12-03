/* Account deletion page (delete-account.html): Google sign-in with the same Firebase project and
 * SDK as account.html, then the callable Cloud Function `deleteAccount` (europe-west1), which
 * takes no input and returns { deleted: true, playSubscription: boolean }. */

const SDK = 'https://www.gstatic.com/firebasejs/13.4.0/';
const REGION = 'europe-west1';
const CONTACT = 'kalyagan.biz@gmail.com';

const TEXT = {
  fr: {
    notConfigured: 'La suppression en ligne est indisponible pour le moment. Utilisez l\'application ou écrivez à ' + CONTACT + '.',
    loadErr: 'Impossible de charger la connexion Google. Vérifiez votre connexion Internet ou écrivez à ' + CONTACT + '.',
    signedInAs: 'Connecté en tant que {email}.',
    signInFailed: 'La connexion a échoué',
    deleting: 'Suppression en cours…',
    done: 'Votre compte CoolPlayer et ses données ont été supprimés.',
    donePlay: 'Votre compte CoolPlayer et ses données ont été supprimés. Vous aviez un abonnement Google Play : pensez à le résilier dans Google Play (play.google.com/store/account/subscriptions), sinon Google continuera de le facturer.',
    notFound: 'Aucun compte CoolPlayer n\'est associé à ce compte Google.',
    recent: 'Pour votre sécurité, reconnectez-vous puis réessayez.',
    deleteErr: 'La suppression a échoué. Réessayez plus tard ou écrivez à ' + CONTACT + '.'
  },
  en: {
    notConfigured: 'Online deletion is unavailable right now. Use the app or email ' + CONTACT + '.',
    loadErr: 'Could not load Google sign-in. Check your Internet connection or email ' + CONTACT + '.',
    signedInAs: 'Signed in as {email}.',
    signInFailed: 'Sign-in failed',
    deleting: 'Deleting…',
    done: 'Your CoolPlayer account and its data have been deleted.',
    donePlay: 'Your CoolPlayer account and its data have been deleted. You had a Google Play subscription: remember to cancel it in Google Play (play.google.com/store/account/subscriptions), otherwise Google will keep charging it.',
    notFound: 'No CoolPlayer account is linked to this Google account.',
    recent: 'For your security, sign in again and retry.',
    deleteErr: 'Deletion failed. Try again later or email ' + CONTACT + '.'
  }
};

const root = document.documentElement;
const lang = () => (root.getAttribute('data-lang') === 'fr' ? 'fr' : 'en');
const t = key => TEXT[lang()][key] || TEXT.en[key];
const $ = id => document.getElementById(id);
const signInBtn = $('signin'), confirmEl = $('confirm'), sure = $('sure'), delBtn = $('del'), cancelBtn = $('cancel');

function show(kind, text) { const m = $('msg'); m.className = 'msg show ' + kind; m.textContent = text; }
function clearMsg() { const m = $('msg'); m.className = 'msg'; m.textContent = ''; }

// Language switch (FR / EN links at the top of the page).
document.querySelectorAll('[data-set-lang]').forEach(a => a.addEventListener('click', e => {
  e.preventDefault();
  const l = a.getAttribute('data-set-lang');
  root.setAttribute('data-lang', l); root.setAttribute('lang', l);
  try { localStorage.setItem('cp-lang', l); } catch (_) { /* private mode */ }
  clearMsg();
}));

const cfg = window.COOLPLAYER_FIREBASE;
if (!cfg || !cfg.apiKey) { show('err', t('notConfigured')); throw new Error('not configured'); }

let appMod, A, Fn;
try {
  [appMod, A, Fn] = await Promise.all([
    import(SDK + 'firebase-app.js'), import(SDK + 'firebase-auth.js'), import(SDK + 'firebase-functions.js')]);
} catch (e) { show('err', t('loadErr')); throw e; }

const app = appMod.initializeApp(cfg);
const auth = A.getAuth(app);
const fns = Fn.getFunctions(app, REGION);
if (cfg.emulator && cfg.emulator.auth) A.connectAuthEmulator(auth, cfg.emulator.auth, { disableWarnings: true });
if (cfg.emulator && cfg.emulator.functions) Fn.connectFunctionsEmulator(fns, cfg.emulator.functions.host, cfg.emulator.functions.port);

function signedIn(user) {
  signInBtn.style.display = 'none';
  $('who').textContent = t('signedInAs').replace('{email}', user.email || user.uid);
  sure.checked = false; delBtn.disabled = true;
  confirmEl.classList.add('show');
  clearMsg();
}

async function resetToSignIn() {
  await A.signOut(auth).catch(() => {});
  confirmEl.classList.remove('show');
  signInBtn.style.display = ''; signInBtn.disabled = false;
}

sure.addEventListener('change', () => { delBtn.disabled = !sure.checked; });
cancelBtn.addEventListener('click', () => { clearMsg(); resetToSignIn(); });

delBtn.addEventListener('click', async () => {
  if (!sure.checked || !auth.currentUser) return;
  delBtn.disabled = true; cancelBtn.disabled = true; sure.disabled = true;
  show('info', t('deleting'));
  try {
    const r = await Fn.httpsCallable(fns, 'deleteAccount')();
    const data = (r && r.data) || {};
    confirmEl.classList.remove('show');
    show('ok', t(data.playSubscription ? 'donePlay' : 'done'));
    await A.signOut(auth).catch(() => {});   // the Auth user is gone; drop the local session too
  } catch (e) {
    const code = (e && e.code) || '';
    if (code === 'functions/not-found') show('err', t('notFound'));
    else if (code === 'functions/unauthenticated' || code === 'functions/failed-precondition') {
      show('err', t('recent')); await resetToSignIn();
    } else show('err', t('deleteErr') + (code ? ' (' + code + ')' : ''));
    delBtn.disabled = !sure.checked; cancelBtn.disabled = false; sure.disabled = false;
  }
});

// Coming back from a redirect sign-in (popup blocked).
try {
  const r = await A.getRedirectResult(auth);
  if (r && r.user) signedIn(r.user);
} catch (e) { show('err', t('signInFailed') + ' (' + (e.code || e.message) + ')'); }

signInBtn.disabled = false;
signInBtn.addEventListener('click', async () => {
  signInBtn.disabled = true;
  const provider = new A.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const r = await A.signInWithPopup(auth, provider);
    signedIn(r.user);
  } catch (e) {
    if (e && /popup-blocked|operation-not-supported|web-storage-unsupported/.test(e.code || '')) return A.signInWithRedirect(auth, provider);
    if (!(e && e.code === 'auth/popup-closed-by-user')) show('err', t('signInFailed') + (e && e.code ? ' (' + e.code + ')' : ''));
    signInBtn.disabled = false;
  }
});
