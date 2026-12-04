-- =====================================================================
-- Checklist: việc bỏ trống tính cho NGƯỜI CHÍNH khi họ có đi làm
-- ---------------------------------------------------------------------
-- Lỗi: private.task_assignee chỉ coi người chính "có đi làm" khi họ có chấm công.
-- Người chính đi làm nhưng không chấm công (tài khoản không bắt chấm công, hoặc quên chấm công)
-- quên việc → việc bị tính KPI + phạt "không làm" cho người làm thay, dù người thay đã làm xong việc của mình.
--
-- Luật mới (chỉ cho việc TÍNH ĐIỂM / PHẠT việc bỏ trống):
--   người chính "có đi làm" = có chấm công HOẶC có ca đã công bố hôm đó HOẶC đã tự đánh dấu ≥ 1 việc trong ngày.
--   Việc bỏ trống chỉ tính cho người thay khi người chính nghỉ phép, hoặc không có cả 3 dấu hiệu trên.
-- Quyền làm thay trong ngày giữ nguyên (private.task_assignee): người thay vẫn làm được khi người chính chưa chấm công,
-- làm xong thì vẫn được tính cho người thay (theo completed_by).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Có đi làm trong ngày
-- ---------------------------------------------------------------------
create or replace function private.worked_on(p_employee_id uuid, p_date date)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select private.checked_in_on(p_employee_id, p_date)
      or exists (
        select 1 from public.shifts s
        where s.employee_id = p_employee_id and s.work_date = p_date and s.status = 'published'
      )
      or exists (
        select 1 from public.task_instances t
        where t.task_date = p_date and t.completed_by = p_employee_id
      )
$$;

revoke all on function private.worked_on(uuid, date) from public;
grant execute on function private.worked_on(uuid, date) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 2. Người bị tính khi việc giao đích danh bỏ trống
-- ---------------------------------------------------------------------
create or replace function private.task_charged_to(p_primary uuid, p_backup uuid, p_date date)
returns uuid
language sql stable security definer
set search_path = ''
as $$
  select case
    when p_primary is null then null
    when private.on_leave(p_primary, p_date) then
      case when p_backup is not null and not private.on_leave(p_backup, p_date) then p_backup end
    when p_backup is not null and not private.worked_on(p_primary, p_date) and not private.on_leave(p_backup, p_date)
      then p_backup
    else p_primary
  end
$$;

revoke all on function private.task_charged_to(uuid, uuid, date) from public;
grant execute on function private.task_charged_to(uuid, uuid, date) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 3. KPI checklist theo ngày
-- ---------------------------------------------------------------------
create or replace function private.kpi_checklist_days(p_employee_id uuid, p_from date, p_to date)
returns table(d date, total integer, ok integer)
language sql stable security definer
set search_path = ''
as $$
  select t.task_date,
         count(*)::integer,
         (count(*) filter (where t.status = 'done' and t.completed_at <= t.due_at))::integer
  from public.task_instances t
  where t.task_date between p_from and p_to
    and t.status <> 'cancelled'
    and (
      t.completed_by = p_employee_id
      or (t.status = 'pending' and (
            p_employee_id = private.task_charged_to(t.primary_employee_id, t.backup_employee_id, t.task_date)
            or (t.by_shift and private.on_task_shift(t.branch_id, t.start_at, t.due_at, p_employee_id))))
    )
  group by t.task_date
$$;

-- ---------------------------------------------------------------------
-- 4. Phạt "không làm" trong phiếu lương
-- ---------------------------------------------------------------------
do $$
declare
  v_def text;
  v_old text := E'and (p_employee_id = private.task_assignee(t.primary_employee_id, t.backup_employee_id, t.task_date)\n';
  v_new text := E'and (p_employee_id = private.task_charged_to(t.primary_employee_id, t.backup_employee_id, t.task_date)\n';
begin
  select pg_get_functiondef('private.compute_payslip_base'::regproc) into v_def;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'compute_payslip_base: không tìm thấy đúng 1 chỗ cần sửa (phạt checklist không làm).';
  end if;
  execute replace(v_def, v_old, v_new);
end $$;

-- ---------------------------------------------------------------------
-- 5. KIỂM THỬ: người chính đi làm nhưng không chấm công
-- ---------------------------------------------------------------------
create or replace function private.payroll_test_suite_charge()
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  r  jsonb := '[]';
  b  uuid;
  a  uuid;  -- người chính không bắt chấm công
  bk uuid;  -- người thay
  v  jsonb;
  c  text := '23 Checklist: việc quên tính cho người chính';
  wk constant date := '2026-01-05';
