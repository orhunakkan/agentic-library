-- A note shown in the book's text: below the paragraph its link is anchored by, which the text makes room for. Such a
-- link is a 'page' link anchored by that paragraph's opening words instead of the page's, with a height here; every
-- other link has none. Additive: the previous release ignores the column, and shows the note as one on its page.
alter table note_links
  -- How tall the note shows in the book's text, in page units, or null when it isn't shown there.
  add column strip_height smallint check (strip_height between 300 and 2970),
  add constraint note_links_strip_kind check (strip_height is null or kind = 'page');
