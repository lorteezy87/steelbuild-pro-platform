ALTER TABLE daily_report_postings
 ADD COLUMN recomputeAttempts INT NOT NULL DEFAULT 0,
 ADD COLUMN recomputeError VARCHAR(500),
 ADD COLUMN recomputeNextAttemptAt TIMESTAMP NULL,
 ADD COLUMN recomputeFailedAt TIMESTAMP NULL;
