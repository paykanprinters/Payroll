-- Non-taxable savings payout included in net pay for the slip (not part of gross / PAYE).
alter table public.payslips
  add column if not exists savings_withdrawal numeric(12, 2);

comment on column public.payslips.savings_withdrawal is
  'Non-taxable savings payout included in net pay for this slip; not part of gross or PAYE.';
