-- Flashcards written by hand (#48). A card written on a book's Flashcards page belongs to no page, so its page and
-- chapter are both null. A card written in the reader, or made from a highlight, keeps the page it was made on. A
-- chapter without a page means nothing, so the table refuses it.
--
-- Rolling back is safe. The previous release reads a card's page to link it to its source, finds no page for a null
-- one, and shows the card without a link. It writes a page with every card it saves.
alter table flashcards alter column page drop not null,
  add constraint flashcards_page_check_by_hand check (page is not null or chapter is null);
