"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { withNetworkGuard } from "@/lib/action-state";
import { dayLabel } from "@/lib/meals";
import { copyMealWeek, setDayDishes, setDayExtra, type SaveResult } from "../../actions";

type Dish = { id: string; name: string; category: string | null; active: boolean };

type Props = {
  branchId: string;
  date: string;
  selected: string[];
  dishes: Dish[];
  extra: number;
  note: string;
  weekMonday: string;
  monthEnd: string;
};

/** QTV / QL: chọn món cho ngày, suất thêm, ghi chú, chép tuần này sang các tuần sau. */
export default function DayMenuEditor({ branchId, date, selected, dishes, extra, note, weekMonday, monthEnd }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [picked, setPicked] = useState<string[]>(selected);
  const [search, setSearch] = useState("");
  const [extraValue, setExtraValue] = useState(String(extra));
  const [noteValue, setNoteValue] = useState(note);

  const run = (action: () => Promise<SaveResult>) =>
    startTransition(async () => {
      const result = await withNetworkGuard(action)();
      setMessage(result.message ? { ok: result.ok, text: result.message } : null);
      if (result.ok) router.refresh();
    });

  const changed = picked.join() !== selected.join();
  const term = search.trim().toLocaleLowerCase("vi");
  const options = dishes.filter(
    (d) => (d.active || picked.includes(d.id)) && (!term || d.name.toLocaleLowerCase("vi").includes(term) || picked.includes(d.id))
  );
  const nameOf = (id: string) => dishes.find((d) => d.id === id)?.name ?? "?";
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <section className="card mb-4 p-4">
      <h2 className="text-sm font-semibold text-neutral-700">✏️ Sửa thực đơn ngày (QTV / Quản lý)</h2>
      <p className="text-xs text-neutral-500">Mỗi bữa 2 món: 1 món mặn + 1 món canh hoặc rau xào (ngày ăn món nước thì chỉ 1 món).</p>
      {message && <p role="status" className={`mt-2 ${message.ok ? "alert-success" : "alert-error"}`}>{message.text}</p>}

      {dishes.length === 0 ? (
        <p className="mt-2 text-sm text-neutral-500">
          Chưa có món nào trong thư viện. <Link href="/meals/dishes/new" className="font-medium underline">Thêm món & công thức</Link> trước.
        </p>
      ) : (
        <>
          <p className="mt-2 text-xs text-neutral-500">Đã chọn: {picked.length ? picked.map(nameOf).join(" · ") : "chưa có món (ngày không nấu)"}</p>
          <input
            className="input mt-2"
            placeholder="Tìm món…"
            aria-label="Tìm món"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="mt-2 flex max-h-64 flex-wrap gap-2 overflow-y-auto">
            {options.map((d) => {
              const on = picked.includes(d.id);
              return (
                <button
                  key={d.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(d.id)}
                  className={`rounded-full border px-3 py-1.5 text-sm ${on ? "border-brand bg-brand text-brand-fg" : "border-neutral-300 bg-white text-neutral-700"}`}
                >
                  {on ? "✓ " : ""}
                  {d.name}
                  {d.category && <span className="opacity-70"> · {d.category}</span>}
                </button>
              );
            })}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="btn-primary" disabled={pending || !changed} onClick={() => run(() => setDayDishes(branchId, date, picked))}>
              {pending ? "Đang lưu…" : "Lưu thực đơn"}
            </button>
            {changed && (
              <button type="button" className="btn-secondary" disabled={pending} onClick={() => setPicked(selected)}>
                Hoàn tác
              </button>
            )}
            <Link href="/meals/dishes/new" className="btn-secondary">+ Món mới</Link>
          </div>
        </>
      )}

      <form
        className="mt-5 grid gap-2 border-t border-neutral-100 pt-4 sm:grid-cols-[8rem_1fr_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => setDayExtra(branchId, date, Number(extraValue || 0), noteValue));
        }}
      >
        <label className="text-sm">
          <span className="mb-1 block text-neutral-600">Suất thêm</span>
          <input type="number" min={0} max={500} step={1} className="input" value={extraValue} onChange={(e) => setExtraValue(e.target.value)} />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-neutral-600">Ghi chú ngày (NV thấy)</span>
          <input className="input" maxLength={500} placeholder="VD: có khách, nấu thêm 3 suất" value={noteValue} onChange={(e) => setNoteValue(e.target.value)} />
        </label>
        <button type="submit" className="btn-secondary" disabled={pending}>Lưu</button>
      </form>

      <div className="mt-5 border-t border-neutral-100 pt-4">
        <p className="text-sm text-neutral-600">
          <strong>Thực đơn cố định theo tuần:</strong> xếp đủ món cho tuần từ {dayLabel(weekMonday)}, rồi chép sang các tuần sau đến hết tháng
          (chỉ điền ngày còn trống, không ghi đè).
        </p>
        <button
          type="button"
          className="btn-secondary mt-2"
          disabled={pending || monthEnd < weekMonday}
          onClick={() =>
            confirm(`Chép thực đơn tuần từ ${dayLabel(weekMonday)} sang các tuần sau đến ${dayLabel(monthEnd)}?`) &&
            run(() => copyMealWeek(branchId, weekMonday, monthEnd))
          }
        >
          📋 Chép tuần này đến hết tháng
        </button>
      </div>
    </section>
  );
}
