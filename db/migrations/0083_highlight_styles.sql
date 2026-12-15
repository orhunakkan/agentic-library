-- How a highlight is drawn: 'fill', 'underline' or 'strikethrough'. The list lives in code (src/shared/highlights/
-- styles.ts), as color's does, so there is no check. Every highlight made before this is a fill. Additive only: the
-- previous release names its columns, never reads this one, and rolling back is safe.
alter table highlights add column style text not null default 'fill';
