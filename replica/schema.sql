CREATE TABLE papers(id TEXT PRIMARY KEY, title TEXT NOT NULL, arxiv_id TEXT, filename TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', rating INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, last_opened_at TEXT, source_text TEXT NOT NULL DEFAULT '', deleted_at TEXT);
CREATE TABLE highlights(id TEXT PRIMARY KEY, paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE, page INTEGER NOT NULL, text TEXT NOT NULL, rects TEXT NOT NULL, color TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX highlights_paper_idx ON highlights(paper_id);
CREATE TABLE messages(id TEXT PRIMARY KEY, paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE, role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX messages_paper_idx ON messages(paper_id);
CREATE TABLE folders(id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE paper_folders(paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE, folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE, PRIMARY KEY(paper_id,folder_id));
CREATE TABLE paper_tags(paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE, tag TEXT NOT NULL COLLATE NOCASE, PRIMARY KEY(paper_id,tag));
CREATE TABLE annotations(id TEXT PRIMARY KEY, paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE, page INTEGER NOT NULL, text TEXT NOT NULL, body TEXT NOT NULL, rects TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX annotations_paper_idx ON annotations(paper_id);
CREATE INDEX paper_folders_folder_idx ON paper_folders(folder_id);
CREATE INDEX paper_tags_tag_idx ON paper_tags(tag);
CREATE TABLE paper_summaries(
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    mode TEXT NOT NULL, short_summary TEXT NOT NULL, summary TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(paper_id,mode)
  );

CREATE TABLE page_translations(paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE, page INTEGER NOT NULL, source_hash TEXT NOT NULL, mode TEXT NOT NULL, translations TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(paper_id,page,source_hash,mode));
CREATE TABLE ai_responses(paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE, cache_key TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(paper_id,cache_key));
