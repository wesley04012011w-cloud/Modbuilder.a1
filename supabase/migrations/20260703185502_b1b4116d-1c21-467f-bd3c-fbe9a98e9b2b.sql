
CREATE TABLE public.mod_projects (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  name text NOT NULL,
  files jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mod_projects TO anon, authenticated;
GRANT ALL ON public.mod_projects TO service_role;
ALTER TABLE public.mod_projects ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Public access mod_projects" ON public.mod_projects FOR ALL USING (true) WITH CHECK (true);
