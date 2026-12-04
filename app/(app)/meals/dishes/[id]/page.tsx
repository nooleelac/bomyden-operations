import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireEmployee } from "@/lib/auth/session";
import { canViewMealRecipes, isManagerOrAdmin } from "@/lib/auth/roles";
import { createClient } from "@/lib/supabase/server";
import { formatAmount, formatQty } from "@/lib/meals";
import DishActions from "./DishActions";

export const metadata: Metadata = { title: "Công thức món" };
export const instant = false;

export default async function DishPage({ params, searchParams }: PageProps<"/meals/dishes/[id]">) {
  const me = await requireEmployee();
  if (!canViewMealRecipes(me.role)) redirect("/meals");
  const { id } = await params;
  const query = await searchParams;
  const servings = Math.min(500, Math.max(1, Math.round(Number(query.servings) || 1)));

  const supabase = await createClient();
  const { data: dish } = await supabase
    .from("meal_dishes")
    .select("id, name, category, instructions, is_active, meal_dish_ingredients(id, name, quantity, unit, note, sort_order)")
    .eq("id", id)
    .maybeSingle();
  if (!dish) notFound();
  const ingredients = dish.meal_dish_ingredients.slice().sort((a, b) => a.sort_order - b.sort_order);
  const manager = isManagerOrAdmin(me.role);

  return (
    <div className="w-full">
      <Link href="/meals/dishes" className="text-sm text-neutral-500 hover:text-neutral-900">← Món & công thức</Link>
      <div className="mb-4 mt-2 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{dish.name}</h1>
          <p className="text-sm text-neutral-500">
            {dish.category ?? "Chưa phân loại"}
            {!dish.is_active && " · Ngừng dùng"}
          </p>
        </div>
        {manager && <Link href={`/meals/dishes/${dish.id}/edit`} className="btn-secondary">✏️ Sửa</Link>}
      </div>

      <section className="card mb-4 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-100 bg-neutral-50 px-4 py-2">
          <h2 className="text-sm font-semibold text-neutral-600">Nguyên liệu</h2>
          <form className="flex items-center gap-2 text-sm">
            <label htmlFor="servings" className="text-neutral-600">Số suất</label>
            <input id="servings" name="servings" type="number" min={1} max={500} defaultValue={servings} className="input w-20 py-1" />
            <button type="submit" className="btn-secondary px-3 py-1 text-sm">Tính</button>
          </form>
        </div>
        {ingredients.length === 0 ? (
          <p className="p-4 text-sm text-neutral-500">Chưa có nguyên liệu.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-neutral-500">
              <tr>
                <th className="px-4 py-2 font-medium">Nguyên liệu</th>
                <th className="px-4 py-2 text-right font-medium">1 suất</th>
                {servings > 1 && <th className="px-4 py-2 text-right font-medium">{servings} suất</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {ingredients.map((i) => (
                <tr key={i.id}>
                  <td className="px-4 py-2">
                    {i.name}
                    {i.note && <span className="block text-xs text-neutral-500">{i.note}</span>}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-right text-neutral-600">
                    {formatQty(Number(i.quantity))} {i.unit}
                  </td>
                  {servings > 1 && (
                    <td className="whitespace-nowrap px-4 py-2 text-right font-semibold">
                      {formatAmount(Number(i.quantity) * servings, i.unit)}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card p-4">
        <h2 className="mb-2 text-sm font-semibold text-neutral-600">Cách nấu</h2>
        {dish.instructions ? (
          <p className="whitespace-pre-line text-sm leading-relaxed">{dish.instructions}</p>
        ) : (
          <p className="text-sm text-neutral-500">Chưa ghi cách nấu.</p>
        )}
      </section>

      {manager && <DishActions id={dish.id} active={dish.is_active} />}
    </div>
  );
}
