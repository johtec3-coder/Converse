CREATE TABLE IF NOT EXISTS public.profile_views (
  profile_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  viewer_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  viewed_at BIGINT NOT NULL,
  read_at BIGINT,
  PRIMARY KEY (profile_user_id, viewer_user_id),
  CHECK (profile_user_id <> viewer_user_id)
);

CREATE INDEX IF NOT EXISTS profile_views_owner_time
  ON public.profile_views(profile_user_id, viewed_at DESC);

ALTER TABLE public.profile_views ENABLE ROW LEVEL SECURITY;