begin
  insert into public.branches (name) values ('Chi nhánh kiểm thử làm thay') returning id into b;
  begin
    a  := private.test_employee(b, '{"checklist_missed_penalty":50000,"checklist_late_penalty":10000}', false);
    bk := private.test_employee(b, '{"checklist_missed_penalty":50000,"checklist_late_penalty":10000}');
    perform private.test_att(bk, b, '2026-01-05 08:00', '2026-01-05 12:00');
    perform private.test_att(bk, b, '2026-01-06 08:00', '2026-01-06 12:00');
    perform private.test_att(bk, b, '2026-01-07 08:00', '2026-01-07 12:00');
    perform private.test_att(bk, b, '2026-01-08 08:00', '2026-01-08 12:00');
    -- 05: A có ca, không chấm công, quên 1 việc → A chịu
    perform private.test_shift(a, b, '2026-01-05', '08:00', '12:00');
    perform private.test_task(b, '2026-01-05', '08:00', '10:00', a, bk, false, 'pending');
    -- 06: A không ca, không chấm công nhưng tự đánh dấu 1 việc, quên 1 việc → A chịu
    perform private.test_task(b, '2026-01-06', '08:00', '10:00', a, bk, false, 'done', a, '2026-01-06 09:00');
    perform private.test_task(b, '2026-01-06', '08:00', '10:00', a, bk, false, 'pending');
    -- 07: A không ca, không chấm công, không làm gì → người thay chịu (giữ luật cũ)
    perform private.test_task(b, '2026-01-07', '08:00', '10:00', a, bk, false, 'pending');
    -- 08: người thay làm thay đúng hạn → được tính cho người thay
    perform private.test_task(b, '2026-01-08', '08:00', '10:00', a, bk, false, 'done', bk, '2026-01-08 09:00');

    r := r || private.test_eq(c, 'Có ca, không chấm công → người chính chịu',
                private.task_charged_to(a, bk, '2026-01-05')::text, a::text)
           || private.test_eq(c, 'Tự đánh dấu việc → người chính chịu',
                private.task_charged_to(a, bk, '2026-01-06')::text, a::text)
           || private.test_eq(c, 'Không đi làm → người thay chịu',
                private.task_charged_to(a, bk, '2026-01-07')::text, bk::text)
           || private.test_eq(c, 'Quyền làm thay giữ nguyên khi người chính chưa chấm công',
                private.task_assignee(a, bk, '2026-01-05')::text, bk::text);

    v := private.compute_payslip(a, wk);
    r := r || private.test_eq(c, 'Người chính: phạt không làm 05 + 06', private.test_line(v, 'penalty_task_missed'), '-100000');
    v := private.compute_payslip(bk, wk);
    r := r || private.test_eq(c, 'Người thay: chỉ phạt không làm 07', private.test_line(v, 'penalty_task_missed'), '-50000');

    r := r || private.test_eq(c, 'KPI người thay: 05–06 không có việc',
                (select coalesce(sum(k.total), 0)::text from private.kpi_checklist_days(bk, '2026-01-05', '2026-01-06') k), '0')
           || private.test_eq(c, 'KPI người thay: 08 làm thay đúng hạn được tính',
                (select k.ok || '/' || k.total from private.kpi_checklist_days(bk, '2026-01-08', '2026-01-08') k), '1/1')
           || private.test_eq(c, 'KPI người chính: 05 có 1 việc bỏ trống',
                (select k.ok || '/' || k.total from private.kpi_checklist_days(a, '2026-01-05', '2026-01-05') k), '0/1');
  exception when others then r := r || private.test_eq(c, 'Lỗi', sqlerrm, null);
  end;
  return r;
end;
$$;

revoke all on function private.payroll_test_suite_charge() from public;

do $$
declare
  v_def text;
  v_old text := 'private.payroll_test_suite_rounding();';
begin
  select pg_get_functiondef('public.service_run_payroll_tests()'::regprocedure) into v_def;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'service_run_payroll_tests: không tìm thấy đúng 1 chỗ cần sửa';
  end if;
  execute replace(v_def, v_old, 'private.payroll_test_suite_rounding() || private.payroll_test_suite_charge();');
end $$;
