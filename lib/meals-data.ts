import "server-only";

import { createClient } from "@/lib/supabase/server";

export type MealDayPlan = {
  date: string;
  /** NV đăng ký ăn */
  eating: number;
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
  const [{ data: days, error }, { data: regs }] = await Promise.all([
    supabase
      .from("meal_days")
      .select(
        "menu_date, extra_servings, note, meal_day_dishes(sort_order, dish:meal_dishes(id, name, category, instructions, meal_dish_ingredients(name, quantity, unit, note, sort_order)))"
      )
      .eq("branch_id", branchId)
      .gte("menu_date", from)
      .lte("menu_date", to)
      .order("menu_date"),
    supabase.from("meal_registrations").select("menu_date").eq("branch_id", branchId).eq("eating", true).gte("menu_date", from).lte("menu_date", to),
  ]);
  if (error) throw new Error("Không tải được thực đơn.");

  return (days ?? [])
    .filter((d) => d.meal_day_dishes.length > 0)
    .map((d) => {
      const eating = (regs ?? []).filter((r) => r.menu_date === d.menu_date).length;
      return {
        date: d.menu_date,
        eating,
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
