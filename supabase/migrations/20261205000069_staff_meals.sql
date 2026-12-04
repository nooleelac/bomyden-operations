-- =====================================================================
-- CƠM NHÂN VIÊN: THỰC ĐƠN THÁNG, ĐĂNG KÝ SUẤT ĂN, CÔNG THỨC, ĐI CHỢ (05/12/2026)
-- =====================================================================
-- Nghiệp vụ đã chốt:
--   * 1 bữa / ngày. Nhân viên chọn "Ăn" / "Không ăn" cho từng ngày có thực đơn.
--   * Hạn đăng ký / hủy: trước 9:00 cùng ngày (QTV đổi được giờ). Sau hạn chỉ QTV / QL chi nhánh sửa hộ.
--   * Thư viện món + công thức (nguyên liệu cho 1 suất, cách nấu) DÙNG CHUNG mọi chi nhánh;
--     thực đơn từng ngày RIÊNG từng chi nhánh.
--   * Nguyên liệu gõ tên tự do (không liên kết Kho, không trừ tồn).
--   * Danh sách đi chợ = Σ (nguyên liệu 1 suất × (số NV đăng ký ăn + suất thêm)).
--   * Xem công thức & đi chợ: QTV, Quản lý, Bếp chính. Sửa món / thực đơn: QTV, Quản lý (chi nhánh mình).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. QUYỀN
-- ---------------------------------------------------------------------
create or replace function private.can_view_meal_recipes()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce(private.current_employee_role() in ('admin', 'manager', 'head_chef'), false)
$$;
revoke all on function private.can_view_meal_recipes() from public;
grant execute on function private.can_view_meal_recipes() to authenticated, service_role;

create or replace function private.vn_now()
returns timestamp
language sql stable
set search_path = ''
as $$
  select (now() at time zone 'Asia/Ho_Chi_Minh')
$$;
revoke all on function private.vn_now() from public;
grant execute on function private.vn_now() to authenticated, service_role;

-- Ghi người tạo / sửa chung cho các bảng cơm nhân viên
create or replace function private.meal_touch()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, private.current_employee_id());
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  new.updated_by := private.current_employee_id();
  return new;
end;
$$;
revoke all on function private.meal_touch() from public;

-- ---------------------------------------------------------------------
-- 1. CÀI ĐẶT
-- ---------------------------------------------------------------------
create table public.meal_settings (
  id                boolean primary key default true,
  register_deadline time not null default '09:00',
  updated_at        timestamptz not null default now(),
  updated_by        uuid references public.employees (id),
  constraint meal_settings_single check (id)
);
create index meal_settings_updated_idx on public.meal_settings (updated_by);
insert into public.meal_settings (id) values (true);

create or replace function private.meal_settings_touch()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  new.id := true;
  new.updated_at := now();
  new.updated_by := private.current_employee_id();
  return new;
end;
$$;
revoke all on function private.meal_settings_touch() from public;
create trigger meal_settings_touch before update on public.meal_settings
for each row execute function private.meal_settings_touch();
create trigger meal_settings_audit after update on public.meal_settings
for each row execute function private.write_audit_log();

-- ---------------------------------------------------------------------
-- 2. THƯ VIỆN MÓN + CÔNG THỨC (dùng chung)
-- ---------------------------------------------------------------------
create table public.meal_dishes (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  category     text,
  instructions text,
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  created_by   uuid references public.employees (id),
  updated_at   timestamptz not null default now(),
  updated_by   uuid references public.employees (id),
  constraint meal_dishes_name_len check (char_length(btrim(name)) between 1 and 150),
  constraint meal_dishes_category_len check (category is null or char_length(category) <= 50),
  constraint meal_dishes_instructions_len check (instructions is null or char_length(instructions) <= 5000)
);
create unique index meal_dishes_name_unique on public.meal_dishes (lower(btrim(name)));
create index meal_dishes_created_idx on public.meal_dishes (created_by);
create index meal_dishes_updated_idx on public.meal_dishes (updated_by);

create trigger meal_dishes_touch before insert or update on public.meal_dishes
for each row execute function private.meal_touch();
create trigger meal_dishes_audit after insert or update or delete on public.meal_dishes
for each row execute function private.write_audit_log();

