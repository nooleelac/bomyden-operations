import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireEmployee } from "@/lib/auth/session";
import { canViewMealRecipes } from "@/lib/auth/roles";
import { getMyBranches } from "@/lib/branches";
import { createClient } from "@/lib/supabase/server";
import { addDays, buildShoppingList, dayLabel, type ShoppingDish } from "@/lib/meals";
import { isValidDateString, vnDateString } from "@/lib/time";
import { countEating, loadMealAbsences } from "@/lib/meals-data";
import BranchChips from "../../inventory/BranchChips";
import ShoppingChecklist from "./ShoppingChecklist";

export const metadata: Metadata = { title: "Danh sách đi chợ" };
export const instant = false;

const MAX_DAYS = 14;

export default async function MarketPage({ searchParams }: PageProps<"/meals/market">) {
  const me = await requireEmployee();
  if (!canViewMealRecipes(me.role)) redirect("/meals");
  const params = await searchParams;
  const branches = await getMyBranches(me);
  const branchId = typeof params.branch === "string" && branches.some((b) => b.id === params.branch) ? params.branch : branches[0]?.id;
  if (!branchId) return <p className="alert-info">Bạn chưa được gán chi nhánh nào.</p>;

  const today = vnDateString();
  const from = isValidDateString(params.from) ? params.from : today;
  let to = isValidDateString(params.to) && params.to >= from ? params.to : from;
  if (to > addDays(from, MAX_DAYS - 1)) to = addDays(from, MAX_DAYS - 1);

  const supabase = await createClient();
  const [{ data: days, error }, { data: regs }, absences] = await Promise.all([
    supabase
      .from("meal_days")
      .select(
        "menu_date, extra_servings, meal_day_dishes(sort_order, dish:meal_dishes(id, name, meal_dish_ingredients(name, quantity, unit, note)))"
      )
      .eq("branch_id", branchId)
      .gte("menu_date", from)
      .lte("menu_date", to)
      .order("menu_date"),
    supabase.from("meal_registrations").select("menu_date, employee_id, eating").eq("branch_id", branchId).eq("eating", true).gte("menu_date", from).lte("menu_date", to),
    loadMealAbsences(branchId, from, to),
  ]);
  if (error) throw new Error("Không tải được thực đơn.");

  const perDay = (days ?? [])
    .filter((d) => d.meal_day_dishes.length > 0)
    .map((d) => {
      const { eating, skipped } = countEating(regs ?? [], d.menu_date, absences);
      const servings = eating + d.extra_servings;
      const dishes = d.meal_day_dishes
        .slice()
        .sort((a, b) => a.sort_order - b.sort_order)
        .map((x) => x.dish)
        .filter((x): x is NonNullable<typeof x> => Boolean(x));
      return { date: d.menu_date, eating, skipped, extra: d.extra_servings, servings, dishes };
    });

  const shopping: ShoppingDish[] = perDay.flatMap((d) =>
    d.dishes.map((dish) => ({
      dishName: dish.name,
      servings: d.servings,
      ingredients: dish.meal_dish_ingredients.map((i) => ({ ...i, quantity: Number(i.quantity) })),
    }))
  );
  const lines = buildShoppingList(shopping);
  const missingRecipe = [...new Set(perDay.flatMap((d) => d.dishes.filter((x) => x.meal_dish_ingredients.length === 0).map((x) => x.name)))];
  const link = (f: string, t: string) => `?${new URLSearchParams({ branch: branchId, from: f, to: t })}`;
  const branchName = branches.find((b) => b.id === branchId)?.name ?? "";

  return (
    <div className="w-full">
      <Link href={`/meals?branch=${branchId}`} className="text-sm text-neutral-500 hover:text-neutral-900 print:hidden">← Cơm nhân viên</Link>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold tracking-tight">🛒 Danh sách đi chợ</h1>
        {perDay.length > 0 && (
          <Link href={`/print/meals?${new URLSearchParams({ branch: branchId, from, to, part: from === to ? "all" : "market" })}`} className="btn-primary">
            🖨️ In phiếu 80mm
          </Link>
        )}
      </div>
      <p className="mb-4 mt-1 text-sm text-neutral-500">
        {branchName} · {from === to ? dayLabel(from) : `${dayLabel(from)} → ${dayLabel(to)}`} · tính theo số người đăng ký ăn + suất thêm
      </p>

      <div className="print:hidden">
        <BranchChips branches={branches} branchId={branchId} href={(id) => `?${new URLSearchParams({ branch: id, from, to })}`} />
        <div className="mb-3 flex flex-wrap gap-2">
          <Link href={link(today, today)} className="btn-secondary px-3 py-1.5 text-sm">Hôm nay</Link>
          <Link href={link(addDays(today, 1), addDays(today, 1))} className="btn-secondary px-3 py-1.5 text-sm">Ngày mai</Link>
          <Link href={link(today, addDays(today, 2))} className="btn-secondary px-3 py-1.5 text-sm">3 ngày tới</Link>
          <Link href={link(today, addDays(today, 6))} className="btn-secondary px-3 py-1.5 text-sm">7 ngày tới</Link>
        </div>
        <form className="card mb-4 flex flex-wrap items-end gap-2 p-3 text-sm">
          <input type="hidden" name="branch" value={branchId} />
          <label>
            <span className="mb-1 block text-neutral-600">Từ ngày</span>
            <input type="date" name="from" defaultValue={from} className="input" />
          </label>
          <label>
            <span className="mb-1 block text-neutral-600">Đến ngày</span>
            <input type="date" name="to" defaultValue={to} className="input" />
          </label>
          <button type="submit" className="btn-secondary">Xem</button>
          <span className="text-xs text-neutral-500">Tối đa {MAX_DAYS} ngày.</span>
        </form>
      </div>

      {perDay.length === 0 ? (
        <p className="card p-8 text-center text-neutral-500">Không có thực đơn trong khoảng ngày này.</p>
      ) : (
        <>
          <section className="card mb-4 overflow-hidden">
            <h2 className="border-b border-neutral-100 bg-neutral-50 px-4 py-2 text-sm font-semibold text-neutral-600">Thực đơn & số suất</h2>
            <ul className="divide-y divide-neutral-100">
              {perDay.map((d) => (
                <li key={d.date} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium">{dayLabel(d.date)}</p>
                    <p className="text-neutral-600">{d.dishes.map((x) => x.name).join(" · ")}</p>
                  </div>
                  <span className="shrink-0 font-semibold">
                    {d.servings} suất
                    <span className="block text-right text-xs font-normal text-neutral-500">
                      {d.eating} NV{d.extra ? ` + ${d.extra}` : ""}
                      {d.skipped > 0 && <span className="block">−{d.skipped} nghỉ / không ca</span>}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </section>

          {missingRecipe.length > 0 && (
            <p className="alert-error mb-4">⚠️ Món chưa có công thức (không tính vào danh sách): {missingRecipe.join(", ")}</p>
          )}

          {perDay.every((d) => d.servings === 0) ? (
            <p className="card p-6 text-center text-neutral-500">
              Chưa có ai đăng ký ăn (và chưa có suất thêm) — chưa cần mua gì. Danh sách tự cập nhật khi nhân viên đăng ký.
            </p>
          ) : (
            <ShoppingChecklist key={`${branchId}-${from}-${to}`} lines={lines} />
          )}
        </>
      )}
    </div>
  );
}
