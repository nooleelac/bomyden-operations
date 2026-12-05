-- =====================================================================
-- CƠM NHÂN VIÊN: ĐĂNG KÝ THEO TỪNG MÓN (05/12/2026)
-- =====================================================================
--   * NV vẫn chọn "Ăn" / "Không ăn" cả ngày như cũ (đăng ký nhanh nhiều ngày).
--   * Đã chọn "Ăn" thì mặc định ăn TẤT CẢ món; NV bỏ được từng món không ăn.
--   * Khẩu phần mỗi món = số NV ăn (có đi làm) − số NV bỏ món đó + suất thêm.
--   * Bỏ hết các món = "Không ăn" cả ngày. Bấm lại "Không ăn" cả ngày → xóa các lựa chọn bỏ món.
--   * Lưu theo dish_id (không theo dòng meal_day_dishes) để sửa thực đơn không làm mất lựa chọn;
--     lúc đếm chỉ tính món đang có trong thực đơn ngày đó.
-- =====================================================================

create table public.meal_dish_skips (
  branch_id   uuid not null references public.branches (id),
  menu_date   date not null,
  employee_id uuid not null references public.employees (id),
  dish_id     uuid not null references public.meal_dishes (id) on delete cascade,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references public.employees (id),
  primary key (branch_id, menu_date, employee_id, dish_id)
);
create index meal_dish_skips_employee_idx on public.meal_dish_skips (employee_id, menu_date);
create index meal_dish_skips_dish_idx on public.meal_dish_skips (dish_id);
create index meal_dish_skips_updated_idx on public.meal_dish_skips (updated_by);

alter table public.meal_dish_skips enable row level security;
revoke all on public.meal_dish_skips from anon;
-- Chỉ sửa qua hàm set_meal_dish_choice / set_meal_registration
revoke insert, update, delete, truncate on public.meal_dish_skips from authenticated;

create policy "meal_dish_skips_select" on public.meal_dish_skips for select to authenticated
using (employee_id = (select private.current_employee_id()) or (select private.manages_branch(branch_id))
       or ((select private.can_view_meal_recipes()) and (select private.in_my_branch(branch_id))));

-- Không ghi nhật ký thao tác (giống meal_registrations: NV bấm nhiều, không cần lưu vết)

-- ---------------------------------------------------------------------
-- Kiểm tra quyền đăng ký cho (mình / NV khác) ở chi nhánh — dùng chung
-- ---------------------------------------------------------------------
create or replace function private.meal_check_target(p_branch_id uuid, p_target uuid)
returns void
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_me uuid := private.current_employee_id();
begin
  if v_me is null then
    raise exception 'Tài khoản không hợp lệ.' using errcode = '42501';
  end if;
  if p_target = v_me then
    if not private.in_my_branch(p_branch_id) then
      raise exception 'Bạn không thuộc chi nhánh này.' using errcode = '42501';
    end if;
  else
    if not private.manages_branch(p_branch_id) then
      raise exception 'Bạn không có quyền đăng ký hộ.' using errcode = '42501';
    end if;
    if not exists (
      select 1 from public.employee_branches eb join public.employees e on e.id = eb.employee_id
      where eb.employee_id = p_target and eb.branch_id = p_branch_id and e.is_active
    ) then
      raise exception 'Nhân viên không thuộc chi nhánh này.' using errcode = 'P0001';
    end if;
  end if;
