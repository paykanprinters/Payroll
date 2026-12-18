-- Company policy: 18 working days annual leave per cycle (BCEA minimum 15 + 3).
COMMENT ON COLUMN public.employees.annual_leave_entitlement_days IS
  'Annual entitlement per leave cycle. Company policy is 18 working days (BCEA minimum 15 + 3). Null uses the app default of 18.';

UPDATE public.employees
SET annual_leave_entitlement_days = 18
WHERE annual_leave_entitlement_days IS DISTINCT FROM 18;
