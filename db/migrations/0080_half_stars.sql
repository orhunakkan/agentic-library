-- Half-star ratings: half_stars is the rating counted in halves, 1 to 10, so 9 is 4½ stars. stars stays, written as
-- (half_stars + 1) / 2: a half rounds up, so ½ is 1 and 4½ is 5. The previous release reads and writes only stars, so
-- rolling back to it shows each half-star rating rounded up and loses nothing. half_stars is nullable because that
-- release's inserts leave it out, and its updates leave the old one behind: a half_stars that is null, or that doesn't
-- round up to stars, is ignored and the rating is its whole stars. What can't be told apart is that release leaving a
-- half-star rating at the whole star it rounds up to, set again or changed and changed back, which keeps its half.
-- Additive only: one column.
alter table book_ratings add column half_stars smallint check (half_stars between 1 and 10);
update book_ratings set half_stars = stars * 2;
