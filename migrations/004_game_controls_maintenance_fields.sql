-- Older databases may have created game_controls before maintenance text and
-- update timestamps were part of the owner controls schema.
ALTER TABLE public.game_controls
    ADD COLUMN IF NOT EXISTS maintenance_message text NOT NULL DEFAULT 'In maintenance';

ALTER TABLE public.game_controls
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
