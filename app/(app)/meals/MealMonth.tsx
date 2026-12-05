"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ABSENCE_LABELS, canSelfRegister, dayLabel, weekdayOf, type AbsenceReason } from "@/lib/meals";
import { withNetworkGuard } from "@/lib/action-state";
import { chooseMealDish, registerMeal, type SaveResult } from "./actions";

export type MonthDay = {
  date: string;
  /** eaters: số NV ăn món này (chỉ người xem công thức thấy) */
  dishes: { id: string; name: string; eaters: number | null }[];
  /** Các món mình đã bỏ (khi đã chọn Ăn) */
  mySkipped: string[];
  note: string | null;
  /** true = ăn, false = không ăn, null = chưa đăng ký */
  mine: boolean | null;
  /** Mình nghỉ phép / không có ca ngày này → không tính suất */
  myAbsence: AbsenceReason | null;
  /** NV có đi làm và bấm Ăn */
  eating: number;
  notEating: number;
  /** NV nghỉ / không có ca */
  absent: number;
  extra: number;
};

const SKIP_NOTE = "Vậy thì hôm nay ăn mì tôm hoặc bánh mì với trứng nha cưng ^^!";

type Props = {
  branchId: string;
  days: MonthDay[];
  today: string;
  nowTime: string;
  deadline: string;
  canRegister: boolean;
  manager: boolean;
  showCounts: boolean;
  staffCount: number;
};

