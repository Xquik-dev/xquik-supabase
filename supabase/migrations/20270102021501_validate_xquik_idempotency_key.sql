set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table public.xquik_actions
  validate constraint xquik_actions_idempotency_key_check;
