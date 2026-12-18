-- Older deployments created this table with `game_key`. The current app uses
-- `game_id`; rename the existing key in place so saved controls are preserved.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'game_controls'
          AND column_name = 'game_key'
    ) AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'game_controls'
          AND column_name = 'game_id'
    ) THEN
        ALTER TABLE public.game_controls RENAME COLUMN game_key TO game_id;
    ELSIF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'game_controls'
          AND column_name = 'game_key'
    ) AND EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'game_controls'
          AND column_name = 'game_id'
    ) THEN
        UPDATE public.game_controls
        SET game_id = game_key
        WHERE game_id IS NULL;
    END IF;
END;
$$;
