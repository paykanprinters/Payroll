-- Allow fractional working days (e.g. pro-rata annual leave remaining mid-closure day).
alter table public.leave_records
  alter column working_days type numeric(8,2)
  using working_days::numeric(8,2);
