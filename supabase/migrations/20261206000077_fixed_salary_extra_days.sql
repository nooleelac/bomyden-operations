-- Lương cố định: làm vượt ngày công chuẩn thì được trả thêm theo ngày công.
--   Trước: least(lương, lương × công / công chuẩn)  → làm 27/26 công vẫn chỉ nhận đúng mức lương.
--   Nay:   lương × công / công chuẩn                 → 27/26 công × 8tr = 8.307.692đ.
-- Tăng ca chỉ trả phần vượt 9 giờ/ngày nên không trùng với ngày công dư.
-- Chỉ ảnh hưởng phiếu chưa chốt; phiếu đã chốt giữ nguyên (bù bằng khoản Truy lĩnh).

do $$
declare
  v_old  text := 'least(v_prof.fixed_salary, round(v_prof.fixed_salary::numeric * (v_days + v_paid) / v_prof.standard_days))';
  v_new  text := 'round(v_prof.fixed_salary::numeric * (v_days + v_paid) / v_prof.standard_days)';
  v_def  text;
begin
  select pg_get_functiondef('private.compute_payslip_base(uuid, date, date)'::regprocedure) into v_def;
  if position(v_old in v_def) = 0 then
    raise exception 'compute_payslip_base: không tìm thấy công thức lương cố định cần sửa';
  end if;
  execute replace(v_def, v_old, v_new);

  -- Ca kiểm thử 05: 5/4 công × 5,2tr = 6,5tr (không còn trần)
  select pg_get_functiondef('private.payroll_test_suite()'::regprocedure) into v_def;
  if position('''05 Cố định không vượt mức lương''' in v_def) = 0 then
    raise exception 'payroll_test_suite: không tìm thấy ca kiểm thử 05';
  end if;
  v_def := replace(v_def, '''05 Cố định không vượt mức lương''', '''05 Cố định làm vượt công chuẩn được trả thêm''');
  v_def := replace(v_def, '''Lương (trần = 5,2tr)'', private.test_line(v, ''base''), ''5200000''',
                          '''Lương (5/4 × 5,2tr)'', private.test_line(v, ''base''), ''6500000''');
  execute v_def;
end;
$$;
