-- =========================================================================
-- 🛡️ SARAWAT UNIFIED DATABASE MIGRATION (v10 Leadership + v11 Thursday Code)
-- รันไฟล์นี้ใน Supabase SQL Editor ได้ในครั้งเดียว (Idempotent & Safe)
-- =========================================================================

BEGIN;

-- 1. สร้างตาราง shift_leadership สำหรับจัดตำแหน่งหัวหน้า/รองหัวหน้าเวรแยกผลัด
CREATE TABLE IF NOT EXISTS public.shift_leadership (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_code VARCHAR(5) NOT NULL CHECK (shift_code IN ('M', 'T', 'W', 'Th', 'F', 'S')),
  position VARCHAR(12) NOT NULL CHECK (position IN ('HEAD', 'DEPUTY')),
  member_id UUID NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  assigned_by VARCHAR(32),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT shift_leadership_one_position_per_shift UNIQUE (shift_code, position),
  CONSTRAINT shift_leadership_member_once_per_shift UNIQUE (member_id, shift_code)
);

CREATE INDEX IF NOT EXISTS idx_shift_leadership_shift ON public.shift_leadership(shift_code);
CREATE INDEX IF NOT EXISTS idx_shift_leadership_member ON public.shift_leadership(member_id);

-- 2. ย้ายข้อมูลหัวหน้าเวรเดิมเข้าสู่ตารางใหม่ (Backfill legacy leaders)
WITH legacy AS (
  SELECT id AS member_id,
         CASE
           WHEN duty_day IN ('Ts', 'TSS', 'TsS', 'Th', 'ThS') THEN 'Th'
           WHEN duty_day = 'S' THEN 'S'
           WHEN duty_day IN ('M', 'MS') THEN 'M'
           WHEN duty_day IN ('T', 'TS') THEN 'T'
           WHEN duty_day IN ('W', 'WS') THEN 'W'
           WHEN duty_day IN ('F', 'FS') THEN 'F'
           ELSE NULL
         END AS shift_code,
         CASE shift_role WHEN 'SHIFT_HEAD' THEN 'HEAD' WHEN 'SHIFT_DEPUTY' THEN 'DEPUTY' END AS position
    FROM public.members
   WHERE shift_role IN ('SHIFT_HEAD', 'SHIFT_DEPUTY')
),
unambiguous AS (
  SELECT member_id, shift_code, position
    FROM legacy
   WHERE shift_code IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM legacy other
        WHERE other.shift_code = legacy.shift_code
          AND other.position = legacy.position
          AND other.member_id <> legacy.member_id
     )
     AND NOT EXISTS (
       SELECT 1 FROM legacy other
        WHERE other.member_id = legacy.member_id
          AND other.shift_code = legacy.shift_code
          AND other.position <> legacy.position
     )
)
INSERT INTO public.shift_leadership (member_id, shift_code, position)
SELECT member_id, shift_code, position FROM unambiguous
ON CONFLICT DO NOTHING;

