-- One-time rename of stored job model data. The multi-flight stair builder used to be written for a
-- single job and stored its draft under that job's name. It is now generic: the draft lives under
-- `stairSet` and carries the key (`ns`) and on-screen title of the layout profile it came from.
-- Existing drafts keep their old key as `ns`, so every component identity, verification record and
-- erection record stays attached. This file is the only place the old name remains.
UPDATE `model_jobs`
SET `data` = JSON_REMOVE(
  JSON_SET(
    `data`,
    '$.stairSet',
    JSON_SET(JSON_EXTRACT(`data`, '$.cami'), '$.ns', 'cami', '$.title', 'CAMI')
  ),
  '$.cami'
)
WHERE JSON_CONTAINS_PATH(`data`, 'one', '$.cami');
