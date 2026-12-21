# Data inventory

What Folio keeps, where, for how long, and whether deleting an account and the account's data download cover it. The
[privacy page](../src/routes/privacy.tsx) promises readers what this page lists; when one changes, change the other.

[tests/repo/data-inventory.test.ts](../tests/repo/data-inventory.test.ts) fails when a table created in
`db/migrations/`, and not dropped by a later one, has no row here, or a row names a table that doesn't exist. An
integration test in
[tests/integration/server/admin/admin.integration.test.ts](../tests/integration/server/admin/admin.integration.test.ts)
deletes an account with a row in every table that has a `user_id` column, and checks that none of them keeps one.

How to read the columns:

- **Personal**: whether a row says something about a person: who they are, what they read or wrote, or where they
  connect from.
- **Kept**: how long a row lasts, and what removes it. "Until removed" means until the reader deletes it, or the thing
  it belongs to, or the account. The hourly Clean-up task (`sweeps` in
  [src/server/tasks/tasks.ts](../src/server/tasks/tasks.ts)) runs the sweeps named here.
- **Deleting the account**: what `deleteAccount` in [src/server/admin/store.ts](../src/server/admin/store.ts) does to
  the account's rows. It deletes the `users` row, and foreign keys cascade to the rest unless a row says otherwise. It
  is the same function for the account page, the Users page and `pnpm db:users`.
- **In the download**: whether the account's data download (`/account/export`, built by
  [src/server/account-data/](../src/server/account-data/)) includes it. `USER_TABLES` in
  [export.ts](../src/server/account-data/export.ts) maps each table to its key in the download.

## The database

### Accounts and signing in

