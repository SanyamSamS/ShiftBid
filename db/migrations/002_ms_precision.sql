-- Slot times are compared with times that pass through JavaScript, which keeps
-- milliseconds only. Store them at millisecond precision so a round trip is exact.
alter table bidders alter column slot_start type timestamptz(3);
alter table bids alter column first_slot_at type timestamptz(3);
alter table bids alter column paused_at type timestamptz(3);
