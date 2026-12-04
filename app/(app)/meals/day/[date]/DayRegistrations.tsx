"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { withNetworkGuard } from "@/lib/action-state";
import { ABSENCE_LABELS, type AbsenceReason } from "@/lib/meals";
import { registerMeal } from "../../actions";

type Person = { id: string; name: string; role: string; eating: boolean | null; absence: AbsenceReason | null };

/** Danh sách nhân viên ăn / không ăn / chưa đăng ký; QTV / QL sửa hộ (không giới hạn giờ). */
export default function DayRegistrations({ branchId, date, people, canEdit }: { branchId: string; date: string; people: Person[]; canEdit: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const set = (employeeId: string, eating: boolean) => {
    setBusy(employeeId);
    startTransition(async () => {
      const result = await withNetworkGuard(registerMeal)(branchId, [date], eating, employeeId);
      setMessage(result.ok ? null : result.message);
      setBusy(null);
      if (result.ok) router.refresh();
    });
  };

  const groups: { title: string; list: Person[]; className: string }[] = [
    { title: "Ăn", list: people.filter((p) => !p.absence && p.eating === true), className: "text-green-800" },
    { title: "Chưa đăng ký", list: people.filter((p) => !p.absence && p.eating === null), className: "text-amber-800" },
    { title: "Không ăn", list: people.filter((p) => !p.absence && p.eating === false), className: "text-neutral-600" },
    { title: "Nghỉ / không có ca — tự động không tính suất", list: people.filter((p) => p.absence), className: "text-sky-800" },
  ];

  return (
    <section className="card overflow-hidden">
      <h2 className="border-b border-neutral-100 bg-neutral-50 px-4 py-2 text-sm font-semibold text-neutral-600">
        Nhân viên đăng ký {canEdit && <span className="font-normal">· bấm để sửa hộ</span>}
      </h2>
      {message && <p role="status" className="alert-error m-3">{message}</p>}
      {people.length === 0 && <p className="p-4 text-sm text-neutral-500">Chi nhánh chưa có nhân viên.</p>}
      {groups.map(
        (g) =>
          g.list.length > 0 && (
            <div key={g.title}>
              <p className={`px-4 pt-3 text-xs font-semibold uppercase ${g.className}`}>
                {g.title} ({g.list.length})
              </p>
              <ul className="divide-y divide-neutral-100">
                {g.list.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                    <div>
                      <p className="text-sm font-medium">{p.name}</p>
                      <p className="text-xs text-neutral-500">
                        {p.role}
                        {p.absence && ` · ${ABSENCE_LABELS[p.absence]}${p.eating === true ? " (đã bấm Ăn)" : ""}`}
                      </p>
                    </div>
                    {canEdit && !p.absence && (
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          disabled={pending || p.eating === true}
                          className="rounded-md border border-neutral-300 px-2.5 py-1 text-xs font-medium disabled:opacity-40"
                          onClick={() => set(p.id, true)}
                        >
                          {busy === p.id ? "…" : "Ăn"}
                        </button>
                        <button
                          type="button"
                          disabled={pending || p.eating === false}
                          className="rounded-md border border-neutral-300 px-2.5 py-1 text-xs font-medium disabled:opacity-40"
                          onClick={() => set(p.id, false)}
                        >
                          Không ăn
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )
      )}
    </section>
  );
}
