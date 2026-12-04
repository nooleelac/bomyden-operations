import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { vnDayRange } from "@/lib/time";

/**
 * Ai nghỉ phép (đơn đã duyệt) / ai đã chấm công trong ngày — để biết người phụ trách thực tế của checklist
 * (xem taskAssignee trong lib/checklist.ts). Đọc bằng quyền server, chỉ cho các nhân viên được hỏi.
 */
export async function loadChecklistPeople(date: string, employeeIds: (string | null)[]) {
  const ids = [...new Set(employeeIds.filter(Boolean) as string[])];
  if (ids.length === 0) return { onLeave: new Set<string>(), checkedIn: new Set<string>(), worked: new Set<string>() };

  const admin = createAdminClient();
  const range = vnDayRange(date);
  const [leaves, checkIns, shifts, marked] = await Promise.all([
    admin
      .from("schedule_requests")
      .select("employee_id")
      .eq("kind", "leave")
      .eq("status", "approved")
      .lte("start_date", date)
      .gte("end_date", date)
      .in("employee_id", ids),
    admin
      .from("attendance_records")
      .select("employee_id")
      .in("employee_id", ids)
      .gte("check_in_at", range.start)
      .lt("check_in_at", range.end),
    admin.from("shifts").select("employee_id").in("employee_id", ids).eq("work_date", date).eq("status", "published"),
    admin.from("task_instances").select("completed_by").in("completed_by", ids).eq("task_date", date),
  ]);
  if (leaves.error || checkIns.error || shifts.error || marked.error) {
    throw new Error("Không tải được tình trạng nghỉ phép / chấm công.");
  }

  const checkedIn = new Set(checkIns.data.map((c) => c.employee_id));
  return {
    onLeave: new Set(leaves.data.map((l) => l.employee_id)),
    checkedIn,
    // Có đi làm (khớp private.worked_on): chấm công / có ca đã công bố / đã tự đánh dấu việc trong ngày
    worked: new Set([
      ...checkedIn,
      ...shifts.data.map((s) => s.employee_id),
      ...marked.data.map((t) => t.completed_by as string),
    ]),
  };
}
