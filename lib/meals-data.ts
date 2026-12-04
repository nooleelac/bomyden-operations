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
    category: string | null;
    instructions: string | null;
    ingredients: { name: string; quantity: number; unit: string; note: string | null }[];
  }[];
};

/** Thực đơn + số suất từng ngày có món trong khoảng [from, to] của chi nhánh (RLS kiểm tra quyền). */
export async function loadMealPlan(branchId: string, from: string, to: string): Promise<MealDayPlan[]> {
  const supabase = await createClient();
  const [{ data: days, error }, { data: regs }, absences] = await Promise.all([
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
  ]);
  if (error) throw new Error("Không tải được thực đơn.");

  return (days ?? [])
    .filter((d) => d.meal_day_dishes.length > 0)
    .map((d) => {
      const { eating, skipped } = countEating(regs ?? [], d.menu_date, absences);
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
