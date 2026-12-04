import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireManager } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import DishForm from "../../DishForm";

export const metadata: Metadata = { title: "Sửa món" };
export const instant = false;

export default async function EditDishPage({ params }: PageProps<"/meals/dishes/[id]/edit">) {
  await requireManager();
  const { id } = await params;
  const supabase = await createClient();
  const [{ data: dish }, { data: all }] = await Promise.all([
    supabase
      .from("meal_dishes")
      .select("id, name, category, instructions, meal_dish_ingredients(name, quantity, unit, note, sort_order)")
      .eq("id", id)
      .maybeSingle(),
    supabase.from("meal_dishes").select("category"),
  ]);
  if (!dish) notFound();
  const categories = [...new Set((all ?? []).map((d) => d.category).filter((c): c is string => Boolean(c)))];

  return (
    <div className="w-full">
      <Link href={`/meals/dishes/${dish.id}`} className="text-sm text-neutral-500 hover:text-neutral-900">← {dish.name}</Link>
      <h1 className="mb-4 mt-2 text-2xl font-bold tracking-tight">Sửa món</h1>
      <DishForm
        id={dish.id}
        initial={{ name: dish.name, category: dish.category ?? "", instructions: dish.instructions ?? "" }}
        ingredients={dish.meal_dish_ingredients.slice().sort((a, b) => a.sort_order - b.sort_order).map((i) => ({ ...i, quantity: Number(i.quantity) }))}
        categories={categories}
      />
    </div>
  );
}
