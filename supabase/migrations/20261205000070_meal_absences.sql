-- Cơm nhân viên: tự bỏ suất của NV nghỉ phép (đơn nghỉ đã duyệt) hoặc không có ca ngày đó.
-- "Không có ca" chỉ tính khi chi nhánh ĐÃ có lịch (ít nhất 1 ca đã công bố) cho ngày đó,
-- để những ngày chưa xếp lịch không bị trừ hết suất.

create or replace function public.meal_absences(p_branch_id uuid, p_from date, p_to date)
returns table (menu_date date, employee_id uuid, reason text)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_me  uuid := private.current_employee_id();
  v_all boolean;
begin
  if v_me is null or p_from is null or p_to is null or p_to < p_from or p_to - p_from > 62 then
    return;
  end if;
  -- Người xem công thức (QTV / QL / Bếp chính) của chi nhánh thấy cả chi nhánh; NV khác chỉ thấy của mình.
  v_all := private.is_admin() or (private.can_view_meal_recipes() and private.in_my_branch(p_branch_id));
  if not v_all and not private.in_my_branch(p_branch_id) then
    return;
  end if;

  return query
  with days as (
    select d::date as day from generate_series(p_from, p_to, interval '1 day') d
  ),
  staff as (
    select eb.employee_id as emp
    from public.employee_branches eb
    join public.employees e on e.id = eb.employee_id
    where eb.branch_id = p_branch_id and e.is_active and e.role <> 'admin'
      and (v_all or eb.employee_id = v_me)
  ),
  scheduled as (
    select distinct s.work_date as day
    from public.shifts s
    where s.branch_id = p_branch_id and s.status = 'published' and s.work_date between p_from and p_to
  )
  select d.day, st.emp,
         case when exists (
                select 1 from public.schedule_requests q
                where q.employee_id = st.emp and q.kind = 'leave' and q.status = 'approved'
                  and d.day between q.start_date and q.end_date
              ) then 'leave' else 'no_shift' end
  from days d
  cross join staff st
  where exists (
          select 1 from public.schedule_requests q
          where q.employee_id = st.emp and q.kind = 'leave' and q.status = 'approved'
            and d.day between q.start_date and q.end_date
        )
     or (d.day in (select sc.day from scheduled sc)
         and not exists (
           select 1 from public.shifts s
           where s.employee_id = st.emp and s.branch_id = p_branch_id
             and s.work_date = d.day and s.status = 'published'
         ));
end;
$$;

revoke all on function public.meal_absences(uuid, date, date) from public, anon;
grant execute on function public.meal_absences(uuid, date, date) to authenticated;

-- Đơn nghỉ / ca thay đổi → trang Cơm NV cập nhật realtime
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'shifts') then
    alter publication supabase_realtime add table public.shifts;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'schedule_requests') then
    alter publication supabase_realtime add table public.schedule_requests;
  end if;
end $$;