create table public.meal_dish_ingredients (
  id         uuid primary key default gen_random_uuid(),
  dish_id    uuid not null references public.meal_dishes (id) on delete cascade,
  name       text not null,
  -- lượng cho 1 suất ăn
  quantity   numeric(12, 3) not null,
  unit       text not null,
  note       text,
  sort_order integer not null default 0,
  constraint meal_dish_ingredients_name_len check (char_length(btrim(name)) between 1 and 150),
  constraint meal_dish_ingredients_unit_len check (char_length(btrim(unit)) between 1 and 20),
  constraint meal_dish_ingredients_note_len check (note is null or char_length(note) <= 200),
  constraint meal_dish_ingredients_qty check (quantity > 0 and quantity <= 100000)
);
create index meal_dish_ingredients_dish_idx on public.meal_dish_ingredients (dish_id, sort_order);

create trigger meal_dish_ingredients_audit after insert or update or delete on public.meal_dish_ingredients
for each row execute function private.write_audit_log();

-- ---------------------------------------------------------------------
-- 3. THỰC ĐƠN THEO NGÀY (riêng chi nhánh)
-- ---------------------------------------------------------------------
create table public.meal_days (
  id             uuid primary key default gen_random_uuid(),
  branch_id      uuid not null references public.branches (id),
  menu_date      date not null,
  -- suất thêm ngoài số NV đăng ký (khách, dự phòng…)
  extra_servings integer not null default 0,
  note           text,
  created_at     timestamptz not null default now(),
  created_by     uuid references public.employees (id),
  updated_at     timestamptz not null default now(),
  updated_by     uuid references public.employees (id),
  constraint meal_days_unique unique (branch_id, menu_date),
  constraint meal_days_extra check (extra_servings between 0 and 500),
  constraint meal_days_note_len check (note is null or char_length(note) <= 500)
);
create index meal_days_created_idx on public.meal_days (created_by);
create index meal_days_updated_idx on public.meal_days (updated_by);

create or replace function private.meal_days_guard()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    new.branch_id := old.branch_id;
    new.menu_date := old.menu_date;
  end if;
  return new;
end;
$$;
revoke all on function private.meal_days_guard() from public;
create trigger meal_days_guard before update on public.meal_days
for each row execute function private.meal_days_guard();
create trigger meal_days_touch before insert or update on public.meal_days
for each row execute function private.meal_touch();
create trigger meal_days_audit after insert or update or delete on public.meal_days
for each row execute function private.write_audit_log();

create table public.meal_day_dishes (
  id          uuid primary key default gen_random_uuid(),
  meal_day_id uuid not null references public.meal_days (id) on delete cascade,
  dish_id     uuid not null references public.meal_dishes (id),
  sort_order  integer not null default 0,
  constraint meal_day_dishes_unique unique (meal_day_id, dish_id)
);
create index meal_day_dishes_dish_idx on public.meal_day_dishes (dish_id);

create trigger meal_day_dishes_audit after insert or update or delete on public.meal_day_dishes
for each row execute function private.write_audit_log();

create or replace function private.meal_day_branch(p_meal_day_id uuid)
returns uuid
language sql stable security definer
set search_path = ''
as $$
  select d.branch_id from public.meal_days d where d.id = p_meal_day_id
