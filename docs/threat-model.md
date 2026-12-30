# Threat model

What an attacker could want from a Folio server, the ways in, what stands in the way, and what is still open. It's
organised by entry point, with each threat named by its STRIDE letter: **S**poofing, **T**ampering, **R**epudiation,
**I**nformation disclosure, **D**enial of service, **E**levation of privilege. Each open risk links the issue that
tracks it. [docs/data-inventory.md](data-inventory.md) lists the data itself. To report a vulnerability, see
[SECURITY.md](../SECURITY.md).

## Assets

- **Accounts**: usernames, password hashes, two-step sign-in secrets, sessions, passkeys, access tokens, e-reader keys,
  connected apps, roles. An admin account reaches every other account's metadata and can delete accounts.
- **Books**: readers' private books, articles and their pictures, kept in Postgres.
- **Readers' AI keys**: Anthropic, OpenAI, Gemini, ElevenLabs and endpoint keys, which cost the reader money if stolen.
- **Notes**: highlights, notes, journals, Ask conversations, flashcards: what a reader thinks, which they'd least want
  read by someone else.
- **Audiobooks**: the uploaded audio in `AUDIOBOOKS_DIR`, large and the reader's own.
- **The server**: its disk, memory and outbound network, which fetching and uploads could be turned against.

## Defences every entry point shares

- **Sessions.** A 32-byte random token in an `HttpOnly`, `Secure`, `SameSite=Lax` `__Host-` cookie; the database keeps
  only its SHA-256. 30 days at most, 7 days idle. `src/server/auth.ts`, `src/server/security.ts`,
  `src/server/sessions.ts`.
- **Passwords.** argon2id (64 MiB, t=3), at least 15 characters, rehashed when the parameters change; a dummy hash for
  unknown usernames, so timing doesn't tell them apart. `src/server/passwords.ts`, `src/server/sign-in.ts`.
- **Two-step sign-in.** Optional, for accounts with a password: a password sign-in, and a token made with a password, also
  need a TOTP code (RFC 6238, one 30-second step either side) or one of ten single-use recovery codes. Each code works
  once. Between the two steps no session exists: the sign-in waits 5 minutes under a random token in an `HttpOnly`
  cookie, for 5 tries. The password's attempt stays a failure until the code is right, and each wrong code is a failed
  sign-in under the limits below. Those failures outlast a password check on the account page and a reset by email, so
  six digits can't be walked. Turning it off, or making new recovery codes, takes the password and a code.
  `src/server/totp/`, `src/server/sign-in.ts`.
- **Sign-in limits.** 5 failures for a username from one network (an IPv4 address or an IPv6 /64) in 15 minutes lock it
  there for 15 minutes; 30 failures from one network in 15 minutes block it for 15 minutes; 50 failures for a username
  from anywhere in an hour lock it for an hour, except from a network the account uses: a password sign-in from it in
  the last 30 days, or a live session from it, however that signed in. So
  failing on purpose can't lock a reader out of the networks they use, and guessing from many addresses is still
  stopped. Kept in Postgres. `src/server/rate-limit.ts`, `src/server/login-attempts.ts`.
- **Client addresses.** `X-Real-IP` counts only from a proxy in `TRUSTED_PROXIES` (127.0.0.1 and ::1 by default);
  any other request is known by its socket's address, so a client reaching Folio directly can't pick the IP the limits
  and the activity log see. IPv4 written as IPv6 (`::ffff:…`) is read as IPv4, so each IPv4 reader is a network of
  their own. `clientIp` in `src/server/security.ts`.
- **Permissions.** One role table, deny by default: `can()` in `src/shared/permissions.ts`, enforced by `requires()` on
  the server; a repo test refuses `role === 'admin'`.
- **Cross-site requests.** Every write checks `Origin` (or `Sec-Fetch-Site`) against the app's origin
  (`isSameOrigin`, `src/server/security.ts`), on the cookie routes in `src/server/signed-in.ts` and the account,
  sign-up, email, passkey, single sign-on and two-step code forms. Server functions only read.
