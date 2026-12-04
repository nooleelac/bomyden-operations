import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireEmployee } from "@/lib/auth/session";
import { canViewMealRecipes, isManagerOrAdmin } from "@/lib/auth/roles";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Món & công thức" };
export const instant = false;

export default async function MealDishesPage({ searchParams }: PageProps<"/meals/dishes">) {
  const me = await requireEmployee();
  if (!canViewMealRecipes(me.role)) redirect("/meals");
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.trim() : "";
  const showInactive = params.all === "1";

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("meal_dishes")
    .select("id, name, category, is_active, meal_dish_ingredients(id)")
    .order("name");
  if (error) throw new Error("Không tải được danh sách món.");

  const term = q.toLocaleLowerCase("vi");
  const dishes = (data ?? []).filter(
    (d) => (showInactive || d.is_active) && (!term || d.name.toLocaleLowerCase("vi").includes(term) || d.category?.toLocaleLowerCase("vi").includes(term))
  );
  const inactiveCount = (data ?? []).filter((d) => !d.is_active).length;

  // Nhóm theo loại món
  const groups = new Map<string, typeof dishes>();
  for (const d of dishes) {
    const key = d.category?.trim() || "Khác";
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  const sortedGroups = [...groups.entries()].sort((a, b) => (a[0] === "Khác" ? 1 : b[0] === "Khác" ? -1 : a[0].localeCompare(b[0], "vi")));

  return (
    <div className="w-full">
      <Link href="/meals" className="text-sm text-neutral-500 hover:text-neutral-900">← Cơm nhân viên</Link>
      <div className="mb-4 mt-2 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">Món & công thức</h1>
        {isManagerOrAdmin(me.role) && <Link href="/meals/dishes/new" className="btn-primary">+ Thêm món</Link>}
      </div>
      <p className="mb-4 text-sm text-neutral-500">
        Thư viện món dùng chung mọi chi nhánh. Mỗi món ghi nguyên liệu cho <strong>1 suất</strong> — app tự nhân theo số người đăng ký ăn để ra
        danh sách đi chợ.
      </p>

      <form className="mb-4 flex gap-2">
        <input name="q" defaultValue={q} className="input flex-1" placeholder="Tìm món hoặc loại món…" aria-label="Tìm món" />
        {showInactive && <input type="hidden" name="all" value="1" />}
        <button type="submit" className="btn-secondary">Tìm</button>
      </form>

      {dishes.length === 0 ? (
        <p className="card p-8 text-center text-neutral-500">{q ? "Không tìm thấy món phù hợp." : "Chưa có món nào."}</p>
      ) : (
        <div className="space-y-4">
          {sortedGroups.map(([group, list]) => (
            <section key={group} className="card overflow-hidden">
              <h2 className="border-b border-neutral-100 bg-neutral-50 px-4 py-2 text-sm font-semibold text-neutral-600">
                {group} ({list.length})
              </h2>
              <ul className="divide-y divide-neutral-100">
                {list.map((d) => (
                  <li key={d.id}>
                    <Link href={`/meals/dishes/${d.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-neutral-50">
                      <span className={`font-medium ${d.is_active ? "" : "text-neutral-400 line-through"}`}>{d.name}</span>
                      <span className="shrink-0 text-xs text-neutral-500">
                        {d.meal_dish_ingredients.length ? `${d.meal_dish_ingredients.length} nguyên liệu` : "⚠️ chưa có công thức"}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {inactiveCount > 0 && (
        <Link href={showInactive ? "/meals/dishes" : "/meals/dishes?all=1"} className="mt-4 inline-block text-sm text-neutral-500 hover:underline">
          {showInactive ? "Ẩn món ngừng dùng" : `Hiện ${inactiveCount} món ngừng dùng`}
        </Link>
      )}
    </div>
  );
}
