-- =========================================================================
-- V13: Recruitment & Exam Scoring System (การสอบคัดเลือกสารวัตรนักเรียน)
-- =========================================================================

BEGIN;

ALTER TABLE public.members
  ADD COLUMN IF NOT EXISTS generation INT;

CREATE TABLE IF NOT EXISTS public.exam_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  generation_no INT NOT NULL CHECK (generation_no > 0),
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED', 'FINALIZED')),
  created_by_id TEXT,
  created_by_name TEXT,
  created_by_role TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_exam_events_generation ON public.exam_events(generation_no DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS public.exam_criteria (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.exam_events(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  scoring_mode TEXT NOT NULL DEFAULT 'AVERAGE' CHECK (scoring_mode IN ('SINGLE', 'AVERAGE')),
  max_score NUMERIC(8,2) NOT NULL DEFAULT 100 CHECK (max_score > 0),
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_exam_criteria_event ON public.exam_criteria(event_id, sort_order);

CREATE TABLE IF NOT EXISTS public.exam_candidates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.exam_events(id) ON DELETE CASCADE,
  candidate_code TEXT NOT NULL,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  nickname TEXT NOT NULL,
  grade_class TEXT NOT NULL,
  student_no INT,
  phone_number TEXT,
  notes TEXT,
  profile_image_url TEXT,
  decision TEXT NOT NULL DEFAULT 'PENDING' CHECK (decision IN ('PENDING', 'PASSED', 'FAILED', 'RESERVE')),
  promoted_member_id UUID REFERENCES public.members(id) ON DELETE SET NULL,
  promoted_at TIMESTAMPTZ,
  created_by_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_exam_candidates_event_code ON public.exam_candidates(event_id, candidate_code);
CREATE INDEX IF NOT EXISTS idx_exam_candidates_event ON public.exam_candidates(event_id, created_at);

CREATE TABLE IF NOT EXISTS public.exam_scores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.exam_events(id) ON DELETE CASCADE,
  candidate_id UUID NOT NULL REFERENCES public.exam_candidates(id) ON DELETE CASCADE,
  criterion_id UUID NOT NULL REFERENCES public.exam_criteria(id) ON DELETE CASCADE,
  evaluator_key TEXT NOT NULL,
  evaluator_id TEXT NOT NULL,
  evaluator_name TEXT NOT NULL,
  evaluator_role TEXT NOT NULL,
  score NUMERIC(8,2) NOT NULL CHECK (score >= 0),
  recommendation TEXT,
  reason TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT exam_scores_unique_entry UNIQUE (candidate_id, criterion_id, evaluator_key)
);
CREATE INDEX IF NOT EXISTS idx_exam_scores_event ON public.exam_scores(event_id, candidate_id);

CREATE TABLE IF NOT EXISTS public.exam_score_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.exam_events(id) ON DELETE CASCADE,
  candidate_id UUID NOT NULL REFERENCES public.exam_candidates(id) ON DELETE CASCADE,
  criterion_id UUID REFERENCES public.exam_criteria(id) ON DELETE SET NULL,
  criterion_name TEXT NOT NULL,
  scoring_mode TEXT NOT NULL DEFAULT 'AVERAGE',
  evaluator_id TEXT NOT NULL,
  evaluator_name TEXT NOT NULL,
  evaluator_role TEXT NOT NULL,
  action_type TEXT NOT NULL CHECK (action_type IN ('CREATE', 'UPDATE')),
  previous_score NUMERIC(8,2),
  new_score NUMERIC(8,2) NOT NULL,
  recommendation TEXT,
  reason TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_exam_score_logs_candidate ON public.exam_score_logs(candidate_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_exam_score_logs_event ON public.exam_score_logs(event_id, created_at DESC);

COMMIT;