- **Headers.** CSP with a script nonce, `object-src 'none'` and `frame-ancestors 'none'`, enforced in production; HSTS,
  `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, and COOP, but for the pages of an app's
  sign-in (below). `src/server/security-headers.ts`, applied in `src/start.ts` and `scripts/serve.ts`. Private pages are
  `Cache-Control: private, no-store` (`src/server/private-pages.ts`).
- **Book content.** Imports are parsed in the browser into typed blocks; the server checks every block and renders the
  HTML itself, escaping text and allowing only known elements and attributes (`src/shared/import/blocks.ts`,
  `src/shared/import/render.ts`, MathML in `src/shared/import/math.ts`). No HTML from a book reaches the page as is.
- **Repudiation.** The activity log records sign-ins, failures, locks, key and token changes, imports, questions asked,
  admin actions and exports, with the IP, for a year (`src/server/audit.ts`, the Activity page). Admins and auditors
  read it; nobody can edit it from the app. They also see the site's totals on the System page
  (`src/server/system/overview.ts`): counts and sizes for the whole site, and no one reader's.
- **Secrets at rest.** Readers' AI keys, two-step sign-in secrets and webhook signing secrets are sealed with AES-256-GCM under the KEK, with the
  account and what the secret is for as associated data, so one can't be moved to another account
  (`src/server/key-crypto.ts`, `src/server/api-keys.ts`, `src/server/totp/store.ts`,
  `src/server/webhooks/store.ts`). The KEK comes from a systemd credential or `KEK`, with `KEK_PREVIOUS` for rotation. The systemd setup's backups are encrypted by restic; the Docker `backup` profile's dumps aren't, and are readable by root alone.

## Entry points

### The web app and its server functions

| | Threat | In place |
| --- | --- | --- |
| S | Stealing or forging a session | Random token, hashed at rest, `HttpOnly` `__Host-` cookie; reauthentication (password, or a fresh single sign-on) before sensitive changes (`src/server/current-password.ts`) |
| T | Cross-site form posts | Origin check on every write; `SameSite=Lax`; server functions are GET and read-only |
| I | Script injection reading a reader's books or notes | Server-rendered book HTML from typed blocks; CSP with a nonce; React's escaping elsewhere |
| D | Large or many requests | Bodies of signed-in endpoints capped (`src/server/json-body.ts`), the forms read before sign-in at 16 KiB (`SIGNED_OUT_FORM_BYTES`), and every body at 32 MiB by the server (`scripts/serve.ts`); per-account hourly limits on imports, Ask, X-Ray and lookups in Postgres |
| E | A member reaching admin pages or another reader's data | `requires(permission)` on admin routes; every query is scoped to the session's account (`ownedBook` in `src/server/books/book.ts`) |

Accepted: someone failing 50 times an hour for a username, from many addresses, keeps its password sign-in shut on
networks the account doesn't use (no password sign-in from them in 30 days, and no live session). The reader still gets in from a known network, with a passkey or single
sign-on, or after a password reset, which clears the failures (wrong two-step codes only when an admin resets it).

Accepted: two-step sign-in has limits of its own.

- It guards the password only. A passkey is two factors already, and single sign-on relies on its provider's. An
  e-reader key, access token or connected app made earlier keeps working without a code.
- Someone with the password and many addresses gets about 40 codes an hour before the username's ceiling, a chance of
  about 1 in 8,000 an hour. Each shows in the activity log, as does a right password with no code
  (`login.code_required`).
- A phishing page can ask for a code and use it at once, as with any TOTP. A passkey can't be phished that way.
- A signed-in session with the password can still add a passkey, make a token or connect an app without a code.
- An admin's password reset turns it off: that is the way back from a lost phone and lost codes, so an admin can get
  into an account either way. The emailed reset link leaves it on, so reading someone's email isn't enough.
- Recovery codes are 50 random bits kept as plain SHA-256. Someone with the database could search for one, and would
  still need the password.

### API tokens, and OPDS and KOReader keys

| | Threat | In place |
| --- | --- | --- |
| S | Guessing or reusing a token or key | 32 random bytes with a prefix (`folio_at_`, `folio_ek_`), stored as SHA-256 and looked up by hash; tokens end after 30 days or 7 idle, keys after 180 days idle, both when the password changes (`src/server/access-tokens/store.ts`, `src/server/opds/keys.ts`) |
| T | A read token changing data | Scope `read` or `write`, checked by the gate in `src/server/signed-in.ts`; OPDS keys only read the catalogue |
| T | A stolen write token | It can make, change and delete the account's highlights, saved articles and shelves, and revoke its tokens, for 30 days at most. It can't reach books, notes, cards, the password, two-step sign-in, API keys or webhooks. Articles saved and deleted are in the activity log with `via: api`; changes to highlights and shelves aren't, from the app or the API. The account page shows when each token was last used and revokes it |
| T | Another site's page changing data with the reader's cookie | A write with the cookie needs Folio's own `Origin` (`src/server/auth.ts`) |
| I | A token used from another site's page | A bearer request with a foreign `Origin` is refused (`src/server/auth.ts`); the cookie never works on OPDS or KOReader |
| D | Flooding the API | 600 API reads and 600 writes an hour per account, a write counted before its body is read, and bodies capped at 2 KB for a shelf, 64 KB for a highlight and 6 MB for an article; KOReader failures limited per IP and username, and per network (an IPv6 /64) so new usernames can't make rows without end, requests per key; all counted in Postgres, so they hold across restarts and processes (`src/server/pace.ts`); KOReader pushes capped at 8 KB |
| E | Making a token without the account's password | Creating a token or key asks for the password, through the sign-in limits, and `POST /api/tokens` for the two-step code too when it is on (`src/server/access-tokens/actions.ts`) |

Accepted: KOReader's protocol sends the same MD5 of the key on every request, like a password; Folio stores only a hash
of it, and the key can be revoked. OPDS doesn't limit failed attempts, as its keys are 256 bits.

### Mail-in

| | Threat | In place |
| --- | --- | --- |
| S | Posting to the webhook directly | A bearer secret, compared in constant time (`src/server/mail-in/receive.ts`) |
| I | Guessing a reader's address | 26 random letters; unknown addresses answer 404 and name no one |
| D | Filling a reader's list or the disk | 25 MiB a message, 20 MiB a file, 5 files; 25 items or 100 MiB waiting; 100 messages a day per address; swept after 30 days (`src/server/mail-in/receive.ts`, `src/server/mail-in/parse.ts`) |
| S | Mail under a sender's name from someone else | Cloudflare Email Routing rejects mail that fails the sender domain's DMARC policy, or both SPF and DKIM. Folio reads only the first `Authentication-Results` header, only from `MAIL_IN_AUTHSERV_ID` or, unset, from `mx.cloudflare.net` on mail the Cloudflare worker delivers, parsed by RFC 8601's grammar, and marks anything short of a DMARC `pass` "Sender not verified": such a newsletter waits for the reader instead of being saved, or with `MAIL_IN_REQUIRE_DMARC=true` the message is refused (`src/server/mail-in/parse.ts`, `src/server/mail-in/receive.ts`) |
| T | A newsletter carrying script | Its HTML is read in the browser with `DOMParser` and Readability into typed blocks, and saved like any article (`src/client/features/articles/readability.ts`) |

Accepted: by default, unverified mail is kept, marked, so anyone with the address can still leave items for the
reader to look at, within the limits above. A file is parsed in the reader's browser like any import.

### Fetching feeds and articles

| | Threat | In place |
| --- | --- | --- |
| E | Server-side request forgery into the server's network | Every address a name resolves to must be public: private, loopback, link-local, CGNAT, ULA, NAT64 and documentation ranges are refused, IPv4 inside IPv6 too (`src/server/outbound-address.ts`, `src/server/articles/address-guard.ts`, `src/shared/articles/ranges.ts`) |
| D | A name whose nameserver never answers holding up every lookup in the process | Public names are asked of DNS directly, as webhooks' are (`publicResolve`, `src/server/articles/actions.ts`), and an article's pictures aren't waited for past 20 s |
| T | DNS rebinding between the check and the connection | The connection goes to the address that was checked (`fixedLookup`, `src/server/outbound-address.ts`, `src/server/articles/web-fetch.ts`) |
| E | A redirect to an internal address | At most 5 redirects, each parsed, resolved and checked again (`src/server/articles/web-fetch.ts`) |
| D | Huge or slow pages | 15 s in all, 8 s to headers, 5 s stalled; 5 MiB a page or feed and 10 MiB a picture, counted after decompression; per-reader limits |
| D | A page made to hang or exhaust the HTML parser, saved through the API | One of Readability's patterns takes most of a minute over a crafted `srcset`, so the server never reads a page itself. A child process does, two at once in a process, with 384 MB of heap, killed after 10 s, and it ends itself a second later if the server is gone; the server goes on answering, and the save is `no_article`. An account's 60 pages an hour can hold both places for 5 minutes of it at most, and other saves wait 5 s for one. A draft over 16 MB isn't handed back (`src/server/articles/read-page.ts`, `read-child.ts`) |
| E | A page that takes over the parser | linkedom runs no scripts and loads nothing. The child gets no environment, so no secret, and answers once with a draft |
| T | Script in a page saved on the server | The draft goes through the checks a browser's save does, `checkBookUpload` and `checkChapterUpload`, and only the blocks they answer are rendered; nothing of the page's markup is stored (`src/server/articles/save.ts`) |
| D | Using the server to fetch from other sites | An account reads 60 pages and fetches 1,200 pictures an hour, by the app and the API together, a page sent as HTML counted too; one save fetches at most 40 pictures, two at a time, for 20 s in all; 4 pages and 8 pictures at once in a process (`src/server/articles/pacing.ts`). The page's address, every redirect and every picture go through the checks above |
| I | Readers' own AI endpoints reaching inside | https only, never Folio's host, the same address check with redirects refused, link-local and cloud metadata addresses refused even with `AI_ENDPOINT_PRIVATE_ADDRESSES=allow` (`src/server/ai-endpoint/guarded-fetch.ts`) |

Accepted: GitHub, Project Gutenberg, Wikimedia, Open Library, Google Books and LibriVox calls (`fetchCapped`,
`src/server/outbound.ts`) go only to bases the operator sets, with redirects only to that host or the cover hosts named
here, so they skip the address check. Open Library's covers are on its covers host and `archive.org`.
A Google Books answer names its cover's address, which is fetched, at first and by a redirect, only over https from
`books.google.com` or a `googleusercontent.com` host (`isCoverUrl`, `src/server/book-details/google-books-parse.ts`).
A LibriVox answer names its cover's address too, fetched the same way only from `archive.org` or a host under it
(`isArchiveUrl`, `src/server/book-details/librivox-parse.ts`), and its page, kept as a link only when it is https on
`librivox.org`. Each cover is at most 1 MB, and kept only when it is a JPEG or PNG Folio can measure, of 512 KB at most.
What these sites answer is stored as plain text, for a match until the reader confirms it. A book's title goes to them
only when the reader searches by it, or turned on looking new books up by title, which is off by default.
`ARTICLE_TEST_HOSTS` turns the check off for named hosts, and only with a localhost `APP_ORIGIN`.

### Webhooks

A reader names an address, and the server POSTs their highlights and saved articles to it, from its own network, for as
long as the webhook stays (`src/server/webhooks/`).

| | Threat | In place |
| --- | --- | --- |
| E | Server-side request forgery into the server's network | The AI endpoints' guarded fetch, at every try: https only, never a host named as Folio's, every address a name resolves to checked and the checked one connected to, redirects refused. `WEBHOOK_PRIVATE_ADDRESSES=allow`, for a self-hosted server, lets private addresses and http through, and still refuses link-local and cloud metadata addresses and Folio's own origin by its name (`src/server/webhooks/deliver.ts`, `src/server/ai-endpoint/guarded-fetch.ts`) |
| I | Reading an internal service's answer | The answer's body is dropped; the reader sees the status, or why there was none |
| I | A stolen session adding a webhook that quietly sends highlights away | Adding one, and replacing its secret, ask for the password through the sign-in limits. Every change to one is in the activity log: the host when it is added or removed, its id otherwise, and never the address, which may carry a token |
| I | Whoever had the old password leaving a webhook behind | A reset by emailed link, an admin or `pnpm db:users` pauses every webhook of the account, as it removes every passkey; the page says why, and the reader resumes the ones that are theirs |
| S | Someone else posting events to the receiver | Each is signed with a 256-bit secret of the webhook's own (HMAC-SHA256, Standard Webhooks), over its id, time and body, so a receiver can refuse a forged or replayed one. The secret is shown once and kept sealed |
| D | A receiver that is slow, huge or never answers | 10 s a try, the name's lookup and any answer that isn't one (a 101) included; 64 KiB of an answer read. One run at a time in a process, which starts nothing new after 20 s; 4 webhooks at once and one request at a time to each; an address that doesn't answer costs a run one wait, and the rest of its queue is put off a minute |
| D | A name whose nameserver never answers holding up every lookup in the process | Public names are asked of DNS directly, not through the system resolver's few shared threads (`publicResolve`, `src/server/outbound-address.ts`). With private addresses allowed the system resolver is used, as it knows the network's own names |
| D | One reader's long queue holding up the others, or growing without end | Readers take turns in each run, which reads at most 50 of a webhook's rows. A highlight changed again before its first change went out isn't queued twice, and a webhook with over 20,000 events waiting is paused |
| D | Using the server to flood someone else's address | 5 webhooks an account, so at most 5 requests for each highlight made, changed or deleted or article saved, each tried up to 8 times over two days; 10 tests an hour. Any address can be named, as with any service's webhooks, and the requests name Folio in their `User-Agent` |

Accepted:

- Changing a webhook's events, resuming or removing one asks for no password, as none sends anything to a new address.
- Status codes and timings tell a reader whether a public address answers, which they could find out from anywhere.
- The page and the account's data download show each address whole, to anyone with a session, and it is kept as typed:
  some services' addresses work like a key to post there. Whoever has the session can read the highlights themselves.
- With private addresses allowed, another name for this machine reaches Folio's own port, with no session and only to
  POST.

### Reports of AI answers

A reader can report an answer that AI wrote, which emails it to `SITE_CONTACT` (`src/server/ai-reports/`).

| | Threat | In place |
| --- | --- | --- |
| T | A report that fakes a link or a header in the email | The email is plain text, its subject is made of a fixed list of reasons, and it goes through Resend's JSON API, so nothing a reader writes can become a header |
| R | Reports nobody can trace | The activity log keeps who sent one, when, its reason and where the answer was |
| I | A report telling the operator what someone reads | It carries the answer, the comment and the model's name alone. The parser refuses any other field, such as the book or the question, and the dialog says what is sent before it is |
| D | Filling the operator's inbox, or using up the mail allowance | Signed in only, 20 an hour a reader, 4,000 characters of the answer and 1,000 of the comment |

Accepted:

- The text of an answer comes from the reader's browser, so a report can hold words no model wrote. It is read by a person
  and starts nothing by itself.

### The Android app

A small wrapper that opens the site in the reader's own browser (`android/`). It holds no session, key or book: those
stay in the browser.

| | Threat | In place |
| --- | --- | --- |
| S | Another app or site posing as Folio's app | The browser hides its address bar only for an app whose signing key the site names in `/.well-known/assetlinks.json` (`ANDROID_APPS`). A wrong or missing fingerprint only brings the address bar back |
| T | Another app starting the exported activity with an address of its own | Links reach it only for Folio's own host and the paths in the manifest. The browser shows an address bar on any other site |
| I | A file shared to Folio that the sender may not read | Android hands over a file only with the sending app's own read grant, and it is posted to the site's importer, where the reader sees it before anything is saved |
| E | The exported service being called by any app | It is `androidbrowserhelper`'s, and answers only the browser it has verified |

Accepted:

- A link to `/oauth/` never opens in the app, so an app that asks to connect finishes in the browser it began in.

### Transcribing audiobooks

A reader has their audiobook transcribed by the operator's server (`TRANSCRIPTION_URL`) or by OpenAI on their own key,
for hours in the background (`src/server/audiobooks/`).

| | Threat | In place |
| --- | --- | --- |
| E | The transcription server's address reaching into the server's network | Only the operator sets it, and a reader only chooses to use it. The guarded fetch still refuses redirects, link-local and cloud metadata addresses, and Folio's own host (`src/server/audiobooks/transcribe.ts`) |
| I | Audio or words going to the wrong place | Nothing is sent until the reader starts it. Their OpenAI key goes only to OpenAI, and the operator's server is sent no key. Every read of a transcript is scoped to its owner's book. Failures are logged by their status alone, never the answer, which may hold the book's words |
| T | An answer made to harm | Read as data: its words are kept as text without what Postgres refuses, its times are held within the piece, and the operator's server is read to 16 MiB at most. A mark's text is the ebook's own, never the transcript's (`readWords`, `src/server/audiobooks/align-place.ts`) |
| D | An audio file made to exhaust the parser | Files pass the import's checks first. An MP3 is read 1 MB at a time. An MP4 whose index, or any box that would be read whole, is over 100 MB is refused before Mediabunny opens it, and each packet's size is checked before the packet is read. Nothing is decoded, and a piece past 25 MB or 100,000 packets is given up on (`src/server/audiobooks/pieces.ts`, `mp3-frames.ts`) |
| D | Filling the server, or the operator's, with work | 20 starts and resumes a day and 60 hours an audiobook; one piece at a time with the operator's server, across processes, with readers taking turns piece by piece; four at once for OpenAI |
| D | Matching a long book holding up every other request | It stops often to let others in, after some tens of milliseconds at most for the longest book, and matches no stretch over 4 million cells (`src/shared/audiobooks/align.ts`) |
| E | A stolen session spending the reader's OpenAI credit | The same as Ask: the day's limit, and a start in the activity log with its pieces. The page says OpenAI bills by the minute |

Accepted: the operator's server hears the audio of whoever uses it, and may keep it. The privacy page says who gets it.

### The run-code sandbox

| | Threat | In place |
| --- | --- | --- |
| I | A book's code reading the reader's cookies, storage or pages | It runs in `/run-frame` with `sandbox="allow-scripts"`, an opaque origin with no cookies or storage (`src/client/features/run-code/sandbox/frame-source.ts`) |
| I | The code calling out | The frame's own CSP: `default-src 'none'`, `connect-src` only to the engines' path |
| T | Another page talking to the frame, or the frame to the page | The frame takes its port only from its parent, and the page messages only from its own frame (`use-runner.ts`) |
| I | A frame that navigated away receiving the next example's code | A book's code runs in the frame's worker, which can't navigate the frame. Even so, runs go through a `MessagePort` handed to the frame at its first load, which only that document holds, never posted to the frame's window; any later load closes the port, stops the run going and drops the frame, so the next run starts in a new one (`use-run-session.ts`, `frame-source.ts`) |
| T, D | A picture the code posts that isn't one, or that is too large to hold or draw | A book's code can post any bytes as a figure. The page takes only a PNG of at most 8 MB and 4,000 pixels each way, reading the size from the bytes and not from the message (`sandbox/figure.ts`), and at most 20 figures and 32 MB in a run (`sandbox/output.ts`). It shows one as an image from a `blob:` address, never as markup, with the code's own labels only as its alt text |

Accepted: a page that took the frame's place can post to the reader's page before its load is seen. The page takes
only well-formed messages from the frame's window, and every one but `ready` must carry the run's random id, which only
the port carried, so the most it can do is leave a run waiting until its time is up.

### The MCP endpoint

| | Threat | In place |
| --- | --- | --- |
| S | Using it with a browser's session, or from another site's page | Bearer tokens only: the cookie is refused, and no CORS header is sent. An `Origin` other than Folio's, claude.ai's and claude.com's is refused, which stops DNS rebinding too, as such a page sends its own (`src/server/mcp/handler.ts`) |
| E | An agent changing data it was only let read | The write tools are registered only for a `write` token or connection (`src/server/mcp/tools.ts`), so a read one can't call them |
| T | Text in a book or article steering an agent that can write | No tool deletes. The most it can do is add or edit: highlights, articles and shelves, each bounded by the account's limits and 600 writes an hour, in the same functions the API uses (`src/server/mcp/write-tools.ts`). Changing a highlight can replace or clear its note and tags, and Folio keeps no older ones; the page that connects an app says so. Taking a book off a shelf leaves it in the library |
| I | That text having the agent save an article whose address carries the reader's data to its own site | `save_article` goes through the address guard, so only to the public web, and its description tells the agent never to put the reader's data in an address. At most 60 pages an hour are fetched, of addresses up to 2,000 characters. A save that fails is in the activity log too, with its site (`article.save_failed`). Nothing can tell such an address from an ordinary one, so see Accepted |
| D | Running up the reader's AI bill | `ask_book` counts toward the reader's 60 questions an hour, kept in Postgres, and is logged as a question with the token or app that asked |
| D | Large requests, or a search over a huge library | Bodies capped at 64 KB, batches refused, each call counted as an API read. The text search is stopped after 2 s, and one call's searches use one connection at a time (`src/server/mcp/search.ts`) |

Accepted: a book's text reaches the model, so it can try to steer it (prompt injection). An agent that may read can be
led to mislead the reader, and one that may write to add or edit, or to send some of what it has read to a site in an
article's address. Read only is the choice the page offers first, every article it asked for is in the activity log with
`via: mcp`, saved or not, and the README says what allowing writing risks. Any read token or connection can spend the reader's key, up
to the hourly limit; the reader chooses what to give it.

### Connecting an app (OAuth)

Folio is the authorization server for its own MCP endpoint and nothing else (`src/server/oauth/`). An app sends the
reader to `/oauth/authorize`, and exchanges the code it gets back at `/oauth/token`.

| | Threat | In place |
| --- | --- | --- |
| S | A lookalike app asking to be let in | An app is known by the https address of its document: the page leads with its host and shows the address whole. The document has to be served as JSON, so a file on a site that serves files as text can't speak for the site. The name is shown apart, as what the app calls itself, with unseen and text-turning characters removed. The page names the account and the host the reader goes back to, and warns when that isn't the app's own host, or is their own computer, where any program can listen (`src/server/oauth/client-document.ts`, `ConsentPage.tsx`) |
| S | The reader being sent on to an address the app doesn't own | Only to one its document lists, exactly, but for the port on `localhost` and `127.0.0.1`. An untrusted app or address shows an error. Anyone can host a document, so an address it lists isn't one Folio vouches for: any other fault shows a page with a link back, and only Allow and Cancel, which the reader presses, redirect (`src/server/oauth/authorize.ts`) |
| S | A stolen code | It lasts 2 minutes, works once, and only with the PKCE verifier (S256 required) its app kept. Used twice, it ends the connection and its tokens |
| S | A stolen access or refresh token | 32 random bytes, stored as SHA-256. An access token lasts an hour and works only at `/api/mcp`. A refresh token is replaced each time it is used; one used more than a minute after that ends the connection, whoever sends it. Both end at once with a disconnection, a password change or reset, signing out everywhere or disabling the account (`src/server/oauth/store.ts`) |
| E | A stolen session letting an app in, which outlasts it | Allow takes the password, through the sign-in limits, or a fresh confirmation at the single sign-on provider, which is used up. A connection isn't made when the session has ended or the password changed while Allow was being checked. Each connection made or ended is in the activity log, with its app's host |
| T | Another site allowing an app with the reader's cookie, or framing the page | The form checks `Origin`; `X-Frame-Options: DENY` and `frame-ancestors 'none'` |
| T | An app's `state`, or who answered, changed on the way | The query is kept as it came, through signing in and the form. The answer names Folio (`iss`, RFC 9207), so an app that uses several servers can't mix them up |
| E | The document's address reaching into the server's network | The guarded fetch, with private addresses refused whatever the server allows elsewhere, names asked of public DNS, no redirects, 5 KB and 5 s. Only a signed-in reader's request fetches one, 30 in 15 minutes (`src/server/oauth/client-document.ts`) |
| D | Filling the tables | Rows are made only for a reader who gave their password or a fresh confirmation; nothing registers an app. 20 connections each, and those whose app hasn't come for its code are bounded by the 30 requests in 15 minutes; 60 refreshes an hour for a connection (`src/server/pace.ts`). The hourly sweep deletes expired tokens and the connections left with none |

Accepted:

- Any app with a valid document may ask. The reader decides, by its host.
- The pages of the sign-in (`/oauth/authorize`, `/login`, `/login-code`, `/oidc/start`, `/oidc/callback`) are sent with
  `Cross-Origin-Opener-Policy: unsafe-none`, as Claude opens them in a popup and would otherwise see it as closed. A page
  that opens one can send it elsewhere, but not read or frame it. It can also tell whether the visitor is signed in to
  Folio: `/login` sends a signed-in reader on to a page that does cut the popup off.
- A refresh token works for a minute after its first use, so a lost answer doesn't disconnect the reader. Someone who
  stole one and uses it in that minute gets tokens of their own, which go on working beside the app's until the
  connection ends. Either would look like an app that refreshed twice.
- Someone holding an old refresh token can end the connection by using it. That costs the reader a new sign-in.
- Failed token requests aren't limited: each would have to guess 256 bits, and Claude's readers share its addresses.

### Single sign-on (OIDC)

| | Threat | In place |
| --- | --- | --- |
| S | Forged or replayed callbacks | Authorization code with PKCE (S256), state and nonce; the state is single-use, lasts 10 minutes and is tied to a `__Host-oidc` cookie; `openid-client` checks issuer, audience, expiry, nonce and signature (`src/server/oidc/flow.ts`, `src/server/oidc/store.ts`) |
| E | Linking someone else's identity to an account | Linking from the account page asks for the password; confirmations need a sign-in in the last 5 minutes with the same identity |
| E | Taking an admin's or auditor's account with a provider identity that claims their email | `OIDC_LINK_BY_EMAIL` links only members, and a link it made stops working once its account is made an admin or auditor (`user_identities.via`); such accounts link from the account page, with their password, and a refused link is recorded as `identity.link_refused` (`src/server/oidc/flow.ts`, `isPrivileged` in `src/shared/permissions.ts`) |
| E | Gaining admin through groups | Only `OIDC_ADMIN_GROUPS`, matched exactly, make an admin, and the last admin is never demoted (`src/server/oidc/groups.ts`) |
| D | Starting many sign-ins | 30 starts per 15 minutes per IP |

Accepted: with `OIDC_LINK_BY_EMAIL=true`, a member's account links to any provider identity whose verified email
matches it, so the provider's checks on addresses are trusted for members.

## Accepted, across the app

- **The CSP allows `https:` images, `'unsafe-inline'` styles, and with single sign-on, or on the page that connects an
  app, `https:` form targets.** Saved articles show pictures from their own sites, and the provider's sign-in page and
  the apps are wherever they are.
  Scripts still need the nonce.
- **The KEK can be an environment variable.** `.env.example` describes the systemd credential, which keeps it out of the
  environment; `KEK` is for Docker and development.
- **One server.** Folio runs on one machine, as one process or two ([README "Running two
  processes"](../README.md#running-two-processes)), so its availability is that machine's. Recovery is from backups,
  with the targets in [README "Availability and recovery"](../README.md#availability-and-recovery).
- **An article's text can steer the model that summarises it.** With article summaries on, the model reads text its
  reader didn't write, so a page can influence its summary and the shelves suggested. With filing on too
  (`src/server/articles/filing.ts`), the most it can then do by itself is put that one article on shelves the reader
  already has. It makes no shelf and touches no other book, and the article's card says where it went and takes it off.
- **A book's text, or a passage, can steer the model that organises the library.** On the Organise page the model reads
  extracts of several books, articles or highlights at once (`src/server/organise/`), so one of them can influence what
  is suggested for the others in its request. The most it can do is suggest names: at most three for an item, each
  cleaned as a typed shelf name or tag is, which do nothing until the reader accepts them. A stolen session can start
  runs on the reader's own key: at most 60 requests an hour, and it sees only what the session shows it already.
