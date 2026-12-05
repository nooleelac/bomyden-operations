-- =====================================================================
-- TRẠM IN (05/12/2026)
-- =====================================================================
-- Trình duyệt không mở được kết nối thô tới máy in mạng cổng 9100 (Xprinter, Gprinter…).
-- → Máy tính Windows ở quán chạy script "trạm in" (PowerShell): hỏi máy chủ mỗi vài giây, lấy lệnh in
--   (ESC/POS đã dựng sẵn trên điện thoại, mã hóa base64) rồi gửi tới IP:9100 của máy in trong mạng quán.
--   * Trạm in xác thực bằng mã bí mật (chỉ lưu SHA-256), gọi các hàm print_station_* bằng khóa publishable (anon).
--   * QTV / QL chi nhánh tạo trạm, đặt IP / cổng máy in, tạo lại mã.
--   * NV chi nhánh gửi lệnh in tới trạm của chi nhánh mình; xem được trạng thái lệnh mình gửi.
--   * Lệnh chờ quá 5 phút (trạm tắt) → báo lỗi, không in muộn. Lệnh cũ hơn 2 ngày tự xóa.
-- =====================================================================

create table public.print_stations (
  id            uuid primary key default gen_random_uuid(),
  branch_id     uuid not null references public.branches (id),
  name          text not null,
  printer_host  text not null,
  printer_port  integer not null default 9100,
  token_hash    text not null,
  last_seen_at  timestamptz,
  -- Trạm tự kiểm tra kết nối tới máy in và báo lại
  printer_ok    boolean,
  printer_error text,
  printer_checked_at timestamptz,
  agent_info    text,
  created_at    timestamptz not null default now(),
  created_by    uuid references public.employees (id),
  constraint print_stations_name_len check (char_length(btrim(name)) between 1 and 80),
  constraint print_stations_host check (printer_host ~ '^[A-Za-z0-9.\-]{1,100}$'),
  constraint print_stations_port check (printer_port between 1 and 65535)
);
create index print_stations_branch_idx on public.print_stations (branch_id);
create index print_stations_created_idx on public.print_stations (created_by);
create unique index print_stations_token_idx on public.print_stations (token_hash);

create type public.print_job_status as enum ('queued', 'printing', 'done', 'failed');

create table public.print_jobs (
  id          uuid primary key default gen_random_uuid(),
  station_id  uuid not null references public.print_stations (id) on delete cascade,
  label       text not null default 'Phiếu in',
  -- Lệnh ESC/POS (base64)
  payload     text not null,
  status      public.print_job_status not null default 'queued',
  error       text,
  created_by  uuid references public.employees (id),
  created_at  timestamptz not null default now(),
  claimed_at  timestamptz,
  finished_at timestamptz,
  constraint print_jobs_payload_len check (char_length(payload) between 4 and 3000000),
  constraint print_jobs_label_len check (char_length(label) <= 100)
);
create index print_jobs_queue_idx on public.print_jobs (station_id, created_at) where status = 'queued';
create index print_jobs_created_by_idx on public.print_jobs (created_by, created_at desc);

alter table public.print_stations enable row level security;
alter table public.print_jobs enable row level security;
revoke all on public.print_stations, public.print_jobs from anon;
-- Chỉ thay đổi qua hàm; không cho đọc mã băm / nội dung lệnh in
revoke all on public.print_stations, public.print_jobs from authenticated;
grant select (id, branch_id, name, printer_host, printer_port, last_seen_at, printer_ok, printer_error, printer_checked_at, agent_info, created_at)
  on public.print_stations to authenticated;
grant select (id, station_id, label, status, error, created_by, created_at, claimed_at, finished_at)
  on public.print_jobs to authenticated;

create policy "print_stations_select" on public.print_stations for select to authenticated
using ((select private.in_my_branch(branch_id)) or (select private.manages_branch(branch_id)));

create policy "print_jobs_select" on public.print_jobs for select to authenticated
using (
  created_by = (select private.current_employee_id())
  or exists (select 1 from public.print_stations s where s.id = station_id and (select private.manages_branch(s.branch_id)))
);

create or replace function private.print_token_hash(p_token text)
returns text
language sql immutable
set search_path = ''
as $$
  select encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
$$;
revoke all on function private.print_token_hash(text) from public;
grant execute on function private.print_token_hash(text) to anon, authenticated, service_role;

create or replace function private.print_new_token()
returns text
language sql volatile
set search_path = ''
as $$
  select 'bmdps_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
$$;
revoke all on function private.print_new_token() from public;

-- ---------------------------------------------------------------------
-- QUẢN LÝ TRẠM (QTV / QL chi nhánh)
-- ---------------------------------------------------------------------
-- Tạo trạm → trả về mã bí mật (chỉ hiện 1 lần)
create or replace function public.create_print_station(p_branch_id uuid, p_name text, p_host text, p_port integer)
returns table (id uuid, token text)
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_token text := private.print_new_token();
  v_id    uuid;
begin
  if not private.manages_branch(p_branch_id) then
    raise exception 'Bạn không có quyền tạo trạm in cho chi nhánh này.' using errcode = '42501';
  end if;
  insert into public.print_stations (branch_id, name, printer_host, printer_port, token_hash, created_by)
  values (p_branch_id, btrim(p_name), btrim(p_host), p_port, private.print_token_hash(v_token), private.current_employee_id())
  returning print_stations.id into v_id;
  return query select v_id, v_token;
end;
$$;
revoke all on function public.create_print_station(uuid, text, text, integer) from public, anon;
grant execute on function public.create_print_station(uuid, text, text, integer) to authenticated;

