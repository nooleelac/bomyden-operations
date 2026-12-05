-- Trạm in hỏi việc mỗi ~2 giây → chỉ ghi "còn sống" khi đã quá 15 giây hoặc có kết quả kiểm tra máy in
-- (đỡ ghi CSDL liên tục và đỡ làm trang Cài đặt máy in tải lại liên tục qua realtime).
-- Lệnh in không cần realtime (trang hỏi trạng thái lệnh trực tiếp) → bỏ khỏi publication.
create or replace function public.print_station_poll(
  p_token text, p_printer_ok boolean default null, p_printer_error text default null, p_agent text default null
)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_station public.print_stations%rowtype;
  v_job     public.print_jobs%rowtype;
begin
  select * into v_station from public.print_stations s where s.token_hash = private.print_token_hash(p_token);
  if not found then
    raise exception 'Mã trạm in không đúng hoặc đã bị đổi.' using errcode = '42501';
  end if;

  if p_printer_ok is not null
     or v_station.last_seen_at is null
     or v_station.last_seen_at < now() - interval '15 seconds'
     or (p_agent is not null and p_agent is distinct from v_station.agent_info) then
    update public.print_stations s
    set last_seen_at = now(),
        agent_info = coalesce(left(p_agent, 200), s.agent_info),
        printer_ok = coalesce(p_printer_ok, s.printer_ok),
        printer_error = case when p_printer_ok is null then s.printer_error when p_printer_ok then null else left(p_printer_error, 300) end,
        printer_checked_at = case when p_printer_ok is null then s.printer_checked_at else now() end
    where s.id = v_station.id
      -- Kết quả kiểm tra không đổi thì chỉ ghi nhịp "còn sống" theo chu kỳ 15 giây
      and (
        s.last_seen_at is null or s.last_seen_at < now() - interval '15 seconds'
        or p_printer_ok is distinct from s.printer_ok and p_printer_ok is not null
        or (p_printer_ok = false and p_printer_error is distinct from s.printer_error)
        or (p_agent is not null and p_agent is distinct from s.agent_info)
      );
  end if;

  update public.print_jobs j
  set status = 'failed', error = 'Trạm in không hoạt động lúc gửi lệnh (quá 5 phút).', finished_at = now()
  where j.station_id = v_station.id and j.status = 'queued' and j.created_at < now() - interval '5 minutes';
  update public.print_jobs j
  set status = 'failed', error = 'Trạm in không báo kết quả.', finished_at = now()
  where j.station_id = v_station.id and j.status = 'printing' and j.claimed_at < now() - interval '2 minutes';

  select * into v_job from public.print_jobs j
  where j.station_id = v_station.id and j.status = 'queued'
  order by j.created_at
  limit 1
  for update skip locked;

  if found then
    update public.print_jobs set status = 'printing', claimed_at = now() where id = v_job.id;
  end if;

  return jsonb_build_object(
    'station', v_station.name,
    'host', v_station.printer_host,
    'port', v_station.printer_port,
    'job', case when v_job.id is null then null else jsonb_build_object('id', v_job.id, 'label', v_job.label, 'payload', v_job.payload) end
  );
end;
$$;
revoke all on function public.print_station_poll(text, boolean, text, text) from public;
grant execute on function public.print_station_poll(text, boolean, text, text) to anon, authenticated;

-- Báo kết quả: chỉ ghi trạng thái máy in khi thay đổi
create or replace function public.print_station_report(p_token text, p_job_id uuid, p_ok boolean, p_error text default null)
returns void
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_station uuid;
begin
  select s.id into v_station from public.print_stations s where s.token_hash = private.print_token_hash(p_token);
  if v_station is null then
    raise exception 'Mã trạm in không đúng hoặc đã bị đổi.' using errcode = '42501';
  end if;
  update public.print_jobs
  set status = case when p_ok then 'done'::public.print_job_status else 'failed'::public.print_job_status end,
      error = case when p_ok then null else coalesce(left(p_error, 300), 'Lỗi không rõ.') end,
      finished_at = now(),
      payload = case when p_ok then 'AA==' else payload end
  where id = p_job_id and station_id = v_station and status = 'printing';
  update public.print_stations
  set printer_ok = p_ok, printer_error = case when p_ok then null else left(p_error, 300) end, printer_checked_at = now(), last_seen_at = now()
  where id = v_station
    and (printer_ok is distinct from p_ok or (not p_ok and printer_error is distinct from left(p_error, 300)) or printer_checked_at < now() - interval '15 seconds');
end;
$$;
revoke all on function public.print_station_report(text, uuid, boolean, text) from public;
grant execute on function public.print_station_report(text, uuid, boolean, text) to anon, authenticated;

alter publication supabase_realtime drop table public.print_jobs;
