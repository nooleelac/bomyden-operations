"use client";

import { startTransition, useState } from "react";
import ActionForm from "@/components/ActionForm";
import Dialog from "@/components/Dialog";
import SubmitButton from "@/components/SubmitButton";
import { useFormAction } from "@/components/useFormAction";
import { formatDayMonth, formatMoney, type BonusItem, type BonusProgram, type BonusStatus } from "@/lib/payroll";
import { formatDateTime } from "@/lib/time";
import { saveBonusProgram, setBonusDecision, setBonusPaid } from "../actions";

const STATUS: Record<BonusStatus, { label: string; className: string }> = {
  pending: { label: "Đang tích lũy", className: "bg-neutral-100 text-neutral-600" },
  eligible: { label: "Đủ điều kiện", className: "bg-emerald-50 text-emerald-700" },
  review: { label: "⚠ Cần xét", className: "bg-amber-50 text-amber-800" },
  failed: { label: "Không đủ điều kiện", className: "bg-red-50 text-red-700" },
};

const WEEKDAYS = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const weekday = (day: string) => WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()];

export function BonusEmployeeRow({
  program,
  item,
  canEdit,
  ended,
}: {
  program: BonusProgram;
  item: BonusItem;
  canEdit: boolean;
  ended: boolean;
}) {
  const [open, setOpen] = useState(false);
  const paid = item.paid_amount !== null;
  const [payState, pay, paying] = useFormAction(setBonusPaid.bind(null, program.id, item.employee_id, !paid));
  const [state, decide, deciding] = useFormAction(setBonusDecision.bind(null, program.id, item.employee_id), () => setOpen(false));
  const editable = canEdit && !item.locked;

  const togglePaid = () => {
    const question = paid
      ? `Bỏ đánh dấu đã trả ${formatMoney(item.paid_amount ?? 0)} cho ${item.full_name}? Khoản này sẽ được trả trong phiếu lương.`
      : `Xác nhận ĐÃ TRẢ ${formatMoney(item.amount)} cho ${item.full_name}? Phiếu lương sẽ trừ lại khoản này để không trả trùng.`;
    if (window.confirm(question)) startTransition(() => pay(new FormData()));
  };

  return (
    <li className="py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 font-medium">
            {item.full_name}
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS[item.status].className}`}>{STATUS[item.status].label}</span>
            {paid && <span className="rounded-full bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-700">Đã trả</span>}
          </p>
          <p className="mt-0.5 text-xs text-neutral-500">{item.reason}</p>
          {item.days.length > 0 && (
            <p className="mt-0.5 text-xs text-neutral-500">
              {item.days.length} ngày: {item.days.map((d) => formatDayMonth(d.date)).join(", ")}
            </p>
          )}
          {paid && item.paid_at && (
            <p className="mt-0.5 text-xs text-sky-700">Đã trả {formatMoney(item.paid_amount ?? 0)} lúc {formatDateTime(item.paid_at)}</p>
          )}
          {!item.has_profile && <p className="mt-0.5 text-xs text-amber-700">Chưa có hồ sơ lương nên không có phiếu lương — trả riêng khoản này.</p>}
          {item.locked && <p className="mt-0.5 text-xs text-neutral-500">Phiếu lương kỳ này đã chốt.</p>}
        </div>
        <span className={`shrink-0 font-bold tabular-nums ${item.status === "failed" ? "text-neutral-400 line-through" : ""}`}>
          {formatMoney(item.accrued)}
        </span>
      </div>

      {editable && (
        <div className="mt-2 flex flex-wrap gap-2">
          {(paid || (ended && program.is_active && item.amount > 0)) && (
            <button type="button" disabled={paying} onClick={togglePaid} className="btn-secondary px-3 py-1.5 text-sm">
              {paying ? "Đang lưu..." : paid ? "Bỏ đánh dấu đã trả" : "Đánh dấu đã trả"}
            </button>
          )}
          {!paid && (
            <button type="button" onClick={() => setOpen(true)} className="btn-secondary px-3 py-1.5 text-sm">
              Xét điều kiện
            </button>
          )}
        </div>
      )}
      {payState.message && !payState.ok && <p role="status" className="alert-error mt-2">{payState.message}</p>}

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={`Xét điều kiện · ${item.full_name}`}
        description={`${program.name}: ${formatMoney(item.accrued)} · ${item.reason}`}
      >
        <ActionForm action={decide} className="space-y-4">
          <fieldset className="space-y-2 text-sm">
            <legend className="sr-only">Kết quả xét</legend>
            {[
              { value: "auto", label: "Theo điều kiện tự động" },
              { value: "eligible", label: "Đặc cách: đủ điều kiện nhận thưởng" },
              { value: "excluded", label: "Loại: không nhận thưởng" },
            ].map((o) => (
              <label key={o.value} className="flex items-center gap-2 rounded-lg border border-neutral-200 p-3">
                <input type="radio" name="decision" value={o.value} defaultChecked={(item.decision ?? "auto") === o.value} />
                {o.label}
              </label>
            ))}
          </fieldset>
          <div>
            <label htmlFor="bonus-note" className="mb-1 block text-sm font-medium text-neutral-700">Lý do (bắt buộc khi đặc cách / loại)</label>
            <input id="bonus-note" name="note" maxLength={300} defaultValue={item.note ?? ""} className="input" />
          </div>
          {state.message && !state.ok && <p role="status" className="alert-error">{state.message}</p>}
          <div className="flex justify-end">
            <SubmitButton pending={deciding} pendingText="Đang lưu...">Lưu</SubmitButton>
          </div>
        </ActionForm>
      </Dialog>
    </li>
  );
}

export function ProgramEditor({ program }: { program: BonusProgram }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useFormAction(saveBonusProgram.bind(null, program.id), () => setOpen(false));
  const days = Object.entries(program.day_amounts).sort(([a], [b]) => a.localeCompare(b));

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="btn-secondary px-3 py-1.5 text-sm">Sửa mức thưởng</button>
      <Dialog open={open} onClose={() => setOpen(false)} title={program.name} description="Nhập 0 để bỏ một ngày. Phiếu lương đã chốt không thay đổi.">
        <ActionForm action={action} className="space-y-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {days.map(([day, amount]) => (
              <div key={day} className="flex items-center gap-3">
                <label htmlFor={`day-${day}`} className="w-20 shrink-0 text-sm font-medium">{weekday(day)} {formatDayMonth(day)}</label>
                <input id={`day-${day}`} name={`day_${day}`} inputMode="numeric" defaultValue={amount} className="input" />
              </div>
            ))}
          </div>
          <div className="border-t border-neutral-100 pt-4">
            <p className="mb-2 text-sm font-medium text-neutral-700">Thêm ngày thưởng</p>
            <div className="grid grid-cols-2 gap-3">
              <input type="date" name="new_date" aria-label="Ngày thưởng mới" min={program.start_date} max={program.end_date} className="input" />
              <input name="new_amount" aria-label="Số tiền ngày mới" inputMode="numeric" placeholder="Số tiền (đ)" className="input" />
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="is_active" defaultChecked={program.is_active} />
            Đang áp dụng (tự cộng vào phiếu lương)
          </label>
          {state.message && !state.ok && <p role="status" className="alert-error">{state.message}</p>}
          <div className="flex justify-end">
            <SubmitButton pending={pending} pendingText="Đang lưu...">Lưu</SubmitButton>
          </div>
        </ActionForm>
      </Dialog>
    </>
  );
}
