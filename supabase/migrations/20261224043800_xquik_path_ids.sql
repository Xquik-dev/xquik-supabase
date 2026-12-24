set local lock_timeout = '5s';
set local statement_timeout = '60s';

create or replace function xquik.build_request(operation_id text, params jsonb) returns xquik.request
language plpgsql stable security definer set search_path = '' as $$
declare
  op xquik.operations;
  rest jsonb := coalesce(params, '{}');
  path text;
  name text;
  base text := coalesce(
    (select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'xquik_base_url'),
    'https://xquik.com'
  );
begin
  select * into op from xquik.operations o where o.operation_id = build_request.operation_id;
  if not found then
    raise exception 'Unknown Xquik operation %', operation_id
      using hint = 'List operation ids with select operation_id from xquik.operations.';
  end if;
  if jsonb_typeof(rest) <> 'object' then
    raise exception 'Pass the parameters of % as a JSON object', operation_id;
  end if;
  path := op.path;
  for name in select m[1] from regexp_matches(op.path, '\{([^}]+)\}', 'g') as m loop
    if rest ->> name is null then
      raise exception 'Xquik operation % needs the % parameter', operation_id, name;
    end if;
    if rest ->> name in ('', '.', '..') then
      raise exception 'Xquik operation % needs a valid % parameter', operation_id, name;
    end if;
    path := replace(path, '{' || name || '}', replace(extensions.urlencode(rest ->> name), '+', '%20'));
    rest := rest - name;
  end loop;
  if op.method in ('GET', 'DELETE') then
    return (
      op.method,
      rtrim(base, '/') || path || case when rest = '{}' then '' else '?' || extensions.urlencode(rest) end,
      null::jsonb
    );
  end if;
  return (op.method, rtrim(base, '/') || path, rest);
end;
$$;
