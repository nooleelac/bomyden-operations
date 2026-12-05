import "server-only";

import { createClient } from "@/lib/supabase/server";
import type { AbsenceReason } from "@/lib/meals";

/** date → (employee_id → lý do vắng). */
export type MealAbsences = Map<string, Map<string, AbsenceReason>>;

/**
 * NV nghỉ phép (đơn đã duyệt) hoặc không có ca ngày đó (khi chi nhánh đã có lịch ngày đó).
 * Người xem công thức thấy cả chi nhánh; NV khác chỉ thấy của mình (hàm CSDL tự lọc).
 */
export async function loadMealAbsences(branchId: string, from: string, to: string): Promise<MealAbsences> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("meal_absences", { p_branch_id: branchId, p_from: from, p_to: to });
  const map: MealAbsences = new Map();
  for (const row of data ?? []) {
    if (row.reason !== "leave" && row.reason !== "no_shift") continue;
    if (!map.has(row.menu_date)) map.set(row.menu_date, new Map());
    map.get(row.menu_date)!.set(row.employee_id, row.reason);
  }
  return map;
}

/** Số NV "Ăn" thực tế: bỏ người vắng ngày đó. */
export function countEating(regs: { menu_date: string; employee_id: string; eating: boolean }[], date: string, absences: MealAbsences) {
  const absent = absences.get(date);
  let eating = 0;
  let skipped = 0;
  for (const r of regs) {
    if (r.menu_date !== date || !r.eating) continue;
    if (absent?.has(r.employee_id)) skipped++;
    else eating++;
  }
  return { eating, skipped };
}

/** date → (employee_id → các món đã bỏ). */
export type MealDishSkips = Map<string, Map<string, Set<string>>>;

/** Các món NV đã bỏ (đã chọn Ăn nhưng không ăn món đó). RLS: NV chỉ thấy của mình. */
export async function loadDishSkips(branchId: string, from: string, to: string): Promise<MealDishSkips> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("meal_dish_skips")
    .select("menu_date, employee_id, dish_id")
    .eq("branch_id", branchId)
    .gte("menu_date", from)
    .lte("menu_date", to);
  const map: MealDishSkips = new Map();
  for (const r of data ?? []) {
    if (!map.has(r.menu_date)) map.set(r.menu_date, new Map());
    const byEmp = map.get(r.menu_date)!;
    if (!byEmp.has(r.employee_id)) byEmp.set(r.employee_id, new Set());
    byEmp.get(r.employee_id)!.add(r.dish_id);
  }
  return map;
}

/** Số NV ăn từng món (đã chọn Ăn, có đi làm, không bỏ món đó). dish_id → số người. */
export function countDishEaters(
  regs: { menu_date: string; employee_id: string; eating: boolean }[],
  date: string,
  absences: MealAbsences,
  skips: MealDishSkips,
  dishIds: string[]
): Map<string, number> {
  const absent = absences.get(date);
  const daySkips = skips.get(date);
  const counts = new Map(dishIds.map((id) => [id, 0]));
  for (const r of regs) {
    if (r.menu_date !== date || !r.eating || absent?.has(r.employee_id)) continue;
    const mine = daySkips?.get(r.employee_id);
    for (const id of dishIds) if (!mine?.has(id)) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

export type MealDayPlan = {
  date: string;
  /** NV đăng ký ăn và có đi làm */
  eating: number;
  /** đã bấm "Ăn" nhưng nghỉ / không có ca → không tính */
  skipped: number;
  extra: number;
  /** eating + extra (hoặc số suất nhập tay khi in) */
  servings: number;
  note: string | null;
  dishes: {
    id: string;
    name: string;
    /** Số NV ăn món này (đã trừ người bỏ món) */
    eaters: number;
    /** Khẩu phần cần nấu món này = eaters + suất thêm (hoặc số suất nhập tay khi in) */
    servings: number;
    category: string | null;
    instructions: string | null;
    ingredients: { name: string; quantity: number; unit: string; note: string | null }[];
  }[];
};

/** Thực đơn + số suất từng ngày có món trong khoảng [from, to] của chi nhánh (RLS kiểm tra quyền). */
export async function loadMealPlan(branchId: string, from: string, to: string): Promise<MealDayPlan[]> {
  const supabase = await createClient();
  const [{ data: days, error }, { data: regs }, absences, skips] = await Promise.all([
    supabase
      .from("meal_days")
      .select(
        "menu_date, extra_servings, note, meal_day_dishes(sort_order, dish:meal_dishes(id, name, category, instructions, meal_dish_ingredients(name, quantity, unit, note, sort_order)))"
      )
      .eq("branch_id", branchId)
      .gte("menu_date", from)
      .lte("menu_date", to)
      .order("menu_date"),
    supabase.from("meal_registrations").select("menu_date, employee_id, eating").eq("branch_id", branchId).eq("eating", true).gte("menu_date", from).lte("menu_date", to),
    loadMealAbsences(branchId, from, to),
    loadDishSkips(branchId, from, to),
  ]);
  if (error) throw new Error("Không tải được thực đơn.");

  return (days ?? [])
    .filter((d) => d.meal_day_dishes.length > 0)
    .map((d) => {
      const { eating, skipped } = countEating(regs ?? [], d.menu_date, absences);
      const dishIds = d.meal_day_dishes.map((x) => x.dish?.id).filter((x): x is string => Boolean(x));
      const eaters = countDishEaters(regs ?? [], d.menu_date, absences, skips, dishIds);
      return {
        date: d.menu_date,
        eating,
        skipped,
        extra: d.extra_servings,
        servings: eating + d.extra_servings,
        note: d.note,
        dishes: d.meal_day_dishes
          .slice()
          .sort((a, b) => a.sort_order - b.sort_order)
          .map((x) => x.dish)
          .filter((x): x is NonNullable<typeof x> => Boolean(x))
          .map((x) => ({
            id: x.id,
            name: x.name,
            eaters: eaters.get(x.id) ?? 0,
            servings: (eaters.get(x.id) ?? 0) + d.extra_servings,
            category: x.category,
            instructions: x.instructions,
            ingredients: x.meal_dish_ingredients
              .slice()
              .sort((a, b) => a.sort_order - b.sort_order)
              .map((i) => ({ name: i.name, quantity: Number(i.quantity), unit: i.unit, note: i.note })),
          })),
      };
    });
}
