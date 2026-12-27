// Realtime: trang nào cần tải lại khi bảng nào thay đổi.
// Nguyên tắc: liệt kê MỌI bảng mà trang (và các phép tính của nó, VD bảng lương) đọc tới.
// Thêm trang / bảng mới → cập nhật ở đây (và thêm bảng vào publication supabase_realtime).

export type LiveTable =
  | "app_settings"
  | "attendance_corrections"
  | "audit_logs"
  | "attendance_records"
  | "bonus_entries"
  | "bonus_programs"
  | "branches"
  | "employee_branches"
  | "employees"
  | "handover_item_staff"
  | "handover_items"
  | "handover_receivers"
  | "inventory_aliases"
  | "inventory_item_units"
  | "inventory_items"
  | "invoice_scans"
  | "meal_day_dishes"
  | "meal_days"
  | "meal_dish_ingredients"
  | "meal_dishes"
  | "meal_registrations"
  | "meal_dish_skips"
  | "meal_settings"
  | "notifications"
  | "payroll_adjustments"
  | "print_stations"
  | "payroll_profiles"
  | "payroll_settings"
  | "payslips"
  | "salary_advances"
  | "schedule_requests"
  | "schedule_settings"
  | "shift_handover_lines"
  | "shift_handovers"
  | "shift_registrations"
  | "staffing_requirements"
  | "branch_register_rules"
  | "shift_templates"
  | "shifts"
  | "stock_balances"
  | "stock_count_lines"
  | "stock_counts"
  | "stock_issue_lines"
  | "stock_issues"
  | "stock_movements"
  | "stock_receipt_lines"
  | "stock_receipts"
  | "supplier_payments"
  | "suppliers"
  | "task_instances"
  | "task_sets"
  | "task_templates";

const STAFF: LiveTable[] = ["employees", "employee_branches", "branches"];
const SCHEDULE: LiveTable[] = ["shifts", "shift_templates", "schedule_requests", "schedule_settings", "shift_registrations", "staffing_requirements", "branch_register_rules"];
const INVENTORY: LiveTable[] = [
  "inventory_items",
  "inventory_item_units",
  "inventory_aliases",
  "stock_balances",
  "stock_movements",
  "stock_receipts",
  "stock_receipt_lines",
  "stock_counts",
  "stock_count_lines",
  "stock_issues",
  "stock_issue_lines",
  "suppliers",
  "supplier_payments",
  "invoice_scans",
];
const PAYROLL: LiveTable[] = [
  "bonus_programs",
  "bonus_entries",
  "payroll_profiles",
  "payroll_settings",
  "payroll_adjustments",
  "payslips",
  "salary_advances",
  // Bảng lương tính từ chấm công, checklist, lịch & đơn xin phép
  "attendance_records",
  "attendance_corrections",
  "task_instances",
  "shifts",
  "schedule_requests",
];

/** Tiền tố đường dẫn → bảng cần theo dõi (khớp tiền tố dài nhất) */
const ROUTES: [prefix: string, tables: LiveTable[]][] = [
  ["/checklist", ["task_instances", "task_templates", "task_sets", "shifts", "attendance_records", ...STAFF]],
  ["/attendance", ["attendance_records", "attendance_corrections", "shifts", "schedule_requests", "payroll_settings", ...STAFF]],
  ["/schedule", [...SCHEDULE, "attendance_records", ...STAFF]],
  ["/requests", ["schedule_requests", "shifts", ...STAFF]],
  ["/employees", [...STAFF, "payroll_profiles"]],
  ["/branches", STAFF],
  ["/inventory", [...INVENTORY, ...STAFF]],
  ["/payroll", [...PAYROLL, ...STAFF]],
  ["/payslips", ["payslips", "salary_advances", "payroll_adjustments", "payroll_profiles"]],
  ["/handover", ["shift_handovers", "shift_handover_lines", "handover_items", "handover_item_staff", "handover_receivers", ...STAFF]],
  ["/meals", ["meal_settings", "meal_dishes", "meal_dish_ingredients", "meal_days", "meal_day_dishes", "meal_registrations", "meal_dish_skips", "shifts", "schedule_requests", ...STAFF]],
  ["/notifications", ["notifications"]],
  ["/settings/printer", ["print_stations", ...STAFF]],
  ["/account", ["employees", "employee_branches"]],
  ["/audit-log", ["audit_logs"]],
];

/** Trang chủ (Tổng quan) */
const HOME: LiveTable[] = [
  "task_instances",
  "attendance_records",
  "attendance_corrections",
  "salary_advances",
  // Tiến độ checklist tuần + mức thưởng KPI
  "payroll_settings",
  "payroll_profiles",
  "stock_balances",
  "stock_receipts",
  "supplier_payments",
  "inventory_items",
  ...SCHEDULE,
  ...STAFF,
];

/** Thương hiệu (logo, màu) hiển thị ở mọi trang */
const EVERYWHERE: LiveTable[] = ["app_settings"];

export function liveTablesFor(pathname: string): LiveTable[] {
  if (pathname === "/") return [...new Set([...HOME, ...EVERYWHERE])].sort();
  const match = ROUTES.filter(([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`)).sort(
    (a, b) => b[0].length - a[0].length
  )[0];
  return [...new Set([...(match?.[1] ?? []), ...EVERYWHERE])].sort();
}
