// Cơm nhân viên: tiện ích ngày tháng + tính danh sách đi chợ (dùng được cả server & client).

export const WEEKDAYS = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"] as const;

/** "2026-12" hợp lệ? */
export function isValidMonth(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

/** Các ngày (YYYY-MM-DD) trong tháng "YYYY-MM". */
export function monthDates(month: string): string[] {
  const [y, m] = month.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function addDays(date: string, delta: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/** 0 = CN … 6 = T7 */
export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** Thứ Hai của tuần chứa ngày này. */
export function mondayOf(date: string): string {
  return addDays(date, -((weekdayOf(date) + 6) % 7));
}

/** "T2, 07/12" */
export function dayLabel(date: string): string {
  const [, m, d] = date.split("-");
  return `${WEEKDAYS[weekdayOf(date)]}, ${d}/${m}`;
}

/** "Tháng 12/2026" */
export function monthLabel(month: string): string {
  const [y, m] = month.split("-");
  return `Tháng ${Number(m)}/${y}`;
}

/** Còn được tự đăng ký / hủy ngày này không (trước hạn chót "HH:MM[:SS]" cùng ngày). */
export function canSelfRegister(date: string, today: string, nowTime: string, deadline: string): boolean {
  if (date > today) return true;
  if (date < today) return false;
  return nowTime < deadline.slice(0, 5);
}

/** NV vắng ngày đó → không tính suất dù đã bấm "Ăn". */
export type AbsenceReason = "leave" | "no_shift";
export const ABSENCE_LABELS: Record<AbsenceReason, string> = { leave: "Nghỉ phép", no_shift: "Không có ca" };

/** Số đẹp: tối đa 2 chữ số thập phân, dấu phẩy kiểu Việt. */
export function formatQty(value: number): string {
  return new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 }).format(value);
}

export type RecipeIngredient = { name: string; quantity: number; unit: string; note?: string | null };
export type ShoppingDish = { dishName: string; servings: number; ingredients: RecipeIngredient[] };
export type ShoppingLine = { name: string; unit: string; quantity: number; usedIn: string[] };

/** Gộp nguyên liệu nhiều món (cùng tên + đơn vị, không phân biệt hoa thường) × số suất. */
export function buildShoppingList(dishes: ShoppingDish[]): ShoppingLine[] {
  const map = new Map<string, ShoppingLine>();
  for (const dish of dishes) {
    if (dish.servings <= 0) continue;
    for (const ing of dish.ingredients) {
      const key = `${ing.name.trim().toLocaleLowerCase("vi")}|${ing.unit.trim().toLocaleLowerCase("vi")}`;
      const line = map.get(key) ?? { name: ing.name.trim(), unit: ing.unit.trim(), quantity: 0, usedIn: [] };
      line.quantity += Number(ing.quantity) * dish.servings;
      if (!line.usedIn.includes(dish.dishName)) line.usedIn.push(dish.dishName);
      map.set(key, line);
    }
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, "vi"));
}

/** Lượng kèm đơn vị, tự đổi g → kg, ml → lít khi ≥ 1000 (dễ đọc khi đi chợ). */
export function formatAmount(quantity: number, unit: string): string {
  const u = unit.trim().toLowerCase();
  if (u === "g" && quantity >= 1000) return `${formatQty(quantity / 1000)} kg`;
  if (u === "ml" && quantity >= 1000) return `${formatQty(quantity / 1000)} lít`;
  return `${formatQty(quantity)} ${unit}`;
}

export type MarketGroup = "protein" | "veg" | "spice";

const PROTEIN = ["thịt", "sườn", "giò", "xương", "mỡ", "gà", "cá", "tôm", "mực", "bò", "trứng", "đậu hũ"];
const SPICE = ["nước mắm", "đường", "dầu", "hạt nêm", "tiêu", "nước màu", "tương", "bột", "me", "me chua", "chao", "miến", "nấm mèo", "tôm khô", "rong biển", "muối", "nước tương", "giấm", "mật ong", "sa tế", "hoa hồi", "quế cây", "rượu trắng", "mắm"];

/** Xếp nguyên liệu vào nhóm để đi chợ theo khu: thịt cá trứng / rau củ / gia vị & đồ khô. */
export function marketGroupOf(name: string): MarketGroup {
  const n = ` ${name.toLocaleLowerCase("vi").replace(/[^\p{L}\s]/gu, " ")} `;
  if (SPICE.some((w) => n.includes(` ${w.trim()} `))) return "spice";
  if (PROTEIN.some((w) => n.includes(` ${w} `))) return "protein";
  return "veg";
}

export const MARKET_GROUP_LABELS: Record<MarketGroup, string> = {
  protein: "Thịt · cá · trứng · đậu",
  veg: "Rau · củ · trái · bún bánh",
  spice: "Gia vị · đồ khô (xem kho trước)",
};
