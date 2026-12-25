// Migration 18: a bot answers first, so a chat starts with it and messages can come from it.
// SQLite cannot change a CHECK in place, so the three chat tables are rebuilt with their rows.
export function addSupportBot(db) {
  db.exec(`
    CREATE TEMP TABLE old_chats AS SELECT * FROM support_chats;
    CREATE TEMP TABLE old_messages AS SELECT * FROM support_messages;
    CREATE TEMP TABLE old_attachments AS SELECT * FROM support_attachments;
    DROP TABLE support_attachments;
    DROP TABLE support_messages;
    DROP TABLE support_chats;

    -- bot -> waiting (asked for a person) -> active (claimed by an agent) -> closed.
    -- A chat belongs to an account or to a guest, whose cookie token is stored hashed as in carts.
    CREATE TABLE support_chats (
      id INTEGER PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      guest_hash TEXT,
      agent_id INTEGER REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'bot' CHECK (status IN ('bot', 'waiting', 'active', 'closed')),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      requested_at TEXT,
      closed_at TEXT,
      CHECK ((user_id IS NULL) <> (guest_hash IS NULL)),
      CHECK (status NOT IN ('bot', 'waiting') OR agent_id IS NULL),
      CHECK (status <> 'active' OR agent_id IS NOT NULL),
      CHECK (status NOT IN ('waiting', 'active') OR requested_at IS NOT NULL),
      CHECK ((status = 'closed') = (closed_at IS NOT NULL))
    );
    CREATE UNIQUE INDEX idx_support_chats_open_user ON support_chats(user_id) WHERE status <> 'closed';
    CREATE UNIQUE INDEX idx_support_chats_open_guest ON support_chats(guest_hash) WHERE status <> 'closed';
    CREATE INDEX idx_support_chats_user ON support_chats(user_id, id);
    CREATE INDEX idx_support_chats_guest ON support_chats(guest_hash, id);
    CREATE INDEX idx_support_chats_queue ON support_chats(requested_at) WHERE status = 'waiting';
    CREATE INDEX idx_support_chats_agent ON support_chats(agent_id) WHERE status = 'active';

    -- The body may be empty because a message can be just an attachment.
    CREATE TABLE support_messages (
      id INTEGER PRIMARY KEY,
      chat_id INTEGER NOT NULL REFERENCES support_chats(id) ON DELETE CASCADE,
      sender TEXT NOT NULL CHECK (sender IN ('customer', 'bot', 'agent')),
      body TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 4000),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE INDEX idx_support_messages_chat ON support_messages(chat_id, id);
    CREATE TABLE support_attachments (
      id INTEGER PRIMARY KEY,
      message_id INTEGER NOT NULL REFERENCES support_messages(id) ON DELETE CASCADE,
      file_name TEXT NOT NULL CHECK (length(file_name) BETWEEN 1 AND 255),
      media_type TEXT NOT NULL,
      content BLOB NOT NULL CHECK (typeof(content) = 'blob' AND length(content) BETWEEN 1 AND 10485760)
    );
    CREATE INDEX idx_support_attachments_message ON support_attachments(message_id);

    -- Everyone in the old tables was already waiting for a person.
    INSERT INTO support_chats (id, user_id, guest_hash, agent_id, status, created_at, requested_at, closed_at)
      SELECT id, user_id, guest_hash, agent_id, status, created_at, created_at, closed_at FROM old_chats;
    INSERT INTO support_messages (id, chat_id, sender, body, created_at)
      SELECT id, chat_id, sender, body, created_at FROM old_messages;
    INSERT INTO support_attachments (id, message_id, file_name, media_type, content)
      SELECT id, message_id, file_name, media_type, content FROM old_attachments;
    DROP TABLE old_attachments;
    DROP TABLE old_messages;
    DROP TABLE old_chats;

    -- Dropping support_messages dropped its trigger from migration 17, so it is set up again.
    CREATE TRIGGER support_check_chat BEFORE INSERT ON support_messages
    WHEN EXISTS (
      SELECT 1 FROM support_chats WHERE id = NEW.chat_id
        AND (status = 'closed' OR (NEW.sender = 'agent' AND agent_id IS NULL))
    )
    BEGIN
      SELECT RAISE(ABORT, 'Closed conversation or unassigned agent');
    END;
  `);
}
