-- =====================================================================
-- CHƯƠNG TRÌNH THƯỞNG THEO NGÀY (Tết 2027: giữ chân cuối năm, khai trương đầu năm)
--   * Mỗi chương trình có danh sách ngày thưởng + điều kiện; tiền tính theo ngày có chấm công (ngày vào ca, giờ VN).
--   * Điều kiện:
--       stay_until_end  : làm đến hết ngày cuối. Có chấm công ngày cuối → đủ. Đã nghỉ việc / chốt lương sớm trước đó → mất.
--                         Còn làm nhưng không chấm công ngày cuối → "cần xét" (QTV quyết định, phiếu lương bị chặn chốt).
--       return_on_start : phải chấm công ngay ngày đầu; không có → mất.
--     QTV có thể xét đặc cách / loại kèm lý do.
--   * Tiền vào phiếu lương của kỳ chứa NGÀY CUỐI chương trình. Nếu QTV đã trả riêng trước (VD 03/02) → đánh dấu
--     "Đã trả": phiếu lương ghi khoản thưởng và trừ lại đúng số đã trả, không trả trùng.
--   * Không tính vào hạn mức ứng lương (advance_quota dùng compute_payslip_base).
-- =====================================================================

create table public.bonus_programs (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  rule        text not null check (rule in ('stay_until_end', 'return_on_start')),
  start_date  date not null,
  end_date    date not null,
  pay_date    date not null,
  day_amounts jsonb not null,  -- {"YYYY-MM-DD": số tiền}
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (end_date >= start_date),
  check (jsonb_typeof(day_amounts) = 'object')
);

