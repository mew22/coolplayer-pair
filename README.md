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
   `https://mew22.github.io/coolplayer-pair/#v=1&t=<topic>&k=<key>`
2. Everything after `#` stays in the phone's browser: neither GitHub Pages nor the relay ever sees the key.
   The page removes it from the address bar as soon as it has read it.
3. The phone encrypts `{server, username, password, ts}` with **AES-256-GCM** (WebCrypto, the topic as
   associated data) and sends the ciphertext to the Cloud Function `pairSend` (`POST
   https://europe-west1-coolplayer-4aad3.cloudfunctions.net/pairSend`, `{"data":{"topic","message"}}`), which
   publishes it to `https://ntfy.sh/<topic>`. ntfy.sh refuses messages published from web pages, so the page
   never posts to it itself. If the relay is busy, the page sends the same message again after 5, 10 and 15 s.
4. The TV polls the topic, decrypts, checks the message is recent (< 10 min), logs in, and replies
   with an encrypted `ack`. The page reads the topic on ntfy.sh, after 5 s then about every 10 s, and shows
   "Done" when it receives it.

`pairSend` and the relay ([ntfy.sh](https://ntfy.sh)) only ever see unreadable data; the relay keeps it for up
to 12 hours.

## Message format

All messages are `base64url(iv[12] || AES-GCM ciphertext+tag)`, with `additionalData = topic`.

| Type | Sent by | Plaintext JSON |
|---|---|---|
| `creds` | phone | `{"v":1,"type":"creds","server":"http://host:port","username":"…","password":"…","ts":<ms>}` |
| `account` | phone | `{"v":1,"type":"account","refreshToken":"…","uid":"…","email":"…","ts":<ms>}` |
| `ack` | TV | `{"v":1,"type":"ack","ok":<true or false>,"ts":<ms>}` (`false`: the TV could not log in, it keeps listening) |

## Hosting

No build step: GitHub Pages serves `index.html` from the root of the `main` branch.
