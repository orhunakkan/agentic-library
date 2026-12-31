# Folio

Folio is a calm place to read on any screen. Have any page read aloud, keep your highlights in one place, and ask
questions that only see the pages you’ve read.

It’s free to use at [agenticlibrary.app](https://agenticlibrary.app), and open source under the [MIT licence](LICENSE).

![Folio's reader in the light theme, open at chapter 1 of Pride and Prejudice: the contents in a sidebar on the left, the page in a serif font in the middle, and Read aloud, Ask and Settings above it.](.github/assets/reader-light.png)

## What Folio does

- **Ask the AI.** With an account, ask about what you’re reading and get answers from the book itself, each with a link
  to the page it came from (answers link to pages with a Claude model; quizzes and flashcards do with any). It only sees the pages you’ve read, unless you ask it to
  use the whole book. Select a passage to have it explained, or ask for a recap of the story so far; after a week away
  from a book, Folio offers that recap above the page, and sends nothing until you press Recap. Ask out loud and
  hear the answer spoken, or talk with the book hands-free: after each short spoken answer the microphone opens again,
  you can talk over an answer to interrupt it where speech is recognised on your device, and when you fall quiet the
  audiobook or book being read aloud plays on. Have it quiz you or make flashcards, and save the prompts you use often. A quiz mixes multiple
  choice, blanks to fill in and a short answer in your own words, which your model marks and you can overrule. Quizzes
  keep your score for each chapter, so you can see where to look again, can quiz you again on what you missed, and can
  turn it into a study guide with links to the pages to reread. If you choose,
  your conversations are kept in your account, follow you to every device and are listed in the panel to reopen or
  delete; otherwise they stay in this browser. Save any answer, with its question, to the book’s journal. Turn on tutor mode
  and Ask tutors you instead, asking questions that lead you to the answer rather than giving it. Build an X-Ray of
  the people, places and terms in the chapters you’ve read, with a note from each chapter and the pages that name them,
  never past your page. Ask works in the audiobook player too, up to the moment you’re hearing: what was just said, who
  that was, or a recap so far.
- **Listen.** Any book can be read aloud by your device’s own voices, or by the Folio voice: a natural voice in many
  languages that runs in your browser, sounds the same on every device and, once downloaded, works offline. English,
  German, Dutch and Brazilian Portuguese have a second Folio voice to choose from, and English also has four Kokoro
  voices (about 93 MB once, more natural, for faster devices). Each sentence is marked as it’s spoken, citation numbers
  such as [12] are skipped, the page turns by itself, and the reading carries on while you browse the library. Speeds go
  up to 4× for Folio, online and audiobook voices, and up to 3× for device voices. With an account, queue books,
  articles and whole shelves under Up next, and they play one after another: when one ends, the next starts at your
  place in it. When a voice gets a name wrong, write how to say it on the Pronunciation page, and every voice does. With
  an account, ElevenLabs voices can read too on your own ElevenLabs key, OpenAI’s voices on your OpenAI key, and
  a speech server you run, such as Kokoro-FastAPI, through your own endpoint. OpenAI’s and your endpoint’s voices
  mark the sentence being read but not each word. With an account, import an M4B or MP3
  audiobook and play it in the same player, with chapters, a sleep timer and listening bookmarks, each with a note if
  you want one. Pair the audiobook
  with your own ebook of the same book, and the two switch at each chapter: Listen in the reader plays the chapter on
  the page, “Read this chapter” in the player opens the one you’re hearing, and the page follows the narrator into the
  next chapter. Folio matches the chapters when you pair them, and you can change any match on the audiobook’s page.
  An EPUB 3 book with its own narration, such as one Storyteller makes, imports as the ebook and a paired audiobook
  of its MP3 or MP4 audio, and plays with each sentence marked as it’s narrated: the page turns with the narrator, and
  “Listen from here” starts at a sentence you select. From the player, highlight the sentence you’re hearing, and it is
  kept in the ebook. An audiobook you paired yourself can do the same once Folio has transcribed it, with a
  [transcription server](#transcribing-audiobooks) whoever runs Folio set up, or on your own OpenAI key: the work goes on
  in the background, and Folio then finds each of the ebook’s sentences in what the narrator said.
  Ask a question out loud while you listen: the reading pauses, and you hear the answer. In the player, Ask pauses your
  audiobook and answers from its paired ebook up to the sentence being read, or from its transcript up to the last word
  you heard, where each source plays from its time. When a pair has neither, Ask answers up to a careful estimate of
  your place, and for an audiobook with no text at all it says how to get some. Close Ask and the book plays on.
- **Remember.** With an account, highlight a passage in one of four colours, as a fill, an underline or a line through,
  add a note to it and tag it. Highlights follow you to every device and gather on one page, where a tag gathers its
  highlights from every book. One book’s highlights, or every book’s, export as Markdown, CSV for a spreadsheet or JSON,
  with an optional APA, MLA or Chicago citation under each. A few highlights come back each day on the Daily review
  page, spread across your books: keep one to see it again at growing intervals, see it less often, or never again, and
  listen to them read aloud. Share a highlight as an image of the passage, with its book’s title and author and without
  your note, to send to a chat or post. Bookmark the pages you want to come back to. Keep a note on a whole book, and a
  dated journal as you read it, on the book’s page and the Journal page. Flashcards come from Ask, from a highlight or
  from your own hand, and you can edit them. They come back for review when they’re due: grade each Again, Hard, Good or
  Easy, and FSRS schedules the next review. Export them for Anki as a text file.
- **Notes.** With an account, write or draw by hand on A4 pages ruled as a grid, lines, dots or a Cornell layout, or
  blank, chosen for each page, with a pen (an Apple Pencil first) or a mouse. A note holds up to 50 pages, one under the
  other: add a page, move one up or down, or delete one. A resting palm leaves no mark and a finger scrolls. Pinch a
  page with two fingers, or use its zoom buttons (Ctrl or ⌘ with the wheel, or a trackpad pinch, on a computer), to zoom
  up to 400% for fine writing: a finger still scrolls and the pen still draws. Pen and highlighter colours, an eraser,
  undo and redo across every page, and light or dark pages that follow you to every device. Lasso ink with the Select
  tool to move, resize, recolour, duplicate or delete it, or copy it and paste it onto another page or another note, at
  the same place; the keyboard can select all of a page and move, resize or delete it too. Each note saves itself,
  sending only the page that changed, and the list shows each note's first page and how many pages it has. Start a note
  from the page you're reading, or with Draw a note on a highlight, and it stays attached there: the reader's Notes
  button lists the notes on this page and elsewhere in the book, and on a wide screen opens them in a panel beside the
  text to draw in as the pages turn. A note's own page links back to its place in the book, which is found again after a
  re-import. Write in the book itself too: select some text, or press Write in the text in the Notes panel, and a strip
  of paper opens below that paragraph, with a pen, a mouse or, on a phone, a finger. The text makes room for it, at any
  type size and in one column or two, and it is a note like any other, in your Notes list. Attach a note you already
  have to a page or a highlight from the same panel. Export a note from its own page as a PDF of every page, in A4 and sharp at any size, or one page as a PNG
  or an SVG, drawn as you see it. The file is made on your device, with changes not saved yet, and nothing is sent to
  Folio. On a note's own page, Read with AI has your own AI model (the one you chose for Ask, on your key, or your own
  endpoint) read the handwriting a page at a time: Folio's server draws each page as an image and sends it, and keeps
  the text that comes back under the page, saying when the page has changed since. Correct that text by hand, or type
  a page's text yourself with no AI at all: your wording is kept when the page is read again. Search your notes by title
  and by that text on the Notes page, summarise a note, ask questions about it, answered from its pages with the pages
  named, and make flashcards from a note attached to a book, which save to that book. Nothing is sent until you press a
  button, and questions and their answers aren't kept. An exported PDF can hold the pages' text too, unseen, so you can
  search it and copy from it in a PDF reader.
- **Your own books.** With an account, import an EPUB, a PDF, a Markdown file or a ZIP of Markdown, a plain text file
  (a Project Gutenberg text keeps its title, author and language, without Gutenberg's header and footer), a saved web
  page, a Word document (.docx), a FictionBook file (.fb2 or .fb2.zip) or a DRM-free Kindle book (.mobi, .azw3 or
  .azw). Your browser reads the file, so a file you pick is never uploaded, and the book is yours alone: no one else
  can open it. Folio says when you already have the book, by its file, its ISBN or its title and author, with a link
  to it, and you can import a second copy anyway; several files imported at once skip those. When a saved book or
  audiobook has an ISBN but lacks a cover, a description, a year, a publisher or a series, Folio's server looks the
  ISBN up on Open Library and fills in only what is missing. Turn on "Look up new books by title and author" on the
  books page and one without an ISBN, or whose ISBN isn't found, is looked up too, an audiobook on
  [LibriVox](https://librivox.org) first: a match waits under "Details to check" and nothing changes until you say it
  is your book. It's off until you turn it on, as a title can be private. "Find cover and details" on the book's page
  searches again by title or ISBN. All of them but LibriVox's use [Google Books](#google-books) as well when the
  server has a key for it. With no files to hand,
  search Project Gutenberg's free public-domain books on the books page and import one: Folio's server fetches the
  file, keeps no copy, and your browser imports it like any other, into your own library (`FREE_BOOKS=off` turns the
  search off).
  An EPUB or FictionBook file keeps its footnotes, which open from their markers, an EPUB its equations, and
  Markdown's `$…$` and `$$…$$` maths shows as equations too. Add an audiobook as one M4B file or the MP3 files of one
  book (its audio is uploaded to your account), and save web articles and newsletters to read later, in an inbox you
  archive them from. Turn on article summaries on Articles and the AI model you chose for Ask, on your own key or
  endpoint, writes a short summary of each article you save and suggests shelves to file it on; it's off until you turn
  it on, and an article goes on a shelf only when you press it, unless you turn on filing there too: then each goes by
  itself on the suggested shelves you already have, and its card says which and takes it off again. For what is saved
  already, the Organise page has the same model go through your books, audiobooks and articles on no shelf, or your
  highlights with no tag, a batch at a time, and lists the shelves and tags it suggests for you to accept; it says
  first what it sends and in about how many requests, and you can stop it and go on later. Where the server
  has [email to Folio](#email-to-folio) on, get a private address on Articles and
  email newsletters and book files to it: a newsletter is saved as an article the next time you open Articles, and a
  book file waits on the books page for you to import it. An emailed file passes through Folio's server, unlike one
  you pick, and waits there until you import or discard it, for 30 days at most. Download each book or article as an
  EPUB that Folio builds from what it keeps (its text, cover, pictures, footnotes and maths, not your original file),
  and each audiobook's files as you uploaded them. To read one on a Kindle or Kobo, Safari, or any browser on an
  iPhone or iPad, shares the EPUB from its page to the Kindle app, Dropbox, Google Drive or Files; elsewhere, "Send to
  Kindle or Kobo" gives the two steps, download it and then hand it to Amazon's Send to Kindle page or the Kobo folder
  in Dropbox or Google Drive. Your device sends it, not Folio's server. ⌘K (Ctrl+K) searches the text of every book
  and article you have imported, as well as their titles, and opens the page a passage is on. It finds words by their
  start, so in Chinese, Japanese or Thai, written without spaces between words, it finds a run of text by its start
  only. On Android, share a link or a book file to the installed app to save or import it; iPhones and iPads don’t
  offer this to web apps.
- **Read your way.** Light, sepia, dark or high-contrast pages (the reader opens in high contrast when your system asks
  for more contrast), or your own paper and text colours, at 7.5:1 or more so every highlight stays readable. Five
  reading fonts, or a font file of your own, kept in your browser and never sent to the server, with an italic if you
  have one. Type sizes from 15 to 44 px, text weight, justified or ragged text, line, letter and word spacing, column
  width, margins, turning or scrolling pages, and a progress line that shows the page, the percentage, or the time left in the chapter and the book at your own
  reading speed. Pages turn with the arrow keys, PageUp, PageDown, Space, a Bluetooth page turner, or a tap on the
  edge of the page. On a wide screen, pages can show as two columns side by side, turned a spread at a time. Reading
  aids add a reading ruler that dims all but the line you read, auto-scroll at your own pace in words per minute, and
  speed reading one word at a time. A book's
  pictures open full screen and zoom with a pinch, the wheel, the keys or the buttons, up to 400% or their actual
  size. Arabic, Hebrew, Persian and other right-to-left books read and turn right to left, and a book's page lets you
  correct its language and text direction. Japanese, Chinese and Korean books whose pages turn right to left are set in
  vertical lines, a screen at a time, with furigana beside their words; choose “Vertical, right to left” or “Left to right”
  on a book's page to change that, or turn off “Vertical text” in the reading settings on one device. A Japanese book
  imported before this release must be imported again to separate its furigana from its text, and to match narration imported since. An e-ink display setting for Boox and other e-ink tablets
  draws the reader black on white, with no animation and larger buttons, and stays on that device. With an account,
  your theme (with its colours), font, line spacing and column width follow you to every device; your own font, the text
  weight, letter and word spacing, the margins and the vertical text switch stay on the one you set them on.
- **And everything around the reading**, with an account:
  - **Look up any word** in Wiktionary and Wikipedia, or have the AI translate it or explain it in context. The words
    you look up in the dictionary gather on a Words page, by book, with the sentence you met them in, and turn into
    flashcards. Saving them can be turned off there.
  - **Run the code in a book**: JavaScript, TypeScript, Python and SQL code blocks run in your browser. Python runs
    with numpy, pandas, sympy and matplotlib, downloaded from Folio the first time an example needs one, and
    matplotlib's figures show under the code. A book's Python and SQL examples share their variables and tables until
    you restart them or leave the book, and “Run all above, then this” first runs the earlier ones in the chapter that
    haven't run yet.
  - **Follow feeds**: follow a site's RSS or Atom feed. New posts gather on the Feed page, and saving one makes it an
    article.
  - **Read GitHub repositories**: browse public repositories as they were at the last refresh, ask about one with
    citations to its files, highlight and note its Markdown files, and hear one read aloud. Folio never changes
    anything on GitHub.
  - **Reading goals and streaks**: a daily goal, a yearly goal for books and hours, your streak, time by book, your
    sessions, a calendar of the last year and your reading speed, the books you finished this year, and a year in
    review, as a page and an image to share.
  - **Shelves, ratings and reading status** for your books: ratings from ½ to 5 stars in half stars, statuses (to read,
    reading, finished, did not finish, and re-reads), and smart shelves that fill themselves from rules: status, kind,
    author, rating and audiobook. Choose Select in the library to pick up to 200 books and add them to a shelf, set
    their status, remove them, or download up to 30 of your own as one ZIP of EPUBs. Removing hides the books everyone
    on the server shares, which you can restore, and deletes your own only when you tick the box for it.
  - **Read and listen offline**: download a book, an audiobook, or a GitHub repository you’ve added, to read or listen
    without a connection. Highlight, add notes and bookmark in a downloaded book offline too: the changes are saved to
    your account once you’re back online. Your account page lists what each device keeps. Downloads are removed when
    you sign out.
  - **Pick up on any device**: Folio offers the place you reached on another device.
  - **Sign in with a passkey**, or turn on two-step sign-in, so your password also needs a code from an authenticator
    app or a recovery code.
  - **Use the API**: a script, an app or an AI agent can read your books, progress, highlights, notes and flashcards
    with a token you make on the account page. With a read-and-write token it can also highlight a passage by its
    words, save a web page as an article, and file your shelves. A read-only token can't change anything. See
    [API](#api).
  - **Read on an e-reader**: an e-reader app such as KOReader, Thorium, Readest or Foliate browses your own books
    and articles over OPDS and downloads them as EPUB files, with a key you make on the account page. KOReader can
    also keep its place in a book in step with Folio's. See [E-readers (OPDS)](#e-readers-opds).
  - **Connect an AI agent**: add Folio to Claude by its address and sign in, or give another agent the same token. It
    searches your whole library, asks about a book on your own AI key, only up to your place, and, if you let it write,
    saves highlights, articles and shelves. See [Use Folio from an AI agent](#use-folio-from-an-ai-agent).
  - **Send highlights to Readwise**: save your Readwise access token, and Folio sends your highlights and notes to
    your Readwise account, the ones you have and then each new or edited one shortly after. From Readwise they can go
    on to Obsidian, Notion and others.
  - **Send webhooks**: have Folio tell another service the moment you make, change or delete a highlight or save an
    article: Zapier, Make, n8n, Home Assistant or anything that takes a POST. See [Webhooks](#webhooks).
- **In English, Spanish or German.** Folio's menus, pages and emails follow your browser's language, or the one you
  choose on your account page. The Spanish and German were written with AI; the account page links to where to report
  a mistake. Books keep their own language, and the legal pages stay in English.
- **Install it as an app** on your home screen or desktop, with or without an account.
- **Your own API key.** Every AI feature (Ask, explain, recaps, quizzes, flashcards, X-Ray, article summaries, suggested shelves and tags,
  translating a word or a passage, and explaining a word) runs on the reader’s own Anthropic, OpenAI or Gemini key, or on any OpenAI-compatible endpoint they save, such as
  OpenRouter, or a model they run with Ollama, LM Studio or vLLM (asking about a repository needs a Claude, GPT or Gemini
  model). ElevenLabs voices run on their own ElevenLabs key, OpenAI’s voices on their OpenAI key, and their endpoint
  can read aloud too when they give it a speech model, such as Kokoro-FastAPI’s `kokoro`. Transcribing an audiobook
  runs on their OpenAI key, or on a transcription server you set up.
  Readers save these in the app. Asking out loud, and talking with a book, use the browser’s own speech recognition
  and voices, and the reader's own model. Words and
  passages can also be translated on the device, without a key, in browsers that offer it (Chrome on desktop): the
  browser downloads a translation model once, and the text isn’t sent anywhere. Folio has no AI key of its own, and
  adds no charge.

<p>
  <img src=".github/assets/reader-phone-sepia.png" width="270" alt="The same page of Pride and Prejudice on a phone-sized screen, with sepia pages and the reader's controls in one row of icons above the text.">
  &nbsp;
  <img src=".github/assets/reader-phone-dark.png" width="270" alt="The same page on a phone-sized screen with dark pages: light text on deep blue, and a lime green chapter label.">
</p>

## Quick start

You need Node 26 or newer, pnpm 12 (the version in `packageManager` in [package.json](package.json); see
[pnpm’s installation page](https://pnpm.io/installation)), and Docker with Compose, or your own Postgres 18.

```sh
git clone https://github.com/orhunakkan/agentic-library.git folio && cd folio
pnpm install
docker compose up -d --wait                 # Postgres on 127.0.0.1:5432
cp .env.example .env
openssl rand -base64 32                     # paste the output after KEK= in .env
pnpm db:migrate
pnpm db:users create <your-name> --role admin   # prints your password once
pnpm dev                                    # http://localhost:3000
```

Then sign in at http://localhost:3000/login with that name and password. Any 32 random bytes in base64 work as `KEK`,
if you don’t have `openssl`. If port 5432 is already taken, see [CONTRIBUTING.md](CONTRIBUTING.md#setup).

Two features need one more step locally:

- **The Folio voice**: run `pnpm voices:fetch` once. Without it, read aloud offers only the device’s voices.
- **Audiobook imports**: set `AUDIOBOOKS_DIR` in `.env` to an absolute path. Unset, audiobook uploads are off.

## Configuration

[.env.example](.env.example) lists every setting the server reads, with what it does, its default and the value
agenticlibrary.app uses. The server refuses to start, naming the setting, when a value is wrong. In production
(`NODE_ENV=production`) it needs these three:

| Setting | What it is |
|---|---|
| `DATABASE_URL` | The Postgres database, as `postgres://user:password@host:port/name` |
| `KEK` | 32 random bytes in base64 (`openssl rand -base64 32`), which encrypt the API keys readers save |
| `APP_ORIGIN` | The site’s own origin, such as `https://agenticlibrary.app` |

In production the server logs one JSON object a line, `{ time, level, event, ... }`, which `journalctl -o cat` or
`docker logs` show and `jq` can filter, with keys and tokens redacted. Set `LOG_FORMAT=text` for plain lines, which
`pnpm dev` writes by default. Each request gets an id, kept from a proxy's `x-request-id` when it is 1–64 letters,
digits and dashes, and sent back in `x-request-id`. Every line logged while serving it carries it as `requestId`, a
`request` line records the method, the path without its query, the status and the time taken, and the error page
shows it to the reader as "Reference: …", so a report can be matched to the log.

To be told about errors without reading the log, set `ERROR_REPORTING_DSN` to the DSN of a Sentry-compatible error
tracker, such as a self-hosted [GlitchTip](https://glitchtip.com), which is free and open source. Each error the server
logs is then sent there too: the error, its stack, the request id and the path, with keys and tokens redacted. No
request bodies and no reader content are sent. Unset, nothing is sent and `@sentry/node` isn't loaded. If you open
your copy to other people, the privacy page says this; keep it true for your service.

Keep secrets out of the environment with systemd credentials: with `LoadCredential=`, the server reads `kek`,
`kek_previous`, `resend_api_key`, `resend_webhook_secret`, `mail_in_secret`, `github_token`,
`google_books_api_key` and `oidc_client_secret` from the credentials directory instead of the matching variables.

### Google Books

Folio looks up a book's cover and details on Open Library, which needs no key. Set `OPEN_LIBRARY_CONTACT` to an email
address or URL and Open Library allows faster requests. To look books up on Google Books too, which has more recent
and non-English ones, set `GOOGLE_BOOKS_API_KEY`. The key is free: make a Google Cloud project, turn on its Books API
and create an API key; no billing is needed. After an import, Google Books is asked only when Open Library doesn't
have the book, can't be reached, or has neither a cover nor a description the book lacks; that goes for a lookup by
title too, which a reader has to turn on. "Find cover and details" lists its matches after Open Library's. Google then
sees the ISBN, or the title and author, from your server, and the reader's browser loads the covers of a search's
matches from Google. Unset, Google is never asked.

### Readers’ own AI endpoints

A reader can save one OpenAI-compatible endpoint under API keys: a base URL, a model, an optional key and the model’s
context size. Folio calls it from the server, so by default it only reaches public `https://` addresses: it refuses
private, loopback and link-local addresses, by literal or by what a name resolves to, follows no redirects, and
refuses its own host. A model on a reader’s own computer can’t be reached from a server on the internet.

When you run Folio for yourself, set `AI_ENDPOINT_PRIVATE_ADDRESSES=allow` to let readers use a model on this machine
or its network, such as Ollama at `http://localhost:11434/v1`. It allows `http://` too. Link-local addresses, where
cloud metadata services live, stay refused. Leave it unset on a server open to sign-ups: anyone with an account could
then make the server call addresses on its own network.

### Readers’ webhooks

Folio sends readers’ [webhooks](#webhooks) from the server under the same rules as it calls AI endpoints: only to public `https://`
addresses, following no redirects, and never to its own host. When you run Folio for yourself, set
`WEBHOOK_PRIVATE_ADDRESSES=allow` to let readers send them to this machine or its network, such as Home Assistant at
`http://homeassistant.local:8123`. Link-local addresses stay refused, and so does Folio’s own address. Leave it unset
on a server open to sign-ups, for the reason above.

### Transcribing audiobooks

Folio can transcribe a reader's audiobook, to mark each sentence of its paired ebook as the narrator reads it. The
reader starts it on the audiobook's page, and chooses what transcribes it: OpenAI on their own key, or a transcription
server of yours, which is off unless you set it up.

| Setting | What it is | Default |
| --- | --- | --- |
| `TRANSCRIPTION_URL` | The base URL of a server with OpenAI's `/audio/transcriptions`, such as `http://whisper:8080/v1`. It may be on this machine or its network, over plain `http://`. Link-local addresses and Folio's own are refused | Unset: only a reader's OpenAI key works |
| `TRANSCRIPTION_MODEL` | The model it is asked for. whisper.cpp's server runs the one it was started with | `whisper-1` |

- The server has to give the time of each word or segment (`response_format=verbose_json`), as
  [whisper.cpp](https://github.com/ggml-org/whisper.cpp)'s does. Folio cuts the audio itself, into pieces of five
  minutes, and needs no ffmpeg. The server does, to read M4B audio: run whisper.cpp's with `--convert`.
- It is sent the audio and the book's language, and no key, so keep it where only Folio reaches it.
- It works on one piece at a time, for all readers together, who take turns. A restart, of either, loses only that piece.
- With Docker, [selfhost/compose.yaml](selfhost/compose.yaml) has one ready: put `COMPOSE_PROFILES=transcription` and
  `TRANSCRIPTION_URL=http://whisper:8080/v1` in `.env`, then run `docker compose up -d`. The first start downloads the
  image and Whisper's `base` model (148 MB, every language it knows), and checks the model.
- It uses the processor for as long as it works, so time an hour of audio on your server before you offer it to others.
  A larger model hears better and takes longer: name another file, with its checksum, in the service's `command`.
  The image is for amd64. `main-arm64` and `main-cuda` are whisper.cpp's images for ARM and for NVIDIA cards.
- OpenAI's model gives no times, so on a reader's key the pieces are 20 seconds long, and the marks less exact.

### Email to Folio

Readers can have a private address, `<26 random letters and digits>@<MAIL_IN_DOMAIN>`, to send newsletters and book
files to. Folio doesn't receive mail itself: a mail route posts each message to `POST /mail/in` on Folio, which keeps
a newsletter, or each attached EPUB, PDF, Markdown or ZIP file up to 20 MB, until the reader's browser saves or
discards it, for 30 days at most. A reader may have 25 items, 100 MB, waiting and receive 100 messages a day. It is off
unless both settings are set:

| Setting | What it is |
|---|---|
| `MAIL_IN_DOMAIN` | The domain the addresses use, such as `in.example.com`: a bare hostname. Unset turns it off, and `/mail/in` answers 404 |
| `MAIL_IN_SECRET` | At least 32 characters (`openssl rand -hex 32`), which the mail route sends as `authorization: Bearer <secret>`. The `mail_in_secret` credential |
| `MAIL_IN_AUTHSERV_ID` | The receiving mail server whose `Authentication-Results` header Folio trusts, by the name it gives itself there. Unset, Folio trusts only Cloudflare Email Routing's (`mx.cloudflare.net`), and only on mail the Cloudflare worker delivers |
| `MAIL_IN_REQUIRE_DMARC` | `true` refuses a message whose sender didn't pass DMARC, and the sender gets a bounce. `false` (the default) keeps it, marked "Sender not verified" |

Use a subdomain, so the route can't take over any address you already receive mail at. Keep the secret out of logs,
shell history and command lines: anyone who has it can deliver mail to any reader.

**Who sent it.** Anyone who learns a reader's address can send to it, under any name. Folio reads the sender's DMARC
result from the first `Authentication-Results` header of the message, which the receiving server adds at the top, and
only when that header names the server Folio trusts (above). Headers further down came with the message and are
ignored. A message counts as verified only when its DMARC result is `pass`. One that failed, whose domain publishes no DMARC policy, or
with no result at all, is unverified. An unverified newsletter isn't saved by itself: it waits on Articles, marked
"Sender not verified", until the reader saves or discards it. An unverified book file is marked the same way on My
books. With `MAIL_IN_REQUIRE_DMARC=true`, Folio refuses unverified mail with 403 instead. Many small senders publish no
DMARC policy, so expect to refuse some genuine mail.

**With Cloudflare** (the domain's DNS on Cloudflare): in Email Routing, add the subdomain, which adds its MX and TXT
records. Deploy the worker in [scripts/mail-in/email-worker.ts](scripts/mail-in/email-worker.ts) and give it Folio's
address and the secret:

```sh
npx wrangler deploy scripts/mail-in/email-worker.ts --name folio-mail-in --compatibility-date 2026-12-01 \
  --var FOLIO_URL:https://folio.example.com
npx wrangler secret put MAIL_IN_SECRET --name folio-mail-in
```

Then add a catch-all routing rule for the subdomain that sends to the worker. Email Routing and Workers' free plan
cover this. The worker refuses a message over 25 MB, bounces one Folio refuses for good (an unknown address, too
large, unreadable, a full mailbox, or an unverified sender with `MAIL_IN_REQUIRE_DMARC=true`), and leaves any other
failure for the sending server to try again.

Cloudflare filters some mail before the worker sees it. Its
[postmaster page](https://developers.cloudflare.com/email-service/reference/postmaster/) says Email Routing rejects
mail that fails the DMARC policy of the sender's domain, and mail that passes neither SPF nor DKIM. What it lets
through has its `Authentication-Results: mx.cloudflare.net; …` header at the top. The worker passes the message on
unchanged and says it came through Cloudflare, so leave `MAIL_IN_AUTHSERV_ID` unset. Mail from a domain with no DMARC policy, or one set to `p=none`, still
reaches Folio, and is unverified.

**Without Cloudflare**: any mail server that can pipe a message to a command can deliver it. Point the subdomain's MX
record at it, and have it pipe each message for the subdomain to a script such as this one, with the secret in a file
only the script's user can read (`authorization: Bearer <secret>` on one line):

```sh
#!/bin/sh
# /usr/local/bin/folio-mail-in: delivers the message on stdin to Folio; $1 is the envelope recipient.
answer=$(curl --silent --write-out '\n%{http_code}' --data-binary @- \
  -H @/etc/folio/mail-in-headers -H "x-folio-to: $1" -H 'content-type: message/rfc822' \
  https://folio.example.com/mail/in) || exit 75
code=${answer##*
}
case "$code" in
  202) exit 0 ;;
  404) exit 67 ;;
  413|422|429) exit 69 ;;
  403) case "$answer" in *'"unverified"'*) exit 69 ;; *) exit 75 ;; esac ;;
  *) exit 75 ;;
esac
```

With Postfix, that is a `pipe` transport in `master.cf` (`flags=q user=folio argv=/usr/local/bin/folio-mail-in
${recipient}`), with the subdomain in `relay_domains` and mapped to the transport in `transport_maps`. The exit codes
bounce an unknown address (67) or a refused message (69), and defer anything else (75), a 403 from anything but Folio's
DMARC check included. Folio doesn't listen for SMTP
itself: port 25, TLS and spam filtering stay with your mail server.

For Folio to know who sent a message, set `MAIL_IN_AUTHSERV_ID` to the name your mail server uses in its own
`Authentication-Results` header (OpenDMARC's `AuthservID`, often the server's hostname). The server must check DMARC,
add that header above every other one, and remove any `Authentication-Results` an incoming message already carries
under its name (RFC 8601, section 5), as OpenDMARC and rspamd can. Otherwise a sender can write the header themselves
and pass for verified. Leave `MAIL_IN_AUTHSERV_ID` unset and every message delivered this way is unverified.

## Limits

Each account’s storage is limited by six settings. The defaults apply when a setting is unset, and the account page’s
Storage section shows the limits in effect.

| Setting | What it limits | Default | agenticlibrary.app |
|---|---|---|---|
| `LIMIT_USER_AUDIO` | Audiobook storage per user, all audiobooks combined | `8GB` | `1GB` |
| `LIMIT_AUDIOBOOK_SIZE` | The size of one audiobook | `2GB` | `1GB` |
| `LIMIT_USER_PICTURES` | Picture storage per user, books and articles combined | `250MB` | `100MB` |
| `LIMIT_BOOKS` | Books per user, audiobooks included | `25` | `25` |
| `LIMIT_ARTICLES` | Saved articles per user | `500` | `500` |
| `LIMIT_ARTICLE_TEXT` | The stored text of one article | `1MB` | `1MB` |

Sizes take a unit (`KB`, `MB` or `GB`) and are binary, so `1GB` is 1024³ bytes. A bare number is refused for a size,
so `LIMIT_USER_AUDIO=1` can’t mean one byte. `LIMIT_AUDIOBOOK_SIZE` can’t be larger than `LIMIT_USER_AUDIO`, and
`LIMIT_ARTICLE_TEXT` can’t be larger than `8MB`.

Feeds aren’t a setting: a reader follows at most 50, and each keeps its newest 200 posts. Folio’s server checks each
feed about once an hour, from the server process itself, with no cron job, and only for readers seen in the last 30
days. Opening the Feed page checks a returning reader’s feeds again.

## Running with Docker

Folio’s image, `ghcr.io/orhunakkan/agentic-library`, is built for amd64 and arm64, so it runs on a Raspberry Pi or an ARM
server too. [selfhost/compose.yaml](selfhost/compose.yaml) runs it beside Postgres. On a machine with Docker and its
Compose plugin, in an empty folder:

```sh
curl -fsSLO https://raw.githubusercontent.com/orhunakkan/agentic-library/main/selfhost/compose.yaml
curl -fsSL -o .env https://raw.githubusercontent.com/orhunakkan/agentic-library/main/selfhost/.env.example
```

Fill in the first three settings in `.env`:

- `POSTGRES_PASSWORD`: generate one with `openssl rand -hex 32`.
- `KEK`: generate one with `openssl rand -base64 32`, and keep it. Readers’ saved API keys can’t be read without it.
- `APP_ORIGIN`: the address readers open, such as `https://books.example.com`. Left empty, it’s
  `http://localhost:3000`.

Then start Folio, wait until it answers (the first start applies the migrations), and create the first admin, whose
password is printed once:

```sh
docker compose up -d --wait
docker compose exec folio node scripts/db/users.ts create <name> --role admin
```

Folio answers at http://localhost:3000, on this machine only.

- **HTTPS.** Put a reverse proxy that terminates TLS in front of Folio, and set `APP_ORIGIN` to its `https://` origin.
  Folio sends its own security headers (see [Running from source](#running-from-source)), so don't add them in the
  proxy.
  Folio listens on `127.0.0.1`, for a proxy on the same machine. Set `FOLIO_BIND` (to `0.0.0.0`, say) only if the proxy
  is on another host, and `FOLIO_PORT` if port 3000 is taken. The proxy must set `X-Real-IP` to the client's address:
  see [the client's address](#the-clients-address).
- **Plain HTTP.** The sign-in cookie needs HTTPS. Browsers count `http://localhost` as secure, so signing in works
  there. From another machine over plain `http://`, signing in needs `COOKIE_SECURE=false` in `.env`. Use that only to
  try Folio out.
- **Voices.** On the first start, Folio downloads its voices in the background, about 1.7 GB, once, into the `voices`
  volume. The site works meanwhile, and read aloud uses the device’s voices until they arrive. A failed download is
  tried again at the next start. `FETCH_VOICES=false` turns the download off.
- **Audiobooks.** Uploads are on, and the audio is kept in the `audiobooks` volume. The `transcription` profile adds a
  server that [transcribes them](#transcribing-audiobooks).
- **Settings.** [selfhost/.env.example](selfhost/.env.example) lists the settings the compose file passes on, such as
  `SIGNUP`, `SITE_CONTACT`, mail and the [limits](#limits).
- **Upgrades.** `docker compose pull && docker compose up -d`. The migrations run on every start.
- **Backups.** See [Backups with Docker](#backups-with-docker): the `backup` profile saves the database each night,
  and the System page flags a late one.
- **Tags.** `latest` is what agenticlibrary.app runs in production, `main` is every commit that passed CI, and
  `sha-<commit>` is one exact build. Set `FOLIO_IMAGE` in `.env` to choose another, such as
  `ghcr.io/orhunakkan/agentic-library:main`.

The scripts under [Accounts and books](#accounts-and-books) run in the container the same way:
`docker compose exec folio node scripts/db/users.ts list`.

## Running from source

Folio runs from source with Node 26:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm db:migrate
pnpm voices:fetch
NODE_ENV=production pnpm start
```

- `pnpm build` downloads the wheels for numpy, pandas, sympy and matplotlib (and the packages they need) once from
  Pyodide's CDN, checks each against the SHA-256 in Pyodide's lock file, and keeps them in `.cache/run-code/`. A file
  with the wrong hash fails the build. Readers then get them from your server, never from the CDN.
- `pnpm voices:fetch` downloads the Folio voice’s files to `VOICES_DIR`.
- `pnpm start` listens on `HOST` and `PORT` (`127.0.0.1:3000` by default). Put a reverse proxy that terminates TLS in
  front of it, and have it set `X-Real-IP`: see [the client's address](#the-clients-address).
- Folio sends its own security headers on every response: `Strict-Transport-Security` (when `APP_ORIGIN` is
  `https://`), `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` and
  `Cross-Origin-Opener-Policy`. If your proxy adds any of these too, remove them there, or browsers get each one twice.
- Its pages also carry a `Content-Security-Policy`, with a fresh nonce for each response's inline scripts, enforced
  when `NODE_ENV=production` and only reported otherwise. Browsers report what it blocks to `/csp-report`, and the
  server logs each report as one `[csp-report]` line, so search the logs for those after an upgrade. Don't set a
  policy in the proxy: it would apply on top of Folio's, without the nonce.
- Set `AUDIOBOOKS_DIR` to an absolute path to turn audiobook uploads on. The audio is kept there, outside the database.
- If migrations connect as a different role from the one that should own the tables, set `DB_OWNER_ROLE`.

### Accounts and books

- `pnpm db:users` manages accounts from the server: `create`, `set-password`, `disable`, `enable`, `unlock`,
  `revoke-sessions`, `set-role`, `delete` and `list`. Run it with no command to see what each one takes.
- A reader who lost their phone and their recovery codes gets back in with a new password from an admin, on the Users
  page, or from `pnpm db:users set-password`: both turn two-step sign-in off. The emailed reset link keeps it on.
- An account is an `admin`, an `auditor` or a `member`. An auditor sees the Users page and every account on it, and
  can change none; admins set roles there or with `pnpm db:users set-role`.
- Each reader picks the language of Folio's own pages under Language on the account page; until they do, it follows
  the browser's. Folio is in English, Spanish and German ([TRANSLATING.md](TRANSLATING.md) says how to add a language).
  Admins can also pick a pseudo-locale that shows which text isn't translated yet. The account page's "Report a mistake"
  link opens a translation issue on the repository when `SOURCE_URL` is on GitHub, or writes to `SITE_CONTACT`.
- With `SIGNUP=invite`, the default, an admin invites readers from the Users page of their account
  (`/account/users`).
- Folio sweeps expired rows every hour, checks followed feeds every 2 minutes and sends due webhooks every minute,
  whether or not anyone signs in. The System page (`/account/system`), for admins and auditors, shows each task's
  last success and failure, with the error, and flags one with no success in three of its intervals.
- The System page also shows totals for the whole site, never one reader's: how many accounts there are, by role, how
  many are new or were active lately; how many books, audiobooks, articles and notes; how much space the database
  takes, by kind, and the audiobooks with their disk's free space; the requests of the last day and 30 days, with how
  many failed or were slow; and the last backup and restore check, when [the backup reports them](#installing-the-backup).
- `pnpm db:books find <text> --reason <text>` finds books, audiobooks and articles by title or author across every
  account, and `pnpm db:books remove <book-id> --reason <text>` deletes one, for a copyright notice. Each records its
  reason in the activity log.
- To rotate `KEK`, move the old key to `KEK_PREVIOUS`, set a new `KEK`, and run
  `node --env-file-if-exists=.env scripts/db/rotate-kek.ts`, which re-encrypts every saved API key,
  two-step sign-in secret and webhook secret with the new one. Then remove `KEK_PREVIOUS`.

### Running two processes

One process serves everything by default, so a restart, for a deploy or after a crash, drops the requests it was
answering and refuses new ones for a few seconds. To deploy without dropping any, run two processes on different
ports behind the proxy and restart them one at a time. What two processes have to agree on is in Postgres: the
limits on frequent requests, what one request hands to the next, and the pacing of Open Library, Google
Books and Project Gutenberg. The state each module in `src/server/` keeps in memory says in its doc comment why that's safe
(`tests/repo/process-state.test.ts` checks the module-level state it can find).

[selfhost/](selfhost/) has two examples to start from:

- [selfhost/systemd/agentic-library@.service](selfhost/systemd/agentic-library@.service), a systemd template unit:
  each instance is named by its port, so `agentic-library@3001` and `agentic-library@3002` listen on 3001 and 3002. Put
  the shared configuration in `/etc/folio/folio.env`, and anything one process needs alone in
  `/etc/folio/folio-<port>.env`.
- [selfhost/nginx/folio.conf](selfhost/nginx/folio.conf), an nginx `upstream` with both. It keeps each client on one
  process, so during a deploy a page and the script and style files it names come from the same release, and sends a
  request the restarting process can't take to the other one:

  ```nginx
  upstream folio {
      hash $remote_addr consistent;
      server 127.0.0.1:3001 max_fails=1 fail_timeout=5s;
      server 127.0.0.1:3002 max_fails=1 fail_timeout=5s;
  }
  ```

Build each release in a directory of its own and point a symlink at it, such as `/opt/folio` (the unit's
`WorkingDirectory=`), so the process still running keeps loading the files it started with. Then, for each deploy,
after `pnpm build` and `pnpm db:migrate` in the new directory and switching the symlink:

```sh
sudo systemctl restart agentic-library@3001
until curl -fsS http://127.0.0.1:3001/healthz; do sleep 1; done
sudo systemctl restart agentic-library@3002
until curl -fsS http://127.0.0.1:3002/healthz; do sleep 1; done
```

On `SIGTERM` a process stops taking connections and finishes the requests it has, for up to `SERVER_SHUTDOWN_TIMEOUT`
seconds (5 by default; the unit sets 25), and nginx sends new ones to the other process. Don't restart the second until
the first's `/healthz` answers `ok`. A migration runs while the old release still serves, so it has to work with the
old code and the new. As after any deploy, a page left open from the old release may need a reload to load a part of
the app it hadn't loaded yet.

- Both processes start the scheduler. Each task runs under a Postgres advisory lock, so only one of them runs it at a
  time, and the System page shows each run whichever process ran it.
- With metrics on, give each process its own `METRICS_PORT` (9464 and 9465) in its own environment file, and add the
  second to the `folio` job's `targets` in `prometheus.yml`.
- Each process has its own pool of up to 5 database connections, so Postgres sees up to twice as many.

## Backups

A backup holds three things. Without any one of them, a restore loses readers' data:

- **The databases**, with every account, book, highlight and note.
- **The files kept on disk**: the audiobooks in `AUDIOBOOKS_DIR`, and any other directory a site keeps files in.
- **The KEK**, which encrypts the API keys readers save. Without it, those keys can't be read after a restore, so
  readers would have to enter them again.

On a systemd install, [scripts/backup/](scripts/backup/) backs all three up every night at 03:30 with
[restic](https://restic.net), which encrypts and deduplicates the backups. It keeps 7 daily, 4 weekly and 6 monthly
backups. A second machine you own copies them every morning, and every Sunday the server checks that the newest one
restores. A restore can lose up to 24 hours of changes, the time since the last backup. What a reader deletes stays in
the backups for up to eight months.

The KEK is kept inside the encrypted restic repository, never beside the data in plain form. The repository's password
is in `/etc/folio/restic-password` on the server, which the backup needs to write. Keep a copy offline too, in your
password manager: if the server's disk is lost and you have no other copy of the password, the backups can't be read.

### Installing the backup

On the server, with Folio and Postgres already installed:

```sh
sudo apt install restic
scp -r scripts/backup server:/tmp/folio-backup-src
ssh -t server 'sudo sh /tmp/folio-backup-src/install.sh /tmp/folio-backup-src'
```

The first run creates the `folio-backup` user and its Postgres role, writes `/etc/folio/backup.env` and makes the restic
password. Copy the password to your password manager. Then fill in `/etc/folio/backup.env`:

- `DATABASES`: the databases to back up, such as `agentic_prod,agentic_dev`.
- `DIRS`: the directories and files to back up beside them: the audiobook directories, and each site's KEK file, such
  as `/etc/credstore/kek`. List the KEK files rather than the whole credentials directory, which may hold other
  services' secrets.

Run `install.sh` again. It creates the restic repository in `/var/lib/folio-backup/restic` and starts the two timers.
The services read what they back up through the `CAP_DAC_READ_SEARCH` capability, which reads any file and changes
none, so the app's own files keep their modes. Run a backup and a restore check now, rather than waiting:

```sh
sudo systemctl start folio-backup
sudo systemctl start folio-backup-restore-check
journalctl -u folio-backup -u folio-backup-restore-check
```

Each writes the time it last passed to `/var/lib/folio-backup/last-success.prom` and `last-restore-check.prom`, which
node_exporter's textfile collector can read. To show them on the System page, set `BACKUP_STATUS_DIR` in Folio's
environment to a folder holding copies Folio's user can read, and restart Folio: node_exporter's textfile directory,
where [the monitoring's cron line](#on-a-systemd-install) copies them, or the same line with a folder of its own, as a
root cron entry in `/etc/cron.d/folio-backup-status`:

```sh
*/5 * * * * root mkdir -p /var/lib/folio-backup-status && cd /var/lib/folio-backup-status && for f in /var/lib/folio-backup/*.prom; do cp "$f" .folio.tmp && mv .folio.tmp "$(basename "$f")"; done
```

The restore check fails when the backup holds more rows of a table than the live database, so rows deleted between
that night's backup and the check, on Sunday at 05:00, show up as a failure: run it again after the next backup to tell
that from a real one.

### The copy on a second machine

[scripts/backup/pull.sh](scripts/backup/pull.sh) runs on a machine you own, such as a home computer, and copies the
repository from the server with rsync over SSH every morning at 06:00. The server holds no key for that machine, so
someone who breaks into the server can't delete or encrypt the copies there. Each copy is checked with
`restic check --read-data-subset=5%` and kept only if the check passes. A copy with fewer than half the snapshots of
the last one, or an older newest snapshot, is set aside too: someone with the server's restic password could empty
the repository and leave a valid one. The 14 newest copies are kept, and the first of each of the last 2 months,
hard-linked, so files that haven't changed take no extra space. With six months of snapshots in each copy, deleted
data stays in the backups for up to eight months, which the privacy page tells readers.

On the second machine, with `rsync`, `ssh` and `restic` installed:

```sh
ssh-keygen -t ed25519 -N '' -f ~/.ssh/folio-pull
mkdir -p ~/.local/share/folio-backup ~/.config/folio-backup ~/.config/systemd/user
cp scripts/backup/pull.sh ~/.local/share/folio-backup/
cp scripts/backup/pull.env.example ~/.config/folio-backup/pull.env
cp scripts/backup/folio-backup-pull.service scripts/backup/folio-backup-pull.timer ~/.config/systemd/user/
```

Put the restic password in a file only you can read, such as `~/.config/folio-backup/restic-password`
(`chmod 600`). Fill in `~/.config/folio-backup/pull.env` with absolute paths: `SERVER=folio-pull@<server>`,
`SSH_KEY` and `RESTIC_PASSWORD_FILE`. Then give the server the public key. `install.sh` adds it to the `folio-pull`
user, which may only run `rrsync -ro` on the repository:

```sh
scp ~/.ssh/folio-pull.pub server:/tmp/folio-pull.pub
scp -r scripts/backup server:/tmp/folio-backup-src
ssh -t server 'sudo sh /tmp/folio-backup-src/install.sh /tmp/folio-backup-src /tmp/folio-pull.pub'
```

Back on the second machine, try one pull, then start the timer. `enable-linger` lets it run while nobody is signed in:

```sh
systemctl --user daemon-reload
systemctl --user start folio-backup-pull
journalctl --user -u folio-backup-pull
systemctl --user enable --now folio-backup-pull.timer
loginctl enable-linger
```

### Restoring

These steps restore a whole site from the newest backup, on the same server or a new one. On a new server, install
Postgres, Folio and its systemd unit first, and create the app's database role, so the restored tables have an owner.

1. Stop Folio, so nothing writes to the database while it's restored: `sudo systemctl stop <the app's unit>`.
2. Find the repository and its password. On a working server, they are `/var/lib/folio-backup/restic` and
   `/etc/folio/restic-password`. If the server's disk was lost, copy the newest copy from the second machine,
   `~/folio-backup-copies/<newest>`, to the server, put the password from your password manager in a file only root
   can read, and use those two paths below.
3. Restore the newest backup into an empty directory:

   ```sh
   sudo restic --repo /var/lib/folio-backup/restic --password-file /etc/folio/restic-password \
     restore latest --tag folio --target /root/folio-restore
   ```

   With an older backup in mind, `restic snapshots --tag folio` lists them; give its ID in place of `latest`.
4. Restore each database. Drop the old one first if it is still there, then create it empty, owned by the app's role,
   and load the dump:

   ```sh
   sudo -u postgres dropdb --if-exists agentic_prod
   sudo -u postgres createdb --owner=<the app's role> agentic_prod
   sudo cat /root/folio-restore/var/lib/folio-backup/dumps/agentic_prod.dump |
     sudo -u postgres pg_restore --exit-on-error --dbname=agentic_prod
   ```

   The dump goes in through `sudo cat`, as the `postgres` user can't read `/root`.

5. Put the files back. Each path in `DIRS` is under `/root/folio-restore` at its full path, with its owners and
   modes:

   ```sh
   sudo rsync -a /root/folio-restore/srv/folio/audiobooks/ /srv/folio/audiobooks/
   ```

   restic restores owners by number, so on a new server, where the app's user may have another one, give the files
   back to it: `sudo chown -R <the app's user>: /srv/folio/audiobooks`.

6. Put the KEK back the same way, where the app's unit reads it (`LoadCredential=`), owned by root and readable by
   root only. Without it, the app starts, but saved API keys can't be read.
7. Start Folio, check that `/healthz` answers `ok`, and sign in.
8. Delete `/root/folio-restore`: it holds the database dumps and the KEK unencrypted.

### Backups with Docker

The scripted setup is for a systemd install. With [Docker](#running-with-docker), the compose file's `backup` profile
saves the database each night:

```sh
docker compose --profile backup up -d
```

Add `COMPOSE_PROFILES=backup` to `.env` (`backup,monitoring` for both) so that every `docker compose up` keeps it.
Once a day after 03:00 UTC it writes `backups/folio-<date>.dump` beside `compose.yaml`, catching up when the machine
was off and trying again 10 minutes after a failure, and after a good dump deletes those over 14 days old. It tells
Folio when the last one succeeded: the System page shows it, and flags one more than 26 hours old. If you added the
cron line these instructions used to give, remove it from your crontab.

The dumps keep the cron line's names, but the container writes them as root, readable by root alone, so copying the
`backups` folder needs `sudo`. The profile saves only the database, unencrypted, on the same disk as Folio. Copy the
`backups` folder, the `audiobooks` volume (`docker compose cp folio:/data/audiobooks ./audiobooks`) and `.env`, which
holds the KEK, to another machine, and keep the copies somewhere private.

To restore, start Postgres alone with `docker compose up -d postgres`, then load a dump through the backup service, in
place of its nightly loop, so it never dumps the empty database first:

```sh
docker compose --profile backup run --rm --entrypoint pg_restore backup -h postgres -U postgres --clean --if-exists --dbname=folio /backups/folio-<date>.dump
```

A dump the old cron line made loads as before:
`docker compose exec -T postgres pg_restore -U postgres --clean --if-exists --dbname=folio < backups/folio-<date>.dump`.
The voices can be downloaded again.

## Availability and recovery

Folio runs on one machine, with one Postgres. systemd restarts a process that crashes within about 3 seconds, and
[two processes](#running-two-processes) let a deploy go without dropping requests. If the machine itself is lost, the
site comes back only by [restoring](#restoring) a backup onto another one. These are the targets that gives:

- **Recovery point: up to 24 hours, about 26½ at worst.** A restore brings back the newest nightly backup (03:30), so
  changes made since are lost. If the server's disk is lost too, the newest copy is the one the second machine pulled at 06:00: a loss
  between 03:30 and 06:00 goes back to the night before, up to about 26½ hours.
- **Recovery time: about 2 hours**, following [Restoring](#restoring) on a server with Postgres, Folio and its unit
  already installed. On a new machine, add the time to install those, and to point the site's DNS at it.

There is no high-availability setup, by choice: one machine is the deployment, and a second one is the operator's
choice and cost.

### A warm standby (not built)

The next step, for a site that needs a recovery point of seconds and a recovery time of minutes, is a second machine
kept in step and ready to take over. In outline:

1. Install the same Postgres major version on the standby, and stream the primary's changes to it: `wal_level =
   replica` and a replication role on the primary, then `pg_basebackup -R` on the standby, which starts it as a
   read-only replica that follows within seconds.
2. Copy the files there too: `AUDIOBOOKS_DIR` with rsync on a timer (or storage both machines mount), and the KEK in
   the standby's credential store.
3. Install Folio on the standby, configured as the primary is, and leave it stopped.
4. To fail over: promote the replica (`pg_ctl promote`, or `select pg_promote()`), start Folio there, and point the
   proxy or DNS at it. Changes since the last file sync, and any not yet streamed, are lost.
5. Afterwards, rebuild the old primary as the new standby, from a fresh `pg_basebackup`.

Keep the nightly backups: a replica copies a mistaken delete as faithfully as anything else.

## Monitoring

Folio can serve [Prometheus](https://prometheus.io) metrics, and [selfhost/monitoring/](selfhost/monitoring/) holds a
Prometheus setup that alerts when the site or one of its jobs fails. All of it is free and runs on your own machines.

### The metrics

Set `METRICS_PORT` (such as `9464`) and `pnpm start` or the Docker image answers `GET /metrics` on that port, on `METRICS_HOST`
(`127.0.0.1` unless set), so only the machine itself can scrape it. With `METRICS_PORT` unset nothing listens, and the
site's own port always answers `/metrics` with 404. The metrics are:

- `http_requests_total{method,route,status}` and `http_request_duration_seconds{method,route}`: each request the app
  answers. `route` is the route the request matched, such as `/read/$book/$part/{-$n}`, never the path, and
  `unmatched` when none did.
- `folio_ai_requests_total{provider,outcome}`: each request Folio's AI features send to Anthropic, OpenAI, Gemini, or a
  reader's own endpoint or your transcription server (both `endpoint`), retries included, with `ok`, `rate_limited`, `auth`, `error` or `cancelled`. `cancelled`
  counts a request the reader stopped and one that timed out, which the providers' libraries stop the same way. The
  check made when a reader saves a key isn't counted.
- `folio_task_runs_total{task,outcome}`, `folio_task_interval_seconds{task}` and
  `folio_task_last_success_timestamp_seconds{task}`: the scheduled tasks the System page lists.
- The Node process's memory, CPU, event-loop lag and garbage collection.

No label holds an account, a book, a path or a key.

### Alerts

[alerts.yml](selfhost/monitoring/alerts.yml) raises five alerts:

| Alert | When |
|---|---|
| `FolioDown` | Prometheus can't reach Folio's metrics for 2 minutes |
| `FolioServerErrors` | More than 5% of requests answer 5xx over 10 minutes, with at least 30 requests, for 5 minutes |
| `FolioTaskLate` | A scheduled task hasn't succeeded for 3 of its intervals |
| `FolioTaskNeverSucceeded` | A scheduled task has run for 3 hours without one success |
| `FolioBackupLate` | No backup has succeeded for 26 hours |

[prometheus.yml](selfhost/monitoring/prometheus.yml) scrapes Folio on `127.0.0.1:9464` and node_exporter on
`127.0.0.1:9100`. A second Folio on the same machine, such as a dev site, needs a `METRICS_PORT` of its own, added as
a second target. [alertmanager.yml](selfhost/monitoring/alertmanager.yml) sends alerts nowhere until you give its
receiver an email address (through the SMTP server your mail already uses) or a webhook.

### On a systemd install

```sh
sudo apt install prometheus prometheus-alertmanager prometheus-node-exporter
sudo cp selfhost/monitoring/prometheus.yml selfhost/monitoring/alerts.yml /etc/prometheus/
sudo cp selfhost/monitoring/alertmanager.yml /etc/prometheus/alertmanager.yml
sudo systemctl restart prometheus prometheus-alertmanager
```

Set `METRICS_PORT=9464` in Folio's environment and restart it. The backup's state directory is closed to other users,
since it holds the dumps, so copy its two `.prom` files to node_exporter's textfile directory with a root cron entry
in `/etc/cron.d/folio-backup-metrics`. Each is copied under another name and then renamed, so node_exporter never
reads half a file:

```sh
*/5 * * * * root cd /var/lib/prometheus/node-exporter && for f in /var/lib/folio-backup/*.prom; do cp "$f" .folio.tmp && mv .folio.tmp "$(basename "$f")"; done
```

### With Docker

Set `METRICS_PORT=9464` in `.env`, put the `monitoring` folder beside `compose.yaml`, give `alertmanager.yml` a
receiver, and start the `monitoring` profile:

```sh
docker compose --profile monitoring up -d
```

Prometheus and Alertmanager share Folio's network, so they publish no port. Add `COMPOSE_PROFILES=monitoring` to
`.env` so that every `docker compose up` starts them again with Folio. To see the alerts firing, run
`docker compose exec prometheus wget -qO- http://127.0.0.1:9090/api/v1/alerts`. A Docker install has no
node_exporter, so `FolioBackupLate` never fires there: the System page flags a late backup from the `backup` profile
instead.

### A check from outside

Prometheus runs on the server it watches, so it can't say when the whole machine is down. Run
[Uptime Kuma](https://github.com/louislam/uptime-kuma), which is free and self-hosted, on another machine, such as the
one that keeps the backup copies, and point an HTTP monitor at `https://<your site>/healthz`, which answers 200 while
Folio and its database are up.

## Single sign-on

Folio can sign readers in through an OpenID Connect provider, such as Authentik or Keycloak, beside passwords and
passkeys. It's off unless `OIDC_ISSUER` is set. At the provider, make a client with the redirect URI
`<APP_ORIGIN>/oidc/callback`, such as `https://folio.example.org/oidc/callback`, and the scopes `openid`, `email` and
`profile`.

| Setting | What it does | Default |
|---|---|---|
| `OIDC_ISSUER` | The provider's issuer URL, exactly as its discovery document gives it: `https://`, or `http://localhost` and `http://127.0.0.1` outside production | Unset, which turns single sign-on off |
| `OIDC_CLIENT_ID` | Folio's client id at the provider. Required with `OIDC_ISSUER` | Unset |
| `OIDC_CLIENT_SECRET` | The client's secret, or the `oidc_client_secret` credential | Unset, which makes a public client that authenticates with PKCE alone |
| `OIDC_NAME` | What the button says after "Sign in with" | `single sign-on` |
| `OIDC_LINK_BY_EMAIL` | Whether a first sign-in links the one account whose confirmed email matches the provider's verified email | `false` |
| `OIDC_NEW_ACCOUNTS` | Whether a first sign-in that links no account makes a new member, with no password | `false` |
| `OIDC_GROUPS_CLAIM` | The claim that lists the reader's groups, in the ID token or UserInfo | `groups` |
| `OIDC_ADMIN_GROUPS` | Comma-separated groups whose readers are admins, and everyone else a member | Unset, which leaves roles to the Users page |
| `OIDC_ALLOWED_GROUPS` | Comma-separated groups allowed to sign in, link and confirm changes with single sign-on | Unset, which allows everyone the provider lets through |

The defaults are the safe ones. With them, single sign-on signs in only readers who already have an account and have
linked it in the Single sign-on section of their account page, which asks for their password first. Nothing is linked
or made for anyone else.

- `OIDC_LINK_BY_EMAIL=true` trusts the provider to verify addresses. Folio links an account when the provider says
  `email_verified: true` and exactly one enabled account has that confirmed address. Turn it on only if your provider
  never lets a user set an address they haven't proved. It never links an admin or an auditor: they link single
  sign-on from their account page, which asks for their password. A sign-in that matches one of them is refused, makes
  no new account even with `OIDC_NEW_ACCOUNTS=true`, and shows on the Activity page as `identity.link_refused`. A
  member linked by email who is later made an admin or auditor is refused the same way, until they link again from
  their account page.
- `OIDC_NEW_ACCOUNTS=true` makes an account for anyone the provider signs in. `SIGNUP` doesn't govern these accounts,
  only password sign-up and invites, so narrow it with `OIDC_ALLOWED_GROUPS`. The accounts have no password. To change
  their email, add a passkey or delete themselves, readers confirm by signing in at the provider again, so they can't
  unlink it until they set a password.
- With `OIDC_ADMIN_GROUPS` set, roles follow the groups at each single sign-on, and only then: password and passkey
  sign-ins leave them alone. The groups say only who is an admin, so an auditor stays one. The last enabled admin is
  never made a member.
- Password and passkey sign-in stay on, so an admin can still get in while the provider is down.

**Authentik.** Make an OAuth2/OpenID provider with the client type Confidential, the redirect URI above (strict), and
the default scope mappings for `openid`, `email` and `profile`, then an application that uses it. `OIDC_ISSUER` is
`https://<authentik>/application/o/<application slug>/`, with the trailing slash. Authentik's `profile` scope sends
the user's group names in `groups`, so `OIDC_GROUPS_CLAIM` can stay unset.

**Keycloak.** In the realm, make an OpenID Connect client with Client authentication and Standard flow on, and the
redirect URI above as a valid redirect URI. `OIDC_ISSUER` is `https://<keycloak>/realms/<realm>`. Keycloak doesn't
send groups by default: in the client's dedicated scope, add a Group Membership mapper with the token claim name
`groups` and Add to ID token on. Turn Full group path off to get names like `admins`; with it on they come as
`/admins`.

## Running Folio for other people

The legal text is agenticlibrary.app’s own. Before you open your copy to other people, rewrite these for your own
service:

- [src/routes/terms.tsx](src/routes/terms.tsx);
- [src/routes/privacy.tsx](src/routes/privacy.tsx);
- [src/routes/copyright.tsx](src/routes/copyright.tsx);
- [src/routes/delete-account.tsx](src/routes/delete-account.tsx), which Google Play links to for the Android app;
- the © line in [src/client/features/home/HomeFooter.tsx](src/client/features/home/HomeFooter.tsx).

[docs/data-inventory.md](docs/data-inventory.md) lists what Folio keeps, table by table and outside the database, for how
long, and what deleting an account and the data download cover, to check your privacy page against and to answer a
reader's request.

Then:

- Set `SITE_CONTACT` to where readers can reach you, and `SOURCE_URL` to your copy of the code, which the footers link.
- `SIGNUP=open` needs mail (`MAIL_TRANSPORT`), and in production `SITE_CONTACT` too.
- `/third-party-licenses.txt` lists the licences of the code sent to browsers. `pnpm build` writes it, and names your
  source in it when `SOURCE_URL` is set for the build as well.

### The client's address

The sign-in limits, the activity log and each session's IP use the client's address. Folio takes it from the
`X-Real-IP` header only when the request comes from a proxy listed in `TRUSTED_PROXIES` (`127.0.0.1,::1` unless set;
the Docker compose file adds `172.16.0.0/12` and `192.168.0.0/16`, where Docker's default address pools put the
bridge gateway that a proxy on the same machine connects from). From anywhere else, `X-Real-IP` is ignored and the
connection's own address counts. So:

- The proxy must **set** `X-Real-IP` to the address it saw, replacing any the client sent. In nginx that is
  `proxy_set_header X-Real-IP $remote_addr;`, as in [selfhost/nginx/folio.conf](selfhost/nginx/folio.conf). A proxy
  that passes the client's header on lets anyone pick their address.
- **Behind Cloudflare**, nginx's `$remote_addr` is Cloudflare's address. Have nginx take the client's from
  `CF-Connecting-IP`, but only from Cloudflare: `real_ip_header CF-Connecting-IP;` with a `set_real_ip_from` line for
  each of [Cloudflare's ranges](https://www.cloudflare.com/ips/). Then `$remote_addr` is the reader's address.
- **A proxy on another machine**: set `TRUSTED_PROXIES` to its address, as Folio sees it. With Docker and
  `FOLIO_BIND`, set `TRUSTED_PROXIES=<its address>` in `.env`, so the default ranges, which other machines on your
  network may be in, are no longer trusted. If Docker hands Folio every connection from its gateway instead of the
  client's own address (rootless Docker's default port driver does), list nothing else there: Folio can't tell readers
  apart then, so put the proxy on the same machine.
- To check, sign in as an admin and open `/account/activity`: your `login.succeeded` should show your own address,
  not the proxy's.

## API

Folio has a JSON API under `/api/v1/` for scripts, apps and AI agents. It answers for one account: the books, reading
progress, highlights, shelves, handwritten notes and flashcards of whoever the token belongs to. It can also add and
change highlights, saved articles and shelves. It needs an account, as reading in the app does.

**Make a token.** On the account page, under Access tokens, choose **Make a token**: give it a name, a lifetime of 1 to
30 days and a scope, and confirm with your password. The token (`folio_at_…`) is shown once, so copy it then. A script
can also make one with `POST /api/tokens` and the username and password in a JSON body:

```sh
curl -X POST https://agenticlibrary.app/api/tokens -H 'content-type: application/json' \
  -d '{"username":"you","password":"…","name":"My script","expiresInDays":30,"scope":"read"}'
```

With two-step sign-in on, add `"code"`: the six digits your authenticator app shows, or a recovery code. Without it, the
answer is `401` with `{"error":"code_required"}`. Making a token on the account page needs no code.

A token ends at the end of its lifetime, after 7 days without use, when you revoke it on the account page, or when you
change your password or sign out everywhere else. An account has at most 10.

**Scopes.** A `read` token (the default) reads, and can revoke itself but change nothing else. A `write` token can
also make, change and delete your highlights, saved articles and shelves, and revoke your other tokens.
A token without the scope an endpoint needs gets `403` with `{"error":"insufficient_scope"}` and a
`WWW-Authenticate: Bearer error="insufficient_scope"` header.

**Sending it.** Put the token in the `Authorization` header: `Authorization: Bearer folio_at_…`. Without one, or with
one that has ended, the answer is `401` with a `WWW-Authenticate` header. The API also answers to the session cookie,
for trying it in the browser you're signed in with; it can change things only from Folio's own pages.

**Pacing.** Each account can make 600 reads and 600 writes an hour, counted apart, by token and cookie together. Past
either, the answer is `429` with `{"error":"limited","retryAt":"…"}` and a `Retry-After` header in seconds.

**Endpoints.** Every answer is JSON. A list is `{ "items": [...], "next": ... }`, where `next` is the cursor for the
next page, or `null` on the last. Links in answers are absolute. A parameter an endpoint doesn't take, or a bad value,
is `400` with `{"error":"invalid"}`.

**OpenAPI.** [`/api/v1/openapi.json`](https://agenticlibrary.app/api/v1/openapi.json) describes every endpoint below and
the token endpoints as an OpenAPI 3.1 document: their parameters, answers, refusals, and the token's scopes. It needs no
token, and opens in any OpenAPI viewer, such as Swagger Editor or Scalar, or a client generator. It's built from the
same schemas the code answers with ([src/shared/api/v1.ts](src/shared/api/v1.ts)), and the tests check every answer
against it.

| Endpoint | Answers | Query |
|---|---|---|
| `GET /api/v1/books` | Your own books, audiobooks and articles, newest first, then the library's books you haven't removed: each with where you are, when you finished it, when you archived it if it's an article, and how many highlights and cards it has | none |
| `GET /api/v1/books/<book>` | One book, with its chapters. A book that isn't yours, isn't ready or doesn't exist is `404` | none |
| `GET /api/v1/progress` | Where you are in each book, newest first, up to 50 | none |
| `GET /api/v1/highlights` | Your highlights with their notes, tags, colours and styles, oldest change first | `book` (a book slug), `updatedAfter` (an ISO time), `cursor`, `limit` (1 to 200, 100 by default) |
| `GET /api/v1/highlights/<id>` | One highlight | none |
| `GET /api/v1/shelves` | Your shelves by name, each with its books: the ones put on it, or the ones a smart shelf's rules pick now | none |
| `GET /api/v1/shelves/<id>` | One shelf | none |
| `GET /api/v1/cards` | Your flashcards, oldest first | `book`, `due=true` for the cards due now, `cursor`, `limit` (1 to 200, 100 by default) |
| `GET /api/v1/notes` | Your handwritten notes, newest change first, without their pages | none |
| `GET /api/v1/notes/<id>` | One note, with its pages of strokes and each page's template | none |

A book is named by its slug: `u-` and an id for your own, the library's slug otherwise, as in
`pride-and-prejudice`.

```sh
TOKEN=folio_at_…
curl -H "Authorization: Bearer $TOKEN" https://agenticlibrary.app/api/v1/books
curl -H "Authorization: Bearer $TOKEN" https://agenticlibrary.app/api/v1/books/pride-and-prejudice
curl -H "Authorization: Bearer $TOKEN" https://agenticlibrary.app/api/v1/progress
curl -H "Authorization: Bearer $TOKEN" "https://agenticlibrary.app/api/v1/highlights?limit=2"
curl -H "Authorization: Bearer $TOKEN" "https://agenticlibrary.app/api/v1/highlights?limit=2&cursor=<next>"
curl -H "Authorization: Bearer $TOKEN" "https://agenticlibrary.app/api/v1/highlights?updatedAfter=2026-12-01T00:00:00Z"
curl -H "Authorization: Bearer $TOKEN" "https://agenticlibrary.app/api/v1/cards?due=true"
curl -H "Authorization: Bearer $TOKEN" https://agenticlibrary.app/api/v1/notes
curl -H "Authorization: Bearer $TOKEN" https://agenticlibrary.app/api/v1/notes/<id>
```

**Changing things.** These need a `write` token, and take a JSON body where one is shown.

| Endpoint | Does | Body |
|---|---|---|
| `POST /api/v1/highlights` | Highlights a passage, found by its words | `book`, `text`, and any of `before`, `after`, `color`, `style`, `note`, `tags`, `id` |
| `PATCH /api/v1/highlights/<id>` | Changes a highlight | Any of `color`, `style`, `note`, `tags` |
| `DELETE /api/v1/highlights/<id>` | Deletes it | none |
| `POST /api/v1/articles` | Saves a web page as an article | `url`, and either of `html`, `title` |
| `PATCH /api/v1/articles/<book>` | Archives an article or moves it back, and marks it read or unread | `archived`, `read` |
| `DELETE /api/v1/articles/<book>` | Deletes it | none |
| `POST /api/v1/shelves` | Makes a shelf | `name`, and either `book` or a smart shelf's `rules` |
| `PATCH /api/v1/shelves/<id>` | Renames a shelf, or gives a smart one other rules | `name` or `rules` |
| `DELETE /api/v1/shelves/<id>` | Deletes it; its books stay in your library | none |
| `PUT` or `DELETE /api/v1/shelves/<id>/books/<book>` | Puts a book on a shelf, or takes it off | none |

```sh
send() { curl -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' "$@"; }
send https://agenticlibrary.app/api/v1/highlights \
  -d '{"book":"pride-and-prejudice","text":"a single man in possession of a good fortune","tags":["openings"]}'
send -X PATCH https://agenticlibrary.app/api/v1/highlights/<id> -d '{"note":"The first line","color":"blue"}'
send https://agenticlibrary.app/api/v1/articles -d '{"url":"https://example.com/a-long-read"}'
send -X PATCH https://agenticlibrary.app/api/v1/articles/<book> -d '{"archived":true,"read":true}'
send https://agenticlibrary.app/api/v1/shelves -d '{"name":"To read","book":"pride-and-prejudice"}'
send -X PUT https://agenticlibrary.app/api/v1/shelves/<id>/books/<book>
```

**A highlight is found by its words**, so a script needs no positions in the book. Spacing, line breaks, soft hyphens,
and the kind of quotes and dashes don't matter, case does, and the passage must be on one page of the book as Folio
shows it. A note's number in the middle of the passage is part of its words. What is kept is the book's own wording. Words the book doesn't have are `422` with
`{"error":"passage_not_found"}`. Words it has more than once are `409` with `passage_ambiguous` and up to ten `matches`,
each with the text `before` and `after` it: send the highlight again with one's `before` and `after`. Sending the same
highlight twice makes one, and the second answer is `200`, not `201`. Give an `id` of your own, a UUID, and that holds
even after the first has been changed.

**An article is saved on the server**, with no browser open, and can be read, searched and highlighted as soon as the
answer comes. Folio fetches the page from its address, or reads the `html` you send, up to 5 MB, for a page only you can
open; it still fetches the pictures. The whole body can be 6 MB, so send a long page in another script as UTF-8, not
as `\u` escapes (in Python, `json.dumps(body, ensure_ascii=False)`). An address saved already is answered as it is, with `200`. The Articles page
redraws a picture to fit; the API can't, so it keeps only JPEG and PNG pictures within Folio's size (1600 pixels wide,
4800 high and 900 KB), leaves out the rest with their captions kept, and says how many in `picturesLeftOut`. A page that
can't be fetched is `422` with `unfetchable` and the `reason`, and one with no article in it `422` with `no_article`.
Saving counts toward the 60 pages fetched and 60 articles saved an hour that the app has too, and a busy server answers
`503` with `{"error":"busy"}`: try again shortly.

A highlight or an article made here goes where the app's own go: to your [webhooks](#webhooks), highlights to Readwise,
and articles to your AI model for a summary if you turned summaries on.

To keep a copy of your highlights in step, save the newest `updatedAt` you've seen and ask with `updatedAfter` next
time, following `next` until it's `null`. A deleted highlight or card doesn't show up as a change, so re-read the full
list now and then to notice deletions, or have a [webhook](#webhooks) tell you of each deleted highlight.

The shapes under `/api/v1/` won't change in a way that breaks a client: fields may be added, but none is renamed,
removed or given a new meaning. A breaking change gets `/api/v2/`.

## Webhooks

The API answers when you ask; a webhook tells you. Give Folio an address, and it sends a POST there seconds after you
change a highlight or save an article. Anything that takes a POST works: Zapier’s “Webhooks by Zapier” trigger, Make, n8n,
Home Assistant, or a script of your own.

**Add one.** On the Webhooks page (`/account/webhooks`), give the address, choose the events and confirm with your
password. Folio then shows the webhook’s signing secret (`whsec_…`) once, so copy it then. An account has at most 5.
**Send test** sends a `ping` at once and says whether it arrived, up to 10 an hour, and the page lists each webhook’s
last 20 deliveries.

**Events.** Every body is `{ "type": …, "timestamp": …, "data": … }`, where `timestamp` is when it happened.

| `type` | When | `data` |
|---|---|---|
| `highlight.created` | You make a highlight, in the app or through the [API](#api) | The highlight, as `GET /api/v1/highlights` answers it |
| `highlight.updated` | You change its colour, style, note or tags. Changes made seconds apart can come as one | The same |
| `highlight.deleted` | You delete it, alone or with the rest of its book’s | `{ "id": …, "book": … }` |
| `article.saved` | You save an article, from its address, a feed, a newsletter or the API | The article, as `GET /api/v1/books` lists it |
| `ping` | You press Send test | `{}` |

```json
{
  "type": "highlight.deleted",
  "timestamp": "2026-12-15T09:00:00.000Z",
  "data": { "id": "5abe8b6d-7f9c-4d34-8f6a-8b0c2d4e6f7a", "book": "pride-and-prejudice" }
}
```

A highlight or article is read when it is sent, so it is as it stands then, and one already deleted isn’t sent.
Deliveries can arrive out of order: go by a highlight’s `updatedAt`, and treat a deleted one as gone for good. Deleting
a whole book or your account sends nothing.

**Check the signature.** Requests follow [Standard Webhooks](https://www.standardwebhooks.com), so its libraries verify
them with the secret. Each has three headers:

- `webhook-id`: the message’s id, the same on every try, so you can ignore one you’ve already handled.
- `webhook-timestamp`: when this try was sent, in seconds since 1970. Refuse one more than a few minutes old.
- `webhook-signature`: `v1,` and the base64 HMAC-SHA256 of `<id>.<timestamp>.<body>`, with the part of the secret after
  `whsec_`, base64-decoded, as the key.

```python
import base64, hashlib, hmac

def is_from_folio(secret, headers, body):  # body: the raw bytes, before parsing them
    key = base64.b64decode(secret.removeprefix("whsec_"))
    signed = f"{headers['webhook-id']}.{headers['webhook-timestamp']}.".encode() + body
    expected = "v1," + base64.b64encode(hmac.new(key, signed, hashlib.sha256).digest()).decode()
    return hmac.compare_digest(expected, headers["webhook-signature"])
```

**Answer, retries and pausing.** Answer with any 2xx within 10 seconds; the body is ignored. After anything else, a
redirect included, Folio tries again after 1, 5 and 30 minutes, then 2, 6, 12 and 24 hours: eight tries over about two
days. On a `429` or `503` it waits at least as long as `Retry-After` asks, up to a day. Events go to an address one at
a time. When a last try fails and the address took nothing else in those two days, the webhook is paused; a `410` pauses
it at once, and so do 20,000 events waiting. Resetting your password pauses them all, in case someone else added one. A
paused webhook queues nothing new. **Resume** sends what was still waiting, and what failed in the last seven days.

The address must be public and `https://`, unless whoever runs the server [allows private
ones](#readers-webhooks).

## E-readers (OPDS)

Folio serves an OPDS 1.2 catalogue at `/opds`, such as `https://agenticlibrary.app/opds`, so an e-reader app can
browse your books and download them. It lists one reader's own books and articles, never anyone else's and never the
library's own books, so it needs an account and a key like any other way in. Audiobooks aren't in it.

**Make a key.** On the account page, under E-readers (OPDS), choose **Make a key**: give it a name, such as the
device it's for, and confirm with your password (or, for an account with no password, at your single sign-on
provider). The key (`folio_ek_…`) is shown once, so copy it then. An account has at most 5. A key ends when you
revoke it, after 180 days without use, or when you change your password or sign out everywhere.

**Add the catalogue.** The app signs in with HTTP Basic: your username, and the key as the password.

- **KOReader**: in the file browser's search menu, choose OPDS catalog, then add a catalog with the address, your
  username, and the key as the password.
- **Thorium**: under Catalogs, add an OPDS feed with the address. Thorium asks for the username and password when
  it first opens it.
- **Readest**: add an OPDS catalog from the library with the address, your username, and the key as the password.

The catalogue has Books (newest first), Articles and Shelves, 50 to a page, with covers. Choosing a book downloads its
EPUB, which counts toward the 30 book downloads an hour, as it does on a book's page. Each request counts toward the
same 600 an hour as the [API](#api).

If you run Folio yourself, serve it over HTTPS: Basic sign-in sends the key with every request.

**KOReader progress sync.** Folio also runs a KOReader sync server at `/koreader`, so KOReader's place in a book
stays in step with Folio's. In KOReader, open a book, then choose Progress sync, then Custom sync server, and give it
the address with `/koreader`, such as `https://agenticlibrary.app/koreader`. Sign in with your username and an
e-reader key as the password. Keys made before progress sync came in are marked "OPDS only" on the account page; make
a new one. Choose Binary as the document matching method; Filename works too.

KOReader finds a book by a fingerprint of its file, so it syncs EPUB and PDF books you imported from the same file it
opens. Folio takes the fingerprint when you import the file and never keeps the file itself. To link a book imported
before this, choose its file again under KOReader on the book's page. A place from KOReader moves Folio to the same
chapter, at the same share of the way through it; a place read in Folio goes back to KOReader as the start of that
chapter's file in an EPUB, or the page in a PDF. It keeps your place, not highlights or notes. Requests count toward
600 an hour per key.

## Use Folio from an AI agent

Folio serves an [MCP](https://modelcontextprotocol.io) server at `/api/mcp`, over the Streamable HTTP transport, so an
AI agent can read your library, search it and ask about your books, and, if you let it, save highlights, articles and
shelves. An app that can sign you in needs only that address. Anything else takes an access token from the
[API](#api).

**Connect Claude.** On claude.ai or in the Claude apps, open the settings for connectors, add a custom connector, and
give it `https://<your Folio>/api/mcp`. Leave the client ID and secret empty. Claude opens a page of your Folio that
says which site wants in, to which account, and what it may do: choose **Read only** or **Read and write**, type your
password, and allow it. The connection is listed on your account page, under **Connected apps**, with when it was last
used. It ends when you disconnect it there, after 30 days unused, or when you change your password or sign out
everywhere.

Claude's servers make the requests, not your computer, so your Folio has to be reachable from the internet, over https.
If a firewall or a proxy stands in front, let `/api/mcp`, `/oauth/token` and everything under `/.well-known/` through to
Folio. A request refused for coming from a page that isn't Claude's or Folio's leaves `mcp origin refused` in the log.

**Connect Claude Code.** It can sign in the same way, from your own computer:

```sh
claude mcp add --transport http folio https://<your Folio>/api/mcp
```

Then run `/mcp` in Claude Code and choose to sign in. Or give it a token, made on the account page (see [API](#api)),
read-only unless you want it to write:

```sh
claude mcp add --transport http folio https://<your Folio>/api/mcp --header "Authorization: Bearer folio_at_…"
```

**Connect anything else.** A client that signs in has to describe itself with a
[client ID metadata document](https://datatracker.ietf.org/doc/draft-ietf-oauth-client-id-metadata-document/); Folio
doesn't register clients. Any other that takes a remote MCP server by URL takes the same address, and a token as a
header. Most read a config like this one, though the key names differ a little from client to client:

```json
{
  "mcpServers": {
    "folio": {
      "type": "http",
      "url": "https://<your Folio>/api/mcp",
      "headers": { "Authorization": "Bearer folio_at_…" }
    }
  }
}
```

The server takes a token or a connection, not the session cookie, and keeps no session between requests. A connection
works only here, not on the rest of the API. Each request counts toward the API's 600 reads an hour, and each call of a
tool that writes toward its 600 writes too. The answers to a missing or ended token, a request from another site's page
and too many requests are `401`, `403` and `429`.

**Tools.** Each answers for your account only, with absolute links: as JSON, but for `ask_book`, which answers text. A
book that isn't yours is a tool error the agent can read, not a failure.

| Tool | Does | Input |
|---|---|---|
| `list_books` | Your books, as `GET /api/v1/books` answers them | none |
| `get_book` | One book with its chapters and your place | `book` |
| `get_reading_progress` | Where you are in each book | none |
| `list_highlights` | Your highlights with their notes, tags, colours and styles, oldest change first | `book`, `updatedAfter`, `cursor`, `limit` |
| `list_cards` | Your flashcards, oldest first | `book`, `due`, `cursor`, `limit` |
| `list_notes` | Your handwritten notes' titles, dates and links, without the handwriting | none |
| `list_shelves` | Your shelves and the books on them | none |
| `search_library` | Words across your own books and articles, highlights, flashcards and notes | `query`, `kinds`, `limit` |
| `search_book` | Up to 40 places in a book that match the words, as the reader's search finds them | `book`, `query` |
| `ask_book` | An answer to a question about a book, with the pages it cites | `book`, `question` |

With a read and write token or connection there are five more. None of them deletes a book, a highlight, an article or a
shelf, but `update_highlight` can replace or clear a highlight's note and tags, and Folio keeps no older ones.

| Tool | Does | Input |
|---|---|---|
| `save_highlight` | Highlights a passage, found by its words | `book`, `text`, `before`, `after`, `color`, `style`, `note`, `tags` |
| `update_highlight` | Changes a highlight's colour, style, note or tags | `id`, and any of `color`, `style`, `note`, `tags` |
| `save_article` | Saves a web page to your articles | `url` |
| `create_shelf` | Makes a shelf, with a book on it when you name one | `name`, `book` |
| `set_shelf_book` | Puts a book on a shelf, or takes it off | `shelf`, `book`, `on` |

`search_library` finds text in your own books and articles only, at most three pages of each; for a catalogue book, use `search_book`. Both search
whole books, as the reader's search does, so a hit can come from past your place.
`ask_book` is Ask the book: it runs on your own Anthropic or OpenAI key and the model you chose, and counts toward the
same 60 questions an hour as the Ask panel, so an agent can spend them on your key until you end its access. It reads the
book only up to your saved place in Folio, never past it, so open the book in Folio first; with no saved place it says so
instead of guessing. Each question is recorded in your activity log, which your data's download includes, with the token
or app that asked it.

Text in a book or an article can try to steer the agent that reads it. With read and write, that could make it add or
change things in your library, or save an address with something of yours in it, so allow writing only to an agent you
watch. An article it tried to save and couldn't is in your activity log, with its site; one it saved is in your articles.

## Android app

`android/` is Folio as an Android app: a Trusted Web Activity, a small wrapper that opens the live site full screen in
the browser already on the phone, with that browser's sign-ins, passkeys, downloads and offline copies. It also takes
books and links shared from other apps, and opens links to the site. A change to the site reaches the app at once, so
the app itself changes only for its icon, name, links, share types or Android version.

### Building it

It needs a JDK, 21 or newer, and the Android SDK with platform 37. Android Studio has both; on the command line, point
`JAVA_HOME` and `ANDROID_HOME` at them. From `android/`:

```sh
./gradlew assembleDevDebug                       # an APK to install: app/build/outputs/apk/dev/debug/
./gradlew bundleProdRelease lintProdRelease      # the bundle Google Play takes
```

There are two flavours: `prod` opens agenticlibrary.app, and `dev`, "Folio Dev", opens dev.agenticlibrary.app and can be
installed beside it. CI builds both. `tests/repo/android.test.ts` keeps the share types, start page and colours the same
as the site's web manifest.

### Trusting the app: `ANDROID_APPS`

The browser hides its address bar only when the site names the app and the key it is signed with. `ANDROID_APPS` is that
list, `<package>=<SHA-256 fingerprint>` separated by commas, with one entry for each key:

```sh
ANDROID_APPS=app.agenticlibrary=AB:CD:…,app.agenticlibrary=12:34:…
```

The site then serves it at `/.well-known/assetlinks.json`, and answers 404 there while it is unset. A missing or wrong
fingerprint does no more than leave the address bar showing. Never take one out while anyone may have an app signed with
that key.

### Publishing it

Releases go to Google Play from the owner's machine, never from CI, which holds no secrets. The upload key's settings
are read from `~/.config/folio-android/keystore.properties` (or the file `FOLIO_ANDROID_SIGNING` names) and the Play
service account's key from `~/.config/folio-android/play-service-account.json` (or `PLAY_SERVICE_ACCOUNT`). Without the
first, a release is built unsigned.

To release: raise both lines in `android/version.properties`, as a `versionCode` can never be used twice, write what's
new in `android/play/<language>/whats-new.txt`, and then:

```sh
(cd android && ./gradlew bundleProdRelease)
pnpm android:publish upload --track internal                          # try it on a phone first
pnpm android:publish promote --from internal --to production --rollout 0.2
pnpm android:publish promote --from production --to production        # raise it to everyone
```

`pnpm android:publish check` signs in and shows what is on each track, `fingerprints <versionCode>` prints the key Play
signs that version with, for `ANDROID_APPS`, and `listing` sends the store page's text and pictures from `android/play/`.
Play may sign with more keys than its API lists, such as two more for Android 17 and newer. To see them all, download the
universal APK from Play Console's App bundle explorer, run `apksigner verify --print-certs` on it, and add every signer
but the source stamp.

### Making your own

For your own Folio, change the `prod` flavour's host and label and the `applicationId` in `android/app/build.gradle.kts`
to yours, sign it with your own key, and set `ANDROID_APPS` on your server to your package and that key's fingerprint
(`keytool -list -v -keystore <your keystore>`). You can install the APK on your phone without Google Play.

## Contributing

Contributions are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) says how to set up, test and send a pull request. Everyone
taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems privately, as
[SECURITY.md](SECURITY.md) describes, not in an issue.

For Folio's AI quality engineering, adversarial red-teaming, and OpenTelemetry observability suite, see
[tests/ai-quality/README.md](tests/ai-quality/README.md).

## Licence

Folio is released under the [MIT licence](LICENSE).

The Folio voice’s worker includes espeak-ng and piper-phonemize, compiled to WebAssembly, which are under the GPL-3.0.
Their source is offered on the site’s Credits page and in `/third-party-licenses.txt`. Folio’s own code stays MIT.