-- 3. อัปเดตข้อมูลรหัสเวรวันพฤหัสบดี Ts -> Th, TSS/TsS -> ThS ในทุกตาราง
DO $$
BEGIN
  -- อัปเดตตาราง members
  UPDATE public.members
     SET duty_day = CASE
           WHEN duty_day = 'Ts' THEN 'Th'
           WHEN duty_day IN ('TSS', 'TsS') THEN 'ThS'
           ELSE duty_day
         END,
         duty_id = CASE
           WHEN duty_id ~ '^TSS[0-9]*$' OR duty_id ~ '^TsS[0-9]*$'
             THEN 'ThS' || COALESCE(substring(duty_id FROM '[0-9]+$'), '')
           WHEN duty_id ~ '^Ts[0-9]*$'
             THEN 'Th' || COALESCE(substring(duty_id FROM '[0-9]+$'), '')
           ELSE duty_id
         END
   WHERE duty_day IN ('Ts', 'TSS', 'TsS')
      OR duty_id ~ '^(Ts|TSS|TsS)[0-9]*$';

  -- อัปเดตตาราง leave_requests (ถ้ามีตาราง)
  IF to_regclass('public.leave_requests') IS NOT NULL THEN
    UPDATE public.leave_requests
       SET duty_day = CASE WHEN duty_day = 'Ts' THEN 'Th' ELSE 'ThS' END
     WHERE duty_day IN ('Ts', 'TSS', 'TsS');
  END IF;

  -- อัปเดตตาราง cases (ถ้ามีตาราง)
  IF to_regclass('public.cases') IS NOT NULL THEN
    UPDATE public.cases
       SET assigned_duty_day = CASE WHEN assigned_duty_day = 'Ts' THEN 'Th' ELSE 'ThS' END
     WHERE assigned_duty_day IN ('Ts', 'TSS', 'TsS');
  END IF;

  -- อัปเดตตาราง duty_logs (ถ้ามีตาราง)
  IF to_regclass('public.duty_logs') IS NOT NULL THEN
    UPDATE public.duty_logs
       SET duty_day = CASE WHEN duty_day = 'Ts' THEN 'Th' ELSE 'ThS' END
     WHERE duty_day IN ('Ts', 'TSS', 'TsS');
  END IF;

  -- อัปเดตตาราง lost_items (ถ้ามีตาราง)
  IF to_regclass('public.lost_items') IS NOT NULL THEN
    UPDATE public.lost_items
       SET finder_duty_id = CASE
             WHEN finder_duty_id ~ '^TSS[0-9]*$' OR finder_duty_id ~ '^TsS[0-9]*$'
               THEN 'ThS' || COALESCE(substring(finder_duty_id FROM '[0-9]+$'), '')
             WHEN finder_duty_id ~ '^Ts[0-9]*$'
               THEN 'Th' || COALESCE(substring(finder_duty_id FROM '[0-9]+$'), '')
             ELSE finder_duty_id
           END,
           delivered_by_duty_id = CASE
             WHEN delivered_by_duty_id ~ '^TSS[0-9]*$' OR delivered_by_duty_id ~ '^TsS[0-9]*$'
               THEN 'ThS' || COALESCE(substring(delivered_by_duty_id FROM '[0-9]+$'), '')
             WHEN delivered_by_duty_id ~ '^Ts[0-9]*$'
               THEN 'Th' || COALESCE(substring(delivered_by_duty_id FROM '[0-9]+$'), '')
             ELSE delivered_by_duty_id
           END
     WHERE finder_duty_id ~ '^(Ts|TSS|TsS)[0-9]*$'
        OR delivered_by_duty_id ~ '^(Ts|TSS|TsS)[0-9]*$';
  END IF;

  -- อัปเดตตาราง attendance_scan_sessions (ถ้ามีตาราง)
  IF to_regclass('public.attendance_scan_sessions') IS NOT NULL THEN
    EXECUTE 'UPDATE public.attendance_scan_sessions SET shift_code = CASE WHEN shift_code = ''Ts'' THEN ''Th'' ELSE ''ThS'' END WHERE shift_code IN (''Ts'', ''TSS'', ''TsS'');';
  END IF;

  -- อัปเดตตาราง attendance_records (ถ้ามีตาราง)
  IF to_regclass('public.attendance_records') IS NOT NULL THEN
    EXECUTE 'UPDATE public.attendance_records SET shift_code = CASE WHEN shift_code = ''Ts'' THEN ''Th'' ELSE ''ThS'' END, duty_id = CASE WHEN duty_id ~ ''^TSS[0-9]*$'' OR duty_id ~ ''^TsS[0-9]*$'' THEN ''ThS'' || COALESCE(substring(duty_id FROM ''[0-9]+$''), '''') WHEN duty_id ~ ''^Ts[0-9]*$'' THEN ''Th'' || COALESCE(substring(duty_id FROM ''[0-9]+$''), '''') ELSE duty_id END WHERE shift_code IN (''Ts'', ''TSS'', ''TsS'') OR duty_id ~ ''^(Ts|TSS|TsS)[0-9]*$'';';
  END IF;

END $$;

-- 4. เพิ่มคอลัมน์ที่ขาดหายใน cases, lost_items, และ attendance_records (v7 + v13 Selfie/GDrive Schema Alignment)
CREATE TABLE IF NOT EXISTS public.attendance_scan_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_code VARCHAR(10) NOT NULL,
  quarter_number INT NOT NULL DEFAULT 1,
  duty_date DATE NOT NULL DEFAULT CURRENT_DATE,
  week_column_index INT DEFAULT 1,
  raw_image_url TEXT,
  total_roster INT DEFAULT 0,
  present_count INT DEFAULT 0,
  late_count INT DEFAULT 0,
  leave_count INT DEFAULT 0,
  absent_count INT DEFAULT 0,
  attendance_rate NUMERIC(5,2) DEFAULT 0.00,
  scanned_by VARCHAR(100),
  verified_by VARCHAR(100),
  is_confirmed BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (shift_code, duty_date)
);
CREATE INDEX IF NOT EXISTS idx_scan_shift_date ON public.attendance_scan_sessions(shift_code, duty_date);

