CREATE TABLE IF NOT EXISTS public.non_direct_message_hidden (
  message_type TEXT NOT NULL CHECK (message_type IN ('group', 'ai')),
  message_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  PRIMARY KEY (message_type, message_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.saved_media (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('image', 'video', 'file', 'link')),
  label TEXT NOT NULL DEFAULT '',
  media_json TEXT NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS saved_media_user_created ON public.saved_media(user_id, created_at DESC);

ALTER TABLE public.non_direct_message_hidden ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_media ENABLE ROW LEVEL SECURITY;
