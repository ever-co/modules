-- ever: expand
CREATE TABLE notes (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 80),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  revision INTEGER NOT NULL DEFAULT 1,
  updated INTEGER NOT NULL
) STRICT;
