-- Repository highlights (#50): passages a signed-in reader marked in a saved GitHub repository's Markdown file, each
-- with an optional note. A highlight belongs to the repository row, so removing the repository, or the user, deletes
-- it. Its anchor is its offsets (UTF-16 units) in the text of the rendered Markdown preview of path at commit_sha, as
-- mdText (src/shared/github-repos/md-text.ts) reads it, with the passage itself and up to 32 units either side, so the
-- browser can find it again after a refresh moves the repository to a newer commit. The server never fetches the file
-- to check one. There is no check on color, so the list can change in code (src/shared/highlights/colors.ts).

create table repo_highlights (
  id uuid primary key default gen_random_uuid(),
  user_id bigint not null references users (id) on delete cascade,
  repo_id uuid not null references github_repos (id) on delete cascade,
  path text not null check (char_length(path) between 1 and 1000),
  commit_sha text not null check (commit_sha ~ '^[0-9a-f]{40}$'),
  start_offset integer not null check (start_offset >= 0),
  end_offset integer not null check (end_offset > start_offset),
  exact text not null check (char_length(exact) between 1 and 4000),
  prefix text not null default '' check (char_length(prefix) <= 32),
  suffix text not null default '' check (char_length(suffix) <= 32),
  color text not null,
  note text check (char_length(note) between 1 and 5000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index repo_highlights_repo_idx on repo_highlights (repo_id, path);
create index repo_highlights_user_updated_idx on repo_highlights (user_id, updated_at desc);
