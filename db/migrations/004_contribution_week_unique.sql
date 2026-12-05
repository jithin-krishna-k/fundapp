-- One Contribution row per member per fund week per cycle. Advance payments create future-week rows
-- while "Generate week" may run at the same moment; without this both could insert the same week.
CREATE UNIQUE INDEX IF NOT EXISTS app_records_contribution_week_uniq
  ON app_records ((data->>'cycle_id'), (data->>'member_id'), (data->>'week_start'))
  WHERE entity = 'Contribution';
