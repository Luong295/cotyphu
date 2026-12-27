-- Run once in Supabase SQL Editor on a new project.
-- If the three tables already exist from the previous instructions, skip this file.
BEGIN;

CREATE TABLE public.users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username VARCHAR(50) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE public.games (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    room_code VARCHAR(6) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'waiting'
        CHECK (status IN ('waiting', 'playing', 'ended')),
    started_at TIMESTAMPTZ,
    ended_at TIMESTAMPTZ
);

CREATE TABLE public.game_players (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    game_id UUID NOT NULL REFERENCES public.games(id) ON DELETE CASCADE,
    user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    display_name VARCHAR(50) NOT NULL,
    is_bot BOOLEAN NOT NULL DEFAULT FALSE,
    result VARCHAR(10) CHECK (result IN ('win', 'loss')),
    final_money BIGINT,
    UNIQUE (game_id, user_id),
    CHECK (NOT is_bot OR user_id IS NULL)
);

CREATE INDEX idx_game_players_user ON public.game_players(user_id);

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.games ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_players ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.users, public.games, public.game_players
FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA public TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.users, public.games, public.game_players
TO service_role;

COMMIT;