/** Thực đơn cả tháng: mỗi ngày các món + nút Ăn / Không ăn; QL / Bếp chính thấy số suất. */
export default function MealMonth({ branchId, days, today, nowTime, deadline, canRegister, manager, showCounts, staffCount }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [busyDate, setBusyDate] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [showPast, setShowPast] = useState(false);
  /** Vừa bấm "Không ăn" thành công ở ngày nào ("none" = Không ăn tất cả) → hiện lời nhắn đỏ */
  const [skipNote, setSkipNote] = useState<string | null>(null);

  const open = (d: MonthDay) => d.dishes.length > 0 && !d.myAbsence && canSelfRegister(d.date, today, nowTime, deadline);
  const openDates = days.filter(open).map((d) => d.date);

  const run = (dates: string[], eating: boolean, busy: string) => {
    setBusyDate(busy);
    startTransition(async () => {
      const result: SaveResult = await withNetworkGuard(registerMeal)(branchId, dates, eating);
      setMessage(result.message ? { ok: result.ok, text: result.message } : null);
      setBusyDate(null);
      setSkipNote(result.ok && !eating ? busy : null);
      if (result.ok) router.refresh();
    });
  };

  const toggleDish = (date: string, dishId: string, eat: boolean) => {
    setBusyDate(`${date}:${dishId}`);
    startTransition(async () => {
      const result = await withNetworkGuard(chooseMealDish)(branchId, date, dishId, eat);
      setMessage(result.ok ? null : { ok: false, text: result.message });
      setBusyDate(null);
      setSkipNote(result.ok && "dayEating" in result && result.dayEating === false ? date : null);
      if (result.ok) router.refresh();
    });
  };

  const past = days.filter((d) => d.date < today);
  const visible = showPast ? days : days.filter((d) => d.date >= today);
  const detailHref = (date: string) => `/meals/day/${date}?branch=${branchId}`;

  return (
    <div className="space-y-3">
      {message && <p role="status" className={message.ok ? "alert-success" : "alert-error"}>{message.text}</p>}
      {skipNote === "none" && <p role="status" className="font-semibold text-red-600">{SKIP_NOTE}</p>}

      {canRegister && openDates.length > 1 && (
        <div className="card flex flex-wrap items-center gap-2 p-3">
          <p className="mr-auto text-sm text-neutral-600">Đăng ký nhanh {openDates.length} ngày còn mở:</p>
          <button type="button" className="btn-primary px-3 py-1.5 text-sm" disabled={pending} onClick={() => run(openDates, true, "all")}>
            {busyDate === "all" ? "Đang lưu…" : "🍚 Ăn tất cả"}
          </button>
          <button type="button" className="btn-secondary px-3 py-1.5 text-sm" disabled={pending} onClick={() => run(openDates, false, "none")}>
            {busyDate === "none" ? "Đang lưu…" : "Không ăn tất cả"}
          </button>
        </div>
      )}

      {past.length > 0 && (
        <button type="button" className="text-sm text-neutral-500 hover:underline" onClick={() => setShowPast(!showPast)}>
          {showPast ? "Ẩn các ngày đã qua" : `Hiện ${past.length} ngày đã qua`}
        </button>
      )}

      {visible.length === 0 && <p className="card p-8 text-center text-neutral-500">Tháng này đã qua.</p>}

      <ul className="space-y-2">
        {visible.map((d) => {
          const isToday = d.date === today;
          const isPast = d.date < today;
          const sunday = weekdayOf(d.date) === 0;
          const editable = canRegister && open(d);
          const hasMeal = d.dishes.length > 0;
          return (
            <li
              key={d.date}
              className={`card px-4 py-3 ${isToday ? "border-brand ring-1 ring-brand" : ""} ${isPast ? "opacity-60" : ""}`}
            >
              <div className="flex flex-wrap items-start gap-3">
                <div className="w-20 shrink-0">
                  <p className={`text-sm font-semibold ${sunday ? "text-red-600" : ""}`}>{dayLabel(d.date)}</p>
                  {isToday && <p className="text-xs font-medium text-brand">Hôm nay</p>}
                </div>

                <div className="min-w-0 flex-1 basis-48">
                  {hasMeal && canRegister && !d.myAbsence && d.mine === true ? (
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label={`Chọn món ${dayLabel(d.date)}`}>
                      {d.dishes.map((x) => {
                        const eat = !d.mySkipped.includes(x.id);
                        const label = (
                          <>
                            <span aria-hidden>{eat ? "✓" : "✕"}</span>
                            <span className={eat ? "" : "line-through"}>{x.name}</span>
                            {busyDate === `${d.date}:${x.id}` && <span>…</span>}
                          </>
                        );
                        const cls = `inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-sm ${
                          eat ? "border-green-300 bg-green-50 text-green-900" : "border-neutral-300 bg-neutral-100 text-neutral-500"
                        }`;
                        return editable ? (
                          <button
                            key={x.id}
                            type="button"
                            disabled={pending}
                            aria-pressed={eat}
                            title={eat ? "Bấm để bỏ món này" : "Bấm để ăn lại món này"}
                            className={cls}
                            onClick={() => toggleDish(d.date, x.id, !eat)}
                          >
                            {label}
                          </button>
                        ) : (
                          <span key={x.id} className={cls}>{label}</span>
                        );
                      })}
                    </div>
                  ) : hasMeal ? (
                    <p className="text-sm">{d.dishes.map((x) => x.name).join(" · ")}</p>
                  ) : (
                    <p className="text-sm text-neutral-400">Chưa có thực đơn / không nấu</p>
                  )}
                  {d.note && <p className="text-xs text-neutral-500">📝 {d.note}</p>}
                  {skipNote === d.date && d.mine === false && (
                    <p role="status" className="mt-1 text-sm font-semibold text-red-600">{SKIP_NOTE}</p>
                  )}
                  {showCounts && hasMeal && (
                    <p className="mt-1 text-xs text-neutral-600">
                      🍚 <strong>{d.eating + d.extra}</strong> suất ({d.eating} NV{d.extra ? ` + ${d.extra} thêm` : ""}) · {d.notEating} không ăn ·{" "}
                      {d.absent > 0 && `${d.absent} nghỉ / không ca · `}
                      {Math.max(0, staffCount - d.eating - d.notEating - d.absent)} chưa đăng ký
                      {d.dishes.some((x) => x.eaters !== null && x.eaters !== d.eating) && (
                        <span className="block">
                          Theo món: {d.dishes.map((x) => `${x.name} ${(x.eaters ?? 0) + d.extra}`).join(" · ")}
                        </span>
                      )}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {hasMeal && canRegister && (
                    d.myAbsence ? (
                      <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-medium text-sky-800">
                        {ABSENCE_LABELS[d.myAbsence]} · không tính suất
                      </span>
                    ) : editable ? (
                      <div className="inline-flex overflow-hidden rounded-lg border border-neutral-300 text-sm" role="group" aria-label={`Đăng ký ${dayLabel(d.date)}`}>
                        <button
                          type="button"
                          disabled={pending}
                          aria-pressed={d.mine === true}
                          className={`px-3 py-1.5 font-medium ${d.mine === true ? "bg-brand text-brand-fg" : "bg-white text-neutral-700"}`}
                          onClick={() => d.mine !== true && run([d.date], true, d.date)}
                        >
                          {busyDate === d.date ? "…" : "Ăn"}
                        </button>
                        <button
                          type="button"
                          disabled={pending}
                          aria-pressed={d.mine === false}
                          className={`border-l border-neutral-300 px-3 py-1.5 font-medium ${d.mine === false ? "bg-neutral-700 text-white" : "bg-white text-neutral-700"}`}
                          onClick={() => d.mine !== false && run([d.date], false, d.date)}
                        >
                          Không ăn
                        </button>
                      </div>
                    ) : (
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                          d.mine === true ? "bg-green-100 text-green-800" : d.mine === false ? "bg-neutral-200 text-neutral-700" : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {d.mine === true ? "Ăn" : d.mine === false ? "Không ăn" : "Chưa đăng ký"} · đã khóa
                      </span>
                    )
                  )}
                  {(manager || showCounts) && (
                    <Link href={detailHref(d.date)} className="text-sm text-neutral-600 hover:underline">
                      {manager && !hasMeal ? "Xếp món →" : "Chi tiết →"}
                    </Link>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
