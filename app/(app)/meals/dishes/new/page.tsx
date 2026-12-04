import type { Metadata } from "next";
import Link from "next/link";
import { requireManager } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import DishForm from "../DishForm";

export const metadata: Metadata = { title: "Thêm món" };
export const instant = false;

export default async function NewDishPage() {
  await requireManager();
  const supabase = await createClient();
  const { data } = await supabase.from("meal_dishes").select("category");
  const categories = [...new Set((data ?? []).map((d) => d.category).filter((c): c is string => Boolean(c)))];

  return (
    <div className="w-full">
      <Link href="/meals/dishes" className="text-sm text-neutral-500 hover:text-neutral-900">← Món & công thức</Link>
      <h1 className="mb-4 mt-2 text-2xl font-bold tracking-tight">Thêm món</h1>
      <DishForm id={null} initial={{ name: "", category: "", instructions: "" }} ingredients={[]} categories={categories} />
    </div>
  );
}
