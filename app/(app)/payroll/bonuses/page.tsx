import type { Metadata } from "next";
import Link from "next/link";
import { requirePayrollAccess } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { getRequestTime } from "@/lib/request-time";
import { vnDateString } from "@/lib/time";
import { friendlyDbError } from "@/lib/action-state";
import { formatDayMonth, formatMoney, type BonusProgram } from "@/lib/payroll";
import PayrollNav from "../PayrollNav";
import { BonusEmployeeRow, ProgramEditor } from "./BonusView";

export const metadata: Metadata = { title: "Chương trình thưởng" };
export const instant = false;

export default async function BonusesPage() {
  const actor = await requirePayrollAccess();
  const isAdmin = actor.role === "admin";
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("bonus_overview");
  if (error) throw new Error(friendlyDbError(error));
  const programs = data as unknown as BonusProgram[];
  const today = vnDateString(new Date(getRequestTime()));

  return (
    <div className="w-full">
      <Link href="/" className="text-sm text-neutral-500 hover:text-neutral-900">← Trang chủ</Link>
      <h1 className="mb-4 mt-2 text-2xl font-bold tracking-tight">Chương trình thưởng</h1>
      <PayrollNav active="bonuses" isAdmin={isAdmin} />

      <div className="space-y-6">
        {programs.map((p) => {
          const max = Object.values(p.day_amounts).reduce((sum, v) => sum + v, 0);
          const payable = p.items.reduce((sum, i) => sum + (i.paid_amount ?? i.amount), 0);
          return (
            <section key={p.id} className="card p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-semibold">
                    {p.name}
                    {!p.is_active && <span className="ml-2 rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-500">Đang tắt</span>}
                  </h2>
                  <p className="mt-0.5 text-sm text-neutral-500">
                    {formatDayMonth(p.start_date)} – {formatDayMonth(p.end_date)}/{p.end_date.slice(0, 4)} · tối đa {formatMoney(max)}/người · ngày
                    trả {formatDayMonth(p.pay_date)}
                  </p>
                </div>
                {isAdmin && <ProgramEditor key={p.updated_at} program={p} />}
              </div>
              <p className="alert-info mt-3">
                <strong>Điều kiện:</strong>{" "}
                {p.rule === "stay_until_end"
                  ? `làm việc đến hết ngày ${formatDayMonth(p.end_date)}. Nghỉ việc trước ngày này thì không nhận khoản nào. Còn làm nhưng không chấm công ngày ${formatDayMonth(p.end_date)} thì Quản trị viên xét.`
                  : `vào làm lại từ ngày ${formatDayMonth(p.start_date)}. Không chấm công ngày này thì không nhận khoản nào.`}{" "}
                Tiền tính theo ngày có chấm công.
              </p>
              <p className="mt-3 text-sm text-neutral-600">
                Tổng đã đủ điều kiện: <strong className="tabular-nums text-neutral-900">{formatMoney(payable)}</strong>
              </p>
              {p.items.length === 0 ? (
                <p className="mt-3 text-sm text-neutral-500">Chưa có nhân viên.</p>
              ) : (
                <ul className="mt-2 divide-y divide-neutral-100">
                  {p.items.map((item) => (
                    <BonusEmployeeRow key={item.employee_id} program={p} item={item} canEdit={isAdmin} ended={today >= p.end_date} />
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
