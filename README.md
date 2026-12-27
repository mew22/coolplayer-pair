# CoolPlayer – phone pairing page

Static page used by [CoolPlayer](https://github.com/mew22/CoolPlayer) so you can type your IPTV
server, username and password on your phone instead of with the TV remote.

Live at **https://mew22.github.io/coolplayer-pair/**. It only works when opened from the QR code
shown on the TV.

Two pages:

- `index.html`: type the IPTV server, username and password (*Add playlist* on the TV).
- `account.html`: sign in with Google for multi-TV sync (*Settings* on the TV). Without an active plan it
  offers the multi-TV plan (2 €/month or 10 €/year, 7-day free trial on the first subscription) through Stripe Checkout (Cloud Function `createCheckoutSession`), waits
  for the webhook to activate it, then sends the session to the TV. `?manage=1` opens the Stripe customer
  portal (`createPortalSession`). Right after sign-in it calls `claimAccess`, so whitelisted accounts (admin,
  testers, offers) go straight to the TV without seeing the offer.
  It uses the Firebase JS SDK with the project in `firebase-config.js` (null = not set up). The TV receives
  the Firebase refresh token, encrypted; the phone signs out right after.

## How it works

1. The TV creates a random **topic** and a random **256-bit key**, then shows a QR code:
   `https://mew22.github.io/coolplayer-pair/#v=1&t=<topic>&k=<key>&r=cp` (`account.html` for the account)
2. Everything after `#` stays in the phone's browser: neither GitHub Pages nor our service ever sees the key.
   The page removes it from the address bar as soon as it has read it.
3. The phone encrypts `{server, username, password, ts}` with **AES-256-GCM** (WebCrypto, the topic as
   associated data) and sends the ciphertext to the Cloud Function `pairSend` (`POST
   https://europe-west1-coolplayer-4aad3.cloudfunctions.net/pairSend`,
   `{"data":{"topic","message","from":"phone","relay":"cp"}}`), which stores it in Cloud Firestore. If the
   function is busy, the page sends the same message again after 5, 10 and 15 s, after checking that the TV has
   not already said yes. A send with no answer after 20 s is a network error.
4. The TV reads the message, decrypts, checks it is recent (< 10 min), logs in, and replies with an encrypted
   `ack` through `pairSend`. The page reads it every 3 s, for 60 s (playlist) or 90 s (account), with a plain
   `GET` on `.../documents/pairings/<topic>/messages/tv` (`fields.message.stringValue`, 404 = nothing yet).

Each write deletes the other side's document, and a document expires after 20 minutes. `pairSend` and Firestore
only ever see unreadable data.

### Older app versions

Their QR code has no `r`. The page sends once, without `from` and `relay`: `pairSend` publishes to
`https://ntfy.sh/<topic>` and the page reads the reply there, after 5 s then about every 10 s. ntfy.sh refuses
messages published from web pages and may refuse the function too: the page then asks to update the app. Any
other value of `r` is a bad link.

## Message format

All messages are `base64url(iv[12] || AES-GCM ciphertext+tag)`, with `additionalData = topic`.

| Type | Sent by | Plaintext JSON |
|---|---|---|
| `creds` | phone | `{"v":1,"type":"creds","server":"http://host:port","username":"…","password":"…","ts":<ms>}` |
| `account` | phone | `{"v":1,"type":"account","refreshToken":"…","uid":"…","email":"…","ts":<ms>}` |
| `ack` | TV | `{"v":1,"type":"ack","ok":<true or false>,"ts":<ms>}` (`false`: the TV could not log in, it keeps listening) |

## Hosting

No build step: GitHub Pages serves `index.html` from the root of the `main` branch.

## Tests

`node --test test/pair.test.js` (Node 22 or newer, no dependencies): both pages against a fake function, mailbox
and relay, with a virtual clock.
