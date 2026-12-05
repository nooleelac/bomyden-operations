"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireAdmin, requireEmployee, requireManager } from "@/lib/auth/session";
import { friendlyDbError } from "@/lib/action-state";

export type SaveResult = { ok: boolean; message: string; id?: string };

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày không hợp lệ.");

function revalidateMeals() {
  revalidatePath("/meals", "layout");
}

// ---------------------------------------------------------------------
// ĐĂNG KÝ SUẤT ĂN (NV tự đăng ký trước hạn; QTV / QL đăng ký hộ bất cứ lúc nào)
// ---------------------------------------------------------------------
export async function registerMeal(branchId: string, dates: string[], eating: boolean, employeeId?: string): Promise<SaveResult> {
  await requireEmployee();
  const parsed = z
    .object({ branchId: z.uuid(), dates: z.array(dateSchema).min(1).max(62), eating: z.boolean(), employeeId: z.uuid().optional() })
    .safeParse({ branchId, dates, eating, employeeId });
  if (!parsed.success) return { ok: false, message: "Dữ liệu không hợp lệ." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("set_meal_registration", {
    p_branch_id: parsed.data.branchId,
    p_dates: parsed.data.dates,
    p_eating: parsed.data.eating,
    ...(parsed.data.employeeId && { p_employee_id: parsed.data.employeeId }),
  });
  if (error) return { ok: false, message: friendlyDbError(error) };
  revalidateMeals();
  if (dates.length > 1) {
    return { ok: true, message: data ? `Đã ${eating ? "đăng ký ăn" : "báo không ăn"} ${data} ngày.` : "Không còn ngày nào đăng ký được." };
  }
  return { ok: true, message: "" };
}

/**
 * Ăn / không ăn 1 món trong ngày (NV tự chọn trước hạn; QTV / QL chọn hộ).
 * Bỏ món cuối cùng = Không ăn cả ngày.
 */
export async function chooseMealDish(
  branchId: string,
  date: string,
  dishId: string,
  eating: boolean,
  employeeId?: string
): Promise<SaveResult & { dayEating?: boolean }> {
  await requireEmployee();
  const parsed = z
    .object({ branchId: z.uuid(), date: dateSchema, dishId: z.uuid(), eating: z.boolean(), employeeId: z.uuid().optional() })
    .safeParse({ branchId, date, dishId, eating, employeeId });
  if (!parsed.success) return { ok: false, message: "Dữ liệu không hợp lệ." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("set_meal_dish_choice", {
    p_branch_id: parsed.data.branchId,
    p_date: parsed.data.date,
    p_dish_id: parsed.data.dishId,
    p_eating: parsed.data.eating,
    ...(parsed.data.employeeId && { p_employee_id: parsed.data.employeeId }),
  });
  if (error) return { ok: false, message: friendlyDbError(error) };
  revalidateMeals();
  return { ok: true, message: "", dayEating: Boolean(data) };
}

// ---------------------------------------------------------------------
// THỰC ĐƠN THEO NGÀY (QTV / QL chi nhánh — RLS kiểm tra)
// ---------------------------------------------------------------------
/** Đặt danh sách món của 1 ngày (thay toàn bộ). Không còn món nào → ngày không có cơm. */
export async function setDayDishes(branchId: string, date: string, dishIds: string[]): Promise<SaveResult> {
  await requireManager();
  const parsed = z
    .object({ branchId: z.uuid(), date: dateSchema, dishIds: z.array(z.uuid()).max(20, "Tối đa 20 món / ngày.") })
    .safeParse({ branchId, date, dishIds });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ." };
  const ids = [...new Set(parsed.data.dishIds)];

  const supabase = await createClient();
  const { data: existing } = await supabase
    .from("meal_days")
    .select("id")
    .eq("branch_id", branchId)
    .eq("menu_date", date)
    .maybeSingle();

  let dayId = existing?.id;
  if (!dayId) {
    if (ids.length === 0) return { ok: true, message: "" };
    const { data: created, error } = await supabase
      .from("meal_days")
      .insert({ branch_id: branchId, menu_date: date })
      .select("id")
      .single();
    if (error) return { ok: false, message: friendlyDbError(error) };
    dayId = created.id;
  }

  const { error: delError } = await supabase.from("meal_day_dishes").delete().eq("meal_day_id", dayId);
  if (delError) return { ok: false, message: friendlyDbError(delError) };
  if (ids.length > 0) {
    const { error } = await supabase
      .from("meal_day_dishes")
      .insert(ids.map((dishId, index) => ({ meal_day_id: dayId, dish_id: dishId, sort_order: index })));
    if (error) return { ok: false, message: friendlyDbError(error) };
  }
  revalidateMeals();
  return { ok: true, message: ids.length ? "Đã lưu thực đơn." : "Đã bỏ cơm ngày này." };
}

/** Suất thêm (khách, dự phòng) + ghi chú của ngày. */
export async function setDayExtra(branchId: string, date: string, extra: number, note: string): Promise<SaveResult> {
  await requireManager();
  const parsed = z
    .object({
      branchId: z.uuid(),
      date: dateSchema,
      extra: z.number().int("Số suất phải là số nguyên.").min(0).max(500, "Tối đa 500 suất thêm."),
      note: z.string().trim().max(500, "Ghi chú tối đa 500 ký tự."),
    })
    .safeParse({ branchId, date, extra, note });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("meal_days")
    .upsert(
      { branch_id: branchId, menu_date: date, extra_servings: parsed.data.extra, note: parsed.data.note || null },
      { onConflict: "branch_id,menu_date" }
    );
  if (error) return { ok: false, message: friendlyDbError(error) };
  revalidateMeals();
  return { ok: true, message: "Đã lưu." };
}

/** Chép thực đơn tuần mẫu (thứ Hai = sourceMonday) sang các tuần sau đến hết `until` — chỉ điền ngày còn trống. */
export async function copyMealWeek(branchId: string, sourceMonday: string, until: string): Promise<SaveResult> {
  await requireManager();
  const parsed = z.object({ branchId: z.uuid(), sourceMonday: dateSchema, until: dateSchema }).safeParse({ branchId, sourceMonday, until });
  if (!parsed.success) return { ok: false, message: "Dữ liệu không hợp lệ." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("copy_meal_week", { p_branch_id: branchId, p_source_monday: sourceMonday, p_until: until });
  if (error) return { ok: false, message: friendlyDbError(error) };
  revalidateMeals();
  return { ok: true, message: data ? `Đã điền thực đơn cho ${data} ngày còn trống.` : "Không có ngày trống nào để điền." };
}

// ---------------------------------------------------------------------
// THƯ VIỆN MÓN & CÔNG THỨC (QTV / QL)
// ---------------------------------------------------------------------
const dishSchema = z.object({
  name: z.string().trim().min(1, "Nhập tên món.").max(150, "Tên món tối đa 150 ký tự."),
  category: z.string().trim().max(50, "Loại món tối đa 50 ký tự."),
  instructions: z.string().trim().max(5000, "Cách nấu tối đa 5000 ký tự."),
});

const ingredientSchema = z.object({
  name: z.string().trim().min(1, "Nhập tên nguyên liệu.").max(150, "Tên nguyên liệu tối đa 150 ký tự."),
  quantity: z.number({ error: "Lượng không hợp lệ." }).positive("Lượng cho 1 suất phải lớn hơn 0.").max(100000),
  unit: z.string().trim().min(1, "Nhập đơn vị (g, kg, quả…).").max(20, "Đơn vị tối đa 20 ký tự."),
  note: z.string().trim().max(200, "Ghi chú tối đa 200 ký tự."),
});

function dishError(error: { code?: string; message?: string } | null) {
  if (error?.code === "23505") return "Đã có món cùng tên.";
  return friendlyDbError(error);
}

export async function saveDish(
  id: string | null,
  input: z.input<typeof dishSchema>,
  ingredients: z.input<typeof ingredientSchema>[]
): Promise<SaveResult> {
  await requireManager();
  const parsed = dishSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ." };
  const ings = z.array(ingredientSchema).max(60, "Tối đa 60 nguyên liệu / món.").safeParse(ingredients);
  if (!ings.success) return { ok: false, message: ings.error.issues[0]?.message ?? "Nguyên liệu không hợp lệ." };
  if (id && !z.uuid().safeParse(id).success) return { ok: false, message: "Dữ liệu không hợp lệ." };

  const supabase = await createClient();
  const row = {
    name: parsed.data.name,
    category: parsed.data.category || null,
    instructions: parsed.data.instructions || null,
  };
  let dishId = id;
  if (dishId) {
    const { error } = await supabase.from("meal_dishes").update(row).eq("id", dishId);
    if (error) return { ok: false, message: dishError(error) };
    const { error: delError } = await supabase.from("meal_dish_ingredients").delete().eq("dish_id", dishId);
    if (delError) return { ok: false, message: friendlyDbError(delError) };
  } else {
    const { data, error } = await supabase.from("meal_dishes").insert(row).select("id").single();
    if (error) return { ok: false, message: dishError(error) };
    dishId = data.id;
  }

  if (ings.data.length > 0) {
    const { error } = await supabase.from("meal_dish_ingredients").insert(
      ings.data.map((ing, index) => ({
        dish_id: dishId,
        name: ing.name,
        quantity: ing.quantity,
        unit: ing.unit,
        note: ing.note || null,
        sort_order: index,
      }))
    );
    if (error) return { ok: false, message: friendlyDbError(error) };
  }
  revalidateMeals();
  return { ok: true, message: "Đã lưu món & công thức.", id: dishId };
}

/** Ngừng dùng / dùng lại món (món ngừng dùng không hiện khi chọn thực đơn, lịch cũ vẫn giữ). */
export async function setDishActive(id: string, active: boolean): Promise<SaveResult> {
  await requireManager();
  if (!z.uuid().safeParse(id).success) return { ok: false, message: "Dữ liệu không hợp lệ." };
  const supabase = await createClient();
  const { error } = await supabase.from("meal_dishes").update({ is_active: active }).eq("id", id);
  if (error) return { ok: false, message: friendlyDbError(error) };
  revalidateMeals();
  return { ok: true, message: active ? "Đã dùng lại món." : "Đã ngừng dùng món." };
}

/** Xóa hẳn món chưa từng xếp vào thực đơn nào. */
export async function deleteDish(id: string): Promise<SaveResult> {
  await requireManager();
  if (!z.uuid().safeParse(id).success) return { ok: false, message: "Dữ liệu không hợp lệ." };
  const supabase = await createClient();
  const { error, count } = await supabase.from("meal_dishes").delete({ count: "exact" }).eq("id", id);
  if (error?.code === "23503") return { ok: false, message: "Món đã có trong thực đơn — chỉ có thể ngừng dùng." };
  if (error || !count) return { ok: false, message: friendlyDbError(error) };
  revalidateMeals();
  return { ok: true, message: "Đã xóa món." };
}

// ---------------------------------------------------------------------
// CÀI ĐẶT (QTV)
// ---------------------------------------------------------------------
export async function setMealDeadline(time: string): Promise<SaveResult> {
  await requireAdmin();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return { ok: false, message: "Giờ không hợp lệ." };
  const supabase = await createClient();
  const { error } = await supabase.from("meal_settings").update({ register_deadline: time }).eq("id", true);
  if (error) return { ok: false, message: friendlyDbError(error) };
  revalidateMeals();
  return { ok: true, message: `Đã đổi hạn đăng ký thành ${time}.` };
}
