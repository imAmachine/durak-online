ALTER TABLE lobby_history ADD COLUMN game_type TEXT NOT NULL DEFAULT 'durak' CHECK(game_type IN ('durak', 'uno'));