$$;
revoke all on function private.meal_day_branch(uuid) from public;
grant execute on function private.meal_day_branch(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 4. ĐĂNG KÝ SUẤT ĂN
-- ---------------------------------------------------------------------
create table public.meal_registrations (
  branch_id   uuid not null references public.branches (id),
  menu_date   date not null,
  employee_id uuid not null references public.employees (id),
  eating      boolean not null,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references public.employees (id),
  primary key (branch_id, menu_date, employee_id)
);
create index meal_registrations_employee_idx on public.meal_registrations (employee_id, menu_date);
create index meal_registrations_updated_idx on public.meal_registrations (updated_by);

-- Đăng ký / hủy cho nhiều ngày một lần.
--   p_employee_id null hoặc = mình: phải thuộc chi nhánh, chỉ ngày có thực đơn, trước hạn chót.
--   NV khác: QTV / QL chi nhánh sửa hộ (không giới hạn giờ), NV phải thuộc chi nhánh.
-- Ngày không có thực đơn / đã quá hạn bị bỏ qua. Trả về số ngày đã lưu.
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
begin
  if v_me is null then
    raise exception 'Tài khoản không hợp lệ.' using errcode = '42501';
  end if;
  if p_eating is null or p_dates is null or cardinality(p_dates) = 0 or cardinality(p_dates) > 62 then
    raise exception 'Dữ liệu đăng ký không hợp lệ.' using errcode = 'P0001';
  end if;
  if v_self then
    if not private.in_my_branch(p_branch_id) then
      raise exception 'Bạn không thuộc chi nhánh này.' using errcode = '42501';
    end if;
  else
    if not private.manages_branch(p_branch_id) then
      raise exception 'Bạn không có quyền đăng ký hộ.' using errcode = '42501';
    end if;
    if not exists (
      select 1 from public.employee_branches eb join public.employees e on e.id = eb.employee_id
      where eb.employee_id = v_target and eb.branch_id = p_branch_id and e.is_active
    ) then
      raise exception 'Nhân viên không thuộc chi nhánh này.' using errcode = 'P0001';
    end if;
  end if;

  select s.register_deadline into v_deadline from public.meal_settings s where s.id;

  with ok_dates as (
    select distinct d.menu_date
    from public.meal_days d
    where d.branch_id = p_branch_id
      and d.menu_date = any (p_dates)
      and exists (select 1 from public.meal_day_dishes x where x.meal_day_id = d.id)
      and (
        not v_self
        or private.manages_branch(p_branch_id)
        or d.menu_date > v_now::date
        or (d.menu_date = v_now::date and v_now::time < coalesce(v_deadline, '09:00'))
      )
  ), saved as (
    insert into public.meal_registrations (branch_id, menu_date, employee_id, eating, updated_at, updated_by)
    select p_branch_id, o.menu_date, v_target, p_eating, now(), v_me from ok_dates o
    on conflict (branch_id, menu_date, employee_id)
    do update set eating = excluded.eating, updated_at = excluded.updated_at, updated_by = excluded.updated_by
    returning 1
  )
  select count(*) into v_count from saved;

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
-- 5. SAO CHÉP THỰC ĐƠN 1 TUẦN SANG CÁC TUẦN SAU (thực đơn cố định xoay vòng)
-- ---------------------------------------------------------------------
-- Chép món của tuần bắt đầu p_source_monday sang các tuần kế tiếp đến hết p_until.
-- Chỉ điền ngày chưa có món (không ghi đè). Trả về số ngày đã điền.
create or replace function public.copy_meal_week(p_branch_id uuid, p_source_monday date, p_until date)
returns integer
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_target date;
  v_source date;
  v_day    uuid;
  v_src_id uuid;
  v_count  integer := 0;
begin
  if not private.manages_branch(p_branch_id) then
    raise exception 'Bạn không có quyền sửa thực đơn chi nhánh này.' using errcode = '42501';
  end if;
  if extract(isodow from p_source_monday) <> 1 then
    raise exception 'Ngày bắt đầu tuần mẫu phải là thứ Hai.' using errcode = 'P0001';
  end if;
  if p_until < p_source_monday + 7 or p_until > p_source_monday + 120 then
    raise exception 'Khoảng sao chép không hợp lệ (tối đa 4 tháng).' using errcode = 'P0001';
  end if;

  for v_target in select generate_series(p_source_monday + 7, p_until, interval '1 day')::date loop
    v_source := p_source_monday + ((v_target - p_source_monday) % 7);
    select d.id into v_src_id from public.meal_days d where d.branch_id = p_branch_id and d.menu_date = v_source;
    continue when v_src_id is null or not exists (select 1 from public.meal_day_dishes x where x.meal_day_id = v_src_id);

    select d.id into v_day from public.meal_days d where d.branch_id = p_branch_id and d.menu_date = v_target;
    if v_day is null then
      insert into public.meal_days (branch_id, menu_date, extra_servings)
      select p_branch_id, v_target, s.extra_servings from public.meal_days s where s.id = v_src_id
      returning id into v_day;
    elsif exists (select 1 from public.meal_day_dishes x where x.meal_day_id = v_day) then
      continue;
    end if;

    insert into public.meal_day_dishes (meal_day_id, dish_id, sort_order)
    select v_day, x.dish_id, x.sort_order from public.meal_day_dishes x where x.meal_day_id = v_src_id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.copy_meal_week(uuid, date, date) from public, anon;
grant execute on function public.copy_meal_week(uuid, date, date) to authenticated;

-- ---------------------------------------------------------------------
-- 6. RLS
-- ---------------------------------------------------------------------
alter table public.meal_settings enable row level security;
alter table public.meal_dishes enable row level security;
alter table public.meal_dish_ingredients enable row level security;
alter table public.meal_days enable row level security;
alter table public.meal_day_dishes enable row level security;
alter table public.meal_registrations enable row level security;

revoke all on public.meal_settings, public.meal_dishes, public.meal_dish_ingredients,
  public.meal_days, public.meal_day_dishes, public.meal_registrations from anon;
revoke truncate on public.meal_settings, public.meal_dishes, public.meal_dish_ingredients,
  public.meal_days, public.meal_day_dishes from authenticated;
revoke insert, delete on public.meal_settings from authenticated;
-- Đăng ký chỉ qua hàm set_meal_registration
revoke insert, update, delete, truncate on public.meal_registrations from authenticated;

create policy "meal_settings_select" on public.meal_settings for select to authenticated using (true);
create policy "meal_settings_update" on public.meal_settings for update to authenticated
using ((select private.is_admin())) with check ((select private.is_admin()));

create policy "meal_dishes_select" on public.meal_dishes for select to authenticated using (true);
create policy "meal_dishes_insert" on public.meal_dishes for insert to authenticated
with check ((select private.is_manager_or_admin()));
create policy "meal_dishes_update" on public.meal_dishes for update to authenticated
using ((select private.is_manager_or_admin())) with check ((select private.is_manager_or_admin()));
create policy "meal_dishes_delete" on public.meal_dishes for delete to authenticated
using ((select private.is_manager_or_admin()));

create policy "meal_dish_ingredients_select" on public.meal_dish_ingredients for select to authenticated
using ((select private.can_view_meal_recipes()));
create policy "meal_dish_ingredients_insert" on public.meal_dish_ingredients for insert to authenticated
with check ((select private.is_manager_or_admin()));
create policy "meal_dish_ingredients_update" on public.meal_dish_ingredients for update to authenticated
using ((select private.is_manager_or_admin())) with check ((select private.is_manager_or_admin()));
create policy "meal_dish_ingredients_delete" on public.meal_dish_ingredients for delete to authenticated
using ((select private.is_manager_or_admin()));

create policy "meal_days_select" on public.meal_days for select to authenticated
using ((select private.in_my_branch(branch_id)) or (select private.manages_branch(branch_id)));
create policy "meal_days_insert" on public.meal_days for insert to authenticated
with check ((select private.manages_branch(branch_id)));
create policy "meal_days_update" on public.meal_days for update to authenticated
using ((select private.manages_branch(branch_id))) with check ((select private.manages_branch(branch_id)));
create policy "meal_days_delete" on public.meal_days for delete to authenticated
using ((select private.manages_branch(branch_id)));

create policy "meal_day_dishes_select" on public.meal_day_dishes for select to authenticated
using (exists (select 1 from public.meal_days d where d.id = meal_day_id));
create policy "meal_day_dishes_insert" on public.meal_day_dishes for insert to authenticated
with check ((select private.manages_branch(private.meal_day_branch(meal_day_id))));
create policy "meal_day_dishes_update" on public.meal_day_dishes for update to authenticated
using ((select private.manages_branch(private.meal_day_branch(meal_day_id))))
with check ((select private.manages_branch(private.meal_day_branch(meal_day_id))));
create policy "meal_day_dishes_delete" on public.meal_day_dishes for delete to authenticated
using ((select private.manages_branch(private.meal_day_branch(meal_day_id))));

create policy "meal_registrations_select" on public.meal_registrations for select to authenticated
using (employee_id = (select private.current_employee_id()) or (select private.manages_branch(branch_id))
       or ((select private.can_view_meal_recipes()) and (select private.in_my_branch(branch_id))));

-- ---------------------------------------------------------------------
-- 7. REALTIME
-- ---------------------------------------------------------------------
alter publication supabase_realtime add table public.meal_settings, public.meal_dishes, public.meal_dish_ingredients,
  public.meal_days, public.meal_day_dishes, public.meal_registrations;