| Table | What it holds | Personal | Kept | Deleting the account | In the download |
| --- | --- | --- | --- | --- | --- |
| `users` | Username, password hash, role, email and when it was confirmed or bounced, AI and voice models chosen, language for Folio’s pages, time zone, settings such as the notes page colour and whether to save looked-up words, summarise new articles or file them on shelves, and whether to look new books up by title | Yes | Until the account is deleted | Removed | Yes (`account`), without the password hash |
| `sessions` | A hash of each session's token, its device (user agent), IP address, when it started and was last seen | Yes | Until it ends: 30 days at most, 7 days idle; the sweep removes ended ones | Removed | Yes, without the token hash |
| `login_attempts` | Each sign-in attempt's username, IP address, outcome, whether it was a wrong two-step code, and time, for the sign-in limits; a success also marks its network as known to the account, past the per-username ceiling, as does a session's IP | Yes | 30 days (sweep) | Removed, by username | No |
| `pace_events` | One row per request a frequent-request limit counts (API and OPDS reads, API writes, quote cards, KOReader requests, Gutenberg searches and downloads, article and picture fetches, note saves, repository views, webhook tests, reports of AI answers, requests to connect an app, refreshes of a connected app's tokens), by reader id, e-reader key id or connection id; for a failed KOReader sign-in, the IP address and username, and the network alone | Yes | Its limit's window, an hour at most, then the hourly sweep: under two hours | Left to the sweep: gone within two hours | No: lasts an hour |
| `passkeys` | Each passkey's public key, credential id, name, sign count, transports, whether it's synced, when added and last used | Yes | Until removed, or a password reset removes all | Removed | Yes, without the key |
| `passkey_challenges` | A hash of a one-time passkey challenge, its kind, the account when known, the IP address | Yes (IP) | 1 hour, then the hourly sweep: under 2 hours | Removed | No: lasts minutes |
| `totp_credentials` | Two-step sign-in: the authenticator app's secret, encrypted with the KEK, when it was set up and turned on, and the last code's time step | Yes | Until turned off, or an admin resets the password; a setup not finished goes after an hour (sweep) | Removed | Yes (`twoStep`): on or off and since when, never the secret |
| `totp_recovery_codes` | A hash of each recovery code, and when it was used | Yes | Until replaced, or two-step sign-in is turned off | Removed | Yes (`twoStep`): how many are left, never the hashes |
| `oidc_states` | A hash of a single sign-on attempt's state, its PKCE verifier and nonce, where to go after, the account when linking, the IP address | Yes (IP) | 1 hour, then the hourly sweep: under 2 hours | Removed | No: lasts minutes |
| `user_identities` | A linked single sign-on account: the provider's address, the id it gives the account, the email it shared, how it was linked, when linked and last used | Yes | Until unlinked | Removed | Yes (`identities`) |
| `email_tokens` | A hash of an emailed link (confirm an address, reset a password), its purpose, the address it went to, when it was used or bounced | Yes | 7 days from creation (sweep) | Removed | No: lasts days |
| `signup_tokens` | A hash of a sign-up link or invite, the address it was sent to, an admin's note, who made it and who used it | Yes | An emailed sign-up link 7 days from creation; an invite 30 days after it expires, is used or is revoked (sweep) | Invites the account made are removed, and the emailed sign-up link it used. An invite it used stays, without the account, for the admin's list, until the sweep | No |
| `access_tokens` | A hash of each access token, its name, scope, the device and IP address that made it, when last used | Yes | Until it ends: 30 days at most, 7 days unused (sweep), or revoked | Removed | Yes, without the hash |
| `opds_keys` | A hash of each e-reader key, its name, when made and last used, a hash for KOReader's sync login | Yes | Until revoked, or 180 days unused (sweep) | Removed | Yes, name and dates only |
| `connected_apps` | Each app the reader let in by signing in, such as Claude: the address that names it, its name, what it may do, when it was allowed, connected and last used | Yes | Until disconnected, or 30 days unused (sweep); one whose app never came, within the hour | Removed | Yes (`connectedApps`) |
| `oauth_tokens` | A hash of each connected app's code, access tokens and refresh tokens, when each runs out and was used; for a code, its PKCE challenge and the address it was sent to | Yes | Until it runs out: a code 2 minutes, an access token an hour, a refresh token 30 days, then the hourly sweep | Removed | No: hashes alone |
| `api_keys` | Each AI or voice provider key, encrypted with the KEK, its last four characters, when added, used and checked | Yes | Until removed | Removed | Yes: provider, last four and dates, never the key |
| `ai_endpoints` | The reader's own AI endpoint: its address, model, context size, speech model and voices | Yes | Until removed | Removed | Yes (`aiEndpoint`) |
| `audit_events` | The activity log: an event (sign-in, password change, import, question asked…), the account, the IP address, and counts and outcomes in `detail`, never text a reader wrote; for a webhook added or removed, its host; for a connected app, its name and host; for an article an agent couldn't save, its site; for a report of an AI answer, its reason and where the answer was shown, never the answer or the comment, which are emailed to `SITE_CONTACT` and not stored. A book removed after a legal notice records its title and owner's username | Yes | 365 days (sweep) | Kept until 365 days old, with the account and the username taken off its events; deleting adds a `user.deleted` event that names the username. Legal-notice removals keep the owner's username, as the privacy page says | Yes (`activity`) |

### Books and reading

| Table | What it holds | Personal | Kept | Deleting the account | In the download |
| --- | --- | --- | --- | --- | --- |
| `user_books` | Each private book, article and audiobook: title, author, details, series, an article's address, sizes, when imported and archived; for an article the reader had summarised, the summary their AI model wrote, the model and the shelves it suggested | Yes | Until removed | Removed | Yes (`privateBooks`), details only. The books themselves download as EPUB from each book's page, or several at once from the library |
| `user_book_chapters` | A private book's text, page by page, with each chapter's title and word counts | Yes | With its book | Removed with the books | Chapter titles only |
| `user_book_pages` | A private book's text as plain text, page by page, with its search index | Yes | With its book | Removed with the books | No: made from the book's text |
| `user_book_covers` | A private book's cover image | Yes | With its book | Removed with the books | Its size and source only |
| `book_detail_offers` | A match found by a new book's title and author, for the reader to confirm: the site it is from, its address, title, author, description, year, series and cover | Yes | With its book; its description and cover go once the reader answers, and stay until then | Removed with the books | No: the sites' public data, and not yet the reader's |
| `user_book_images` | A private book's pictures | Yes | With its book | Removed with the books | How many only |
| `user_book_audio_files` | An audiobook's files: their type, size, length and upload progress. The audio is on disk, below | Yes | With its book | Removed with the books | How many and how big, with the audiobook |
| `user_book_audio_chapters` | An audiobook's chapters: title, file, start and length | Yes | With its book | Removed with the books | Yes, with the audiobook |
| `user_book_overlay_clips` | Read-along timing, from a narrated EPUB or found with an audiobook's transcript: each sentence's text, its time in the audio and its place in the ebook | Yes | With its book; those found with a transcript, until it, the ebook or the pair is deleted | Removed with the books | No: rebuilt by matching the book again |
| `audio_transcripts` | An audiobook's transcript: what makes it, its model and language, how far it got, and how much of the paired ebook was found in it | Yes | Until the reader deletes it, or with its book | Removed with the books | No, as the audio isn't either |
| `audio_transcript_pieces` | What was said in each stretch of the audio, word by word with its times | Yes | With its transcript | Removed with the books | No, as the audio isn't either |
| `removed_books` | Catalogue books the reader removed from their library | Yes | Until added back | Removed | Yes |
| `book_ratings` | The stars given to a book, in half stars | Yes | Until changed or the book is removed | Removed | Yes |
| `book_notes` | A note on a whole book | Yes | Until removed | Removed | Yes |
| `journal_entries` | A book's dated journal entries, and a saved Ask answer's question | Yes | Until removed | Removed | Yes (`journal`) |
| `book_status` | Each book's reading status, and the page a reader stopped at | Yes | Until changed | Removed | Yes (`readingStatus`) |
| `book_reads` | Each time a book was finished | Yes | Until removed | Removed | Yes (`finishedBooks`) |
| `finished_books` | Finished books, from before `book_reads`; no longer written | Yes | Until a migration drops it | Removed | No: superseded by `book_reads` |
| `reading_places` | The last page read in each book, with the device | Yes | Replaced as the reader reads | Removed | Yes |
| `listening_places` | The last place listened to in each book, with the device | Yes | Replaced as the reader listens | Removed | Yes |
| `listen_queue` | The books and articles queued to listen to, in order | Yes | Until cleared | Removed | Yes |
| `reader_settings` | Theme (with a custom theme's two colours), font and layout, with the device that set them | Yes | Replaced when changed | Removed | Yes |
| `reading_time` | Seconds spent reading or listening in each stretch: day, book, start, words read | Yes | Until the account is deleted; a deleted book's rows stay, without the book | Removed | Yes |
| `reading_goals` | Daily reading goal in minutes, from a day | Yes | Until changed | Removed | Yes |
| `reading_year_goals` | Yearly goal in books or hours | Yes | Until changed | Removed | Yes |
| `bookmarks` | Bookmarks: the page and a short passage around it | Yes | Until removed | Removed | Yes |
| `audio_bookmarks` | Bookmarks in an audiobook or narrated book, with an optional note | Yes | Until removed | Removed | Yes |
| `koreader_files` | For each imported EPUB or PDF, a fingerprint of the file (KOReader's partial MD5) and of its name, and the last place KOReader synced, with its device id | Yes | Until unlinked or the book is removed | Removed | Yes |
| `shelves` | Shelves: name, and a smart shelf's rules | Yes | Until removed | Removed | Yes |
| `shelf_books` | Which books are on which shelf, and whether the reader's AI model put them there | Yes | Until removed | Removed | Yes, with the shelves |
| `organise_items` | The books, articles and highlights the reader asked their AI model to sort on the Organise page, with the shelves or tags it suggested, or that it had none | Yes | Until the reader clears them, or with the book or highlight; 30 days at most (sweep) | Removed | Yes (`organiseSuggestions`) |
| `organise_runs` | How far the last such run got: how many items, the model and endpoint address that answer, and why it waits | Yes | Until the reader clears it, or its items are gone, then the hourly sweep: 30 days at most after the last run | Removed | No: the progress of one run, with the model and address that `account` and `aiEndpoint` hold already |

### Highlights, notes and study

| Table | What it holds | Personal | Kept | Deleting the account | In the download |
| --- | --- | --- | --- | --- | --- |
| `highlights` | Highlights: the passage, a little text either side, colour, style, note and tags | Yes | Until removed | Removed | Yes |
| `highlight_reviews` | The daily review's schedule for each highlight it has shown: when shown, when due, whether retired | Yes | Until the highlight is removed | Removed | Yes, with the highlights |
| `daily_review_picks` | Which highlights today's daily review picked, and which are done | Yes | Replaced each day | Removed | No: today's picks only |
| `repo_highlights` | Highlights in a GitHub repository's files: path, commit, passage, colour, note | Yes | Until removed, or the repository is | Removed | Yes |
| `github_repos` | GitHub repositories added: owner, name, branch or tag, commit shown, dates | Yes | Until removed | Removed | Yes |
| `flashcards` | Flashcards: front, back, the page they came from, their schedule | Yes | Until removed | Removed | Yes |
| `flashcard_reviews` | Each flashcard review: when, and the grade | Yes | Until the card is removed | Removed | Yes |
| `vocabulary_words` | Words looked up: the word, its sentence and page, the definition, how often | Yes | Until removed, unless saving words is off | Removed | Yes (`vocabulary`) |
| `xray_chapters` | A book's X-Ray, by chapter: people, places and terms, the model, a hash of the chapter's text, token counts | Yes | Until removed, or the book is | Removed | Yes |
| `ask_threads` | Saved Ask conversations about books and audiobooks: each question and answer, with the pages or the times in an audiobook they cite, when keeping them is on | Yes | Until removed, or keeping is turned off | Removed | Yes |
| `ask_prompts` | Saved Ask prompts: name and text | Yes | Until removed | Removed | Yes |
| `quiz_results` | Quiz results: each question, the answer picked or written, how it was marked and what the model said of it, the chapter | Yes | Until removed, or the book is | Removed | Yes |
| `study_guides` | The study guide Ask wrote for a book from the quiz questions still missed: its text, the pages it cites, and the page it goes up to | Yes | Until removed, written again, or the book or its quiz results are | Removed | Yes |
| `notes` | Notes: title, and when made and changed | Yes | Until removed | Removed | Yes |
| `note_pages` | A note's pages: the pen strokes, never an image | Yes | Until removed, or the note is | Removed with the notes | Yes, with the notes |
| `note_page_texts` | The text of a note page, read by an AI model or typed by the reader; the model and when it read the page; what the reader last typed for it, and when; and a hash of the page | Yes | Until replaced, or it or the page is removed | Removed with the notes | Yes, with the notes |
| `note_links` | Where a note is attached in a book: the page and a short passage, or a highlight, and how tall it shows in the page's text, if it does | Yes | Until removed | Removed | Yes, with the notes |

### Mail, feeds, voices and outside services

| Table | What it holds | Personal | Kept | Deleting the account | In the download |
| --- | --- | --- | --- | --- | --- |
| `mail_addresses` | The account's Folio email address (its token) | Yes | Until turned off or replaced | Removed | Yes (`mailAddress`) |
| `mail_items` | Mail waiting to be saved: a newsletter's HTML, or an attached book file and its name, with subject and sender, and whether the sender passed DMARC | Yes | Until saved or discarded, at most 30 days (sweep) | Removed | What waits, without the HTML or file (`mailWaiting`) |
| `feeds` | Feeds followed: address, title, when checked, problems | Yes | Until unfollowed | Removed | Yes |
| `feed_items` | Posts found in a feed: title, link, author, summary, dates, saved or dismissed | Yes | Until unfollowed; the 200 newest of each feed | Removed | Yes, with the feeds |
| `handoffs` | What one request hands to the reader's next: an article fetched for its preview, waiting to be saved (its address and the pictures it may load), an Open Library search's ISBN, years, series and publishers, waiting for Apply, and a sign-in whose password was right, waiting for its two-step code (its attempt, the page to go to, the tries left and when the password was set) | Yes | 30 minutes (an article), an hour (a search) or 5 minutes (a sign-in, gone once used), the reader's newest only; swept within two hours | Removed | No: lasts an hour |
| `speech_usage` | Characters an online voice spoke each minute, never the text | Yes | 31 days (sweep) | Removed | Yes |
| `speech_replacements` | The pronunciation list: words the reader wants read aloud differently, and what to say for each | Yes | Until removed | Removed | Yes (`speechReplacements`) |
| `webhooks` | The addresses the reader has Folio send events to (a highlight created, changed or deleted, an article saved), which events, the signing secret, encrypted with the KEK, why one is paused, when one last took an event | Yes | Until removed | Removed | Yes (`webhooks`), never the secret |
| `webhook_deliveries` | The queue of events to send, and each one's outcome: the event, the id of the highlight or article and its book, when, how many tries, the last status. Never the text sent | Yes | 7 days after it was sent or given up (sweep); one waiting on a paused webhook, until that is resumed or removed | Removed with the webhooks | No: ids and statuses, kept for days |
| `readwise_sync` | How many highlights went to Readwise and when, and the sync's state | Yes | Until the Readwise token is removed | Removed | Yes |

### The server's own

| Table | What it holds | Personal | Kept | Deleting the account | In the download |
| --- | --- | --- | --- | --- | --- |
| `task_runs` | Each scheduled task's last start, success and failure, with the last error, redacted | No | One row per task, replaced at each run | Not linked to accounts | No |
| `request_hours` | How many requests the app answered each hour, how many failed and how many were slow: counts only, no path, account or address | No | 31 days, then the hourly sweep deletes them | Not linked to accounts | No |
| `outbound_turns` | When the next request to Open Library, Google Books, LibriVox or Project Gutenberg may start, one row a site, so every process keeps to their rate together | No | One row per site, replaced at each request | Not linked to accounts | No |
| `schema_migrations` | Which migrations ran, with their checksums. Made by `scripts/db/migrate.ts`, not by a migration | No | For good | Not linked to accounts | No |

## Outside the database

| Where | What it holds | Personal | Kept | Deleting the account | In the download |
| --- | --- | --- | --- | --- | --- |
| `AUDIOBOOKS_DIR` on disk | The audio of audiobooks and narrated EPUBs, by account and book | Yes | Until the audiobook or account is removed | Removed at once, after the database rows (`forgetUserAudio`) | No: the reader's own files |
| `VOICES_DIR` on disk | The Folio voice's model files, the same for everyone | No | Until replaced by `pnpm voices:fetch` | Not linked to accounts | No |
| `CONTENT_DIR` and the built app | The built-in catalogue's books, their pictures, Python's packages | No | Shipped with the app | Not linked to accounts | No |
| `MAIL_CAPTURE_DIR` (`.mail`) | Mail written to disk instead of sent, with `MAIL_TRANSPORT=capture`, for development | Yes | Until deleted by hand | Not removed | No |
| Folio's log (journald, or `docker logs`) | One JSON line a request: the path without its query, status, time, request id and account number; errors with keys and tokens redacted; never request bodies or a reader's text | Yes | 14 days on agenticlibrary.app, set by journald's `MaxRetentionSec` on the server. Docker's log drivers rotate by size, not age: set `max-size` and `max-file`, or send the logs to journald | Not removed: ages out | No |
| The reverse proxy's access log | IP address and the path asked for | Yes | 14 days on agenticlibrary.app, set on the server | Not removed: ages out | No |
| The error tracker (`ERROR_REPORTING_DSN`, optional) | An error, where in the code it happened, the request id and the page; never what was sent with the request | Yes | As the tracker its operator runs keeps them | Not removed: ages out | No |
| Backups (restic, [scripts/backup/](../scripts/backup/)) | The database, `AUDIOBOOKS_DIR` and the KEK, encrypted | Yes | 7 daily, 4 weekly and 6 monthly copies on the server; the pull machine keeps its copies 2 months more (`MONTHS=2`) | **Not removed.** What a reader deletes stays in the backups for up to eight months | No |
| The Docker `backup` profile's dumps (`backups/` beside `compose.yaml`) | The database, unencrypted, readable by root alone | Yes | Until 15 whole days old, deleted after the next good dump | **Not removed.** What a reader deletes stays in the dumps for about 15 days | No |
| The reader's browser | Downloaded books, audiobooks and repositories, offline highlights waiting to sync, a copy of the pronunciation list, reading speed, settings and places before sign-in, the Folio voice, Python's files and the reader's own font file | Yes | Until removed, sign-out, or 30 days offline, as the privacy page says for each | Private downloads are removed the next time Folio opens in that browser signed out, as it is after the deletion | No: they're on the reader's device |

## Answering a reader's request

- **A copy of their data**: the download on their account page. Their books download as EPUB from each book's page,
  or up to 30 at once from Select in the library, and audiobooks from the files they uploaded.
- **Delete it**: deleting the account removes every row in the tables above, except that the activity log keeps the
  account's events, without the account or its username, until they're a year old, and a used invite, without the
  account. The logs age out in 14 days, and the backups in up to eight months.
- **Who else got it**: the privacy page's "Who else sees it" lists every outside service, and when each is sent
  anything.
