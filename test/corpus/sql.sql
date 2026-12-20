-- ChromaType SQL Corpus: DDL, CTEs, window functions, mixed case, escapes, & operators
CREATE TABLE IF NOT EXISTS font_builds (
  build_id BIGINT PRIMARY KEY,
  family_name VARCHAR(128) NOT NULL,
  theme_id VARCHAR(64) NOT NULL DEFAULT 'default',
  woff2_bytes INTEGER NOT NULL CHECK (woff2_bytes > 0),
  token_accuracy NUMERIC(5, 2) NOT NULL,
  is_variable BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  notes TEXT
);

CREATE INDEX idx_font_builds_theme_created
  ON font_builds (theme_id, created_at DESC);

INSERT INTO font_builds (build_id, family_name, theme_id, woff2_bytes, token_accuracy, is_variable, notes)
VALUES
  (1001, 'JetBrains Mono Chroma', 'default', 91136, 99.70, FALSE, 'Primary release'),
  (1002, 'Inconsolata Chroma', 'owl', 74210, 99.70, TRUE, 'It''s variable-width safe'),
  (1003, 'Fira Code Chroma', 'tokyo-night', 88400, 99.65, TRUE, 'Supports -- flags and /* literal */');

-- Multi-CTE analytical query with window functions and mixed-case keywords
WITH ranked_builds AS (
  SELECT
    b.build_id,
    b.family_name,
    b.theme_id,
    b.woff2_bytes,
    ROUND(b.woff2_bytes / 1024.0, 1) AS size_kb,
    ROW_NUMBER() OVER (PARTITION BY b.theme_id ORDER BY b.created_at DESC) AS rn,
    AVG(b.token_accuracy) OVER (PARTITION BY b.theme_id) AS avg_accuracy
  FROM font_builds AS b
  WHERE b.created_at >= '2026-01-01'
    AND b.woff2_bytes BETWEEN 10000 AND 500000
    AND b.notes IS NOT NULL
),
theme_summary AS (
  select
    theme_id,
    count(*) as total_builds,
    min(woff2_bytes) as min_bytes,
    max(woff2_bytes) as max_bytes,
    coalesce(avg(token_accuracy), 0.0) as mean_acc
  from font_builds
  where is_variable = true or theme_id in ('default', 'owl', 'catppuccin')
  group by theme_id
  having count(*) >= 1
)
SELECT
  r.family_name,
  r.size_kb,
  s.total_builds,
  s.mean_acc,
  CASE
    WHEN r.woff2_bytes < 80000 THEN 'compact'
    WHEN r.woff2_bytes < 120000 THEN 'standard'
    ELSE 'large'
  END AS size_tier
FROM ranked_builds r
LEFT OUTER JOIN theme_summary s
  ON s.theme_id = r.theme_id
WHERE r.rn = 1
  AND r.family_name LIKE '%Chroma%'
  AND r.theme_id <> 'deprecated'
ORDER BY r.woff2_bytes ASC, r.family_name DESC
LIMIT 25 OFFSET 0;

/* Inline block comment with SELECT 'str' and 42 */
UPDATE font_builds
SET notes = 'Updated: don''t overwrite', woff2_bytes = woff2_bytes - 512
WHERE build_id = 1002 AND is_variable IS TRUE;

DELETE FROM font_builds
WHERE created_at < '2025-01-01'
  OR (token_accuracy < 95.0 AND notes IS NULL);

-- PostgreSQL casts, concatenation, EXISTS subquery, UNION ALL, & boundary checks
SELECT
  u.user_id::INT,
  u.first_name || ' ' || u.last_name AS full_name,
  CAST(u.score AS DOUBLE PRECISION) AS exact_score,
  DATE_TRUNC('day', u.updated_at) AS active_day
FROM users u
INNER JOIN teams t ON t.team_id = u.team_id
WHERE EXISTS (
  SELECT 1 FROM memberships m
  WHERE m.user_id = u.user_id AND m.role != 'guest'
)
UNION ALL
SELECT 0, 'System', 100.0, CURRENT_DATE
FROM dual
WHERE 1 = 1 AND NULL IS NULL;

-- Identifier boundary checks: keywords embedded inside identifiers must stay plain
SELECT
  select_count,
  from_address,
  order_total,
  created_from,
  is_selected,
  table_name
FROM order_items
WHERE select_count >= 0 AND order_total <= 9999.99;

ALTER TABLE font_builds ADD COLUMN checksum VARCHAR(64);
DROP INDEX IF EXISTS idx_old_builds;
COMMIT;