create table public.bonus_entries (
  id          uuid primary key default gen_random_uuid(),
  program_id  uuid not null references public.bonus_programs (id),
  employee_id uuid not null references public.employees (id),
  decision    text check (decision in ('eligible', 'excluded')),
  note        text,
  paid_amount bigint check (paid_amount > 0),
  paid_at     timestamptz,
  paid_by     uuid references public.employees (id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (program_id, employee_id),
  check ((paid_amount is null) = (paid_at is null))
);
create index bonus_entries_employee_idx on public.bonus_entries (employee_id);
create index bonus_entries_paid_by_idx on public.bonus_entries (paid_by);

alter table public.bonus_programs enable row level security;
alter table public.bonus_entries enable row level security;
-- Chỉ đọc; mọi thay đổi đi qua hàm bên dưới
create policy bonus_programs_select on public.bonus_programs for select to authenticated
  using ((select private.has_payroll_access()));
create policy bonus_entries_select on public.bonus_entries for select to authenticated
  using ((select private.can_manage_payroll_for(employee_id)));
revoke all on public.bonus_programs, public.bonus_entries from anon, authenticated;
grant select on public.bonus_programs, public.bonus_entries to authenticated;

create trigger bonus_programs_audit after insert or update on public.bonus_programs
  for each row execute function private.write_audit_log();
create trigger bonus_entries_audit after insert or update on public.bonus_entries
  for each row execute function private.write_audit_log();

alter publication supabase_realtime add table public.bonus_programs, public.bonus_entries;

-- ---------------------------------------------------------------------
-- Tình trạng thưởng của 1 nhân viên. p_until: ngày chốt lương sớm (null = không chốt sớm)
-- ---------------------------------------------------------------------
create or replace function private.bonus_status(p_program public.bonus_programs, p_employee_id uuid, p_until date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today   date := private.vn_today();
  v_key     date := case p_program.rule when 'stay_until_end' then p_program.end_date else p_program.start_date end;
  v_emp     public.employees;
  v_entry   public.bonus_entries;
  v_days    jsonb;
  v_accrued bigint;
  v_worked  boolean;
  v_off     date;
  v_status  text;
  v_reason  text;
begin
  select * into v_emp from public.employees e where e.id = p_employee_id;
  select * into v_entry from public.bonus_entries b where b.program_id = p_program.id and b.employee_id = p_employee_id;

  select coalesce(jsonb_agg(jsonb_build_object('date', x.d, 'amount', x.amount) order by x.d), '[]'), coalesce(sum(x.amount), 0)
  into v_days, v_accrued
  from (
    select k.key::date as d, k.value::bigint as amount
    from jsonb_each_text(p_program.day_amounts) k
  ) x
  where x.d <= coalesce(p_until, 'infinity'::date)
    and exists (
      select 1 from public.attendance_records a
      where a.employee_id = p_employee_id
        and a.check_in_at >= x.d::timestamp at time zone 'Asia/Ho_Chi_Minh'
        and a.check_in_at < (x.d + 1)::timestamp at time zone 'Asia/Ho_Chi_Minh'
    );

  v_worked := v_key <= coalesce(p_until, 'infinity'::date) and exists (
    select 1 from public.attendance_records a
    where a.employee_id = p_employee_id
      and a.check_in_at >= v_key::timestamp at time zone 'Asia/Ho_Chi_Minh'
      and a.check_in_at < (v_key + 1)::timestamp at time zone 'Asia/Ho_Chi_Minh'
  );
  if not v_emp.is_active then
    v_off := (v_emp.deactivated_at at time zone 'Asia/Ho_Chi_Minh')::date;
  end if;

  if v_entry.decision = 'eligible' then
    v_status := 'eligible';
    v_reason := 'QTV xét đủ điều kiện' || coalesce(': ' || v_entry.note, '');
  elsif v_entry.decision = 'excluded' then
    v_status := 'failed';
    v_reason := 'QTV xét không đủ điều kiện' || coalesce(': ' || v_entry.note, '');
  elsif v_worked then
    v_status := 'eligible';
    v_reason := case p_program.rule
      when 'stay_until_end' then format('Làm đến ngày %s', to_char(v_key, 'DD/MM'))
      else format('Vào làm lại từ ngày %s', to_char(v_key, 'DD/MM')) end;
  elsif v_off is not null and v_off <= v_key then
    v_status := 'failed';
    v_reason := format('Nghỉ việc ngày %s, trước khi đủ điều kiện', to_char(v_off, 'DD/MM'));
  elsif p_until < v_key then
    v_status := 'failed';
    v_reason := format('Chốt lương sớm ngày %s, trước ngày %s', to_char(p_until, 'DD/MM'), to_char(v_key, 'DD/MM'));
  elsif v_today <= v_key then
    v_status := 'pending';
    v_reason := case p_program.rule
      when 'stay_until_end' then format('Phải làm đến hết ngày %s', to_char(v_key, 'DD/MM'))
      else format('Phải vào làm lại từ ngày %s', to_char(v_key, 'DD/MM')) end;
  elsif p_program.rule = 'return_on_start' then
    v_status := 'failed';
    v_reason := format('Không chấm công ngày %s', to_char(v_key, 'DD/MM'));
  else
    v_status := 'review';
    v_reason := format('Không chấm công ngày %s — QTV cần xét', to_char(v_key, 'DD/MM'));
  end if;

  return jsonb_build_object(
    'days', v_days,
    'accrued', v_accrued,
    'status', v_status,
    'reason', v_reason,
    'amount', case when v_status = 'eligible' then v_accrued else 0 end,
    'decision', v_entry.decision,
    'note', v_entry.note,
    'paid_amount', v_entry.paid_amount,
    'paid_at', v_entry.paid_at
  );
end;
$$;
revoke all on function private.bonus_status(public.bonus_programs, uuid, date) from public;

-- ---------------------------------------------------------------------
-- Cộng thưởng vào phiếu lương (kỳ chứa ngày cuối chương trình)
-- ---------------------------------------------------------------------
create or replace function private.apply_bonus_programs(p_slip jsonb, p_employee_id uuid, p_period_start date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_full  date := private.payroll_period_end((p_slip ->> 'pay_period')::public.pay_period, p_period_start);
  v_end   date := (p_slip ->> 'period_end')::date;
  v_lines jsonb := p_slip -> 'lines';
  v_warn  jsonb := p_slip -> 'warnings';
  v_plus  bigint := 0;
  v_minus bigint := 0;
  v_raw   bigint;
  v_dates text;
  s       jsonb;
  g       public.bonus_programs;
begin
  for g in
    select * from public.bonus_programs b
    where b.end_date between p_period_start and v_full
      and (b.is_active or exists (
        select 1 from public.bonus_entries n
        where n.program_id = b.id and n.employee_id = p_employee_id and n.paid_amount is not null))
    order by b.start_date, b.name
  loop
    s := private.bonus_status(g, p_employee_id, case when v_end < v_full then v_end end);
    if (s ->> 'accrued')::bigint = 0 and s ->> 'paid_amount' is null then
      continue;
    end if;

    select string_agg(to_char((d ->> 'date')::date, 'DD/MM') || ' '
             || replace(to_char((d ->> 'amount')::bigint, 'FM999,999,999'), ',', '.') || 'đ', ', ' order by d ->> 'date')
    into v_dates
    from jsonb_array_elements(s -> 'days') d;

    v_lines := v_lines || private.payroll_line('bonus_program', g.name, (s ->> 'amount')::bigint,
      jsonb_array_length(s -> 'days'), null,
      case s ->> 'status'
        when 'eligible' then 'Đủ điều kiện'
        when 'failed' then 'Không đủ điều kiện'
        when 'review' then 'Chờ xét điều kiện'
        else 'Chưa xác định' end
      || format(' (%s). Ngày đi làm: %s', s ->> 'reason', coalesce(v_dates, 'không có')));
    v_plus := v_plus + (s ->> 'amount')::bigint;

    if s ->> 'status' = 'review' then
      v_warn := v_warn || jsonb_build_array(jsonb_build_object('blocking', true, 'message',
        format('%s: %s (tại Bảng lương → Chương trình thưởng).', g.name, s ->> 'reason')));
    end if;

    if s ->> 'paid_amount' is not null then
      v_lines := v_lines || private.payroll_line('bonus_prepaid', 'Đã trả trước: ' || g.name, -(s ->> 'paid_amount')::bigint,
        null, null, 'Trả ngày ' || to_char((s ->> 'paid_at')::timestamptz at time zone 'Asia/Ho_Chi_Minh', 'DD/MM/YYYY'));
      v_minus := v_minus + (s ->> 'paid_amount')::bigint;
    end if;
  end loop;

  v_raw := (p_slip ->> 'raw_net_amount')::bigint + v_plus - v_minus;
  return p_slip || jsonb_build_object(
    'lines', v_lines,
    'gross_amount', (p_slip ->> 'gross_amount')::bigint + v_plus,
    'deductions_amount', (p_slip ->> 'deductions_amount')::bigint + v_minus,
    'raw_net_amount', v_raw,
    'net_amount', (round(v_raw / 1000.0) * 1000)::bigint,
    'warnings', v_warn,
    'can_finalize', not exists (select 1 from jsonb_array_elements(v_warn) w where (w ->> 'blocking')::boolean)
  );
end;
$$;
revoke all on function private.apply_bonus_programs(jsonb, uuid, date) from public;

do $do$
declare
  v_def text;
  v_old text := $q$  v_lines := v -> 'lines';$q$;
begin
  select pg_get_functiondef('private.compute_payslip(uuid, date, date)'::regprocedure) into v_def;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'compute_payslip: không tìm thấy đúng 1 chỗ cần sửa';
  end if;
  execute replace(v_def, v_old, $q$  v := private.apply_bonus_programs(v, p_employee_id, p_period_start);
$q$ || v_old);
end $do$;

-- ---------------------------------------------------------------------
-- Hàm cho app
-- ---------------------------------------------------------------------
create or replace function private.bonus_locked(p_program public.bonus_programs, p_employee_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.payslips p
    where p.employee_id = p_employee_id
      and p_program.end_date between p.period_start and private.payroll_period_end(p.pay_period, p.period_start)
  )
$$;
revoke all on function private.bonus_locked(public.bonus_programs, uuid) from public;

create or replace function public.bonus_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.has_payroll_access() then
    raise exception 'Bạn không có quyền xem chương trình thưởng.' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(to_jsonb(g) || jsonb_build_object('items', (
      select coalesce(jsonb_agg(x.s || jsonb_build_object(
        'employee_id', x.id, 'full_name', x.full_name, 'is_active', x.is_active,
        'has_profile', x.has_profile, 'locked', private.bonus_locked(g, x.id)
      ) order by x.sort_order, x.full_name), '[]')
      from (
        select e.id, e.full_name, e.is_active, e.sort_order,
               exists (select 1 from public.payroll_profiles pp where pp.employee_id = e.id) as has_profile,
               private.bonus_status(g, e.id) as s
        from public.employees e
        where e.role <> 'admin' and private.can_manage_payroll_for(e.id)
      ) x
      where x.is_active or (x.s ->> 'accrued')::bigint > 0 or x.s ->> 'paid_amount' is not null
    )) order by g.start_date, g.name), '[]')
    from public.bonus_programs g
  );
end;
$$;

-- Lấy chương trình để sửa: chỉ QTV, phiếu lương kỳ đó chưa chốt
create or replace function private.bonus_for_edit(p_program_id uuid, p_employee_id uuid)
returns public.bonus_programs
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.bonus_programs;
begin
  if not private.is_admin() then
    raise exception 'Chỉ Quản trị viên được thực hiện thao tác này.' using errcode = '42501';
  end if;
  select * into g from public.bonus_programs b where b.id = p_program_id for update;
  if g.id is null or not exists (select 1 from public.employees e where e.id = p_employee_id and e.role <> 'admin') then
    raise exception 'Không tìm thấy chương trình hoặc nhân viên.' using errcode = 'P0001';
  end if;
  if private.bonus_locked(g, p_employee_id) then
    raise exception 'Phiếu lương có khoản thưởng này đã chốt — dùng Truy lĩnh / Truy thu ở kỳ sau.' using errcode = 'P0001';
  end if;
  return g;
end;
$$;
revoke all on function private.bonus_for_edit(uuid, uuid) from public;

create or replace function public.set_bonus_decision(p_program_id uuid, p_employee_id uuid, p_decision text, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.bonus_for_edit(p_program_id, p_employee_id);
  if p_decision is not null and length(trim(coalesce(p_note, ''))) < 3 then
    raise exception 'Vui lòng ghi lý do (ít nhất 3 ký tự).' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.bonus_entries b
             where b.program_id = p_program_id and b.employee_id = p_employee_id and b.paid_amount is not null) then
    raise exception 'Khoản thưởng đã đánh dấu trả — bỏ đánh dấu trước khi xét lại.' using errcode = 'P0001';
  end if;
  insert into public.bonus_entries (program_id, employee_id, decision, note)
  values (p_program_id, p_employee_id, p_decision, case when p_decision is not null then left(trim(p_note), 300) end)
  on conflict (program_id, employee_id) do update
    set decision = excluded.decision, note = excluded.note, updated_at = now();
end;
$$;

create or replace function public.set_bonus_paid(p_program_id uuid, p_employee_id uuid, p_paid boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.bonus_programs;
  s jsonb;
begin
  g := private.bonus_for_edit(p_program_id, p_employee_id);
  s := private.bonus_status(g, p_employee_id);
  if not p_paid then
    update public.bonus_entries set paid_amount = null, paid_at = null, paid_by = null, updated_at = now()
    where program_id = g.id and employee_id = p_employee_id;
    return;
  end if;
  if s ->> 'paid_amount' is not null then
    raise exception 'Khoản thưởng này đã được đánh dấu trả.' using errcode = 'P0001';
  end if;
  if private.vn_today() < g.end_date then
    raise exception 'Chương trình chưa kết thúc (đến %).', to_char(g.end_date, 'DD/MM/YYYY') using errcode = 'P0001';
  end if;
  if not g.is_active or (s ->> 'amount')::bigint <= 0 then
    raise exception 'Nhân viên chưa đủ điều kiện nhận thưởng.' using errcode = 'P0001';
  end if;
  insert into public.bonus_entries (program_id, employee_id, paid_amount, paid_at, paid_by)
  values (g.id, p_employee_id, (s ->> 'amount')::bigint, now(), private.current_employee_id())
  on conflict (program_id, employee_id) do update
    set paid_amount = excluded.paid_amount, paid_at = excluded.paid_at, paid_by = excluded.paid_by, updated_at = now();
end;
$$;

create or replace function public.save_bonus_program(p_program_id uuid, p_day_amounts jsonb, p_is_active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.bonus_programs;
  r record;
begin
  if not private.is_admin() then
    raise exception 'Chỉ Quản trị viên được sửa chương trình thưởng.' using errcode = '42501';
  end if;
  select * into g from public.bonus_programs b where b.id = p_program_id for update;
  if g.id is null then
    raise exception 'Không tìm thấy chương trình thưởng.' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_day_amounts) is distinct from 'object' or p_day_amounts = '{}'::jsonb then
    raise exception 'Cần ít nhất 1 ngày thưởng.' using errcode = 'P0001';
  end if;
  for r in select * from jsonb_each_text(p_day_amounts) loop
    if r.key !~ '^\d{4}-\d{2}-\d{2}$' or r.value !~ '^\d{1,8}$' or r.value::bigint = 0 then
      raise exception 'Ngày hoặc số tiền thưởng không hợp lệ.' using errcode = 'P0001';
    end if;
    if r.key::date not between g.start_date and g.end_date then
      raise exception 'Ngày % nằm ngoài chương trình.', to_char(r.key::date, 'DD/MM/YYYY') using errcode = 'P0001';
    end if;
  end loop;
  update public.bonus_programs set day_amounts = p_day_amounts, is_active = p_is_active, updated_at = now() where id = g.id;
end;
$$;

revoke all on function public.bonus_overview() from public, anon;
revoke all on function public.set_bonus_decision(uuid, uuid, text, text) from public, anon;
revoke all on function public.set_bonus_paid(uuid, uuid, boolean) from public, anon;
revoke all on function public.save_bonus_program(uuid, jsonb, boolean) from public, anon;
grant execute on function public.bonus_overview() to authenticated;
grant execute on function public.set_bonus_decision(uuid, uuid, text, text) to authenticated;
grant execute on function public.set_bonus_paid(uuid, uuid, boolean) to authenticated;
grant execute on function public.save_bonus_program(uuid, jsonb, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- Tết 2027
-- ---------------------------------------------------------------------
insert into public.bonus_programs (name, rule, start_date, end_date, pay_date, day_amounts)
select 'Thưởng giữ chân cuối năm', 'stay_until_end', '2027-01-01', '2027-02-03', '2027-02-03',
       jsonb_object_agg(d::date::text, case when extract(isodow from d) = 6 then 100000 else 200000 end)
from generate_series('2027-01-01'::timestamp, '2027-02-03'::timestamp, interval '1 day') d
where extract(isodow from d) in (6, 7) or d::date in ('2027-01-01', '2027-02-02', '2027-02-03');

insert into public.bonus_programs (name, rule, start_date, end_date, pay_date, day_amounts)
select 'Thưởng khai trương đầu năm', 'return_on_start', '2027-02-11', '2027-02-14', '2027-03-05',
       jsonb_object_agg(d::date::text, 300000)
from generate_series('2027-02-11'::timestamp, '2027-02-14'::timestamp, interval '1 day') d;

-- ---------------------------------------------------------------------
-- KIỂM THỬ (npm run test:payroll)
-- ---------------------------------------------------------------------
create or replace function private.payroll_test_suite_bonus()
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  r jsonb := '[]';
  b uuid;
  e uuid;
  s uuid;
  o uuid;
  v jsonb;
  c text;
  d text;
  m constant date := '2026-01-01';
  prof constant jsonb := '{"pay_type":"hourly","pay_period":"monthly","hourly_rate":0}';
begin
  insert into public.branches (name) values ('Chi nhánh kiểm thử thưởng') returning id into b;
  insert into public.bonus_programs (name, rule, start_date, end_date, pay_date, day_amounts)
  values ('Thử giữ chân', 'stay_until_end', '2026-01-01', '2026-01-14', '2026-01-14',
          '{"2026-01-01":200000,"2026-01-03":100000,"2026-01-04":200000,"2026-01-13":200000,"2026-01-14":200000}')
  returning id into s;
  insert into public.bonus_programs (name, rule, start_date, end_date, pay_date, day_amounts)
  values ('Thử khai trương', 'return_on_start', '2026-01-20', '2026-01-23', '2026-02-05',
          '{"2026-01-20":300000,"2026-01-21":300000,"2026-01-22":300000,"2026-01-23":300000}')
  returning id into o;

  c := 'Thưởng CT 1: làm đủ';
  begin
    e := private.test_employee(b, prof);
    foreach d in array array['01','02','03','04','13','14','20','21','22','23'] loop
      perform private.test_att(e, b, '2026-01-' || d || ' 16:00', '2026-01-' || d || ' 23:00');
    end loop;
    v := private.compute_payslip(e, m);
    r := r || private.test_eq(c, 'Tổng 900k + 1,2tr', private.test_line(v, 'bonus_program'), '2100000')
           || private.test_eq(c, 'Thực nhận', v ->> 'net_amount', '2100000')
           || private.test_eq(c, 'Hạn mức ứng không gồm thưởng', private.compute_payslip_base(e, m) ->> 'raw_net_amount', '0');
    insert into public.bonus_entries (program_id, employee_id, paid_amount, paid_at) values (s, e, 900000, now());
    v := private.compute_payslip(e, m);
    r := r || private.test_eq(c, 'Đã trả trước → không trả trùng', v ->> 'net_amount', '1200000')
           || private.test_eq(c, 'Tổng thu nhập giữ nguyên', v ->> 'gross_amount', '2100000');
  exception when others then r := r || private.test_eq(c, 'Lỗi', sqlerrm, null);
  end;

  c := 'Thưởng CT 2: nghỉ việc trước ngày cuối';
  begin
    e := private.test_employee(b, prof);
    perform private.test_att(e, b, '2026-01-01 16:00', '2026-01-01 23:00');
    perform private.test_att(e, b, '2026-01-04 16:00', '2026-01-04 23:00');
    v := private.compute_payslip(e, m, '2026-01-10');
    r := r || private.test_eq(c, 'Chốt sớm 10/01 → 0đ', private.test_line(v, 'bonus_program'), '0')
           || private.test_eq(c, 'Không chặn chốt', private.test_blocking(v), '0');
    update public.employees set is_active = false where id = e;
    update public.employees set deactivated_at = private.test_ts('2026-01-10 12:00') where id = e;
    v := private.compute_payslip(e, m);
    r := r || private.test_eq(c, 'Khóa tài khoản 10/01 → 0đ', private.test_line(v, 'bonus_program'), '0')
           || private.test_eq(c, 'Khóa tài khoản → không chặn chốt', private.test_blocking(v), '0');
  exception when others then r := r || private.test_eq(c, 'Lỗi', sqlerrm, null);
  end;

  c := 'Thưởng CT 3: không chấm công ngày cuối';
  begin
    e := private.test_employee(b, prof);
    perform private.test_att(e, b, '2026-01-01 16:00', '2026-01-01 23:00');
    perform private.test_att(e, b, '2026-01-03 16:00', '2026-01-03 23:00');
    perform private.test_att(e, b, '2026-01-13 16:00', '2026-01-13 23:00');
    v := private.compute_payslip(e, m);
    r := r || private.test_eq(c, 'Cần xét → 0đ', private.test_line(v, 'bonus_program'), '0')
           || private.test_eq(c, 'Cần xét → chặn chốt', private.test_blocking(v), '1');
    insert into public.bonus_entries (program_id, employee_id, decision, note) values (s, e, 'eligible', 'Kiểm thử');
    v := private.compute_payslip(e, m);
    r := r || private.test_eq(c, 'QTV duyệt → 500k', private.test_line(v, 'bonus_program'), '500000')
           || private.test_eq(c, 'QTV duyệt → hết chặn', private.test_blocking(v), '0');
    update public.bonus_entries set decision = 'excluded' where program_id = s and employee_id = e;
    v := private.compute_payslip(e, m);
    r := r || private.test_eq(c, 'QTV loại → 0đ', private.test_line(v, 'bonus_program'), '0');
  exception when others then r := r || private.test_eq(c, 'Lỗi', sqlerrm, null);
  end;

  c := 'Thưởng CT 4: khai trương';
  begin
    e := private.test_employee(b, prof);
    perform private.test_att(e, b, '2026-01-21 16:00', '2026-01-21 23:00');
    perform private.test_att(e, b, '2026-01-22 16:00', '2026-01-22 23:00');
    v := private.compute_payslip(e, m);
    r := r || private.test_eq(c, 'Vào trễ 1 ngày → 0đ', private.test_line(v, 'bonus_program'), '0');
    e := private.test_employee(b, prof);
    perform private.test_att(e, b, '2026-01-20 16:00', '2026-01-21 00:10');
    perform private.test_att(e, b, '2026-01-22 10:00', '2026-01-22 14:00');
    perform private.test_att(e, b, '2026-01-22 16:00', '2026-01-22 23:00');
    v := private.compute_payslip(e, m);
    r := r || private.test_eq(c, 'Đúng ngày đầu, nghỉ 2 ngày, 2 lượt/ngày tính 1 → 600k', private.test_line(v, 'bonus_program'), '600000');
    v := private.compute_payslip(e, '2025-12-01');
    r := r || private.test_eq(c, 'Kỳ khác không có dòng thưởng', coalesce(private.test_line(v, 'bonus_program'), 'không có'), 'không có');
  exception when others then r := r || private.test_eq(c, 'Lỗi', sqlerrm, null);
  end;

  return r;
end;
$$;
revoke all on function private.payroll_test_suite_bonus() from public;

do $do$
declare
  v_def text;
  v_old text := 'private.payroll_test_suite_charge()';
begin
  select pg_get_functiondef('public.service_run_payroll_tests()'::regprocedure) into v_def;
  if position(v_old in v_def) = 0 then
    raise exception 'service_run_payroll_tests: không tìm thấy chỗ cần sửa';
  end if;
  execute replace(v_def, v_old, v_old || ' || private.payroll_test_suite_bonus()');
end $do$;

-- Chốt an toàn: có phép kiểm sai → hủy cả migration
do $do$
declare
  v_fail text;
begin
  select string_agg(format('%s / %s: ra %s, mong %s', x ->> 'case', x ->> 'check', x ->> 'actual', x ->> 'expected'), E'\n')
  into v_fail
  from jsonb_array_elements(public.service_run_payroll_tests()) x
  where not (x ->> 'ok')::boolean;
  if v_fail is not null then
    raise exception 'Kiểm thử lương thất bại: %', v_fail;
  end if;
end $do$;
