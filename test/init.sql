-- Sample test schema and data for local pg-backup-agent testing
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(100) UNIQUE NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS notes (
  id SERIAL PRIMARY KEY,
  user_id INT REFERENCES users(id),
  title VARCHAR(200) NOT NULL,
  body TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO users (name, email) VALUES
  ('Alice Johnson', 'alice@example.com'),
  ('Bob Smith', 'bob@example.com')
ON CONFLICT (email) DO NOTHING;

INSERT INTO notes (user_id, title, body) VALUES
  (1, 'First Note', 'Testing PostgreSQL backup agent'),
  (2, 'Second Note', 'Validating gzip compression and MEGA retention')
ON CONFLICT DO NOTHING;
