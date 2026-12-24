-- SPDX-License-Identifier: AGPL-3.0-only
-- Copyright (C) 2026 Waseem Anjum
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;

CREATE TABLE folders (
  id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE meetings (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
  template_id TEXT,
  source TEXT NOT NULL CHECK (source IN ('recorded','imported','sample')),
  phase TEXT NOT NULL CHECK (phase IN ('recording','ready')),
  transcript TEXT NOT NULL DEFAULT 'none' CHECK (transcript IN ('none','draft','final','failed')),
  audio TEXT NOT NULL DEFAULT 'none' CHECK (audio IN ('none','present','deleted')),
  language TEXT,
  model TEXT,
  recovered INTEGER NOT NULL DEFAULT 0,
  keep INTEGER NOT NULL DEFAULT 0,
  trashed_at INTEGER,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX meetings_started ON meetings(started_at DESC);

CREATE TABLE speakers (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  track INTEGER,
  name TEXT NOT NULL,
  position INTEGER NOT NULL
) STRICT;
CREATE INDEX speakers_meeting ON speakers(meeting_id);

CREATE TABLE lines (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  speaker_id TEXT NOT NULL REFERENCES speakers(id) ON DELETE CASCADE,
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL,
  text TEXT NOT NULL,
  words TEXT NOT NULL,
  edited INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX lines_meeting ON lines(meeting_id, start_ms);

CREATE TABLE notes (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  at_ms INTEGER NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX notes_meeting ON notes(meeting_id, at_ms);

CREATE TABLE people (id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE) STRICT;
CREATE TABLE tags (id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE) STRICT;
CREATE TABLE meeting_people (
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  PRIMARY KEY (meeting_id, person_id)
) STRICT, WITHOUT ROWID;
CREATE TABLE meeting_tags (
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (meeting_id, tag_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE points (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  section TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('point','decision','action')),
  text TEXT NOT NULL,
  owner TEXT,
  done INTEGER NOT NULL DEFAULT 0,
  line_ids TEXT NOT NULL,
  position INTEGER NOT NULL
) STRICT;
CREATE INDEX points_meeting ON points(meeting_id, position);

CREATE TABLE templates (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, sections TEXT NOT NULL, guidance TEXT NOT NULL DEFAULT '',
  builtin INTEGER NOT NULL DEFAULT 0, position INTEGER NOT NULL
) STRICT;

CREATE TABLE vocabulary (id TEXT PRIMARY KEY, term TEXT NOT NULL COLLATE NOCASE UNIQUE, hears TEXT NOT NULL DEFAULT '') STRICT;

CREATE TABLE retention (
  id TEXT PRIMARY KEY, what TEXT NOT NULL CHECK (what IN ('audio','meeting')), days INTEGER NOT NULL CHECK (days >= 1),
  folder_id TEXT REFERENCES folders(id) ON DELETE CASCADE
) STRICT;

-- One row per meeting ever started. Deleting a meeting does not give back quota.
CREATE TABLE usage_log (meeting_id TEXT PRIMARY KEY, at INTEGER NOT NULL) STRICT;

CREATE VIRTUAL TABLE search USING fts5(
  text, meeting_id UNINDEXED, kind UNINDEXED, ref UNINDEXED, tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3'
);
CREATE TABLE search_map (ref TEXT PRIMARY KEY, row INTEGER NOT NULL) STRICT, WITHOUT ROWID;
CREATE TRIGGER meetings_ai AFTER INSERT ON meetings BEGIN
  INSERT INTO search(text, meeting_id, kind, ref) VALUES (new.title, new.id, 'title', new.id);
  INSERT INTO search_map VALUES (new.id, last_insert_rowid()); END;
CREATE TRIGGER meetings_au AFTER UPDATE OF title ON meetings BEGIN
  UPDATE search SET text = new.title WHERE rowid = (SELECT row FROM search_map WHERE ref = new.id); END;
CREATE TRIGGER meetings_ad AFTER DELETE ON meetings BEGIN
  DELETE FROM search WHERE rowid = (SELECT row FROM search_map WHERE ref = old.id);
  DELETE FROM search_map WHERE ref = old.id; END;
CREATE TRIGGER lines_ai AFTER INSERT ON lines BEGIN
  INSERT INTO search(text, meeting_id, kind, ref) VALUES (new.text, new.meeting_id, 'line', new.id);
  INSERT INTO search_map VALUES (new.id, last_insert_rowid()); END;
CREATE TRIGGER lines_au AFTER UPDATE OF text ON lines BEGIN
  UPDATE search SET text = new.text WHERE rowid = (SELECT row FROM search_map WHERE ref = new.id); END;
CREATE TRIGGER lines_ad AFTER DELETE ON lines BEGIN
  DELETE FROM search WHERE rowid = (SELECT row FROM search_map WHERE ref = old.id);
  DELETE FROM search_map WHERE ref = old.id; END;
CREATE TRIGGER notes_ai AFTER INSERT ON notes BEGIN
  INSERT INTO search(text, meeting_id, kind, ref) VALUES (new.text, new.meeting_id, 'note', new.id);
  INSERT INTO search_map VALUES (new.id, last_insert_rowid()); END;
CREATE TRIGGER notes_au AFTER UPDATE OF text ON notes BEGIN
  UPDATE search SET text = new.text WHERE rowid = (SELECT row FROM search_map WHERE ref = new.id); END;
CREATE TRIGGER notes_ad AFTER DELETE ON notes BEGIN
  DELETE FROM search WHERE rowid = (SELECT row FROM search_map WHERE ref = old.id);
  DELETE FROM search_map WHERE ref = old.id; END;
CREATE TRIGGER points_ai AFTER INSERT ON points BEGIN
  INSERT INTO search(text, meeting_id, kind, ref) VALUES (new.text, new.meeting_id, 'point', new.id);
  INSERT INTO search_map VALUES (new.id, last_insert_rowid()); END;
CREATE TRIGGER points_au AFTER UPDATE OF text ON points BEGIN
  UPDATE search SET text = new.text WHERE rowid = (SELECT row FROM search_map WHERE ref = new.id); END;
CREATE TRIGGER points_ad AFTER DELETE ON points BEGIN
  DELETE FROM search WHERE rowid = (SELECT row FROM search_map WHERE ref = old.id);
  DELETE FROM search_map WHERE ref = old.id; END;
