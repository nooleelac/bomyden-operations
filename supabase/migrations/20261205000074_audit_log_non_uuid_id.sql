-- Sửa lỗi: bảng cài đặt 1 dòng (meal_settings, id = true) làm nhật ký thao tác lỗi
-- "invalid input syntax for type uuid" → QTV không đổi được hạn đăng ký cơm. Khóa không phải uuid thì record_id = null.
create or replace function private.write_audit_log()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_rec text;
begin
  if private.audit_skip_self_service(tg_table_name, coalesce(v_new, v_old)) then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE' and (v_new - 'updated_at') = (v_old - 'updated_at') then
    return new;
  end if;

  v_rec := coalesce(v_new ->> 'id', v_old ->> 'id', v_new ->> 'employee_id', v_old ->> 'employee_id');
  insert into public.audit_logs (table_name, record_id, action, actor_auth_uid, actor_employee_id, old_data, new_data)
  values (
    tg_table_name,
    case when v_rec ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then v_rec::uuid end,
    tg_op,
    (select auth.uid()),
    private.current_employee_id(),
    v_old,
    v_new
  );
  return coalesce(new, old);
end;
$$;
