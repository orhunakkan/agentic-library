# Translating Folio

Folio's interface is in English, Spanish and German. This page is for anyone who writes or checks a translation,
person or agent. How text is marked for translation in the code is in [CONTRIBUTING.md](CONTRIBUTING.md#translations).

## The catalogues

Each language has a catalogue, `src/locales/<locale>/messages.po`, in Gettext PO with ICU messages. English
(`src/locales/en/`) is the source. `en-XA` is a pseudo-locale made from the English when it's compiled, for finding
text that was never marked; it holds no translations of its own. `lingui.config.ts` lists the catalogues, and
`OFFERED_LOCALES` in `src/shared/i18n/locales.ts` lists the languages a reader is offered.

A message with no translation shows in English, never as an id.

## The commands

```
pnpm i18n:extract                      Write every marked message into every catalogue
pnpm i18n:todo es de                   Print the next 150 messages either language lacks, as JSON
pnpm i18n:todo es --limit 40           The next 40
pnpm i18n:fill es translations.json    Write the translations in a file of { "<id>": "<translation>" }
```

`i18n:todo` lists each message's `id`, its English `message`, its `context` when it has one, the developer's
`comments`, and the `files` it's in, ordered by file. Read those files when the English could mean two things.

`i18n:fill` writes each translation that passes the checks below and lists every other one with the reason, so fix
those and fill them again. It never writes a message found only on the legal pages.

## The checks

`pnpm i18n:fill` and `tests/repo/i18n-translations.test.ts` hold every translation to the same rules
(`scripts/i18n/check-message.ts`):

- The ICU parses.
- Every argument of the English, such as `{title}` or `{count}`, is there, of the same kind, and none is added.
- Every tag of the English, `<0>…</0>` or `<1/>`, is there, none is added, and each pair closes within its own plural
  form.
- A plural has every form the language uses for the numbers 0 to 999, and none it doesn't: `one` and `other` in
  Spanish and German. Spanish may add `many`, which it uses from a million. `=0` and the like only where the English
  has them.
- No space is added or lost at either end, and “Folio” is kept.
- German uses „…“, never ”.

For a language that's offered, the test also fails on any message without a translation, outside the legal pages.
So an English string added without its Spanish and German fails the pre-commit hook and CI. Changed English is a new
message, so a translation can't go stale unseen.

If you can't write one of the languages, open your pull request without it and say so: the maintainer fills it before
merging.

## The legal pages

The privacy policy, the terms, the copyright policy and the credits stay in English, which is the version that
counts, until the site's owner has reviewed a translation. On a page in another language, their title, date and a
note saying the page is in English are translated; the rest shows in English, marked `lang="en"`. Their messages are
left empty in every catalogue, and the commands skip them.

## Adding a language

1. Add the locale to `locales` in `lingui.config.ts`, and run `pnpm i18n:extract`.
2. Work through `pnpm i18n:todo <locale>` and `pnpm i18n:fill`. A language that isn't offered is held only to the
   checks, so it can land part by part.
3. Have someone else proofread it by area, beside the English, against the glossary.
4. Add it to `OFFERED_LOCALES`, to the table in `public/offline.html`, and to the translation issue form
   (`.github/ISSUE_TEMPLATE/translation.yml`).

## Tone

Short, calm and friendly, in plain words, as the English is. Sentence case. No exclamation marks the English lacks.
Address the reader informally: `tú` in Spanish, `du` in German, with `du`, `dich` and `dein` in lower case.

Spanish uses words understood in Spain and Latin America, such as “archivo” and “dispositivo”.

Keep as they are: Folio, X-Ray, Readwise and other product names; code; file formats such as EPUB and PDF; and the
activity log's event codes, such as `login.failed`.

## Glossary

| English | Spanish (`es`) | German (`de`) |
|---|---|---|
| you | tú | du, lower case |
| quotation marks | “…” | „…“ |
| library, shelf | biblioteca, estantería | Bibliothek, Regal |
| series, streak | serie, racha | Reihe, Tage in Folge |
| highlight, note, bookmark | subrayado, nota, marcador | Markierung, Notiz, Lesezeichen |
| flashcard, quiz | tarjeta, cuestionario | Karteikarte, Quiz |
| sign in, sign up, account | iniciar sesión, crear cuenta, cuenta | anmelden, registrieren, Konto |
| Ask (the feature) | Preguntar | Fragen |
| audiobook, read aloud | audiolibro, leer en voz alta | Hörbuch, vorlesen |
| API key, passkey | clave de API, llave de acceso | API-Schlüssel, Passkey |