CREATE TABLE IF NOT EXISTS public.attendance_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID REFERENCES public.attendance_scan_sessions(id) ON DELETE CASCADE,
  duty_id VARCHAR(15) NOT NULL,
  member_name VARCHAR(120),
  shift_code VARCHAR(10) NOT NULL,
  duty_date DATE NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'PRESENT',
  confidence NUMERIC(4,3) DEFAULT 0.95,
  was_manually_edited BOOLEAN DEFAULT FALSE,
  notes TEXT,
  checkin_time TEXT,
  gps_lat DOUBLE PRECISION,
  gps_lng DOUBLE PRECISION,
  evidence_photo_url TEXT,
  approval_status VARCHAR(20) DEFAULT 'PENDING',
  approved_by VARCHAR(120),
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (duty_id, duty_date)
);
CREATE INDEX IF NOT EXISTS idx_records_duty_date ON public.attendance_records(duty_id, duty_date);
CREATE INDEX IF NOT EXISTS idx_records_status ON public.attendance_records(status);

ALTER TABLE IF EXISTS public.attendance_records
  ADD COLUMN IF NOT EXISTS checkin_time TEXT,
  ADD COLUMN IF NOT EXISTS gps_lat DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS gps_lng DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS evidence_photo_url TEXT,
  ADD COLUMN IF NOT EXISTS approval_status VARCHAR(20) DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS approved_by VARCHAR(120),
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;

ALTER TABLE IF EXISTS public.cases
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- 4.1 ตารางประกอบครบวงจร (v5-v12 Consolidated Idempotent Tables)
ALTER TABLE IF EXISTS public.members
  ADD COLUMN IF NOT EXISTS special_skills TEXT[] DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS custom_skill TEXT,
  ADD COLUMN IF NOT EXISTS card_image_url TEXT,
  ADD COLUMN IF NOT EXISTS gdrive_file_id VARCHAR(100),
  ADD COLUMN IF NOT EXISTS gdrive_file_url TEXT,
  ADD COLUMN IF NOT EXISTS photo_cropped_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS profile_original_url TEXT,
  ADD COLUMN IF NOT EXISTS photo_bg_removed BOOLEAN DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS public.system_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.emergency_warrants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id TEXT,
  requester_discord_id TEXT NOT NULL,
  buddy_discord_id TEXT,
  location TEXT NOT NULL,
  risk_level TEXT NOT NULL,
  status TEXT DEFAULT 'PENDING',
  approved_by TEXT,
  directive_notes TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  expires_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.duty_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  duty_day TEXT NOT NULL,
  week_no INT,
  member_id UUID REFERENCES public.members(id) ON DELETE CASCADE,
  reported_by_id UUID REFERENCES public.members(id) ON DELETE SET NULL,
  status TEXT NOT NULL,
  scanned_image_url TEXT,
  teacher_signature_verified BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.lost_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_code VARCHAR(50) UNIQUE NOT NULL,
  title VARCHAR(200) NOT NULL,
  category VARCHAR(100) NOT NULL,
  characteristics TEXT DEFAULT '',
  secret_traits TEXT DEFAULT '',
  image_url TEXT,
  gdrive_file_id TEXT,
  gdrive_url TEXT,
  location_found VARCHAR(200) DEFAULT '-',
  found_date DATE NOT NULL DEFAULT CURRENT_DATE,
  found_time VARCHAR(50),
  status VARCHAR(50) DEFAULT 'WAITING_OWNER',
  storage_location VARCHAR(200) DEFAULT 'ห้องสารวัตรนักเรียน',
  finder_name VARCHAR(150),
  finder_duty_id VARCHAR(50),
  finder_avatar_url TEXT,
  finder_contact VARCHAR(100),
  claimant_name VARCHAR(150),
  claimant_contact VARCHAR(100),
  delivered_by VARCHAR(150),
  delivered_by_duty_id VARCHAR(50),
  delivered_by_photo_url TEXT,
  handover_photo_url TEXT,
  delivered_at TIMESTAMPTZ,
  handover_notes TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lost_items_status ON public.lost_items(status);
CREATE INDEX IF NOT EXISTS idx_lost_items_category ON public.lost_items(category);
CREATE INDEX IF NOT EXISTS idx_lost_items_found_date ON public.lost_items(found_date DESC);

