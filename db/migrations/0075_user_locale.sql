-- users.locale: the language a reader chose for Folio's own pages on the account page (#155), a locale with a
-- catalogue in src/locales/, such as 'en'. Null, the default, follows the browser's Accept-Language. A value whose
-- catalogue is later removed is ignored, so the page falls back as if it were null.
--
-- Rolling back is safe: the column is new and nullable, and the previous release never reads it.
alter table users add column locale text
  check (char_length(locale) <= 35 and locale ~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$');
