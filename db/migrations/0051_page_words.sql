-- The words on each screen page of a chapter, in page order, for the reader's time left
-- (src/shared/content/page-words.ts). The import counts them from now on. The backfill below counts them in SQL,
-- which can differ from the import's count by a word or two a page. Null only for a chapter an older server wrote
-- during the deploy; the reader then estimates.
alter table user_book_chapters add column page_words integer[];
update user_book_chapters c set page_words = coalesce((
  select array_agg((
    select count(*)::int from regexp_matches(
      regexp_replace(p.html, '<[^>]+>', ' ', 'g'), '[[:alnum:]]+([''’-][[:alnum:]]+)*', 'g')
  ) order by p.n)
  from jsonb_array_elements_text(c.pages) with ordinality as p(html, n)
), '{}');
