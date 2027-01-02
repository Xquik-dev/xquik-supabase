set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table public.xquik_actions
  add column idempotency_key text;

alter table public.xquik_actions
  add constraint xquik_actions_idempotency_key_check
  check (idempotency_key is null or idempotency_key ~ '^[!-~]{1,255}$') not valid;

create function xquik.idempotency_key(method text, provided text) returns text
language plpgsql volatile security definer set search_path = '' as $$
begin
  if provided is not null then
    if provided !~ '^[!-~]{1,255}$' then
      raise exception 'Idempotency-Key must be 1 to 255 visible ASCII characters';
    end if;
    return provided;
  end if;
  if method <> 'GET' then
    return pg_catalog.gen_random_uuid()::text;
  end if;
  return null;
end;
$$;

create function xquik.should_retry(status integer, headers extensions.http_header[]) returns boolean
language plpgsql immutable security definer set search_path = '' as $$
declare
  directive text := lower((
    select (array_agg(h.value))[1] from unnest(headers) h
    where lower(h.field) = 'x-should-retry'
  ));
begin
  if directive = 'true' then
    return true;
  end if;
  if directive = 'false' then
    return false;
  end if;
  return status in (408, 429, 500, 502, 503, 504);
end;
$$;

create function xquik.call(operation_id text, params jsonb, idempotency_key text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  req xquik.request := xquik.build_request(operation_id, params);
  idem text := xquik.idempotency_key(req.method, idempotency_key);
  headers extensions.http_header[] := array[extensions.http_header('x-api-key', xquik.api_key())]
    || case when idem is null then array[]::extensions.http_header[]
      else array[extensions.http_header('Idempotency-Key', idem)] end;
  res extensions.http_response;
  body jsonb;
  attempt integer := 0;
begin
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '30000');
  loop
    begin
      res := extensions.http((
        req.method,
        req.url,
        headers,
        case when req.body is null then null else 'application/json' end,
        req.body::text
      )::extensions.http_request);
    exception when others then
      if attempt >= 2 then
        raise;
      end if;
      attempt := attempt + 1;
      continue;
    end;
    exit when attempt >= 2 or not xquik.should_retry(res.status, res.headers);
    attempt := attempt + 1;
  end loop;
  body := xquik.response_body(res.content_type, res.content);
  if res.status not between 200 and 299 then
    raise exception 'Xquik % returned HTTP %. %', operation_id, res.status,
      coalesce(nullif(concat_ws('. ', body ->> 'error', body ->> 'message'), ''), res.content);
  end if;
  return body;
end;
$$;

create or replace function xquik.call(operation_id text, params jsonb default '{}') returns jsonb
language sql volatile security definer set search_path = '' as $$
  select xquik.call(operation_id, params, null::text);
$$;

create or replace function xquik.send_action() returns trigger
language plpgsql volatile security definer set search_path = '' as $$
declare
  req xquik.request := xquik.queueable_request(new.operation_id, new.params);
  headers jsonb := jsonb_build_object('x-api-key', xquik.api_key(), 'Content-Type', 'application/json');
begin
  new.idempotency_key := xquik.idempotency_key(req.method, new.idempotency_key);
  if new.idempotency_key is not null then
    headers := headers || jsonb_build_object('Idempotency-Key', new.idempotency_key);
  end if;
  new.request_id := case req.method
    when 'GET' then net.http_get(req.url, headers => headers, timeout_milliseconds => 30000)
    when 'POST' then net.http_post(req.url, req.body, headers => headers, timeout_milliseconds => 30000)
    else net.http_delete(req.url, headers => headers, timeout_milliseconds => 30000)
  end;
  new.status := 'sent';
  return new;
end;
$$;

create or replace trigger send before insert or update of status on public.xquik_actions
for each row when (new.status = 'queued') execute function xquik.send_action();

create function xquik.enqueue(operation_id text, params jsonb, idempotency_key text) returns bigint
language sql volatile security definer set search_path = '' as $$
  insert into public.xquik_actions (operation_id, params, idempotency_key)
  values (enqueue.operation_id, enqueue.params, enqueue.idempotency_key)
  returning id;
$$;

create function xquik.retry(action_id bigint) returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare
  retried bigint;
begin
  update public.xquik_actions
  set status = 'queued',
      request_id = null,
      http_status = null,
      response = null,
      finished_at = null
  where id = retry.action_id and status = 'failed'
  returning id into retried;
  if not found then
    raise exception 'No failed Xquik action has id %', action_id;
  end if;
  return retried;
end;
$$;

revoke execute on all functions in schema xquik from public, anon, authenticated;
grant execute on all functions in schema xquik to service_role;
