import type { Metadata } from "next";
import Link from "next/link";
import { requireEmployee } from "@/lib/auth/session";
import { canViewMealRecipes, isAdmin, isManagerOrAdmin } from "@/lib/auth/roles";
import { getMyBranches } from "@/lib/branches";
import { createClient } from "@/lib/supabase/server";
import { isValidMonth, monthDates, monthLabel, shiftMonth } from "@/lib/meals";
import { countDishEaters, loadDishSkips, loadMealAbsences } from "@/lib/meals-data";
import { vnDateString } from "@/lib/time";
import BranchChips from "../inventory/BranchChips";
import MealMonth, { type MonthDay } from "./MealMonth";
import DeadlineSetting from "./DeadlineSetting";

export const metadata: Metadata = { title: "Cơm nhân viên" };
export const instant = false;

function vnTimeNow(): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
}

export default async function MealsPage({ searchParams }: PageProps<"/meals">) {
  const me = await requireEmployee();
  const params = await searchParams;
  const branches = await getMyBranches(me);
  if (branches.length === 0) return <p className="alert-info">Bạn chưa được gán chi nhánh nào.</p>;

  const branchId = typeof params.branch === "string" && branches.some((b) => b.id === params.branch) ? params.branch : branches[0].id;
  const today = vnDateString();
  const month = isValidMonth(params.month) ? params.month : today.slice(0, 7);
  const dates = monthDates(month);
  const manager = isManagerOrAdmin(me.role);
  const recipes = canViewMealRecipes(me.role);

  const supabase = await createClient();
  const [{ data: days, error }, { data: regs }, { data: settings }, { data: membership }, { data: staff }, absences, skips] = await Promise.all([
    supabase
      .from("meal_days")
      .select("id, menu_date, extra_servings, note, meal_day_dishes(sort_order, dish:meal_dishes(id, name))")
      .eq("branch_id", branchId)
      .gte("menu_date", dates[0])
      .lte("menu_date", dates[dates.length - 1]),
    // RLS: NV chỉ thấy của mình; QTV / QL / Bếp chính thấy cả chi nhánh
    supabase
      .from("meal_registrations")
      .select("menu_date, employee_id, eating")
      .eq("branch_id", branchId)
      .gte("menu_date", dates[0])
      .lte("menu_date", dates[dates.length - 1]),
    supabase.from("meal_settings").select("register_deadline").maybeSingle(),
    supabase.from("employee_branches").select("branch_id").eq("employee_id", me.id).eq("branch_id", branchId).maybeSingle(),
    recipes
      ? supabase
          .from("employee_branches")
          .select("employee:employees!employee_branches_employee_id_fkey!inner(id, is_active, role)")
          .eq("branch_id", branchId)
          .eq("employee.is_active", true)
      : Promise.resolve({ data: null }),
    loadMealAbsences(branchId, dates[0], dates[dates.length - 1]),
    // RLS: NV chỉ thấy món mình bỏ; QTV / QL / Bếp chính thấy cả chi nhánh
    loadDishSkips(branchId, dates[0], dates[dates.length - 1]),
  ]);
  if (error) throw new Error("Không tải được thực đơn.");

  const deadline = (settings?.register_deadline ?? "09:00").slice(0, 5);
  const staffCount = (staff ?? []).filter((s) => s.employee.role !== "admin").length;
  const byDate = new Map((days ?? []).map((d) => [d.menu_date, d]));

  const monthDays: MonthDay[] = dates.map((date) => {
    const day = byDate.get(date);
    const dishes = (day?.meal_day_dishes ?? [])
      .slice()
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((x) => x.dish)
      .filter((d): d is { id: string; name: string } => Boolean(d));
    const absent = absences.get(date);
    // Người nghỉ / không có ca không tính vào Ăn hay Không ăn
    const dayRegs = (regs ?? []).filter((r) => r.menu_date === date && !absent?.has(r.employee_id));
    const mine = (regs ?? []).find((r) => r.menu_date === date && r.employee_id === me.id);
    const eaters = recipes ? countDishEaters(regs ?? [], date, absences, skips, dishes.map((x) => x.id)) : null;
    return {
      date,
      dishes: dishes.map((x) => ({ ...x, eaters: eaters?.get(x.id) ?? null })),
      mySkipped: [...(skips.get(date)?.get(me.id) ?? [])],
      note: day?.note ?? null,
      mine: mine ? mine.eating : null,
      myAbsence: absent?.get(me.id) ?? null,
      eating: dayRegs.filter((r) => r.eating).length,
      notEating: dayRegs.filter((r) => !r.eating).length,
      absent: absent?.size ?? 0,
      extra: day?.extra_servings ?? 0,
    };
  });

  const q = (patch: Record<string, string>) => `?${new URLSearchParams({ branch: branchId, month, ...patch })}`;

  return (
    <div className="w-full">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">Cơm nhân viên</h1>
        {recipes && (
          <div className="flex flex-wrap gap-2">
            <Link href={`/meals/dishes`} className="btn-secondary">📖 Món & công thức</Link>
            <Link href={`/meals/market?branch=${branchId}&from=${today}&to=${today}`} className="btn-secondary">🛒 Đi chợ hôm nay</Link>
            <Link href={`/print/meals?branch=${branchId}&from=${today}&to=${today}`} className="btn-primary">🖨️ In phiếu hôm nay</Link>
          </div>
        )}
      </div>

      <p className="alert-info mb-4">
        Chọn <strong>Ăn</strong> hoặc <strong>Không ăn</strong> cho từng ngày. Đã chọn Ăn thì mặc định ăn tất cả món — <strong>bấm vào món</strong> nào
        không ăn để bỏ món đó (giúp bếp mua đúng khẩu phần). Hạn đăng ký / hủy: <strong>trước {deadline}</strong> cùng ngày
        — sau giờ này nhờ Quản lý sửa giúp. Ngày bạn <strong>nghỉ phép</strong> hoặc <strong>không có ca</strong> sẽ tự động không tính suất.
      </p>

      <BranchChips branches={branches} branchId={branchId} href={(id) => `?branch=${id}&month=${month}`} />

      <div className="mb-3 flex items-center justify-between gap-2">
        <Link href={q({ month: shiftMonth(month, -1) })} className="btn-secondary px-3 py-1.5 text-sm">← Tháng trước</Link>
        <h2 className="text-lg font-semibold">{monthLabel(month)}</h2>
        <Link href={q({ month: shiftMonth(month, 1) })} className="btn-secondary px-3 py-1.5 text-sm">Tháng sau →</Link>
      </div>

      <MealMonth
        key={`${branchId}-${month}`}
        branchId={branchId}
        days={monthDays}
        today={today}
        nowTime={vnTimeNow()}
        deadline={deadline}
        canRegister={Boolean(membership)}
        manager={manager}
        showCounts={recipes}
        staffCount={staffCount}
      />

      {isAdmin(me.role) && <DeadlineSetting deadline={deadline} />}
    </div>
  );
}