create or replace function public.update_print_station(p_id uuid, p_name text, p_host text, p_port integer)
returns void
language plpgsql volatile security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.print_stations s where s.id = p_id and private.manages_branch(s.branch_id)) then
    raise exception 'Bạn không có quyền sửa trạm in này.' using errcode = '42501';
  end if;
  update public.print_stations
  set name = btrim(p_name), printer_host = btrim(p_host), printer_port = p_port,
      printer_ok = null, printer_error = null, printer_checked_at = null
  where id = p_id;
end;
$$;
revoke all on function public.update_print_station(uuid, text, text, integer) from public, anon;
grant execute on function public.update_print_station(uuid, text, text, integer) to authenticated;

-- Tạo mã mới (mã cũ hết hiệu lực — cài lại trạm in trên máy tính)
create or replace function public.rotate_print_station_token(p_id uuid)
returns text
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_token text := private.print_new_token();
begin
  if not exists (select 1 from public.print_stations s where s.id = p_id and private.manages_branch(s.branch_id)) then
    raise exception 'Bạn không có quyền sửa trạm in này.' using errcode = '42501';
  end if;
  update public.print_stations set token_hash = private.print_token_hash(v_token), last_seen_at = null where id = p_id;
  return v_token;
end;
$$;
revoke all on function public.rotate_print_station_token(uuid) from public, anon;
grant execute on function public.rotate_print_station_token(uuid) to authenticated;

create or replace function public.delete_print_station(p_id uuid)
returns void
language plpgsql volatile security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.print_stations s where s.id = p_id and private.manages_branch(s.branch_id)) then
    raise exception 'Bạn không có quyền xóa trạm in này.' using errcode = '42501';
  end if;
  delete from public.print_stations where id = p_id;
end;
$$;
revoke all on function public.delete_print_station(uuid) from public, anon;
grant execute on function public.delete_print_station(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- GỬI LỆNH IN (NV chi nhánh)
-- ---------------------------------------------------------------------
create or replace function public.create_print_job(p_station_id uuid, p_payload text, p_label text default null)
returns uuid
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_branch uuid;
  v_id     uuid;
begin
  select s.branch_id into v_branch from public.print_stations s where s.id = p_station_id;
  if v_branch is null or not (private.in_my_branch(v_branch) or private.manages_branch(v_branch)) then
    raise exception 'Không tìm thấy trạm in của chi nhánh bạn.' using errcode = '42501';
  end if;
  if p_payload is null or p_payload !~ '^[A-Za-z0-9+/=]+$' then
    raise exception 'Dữ liệu in không hợp lệ.' using errcode = 'P0001';
  end if;
  -- Chống gửi dồn: tối đa 20 lệnh đang chờ / trạm
  if (select count(*) from public.print_jobs j where j.station_id = p_station_id and j.status = 'queued') >= 20 then
    raise exception 'Trạm in đang có quá nhiều lệnh chờ — kiểm tra máy tính trạm in có đang bật không.' using errcode = 'P0001';
  end if;
  insert into public.print_jobs (station_id, label, payload, created_by)
  values (p_station_id, coalesce(nullif(left(btrim(p_label), 100), ''), 'Phiếu in'), p_payload, private.current_employee_id())
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.create_print_job(uuid, text, text) from public, anon;
grant execute on function public.create_print_job(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- TRẠM IN GỌI (khóa publishable + mã trạm)
-- ---------------------------------------------------------------------
-- Hỏi việc: cập nhật "còn sống" (+ kết quả kiểm tra máy in nếu có), trả về cấu hình máy in và tối đa 1 lệnh in.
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

  update public.print_stations s
  set last_seen_at = now(),
      agent_info = coalesce(left(p_agent, 200), s.agent_info),
      printer_ok = coalesce(p_printer_ok, s.printer_ok),
      printer_error = case when p_printer_ok is null then s.printer_error when p_printer_ok then null else left(p_printer_error, 300) end,
      printer_checked_at = case when p_printer_ok is null then s.printer_checked_at else now() end
  where s.id = v_station.id;

  -- Lệnh chờ quá lâu (trạm tắt lúc gửi) → báo lỗi, không in muộn
  update public.print_jobs j
  set status = 'failed', error = 'Trạm in không hoạt động lúc gửi lệnh (quá 5 phút).', finished_at = now()
  where j.station_id = v_station.id and j.status = 'queued' and j.created_at < now() - interval '5 minutes';
  -- Đang in mà mất liên lạc quá 2 phút → báo lỗi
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
      -- Đã in thì bỏ nội dung cho nhẹ CSDL
      payload = case when p_ok then 'AA==' else payload end
  where id = p_job_id and station_id = v_station and status = 'printing';
  update public.print_stations
  set printer_ok = p_ok, printer_error = case when p_ok then null else left(p_error, 300) end, printer_checked_at = now()
  where id = v_station;
end;
$$;
revoke all on function public.print_station_report(text, uuid, boolean, text) from public;
grant execute on function public.print_station_report(text, uuid, boolean, text) to anon, authenticated;

-- Dọn lệnh in cũ hơn 2 ngày (03:40 giờ VN)
create or replace function private.cleanup_print_jobs()
returns integer
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  delete from public.print_jobs where created_at < now() - interval '2 days';
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function private.cleanup_print_jobs() from public;
select cron.schedule('bomyden-print-jobs-cleanup', '40 20 * * *', 'select private.cleanup_print_jobs()');

alter publication supabase_realtime add table public.print_stations, public.print_jobs;
