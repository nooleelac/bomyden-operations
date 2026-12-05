import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireEmployee } from "@/lib/auth/session";
import { canViewMealRecipes, isManagerOrAdmin, ROLE_LABELS } from "@/lib/auth/roles";
import { getMyBranches } from "@/lib/branches";
import { createClient } from "@/lib/supabase/server";
import { dayLabel, mondayOf, monthDates } from "@/lib/meals";
import { countDishEaters, loadDishSkips, loadMealAbsences } from "@/lib/meals-data";
import { isValidDateString } from "@/lib/time";
import DayMenuEditor from "./DayMenuEditor";
import DayRegistrations from "./DayRegistrations";

export const metadata: Metadata = { title: "Cơm nhân viên — ngày" };
export const instant = false;

export default async function MealDayPage({ params, searchParams }: PageProps<"/meals/day/[date]">) {
  const me = await requireEmployee();
  if (!canViewMealRecipes(me.role)) redirect("/meals");
  const { date } = await params;
  const query = await searchParams;
  if (!isValidDateString(date)) redirect("/meals");

  const branches = await getMyBranches(me);
  const branchId = typeof query.branch === "string" && branches.some((b) => b.id === query.branch) ? query.branch : branches[0]?.id;
  if (!branchId) return <p className="alert-info">Bạn chưa được gán chi nhánh nào.</p>;
  const branch = branches.find((b) => b.id === branchId)!;
  const manager = isManagerOrAdmin(me.role);

  const supabase = await createClient();
  const [{ data: day, error }, { data: dishes }, { data: regs }, { data: staff }, absences, skips] = await Promise.all([
    supabase
      .from("meal_days")
      .select("id, extra_servings, note, meal_day_dishes(sort_order, dish:meal_dishes(id, name, category))")
      .eq("branch_id", branchId)
      .eq("menu_date", date)
      .maybeSingle(),
    supabase.from("meal_dishes").select("id, name, category, is_active").order("name"),
    supabase.from("meal_registrations").select("employee_id, eating").eq("branch_id", branchId).eq("menu_date", date),
    supabase
      .from("employee_branches")
      .select("employee:employees!employee_branches_employee_id_fkey!inner(id, full_name, role, is_active)")
      .eq("branch_id", branchId)
      .eq("employee.is_active", true),
    loadMealAbsences(branchId, date, date),
    loadDishSkips(branchId, date, date),
  ]);
  if (error) throw new Error("Không tải được thực đơn ngày.");

  const menu = (day?.meal_day_dishes ?? [])
    .slice()
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((x) => x.dish)
    .filter((d): d is { id: string; name: string; category: string | null } => Boolean(d));

  const people = (staff ?? [])
    .map((s) => s.employee)
    .filter((e) => e.role !== "admin")
    .sort((a, b) => a.full_name.localeCompare(b.full_name, "vi"))
    .map((e) => {
      const reg = (regs ?? []).find((r) => r.employee_id === e.id);
      return {
        id: e.id,
        name: e.full_name,
        role: ROLE_LABELS[e.role],
        eating: reg ? reg.eating : null,
        absence: absences.get(date)?.get(e.id) ?? null,
        skipped: [...(skips.get(date)?.get(e.id) ?? [])].filter((id) => menu.some((m) => m.id === id)),
      };
    });
  const working = people.filter((p) => !p.absence);
  const absent = people.length - working.length;
  const eating = working.filter((p) => p.eating === true).length;
  const extra = day?.extra_servings ?? 0;
  const eaters = countDishEaters(
    (regs ?? []).map((r) => ({ ...r, menu_date: date })),
    date,
    absences,
    skips,
    menu.map((m) => m.id)
  );
  const dishServings = (id: string) => (eaters.get(id) ?? 0) + extra;
  const month = date.slice(0, 7);
  const monthEnd = monthDates(month).at(-1)!;

  return (
    <div className="w-full">
      <Link href={`/meals?branch=${branchId}&month=${month}`} className="text-sm text-neutral-500 hover:text-neutral-900">← Thực đơn tháng</Link>
      <div className="mb-4 mt-2 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Cơm {dayLabel(date)}</h1>
          <p className="text-sm text-neutral-500">{branch.name}</p>
        </div>
        {menu.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <Link href={`/meals/market?branch=${branchId}&from=${date}&to=${date}`} className="btn-secondary">🛒 Đi chợ</Link>
            <Link href={`/print/meals?branch=${branchId}&from=${date}&to=${date}`} className="btn-primary">🖨️ In phiếu 80mm</Link>
          </div>
        )}
      </div>

      <section className="card mb-4 p-4">
        <p className="text-3xl font-bold">{eating + extra} <span className="text-base font-medium text-neutral-500">suất</span></p>
        <p className="text-sm text-neutral-600">
          {eating} nhân viên đăng ký ăn{extra ? ` + ${extra} suất thêm` : ""} · {working.filter((p) => p.eating === false).length} không ăn ·{" "}
          {absent > 0 && `${absent} nghỉ / không có ca · `}
          {working.filter((p) => p.eating === null).length} chưa đăng ký
        </p>
      </section>

      <section className="card mb-4 overflow-hidden">
        <h2 className="border-b border-neutral-100 bg-neutral-50 px-4 py-2 text-sm font-semibold text-neutral-600">Thực đơn</h2>
        {menu.length === 0 ? (
          <p className="p-4 text-sm text-neutral-500">Ngày này chưa có món.</p>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {menu.map((d) => (
              <li key={d.id}>
                <Link href={`/meals/dishes/${d.id}?servings=${dishServings(d.id)}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-neutral-50">
                  <span className="min-w-0">
                    <span className="block font-medium">{d.name}</span>
                    {d.category && <span className="block text-xs text-neutral-500">{d.category}</span>}
                  </span>
                  <span className="shrink-0 text-right text-sm">
                    <strong className="text-base">{dishServings(d.id)}</strong> suất
                    {(eaters.get(d.id) ?? 0) !== eating && (
                      <span className="block text-xs text-neutral-500">{eating - (eaters.get(d.id) ?? 0)} người bỏ món</span>
                    )}
                    <span className="block text-xs text-neutral-500">Công thức →</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {manager && (
        <DayMenuEditor
          key={`${branchId}-${date}`}
          branchId={branchId}
          date={date}
          selected={menu.map((d) => d.id)}
          dishes={(dishes ?? []).map((d) => ({ id: d.id, name: d.name, category: d.category, active: d.is_active }))}
          extra={extra}
          note={day?.note ?? ""}
          weekMonday={mondayOf(date)}
          monthEnd={monthEnd}
        />
      )}

      <DayRegistrations branchId={branchId} date={date} people={people} dishes={menu.map((m) => ({ id: m.id, name: m.name }))} canEdit={manager} />
    </div>
  );
}
