-- ============================================================================
-- VEDA: Proactive RAG-Based Adaptive AI Learning Assistant
-- PostgreSQL + pgvector Schema & Semantic Similarity RPC
-- ============================================================================

-- 1. Enable pgvector extension for dense vector similarity search
CREATE EXTENSION IF NOT EXISTS vector;

-- 2. Custom Users Table
CREATE TABLE IF NOT EXISTS custom_users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. OTP Verification Requests Table
CREATE TABLE IF NOT EXISTS otp_requests (
    email TEXT PRIMARY KEY,
    otp_code TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL
);

-- 4. User Preferences Table (Theme Color & 18-Language Setting)
CREATE TABLE IF NOT EXISTS user_preferences (
    email TEXT PRIMARY KEY,
    chat_color TEXT DEFAULT '#6366f1',
    language TEXT DEFAULT 'English',
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 5. Vectorized Study Document Chunks Table (pgvector)
CREATE TABLE IF NOT EXISTS veda_documents (
    id BIGSERIAL PRIMARY KEY,
    user_email TEXT NOT NULL,
    subject TEXT NOT NULL,
    source TEXT NOT NULL,
    content TEXT NOT NULL,
    embedding VECTOR(384),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_veda_documents_user_subject
    ON veda_documents (user_email, subject);

-- 6. Workspace Chat History Table
CREATE TABLE IF NOT EXISTS chat_history (
    id BIGSERIAL PRIMARY KEY,
    email TEXT NOT NULL,
    subject TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_history_email_subject
    ON chat_history (email, subject, created_at);

-- 7. Active Quiz Sessions & Anti-Duplicate Filter Table
CREATE TABLE IF NOT EXISTS quiz_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    concepts_tested JSONB DEFAULT '[]'::jsonb,
    previous_questions JSONB DEFAULT '[]'::jsonb,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 8. Per-Concept Mastery Tracking Table
CREATE TABLE IF NOT EXISTS concept_mastery (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_email TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    concept_name TEXT NOT NULL,
    status TEXT DEFAULT 'Untested' CHECK (status IN ('Untested', 'Weak', 'Moderate', 'Strong')),
    correct_count INTEGER DEFAULT 0,
    total_attempts INTEGER DEFAULT 0,
    last_tested_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT unique_user_workspace_concept UNIQUE (user_email, workspace_id, concept_name)
);

-- 9. Cosine Similarity Semantic Search RPC (Metadata-Isolated)
CREATE OR REPLACE FUNCTION match_veda_documents (
    query_embedding VECTOR(384),
    match_email TEXT,
    match_subject TEXT,
    match_count INT DEFAULT 4
)
RETURNS TABLE (
    id BIGINT,
    content TEXT,
    source TEXT,
    similarity FLOAT
)
LANGUAGE plpgsql
AS $$
BEGIN
    RETURN QUERY
    SELECT
        vd.id,
        vd.content,
        vd.source,
        1 - (vd.embedding <=> query_embedding) AS similarity
    FROM veda_documents vd
    WHERE vd.user_email = match_email
      AND vd.subject = match_subject
    ORDER BY vd.embedding <=> query_embedding
    LIMIT match_count;
END;
$$;

CREATE TABLE IF NOT EXISTS document_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_email TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    filename TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'completed', 'failed')),
    total_chunks INTEGER DEFAULT 0,
    processed_chunks INTEGER DEFAULT 0,
    error_message TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT unique_user_workspace_file_job UNIQUE (user_email, workspace_id, filename)
);

CREATE INDEX IF NOT EXISTS idx_document_jobs_user_workspace
    ON document_jobs (user_email, workspace_id);

-- 10. Phase 3: Study Goals & Exam Countdowns
CREATE TABLE IF NOT EXISTS study_goals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_email TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    title TEXT NOT NULL,
    exam_date DATE NOT NULL,
    daily_target_cards INTEGER NOT NULL DEFAULT 15,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'archived')),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_study_goals_user_workspace
    ON study_goals (user_email, workspace_id);

-- 11. Phase 3: Daily Review Streak & Session History
CREATE TABLE IF NOT EXISTS review_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_email TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    cards_reviewed INTEGER NOT NULL DEFAULT 0,
    correct_count INTEGER NOT NULL DEFAULT 0,
    session_date DATE NOT NULL DEFAULT CURRENT_DATE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_review_sessions_user_date
    ON review_sessions (user_email, session_date DESC);