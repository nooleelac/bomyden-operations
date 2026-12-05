-- =====================================================================
-- CƠM NHÂN VIÊN: THÔNG BÁO ĐẨY (05/12/2026) — BACKLOG #14
-- =====================================================================
--   * 1 tiếng trước hạn đăng ký (mặc định 8:00): nhắc NV CHƯA đăng ký cơm hôm nay
--     (bỏ qua người nghỉ phép / không có ca, ngày không có thực đơn).
--   * Đúng giờ chốt (mặc định 9:00): báo Quản lý + Bếp chính của chi nhánh số suất hôm nay, kèm số suất từng món.
--   * Giờ gửi bám theo meal_settings.register_deadline (QTV đổi hạn thì giờ nhắc đổi theo).
--   * Cron chạy mỗi 15 phút, mỗi loại chỉ gửi 1 lần / ngày / người (chống trùng bằng ref_id = meal_days.id).
-- =====================================================================

-- NV vắng ngày đó (nghỉ phép đã duyệt, hoặc không có ca khi chi nhánh đã có lịch) — cùng luật với public.meal_absences,
-- nhưng không phụ thuộc người đang đăng nhập (dùng cho cron).
create or replace function private.meal_absent_staff(p_branch_id uuid, p_date date)
returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select eb.employee_id
  from public.employee_branches eb
  join public.employees e on e.id = eb.employee_id
  where eb.branch_id = p_branch_id and e.is_active and e.role <> 'admin'
    and (
      exists (
        select 1 from public.schedule_requests q
        where q.employee_id = eb.employee_id and q.kind = 'leave' and q.status = 'approved'
          and p_date between q.start_date and q.end_date
      )
      or (
        exists (select 1 from public.shifts s where s.branch_id = p_branch_id and s.status = 'published' and s.work_date = p_date)
        and not exists (
          select 1 from public.shifts s
          where s.employee_id = eb.employee_id and s.branch_id = p_branch_id and s.work_date = p_date and s.status = 'published'
        )
      )
    )
$$;
revoke all on function private.meal_absent_staff(uuid, date) from public;

create or replace function private.notify_meals()
returns integer
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_now      timestamp := private.vn_now();
  v_today    date := v_now::date;
  v_deadline time;
  v_remind   boolean;
  v_summary  boolean;
  v_day      record;
  v_count    integer := 0;
  v_n        integer;
  v_eating   integer;
  v_dishes   text;
begin
  select coalesce(s.register_deadline, '09:00') into v_deadline from public.meal_settings s where s.id;
  v_deadline := coalesce(v_deadline, '09:00');
  -- Nhắc NV: trong 1 tiếng trước hạn. Báo bếp: trong 30 phút sau hạn.
  v_remind  := v_now::time >= v_deadline - interval '60 minutes' and v_now::time < v_deadline and v_deadline >= '01:00';
  v_summary := v_now::time >= v_deadline and v_now::time < v_deadline + interval '30 minutes';
  if not v_remind and not v_summary then
    return 0;
  end if;

  for v_day in
    select d.id, d.branch_id, d.extra_servings, b.name as branch_name,
           (select string_agg(m.name, ' · ' order by x.sort_order)
              from public.meal_day_dishes x join public.meal_dishes m on m.id = x.dish_id
             where x.meal_day_id = d.id) as menu
    from public.meal_days d
    join public.branches b on b.id = d.branch_id and b.is_active
    where d.menu_date = v_today
      and exists (select 1 from public.meal_day_dishes x where x.meal_day_id = d.id)
  loop
    if v_remind then
      insert into public.notifications (employee_id, kind, ref_id, title, body, url)
      select e.id, 'meal_reminder', v_day.id,
             '🍱 Bạn chưa đăng ký cơm hôm nay',
             left('Hôm nay: ' || v_day.menu || '. Chọn Ăn / Không ăn trước ' || to_char(v_deadline, 'HH24:MI') || ' nhé.', 400),
             '/meals?branch=' || v_day.branch_id
      from public.employee_branches eb
      join public.employees e on e.id = eb.employee_id
      where eb.branch_id = v_day.branch_id and e.is_active and e.role <> 'admin'
        and not exists (
          select 1 from public.meal_registrations r
          where r.branch_id = v_day.branch_id and r.menu_date = v_today and r.employee_id = e.id
        )
        and e.id not in (select private.meal_absent_staff(v_day.branch_id, v_today))
        and not exists (
          select 1 from public.notifications n
          where n.employee_id = e.id and n.kind = 'meal_reminder' and n.ref_id = v_day.id
        );
      get diagnostics v_n = row_count;
      v_count := v_count + v_n;
    end if;

    if v_summary then
      -- Người ăn: đã chọn Ăn và không vắng
      with eaters as (
        select r.employee_id
        from public.meal_registrations r
        where r.branch_id = v_day.branch_id and r.menu_date = v_today and r.eating
          and r.employee_id not in (select private.meal_absent_staff(v_day.branch_id, v_today))
      ), per_dish as (
        select m.name, x.sort_order,
               (select count(*) from eaters t
                 where not exists (
                   select 1 from public.meal_dish_skips s
                   where s.branch_id = v_day.branch_id and s.menu_date = v_today and s.employee_id = t.employee_id and s.dish_id = x.dish_id
                 )) + v_day.extra_servings as servings
        from public.meal_day_dishes x join public.meal_dishes m on m.id = x.dish_id
        where x.meal_day_id = v_day.id
      )
      select (select count(*) from eaters),
             string_agg(p.name || ' ' || p.servings, ' · ' order by p.sort_order)
      into v_eating, v_dishes
      from per_dish p;

      insert into public.notifications (employee_id, kind, ref_id, title, body, url)
      select e.id, 'meal_summary', v_day.id,
             left('🍚 Chốt cơm hôm nay — ' || v_day.branch_name || ': ' || (v_eating + v_day.extra_servings) || ' suất', 200),
             left(v_eating || ' NV ăn' || case when v_day.extra_servings > 0 then ' + ' || v_day.extra_servings || ' suất thêm' else '' end
                  || '. Theo món: ' || coalesce(v_dishes, '') || '.', 400),
             '/meals/day/' || v_today || '?branch=' || v_day.branch_id
      from public.employee_branches eb
      join public.employees e on e.id = eb.employee_id
      where eb.branch_id = v_day.branch_id and e.is_active and e.role in ('manager', 'head_chef')
        and not exists (
          select 1 from public.notifications n
          where n.employee_id = e.id and n.kind = 'meal_summary' and n.ref_id = v_day.id
        );
      get diagnostics v_n = row_count;
      v_count := v_count + v_n;
    end if;
  end loop;

  if v_count > 0 then
    perform private.push_now();
  end if;
  return v_count;
end;
$$;
revoke all on function private.notify_meals() from public;

select cron.schedule('bomyden-meal-reminders', '*/15 * * * *', 'select private.notify_meals()');