end;
$$;
revoke all on function private.meal_check_target(uuid, uuid) from public;
grant execute on function private.meal_check_target(uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Đăng ký cả ngày (như cũ) + dọn lựa chọn bỏ món:
--   "Không ăn" → xóa hết món đã bỏ; "Ăn" ở ngày trước đó chưa ăn → ăn lại tất cả món.
--   "Ăn" ở ngày vốn đã ăn (VD bấm "Ăn tất cả") → giữ nguyên các món đã bỏ.
-- ---------------------------------------------------------------------
create or replace function public.set_meal_registration(
  p_branch_id uuid, p_dates date[], p_eating boolean, p_employee_id uuid default null
)
returns integer
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_me       uuid := private.current_employee_id();
  v_target   uuid := coalesce(p_employee_id, v_me);
  v_self     boolean := v_target = v_me;
  v_now      timestamp := private.vn_now();
  v_deadline time;
  v_count    integer;
  v_ok       date[];
begin
  if p_eating is null or p_dates is null or cardinality(p_dates) = 0 or cardinality(p_dates) > 62 then
    raise exception 'Dữ liệu đăng ký không hợp lệ.' using errcode = 'P0001';
  end if;
  perform private.meal_check_target(p_branch_id, v_target);

  select s.register_deadline into v_deadline from public.meal_settings s where s.id;

  select coalesce(array_agg(distinct d.menu_date), '{}') into v_ok
  from public.meal_days d
  where d.branch_id = p_branch_id
    and d.menu_date = any (p_dates)
    and exists (select 1 from public.meal_day_dishes x where x.meal_day_id = d.id)
    and (
      not v_self
      or private.manages_branch(p_branch_id)
      or d.menu_date > v_now::date
      or (d.menu_date = v_now::date and v_now::time < coalesce(v_deadline, '09:00'))
    );

  delete from public.meal_dish_skips s
  where s.branch_id = p_branch_id and s.employee_id = v_target and s.menu_date = any (v_ok)
    and (
      not p_eating
      or not exists (
        select 1 from public.meal_registrations r
        where r.branch_id = p_branch_id and r.menu_date = s.menu_date and r.employee_id = v_target and r.eating
      )
    );

  insert into public.meal_registrations (branch_id, menu_date, employee_id, eating, updated_at, updated_by)
  select p_branch_id, o, v_target, p_eating, now(), v_me from unnest(v_ok) o
  on conflict (branch_id, menu_date, employee_id)
  do update set eating = excluded.eating, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  get diagnostics v_count = row_count;

  if v_count = 0 and cardinality(p_dates) = 1 then
    raise exception 'Đã quá hạn đăng ký (trước %) hoặc ngày này chưa có thực đơn.', to_char(coalesce(v_deadline, '09:00'), 'HH24:MI')
      using errcode = 'P0001';
  end if;
  return v_count;
end;
$$;
revoke all on function public.set_meal_registration(uuid, date[], boolean, uuid) from public, anon;
grant execute on function public.set_meal_registration(uuid, date[], boolean, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Ăn / không ăn 1 món. Trả về trạng thái cả ngày sau khi lưu (true = còn ăn ít nhất 1 món).
--   Chọn ăn 1 món → ngày đó thành "Ăn" (các món khác giữ nguyên lựa chọn; chưa đăng ký thì ăn tất cả).
--   Bỏ món cuối cùng → "Không ăn" cả ngày.
-- ---------------------------------------------------------------------
create or replace function public.set_meal_dish_choice(
  p_branch_id uuid, p_date date, p_dish_id uuid, p_eating boolean, p_employee_id uuid default null
)
returns boolean
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_me       uuid := private.current_employee_id();
  v_target   uuid := coalesce(p_employee_id, v_me);
  v_now      timestamp := private.vn_now();
  v_deadline time;
  v_day      uuid;
  v_was      boolean;
  v_left     integer;
begin
  if p_date is null or p_dish_id is null or p_eating is null then
    raise exception 'Dữ liệu đăng ký không hợp lệ.' using errcode = 'P0001';
  end if;
  perform private.meal_check_target(p_branch_id, v_target);

  select d.id into v_day from public.meal_days d where d.branch_id = p_branch_id and d.menu_date = p_date;
  if v_day is null or not exists (select 1 from public.meal_day_dishes x where x.meal_day_id = v_day and x.dish_id = p_dish_id) then
    raise exception 'Món này không có trong thực đơn ngày đã chọn.' using errcode = 'P0001';
  end if;

  select s.register_deadline into v_deadline from public.meal_settings s where s.id;
  if v_target = v_me and not private.manages_branch(p_branch_id)
     and not (p_date > v_now::date or (p_date = v_now::date and v_now::time < coalesce(v_deadline, '09:00'))) then
    raise exception 'Đã quá hạn đăng ký (trước %).', to_char(coalesce(v_deadline, '09:00'), 'HH24:MI') using errcode = 'P0001';
  end if;

  select r.eating into v_was from public.meal_registrations r
  where r.branch_id = p_branch_id and r.menu_date = p_date and r.employee_id = v_target;

  if p_eating then
    if v_was is distinct from true then
      -- Trước đó chưa ăn / chưa đăng ký: chọn 1 món = chỉ ăn món đó, bỏ các món còn lại
      delete from public.meal_dish_skips s
      where s.branch_id = p_branch_id and s.menu_date = p_date and s.employee_id = v_target;
      if v_was is false then
        insert into public.meal_dish_skips (branch_id, menu_date, employee_id, dish_id, updated_by)
        select p_branch_id, p_date, v_target, x.dish_id, v_me
        from public.meal_day_dishes x where x.meal_day_id = v_day and x.dish_id <> p_dish_id;
      end if;
    else
      delete from public.meal_dish_skips s
      where s.branch_id = p_branch_id and s.menu_date = p_date and s.employee_id = v_target and s.dish_id = p_dish_id;
    end if;
  else
    if v_was is distinct from true then
      -- Chưa đăng ký mà bỏ 1 món → ăn các món còn lại
      delete from public.meal_dish_skips s
      where s.branch_id = p_branch_id and s.menu_date = p_date and s.employee_id = v_target;
    end if;
    insert into public.meal_dish_skips (branch_id, menu_date, employee_id, dish_id, updated_by)
    values (p_branch_id, p_date, v_target, p_dish_id, v_me)
    on conflict (branch_id, menu_date, employee_id, dish_id) do update set updated_at = now(), updated_by = excluded.updated_by;
  end if;

  -- Còn bao nhiêu món đang ăn
  select count(*) into v_left
  from public.meal_day_dishes x
  where x.meal_day_id = v_day
    and not exists (
      select 1 from public.meal_dish_skips s
      where s.branch_id = p_branch_id and s.menu_date = p_date and s.employee_id = v_target and s.dish_id = x.dish_id
    );

  if v_left = 0 then
    delete from public.meal_dish_skips s
    where s.branch_id = p_branch_id and s.menu_date = p_date and s.employee_id = v_target;
  end if;

  insert into public.meal_registrations (branch_id, menu_date, employee_id, eating, updated_at, updated_by)
  values (p_branch_id, p_date, v_target, v_left > 0, now(), v_me)
  on conflict (branch_id, menu_date, employee_id)
  do update set eating = excluded.eating, updated_at = excluded.updated_at, updated_by = excluded.updated_by;

  return v_left > 0;
end;
$$;
revoke all on function public.set_meal_dish_choice(uuid, date, uuid, boolean, uuid) from public, anon;
grant execute on function public.set_meal_dish_choice(uuid, date, uuid, boolean, uuid) to authenticated;

alter publication supabase_realtime add table public.meal_dish_skips;
