-- SPDX-License-Identifier: AGPL-3.0-only
-- Copyright (C) 2026 Waseem Anjum
-- The day a promise falls due, as YYYY-MM-DD.
ALTER TABLE points ADD COLUMN due TEXT;
-- How many people speak on the far side. NULL lets Minutelark decide.
ALTER TABLE meetings ADD COLUMN voices INTEGER;
-- Recording is free without a limit, so nothing counts meetings any more.
DROP TABLE usage_log;