CREATE TABLE IF NOT EXISTS public.lost_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_code VARCHAR(50) UNIQUE NOT NULL,
  category VARCHAR(100) NOT NULL,
  item_type VARCHAR(200) NOT NULL,
  characteristics TEXT NOT NULL,
  lost_location VARCHAR(200),
  lost_date DATE DEFAULT CURRENT_DATE,
  claimant_name VARCHAR(150) NOT NULL,
  claimant_class VARCHAR(50),
  claimant_contact VARCHAR(100) NOT NULL,
  status VARCHAR(50) DEFAULT 'PENDING',
  matched_item_id UUID REFERENCES public.lost_items(id) ON DELETE SET NULL,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lost_claims_status ON public.lost_claims(status);
CREATE INDEX IF NOT EXISTS idx_lost_claims_category ON public.lost_claims(category);

CREATE TABLE IF NOT EXISTS public.lost_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(50) UNIQUE NOT NULL,
  name VARCHAR(100) UNIQUE NOT NULL,
  icon VARCHAR(20) DEFAULT '📦',
  description TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.crop_tokens (
  token VARCHAR(64) PRIMARY KEY,
  member_id UUID NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  discord_id VARCHAR(32) NOT NULL,
  source_image_url TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_crop_tokens_expires ON public.crop_tokens(expires_at, used_at);
CREATE INDEX IF NOT EXISTS idx_crop_tokens_member ON public.crop_tokens(member_id);

CREATE TABLE IF NOT EXISTS public.system_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  level TEXT NOT NULL DEFAULT 'ERROR',
  source TEXT NOT NULL DEFAULT 'BOT',
  title TEXT,
  message TEXT NOT NULL,
  stack TEXT,
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_system_logs_created_at ON public.system_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS public.profile_edit_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  discord_id TEXT NOT NULL,
  old_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  new_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'PENDING',
  approved_by TEXT,
  rejection_reason TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_edit_requests_status ON public.profile_edit_requests(status);
CREATE INDEX IF NOT EXISTS idx_edit_requests_member ON public.profile_edit_requests(member_id);

ALTER TABLE IF EXISTS public.cases
  DROP CONSTRAINT IF EXISTS cases_assigned_officer_id_fkey,
  ADD CONSTRAINT cases_assigned_officer_id_fkey
  FOREIGN KEY (assigned_officer_id)
  REFERENCES public.members(id)
  ON DELETE SET NULL;

ALTER TABLE IF EXISTS public.lost_items
  ADD COLUMN IF NOT EXISTS gdrive_file_id TEXT,
  ADD COLUMN IF NOT EXISTS gdrive_url TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- 5. ตาราง bot_sessions (Stateful Bot Session Persistence)
CREATE TABLE IF NOT EXISTS public.bot_sessions (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  namespace TEXT NOT NULL,
  key TEXT NOT NULL,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT uq_bot_sessions_ns_key UNIQUE (namespace, key)
);
CREATE INDEX IF NOT EXISTS idx_bot_sessions_lookup ON public.bot_sessions (namespace, key);
CREATE INDEX IF NOT EXISTS idx_bot_sessions_expiry ON public.bot_sessions (expires_at);

CREATE OR REPLACE FUNCTION public.handle_bot_sessions_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = timezone('utc'::text, now());
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS tr_bot_sessions_updated_at ON public.bot_sessions;
CREATE TRIGGER tr_bot_sessions_updated_at
  BEFORE UPDATE ON public.bot_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_bot_sessions_updated_at();

-- 6. ตาราง dispatch_logs (Executive Tactical Dispatch & AI Voice Alert)
CREATE TABLE IF NOT EXISTS public.dispatch_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_discord_id TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  sender_role TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('PATROL', 'INVESTIGATION', 'ASSEMBLY', 'ANNOUNCEMENT')),
  mention_target TEXT NOT NULL DEFAULT 'none',
  original_text TEXT NOT NULL,
  ai_text TEXT,
  selected_version TEXT NOT NULL CHECK (selected_version IN ('original', 'ai')),
  final_text TEXT NOT NULL,
  discord_message_id TEXT,
  discord_channel_id TEXT,
  acknowledged_officers JSONB DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_dispatch_logs_created_at ON public.dispatch_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dispatch_logs_sender ON public.dispatch_logs(sender_discord_id);

-- Editable English nickname (falls back to auto-romanized Thai nickname when NULL)
ALTER TABLE members ADD COLUMN IF NOT EXISTS english_nickname VARCHAR(50);

-- =========================================================================
-- V13: Recruitment & Exam Scoring System (การสอบคัดเลือกสารวัตรนักเรียน)
-- =========================================================================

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
