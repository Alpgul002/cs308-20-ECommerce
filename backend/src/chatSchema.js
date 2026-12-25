export function addChatTables(db) {
  db.exec(`
    CREATE TABLE chat_conversations (
      id INTEGER PRIMARY KEY,
      customer_id INTEGER REFERENCES users(id),
      guest_hash TEXT,
      agent_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      closed_at TEXT,
      CHECK ((customer_id IS NULL) <> (guest_hash IS NULL)),
      CHECK (guest_hash IS NULL OR length(trim(guest_hash)) > 0)
    ) STRICT;
    CREATE INDEX idx_chat_queue ON chat_conversations(agent_id, created_at) WHERE closed_at IS NULL;
    CREATE INDEX idx_chat_customer ON chat_conversations(customer_id, created_at);
    CREATE INDEX idx_chat_guest ON chat_conversations(guest_hash) WHERE guest_hash IS NOT NULL;

    CREATE TABLE chat_messages (
      id INTEGER PRIMARY KEY,
      conversation_id INTEGER NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
      sender_id INTEGER REFERENCES users(id),
      body TEXT NOT NULL CHECK (length(trim(body)) > 0),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    ) STRICT;
    CREATE INDEX idx_chat_messages_thread ON chat_messages(conversation_id, id);

    -- A null sender denotes the guest who owns this conversation.
    CREATE TRIGGER chat_check_participant BEFORE INSERT ON chat_messages
    WHEN NOT EXISTS (
      SELECT 1 FROM chat_conversations
      WHERE id = NEW.conversation_id AND closed_at IS NULL
        AND (customer_id IS NEW.sender_id OR agent_id = NEW.sender_id)
    )
    BEGIN
      SELECT RAISE(ABORT, 'Invalid sender or closed conversation');
    END;

    CREATE TABLE chat_attachments (
      id INTEGER PRIMARY KEY,
      message_id INTEGER NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
      file_name TEXT NOT NULL CHECK (length(trim(file_name)) > 0),
      media_type TEXT NOT NULL CHECK (length(trim(media_type)) > 0),
      size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
      storage_key TEXT NOT NULL UNIQUE CHECK (length(trim(storage_key)) > 0)
    ) STRICT;
    CREATE INDEX idx_chat_attachments_message ON chat_attachments(message_id);
  `);
}
