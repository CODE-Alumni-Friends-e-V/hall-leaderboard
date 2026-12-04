-- Unified strain: a zone-weighted daily load every provider can produce.
--
-- The Strain board used to rank flat Active Zone Minutes, which treats an
-- easy minute and an all-out minute the same. day_load weights the zones
-- (see ZONE_WEIGHTS in lib/scores/strain.ts) and is what the 0-21 day strain is
-- computed from. The raw zone split is kept alongside so the weights can be
-- recalibrated later without re-fetching history; only Fitbit supplies it.
--
-- Old rows keep day_load null; readers fall back to active_zone_minutes.

begin;

alter table daily_metrics add column if not exists day_load real;
alter table daily_metrics add column if not exists zone_fat_burn_minutes integer;
alter table daily_metrics add column if not exists zone_cardio_minutes integer;
alter table daily_metrics add column if not exists zone_peak_minutes integer;

commit;
