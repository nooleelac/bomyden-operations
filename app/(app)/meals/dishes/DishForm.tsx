"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { withNetworkGuard } from "@/lib/action-state";
import { saveDish } from "../actions";

type Ing = { key: number; name: string; quantity: string; unit: string; note: string };

type Props = {
  id: string | null;
  initial: { name: string; category: string; instructions: string };
  ingredients: { name: string; quantity: number; unit: string; note: string | null }[];
  categories: string[];
};

let seq = 0;
const blank = (): Ing => ({ key: ++seq, name: "", quantity: "", unit: "", note: "" });

/** Thêm / sửa món: tên, loại, nguyên liệu cho 1 suất, cách nấu. */
export default function DishForm({ id, initial, ingredients, categories }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState(initial);
  const [rows, setRows] = useState<Ing[]>(() =>
    ingredients.length
      ? ingredients.map((i) => ({ key: ++seq, name: i.name, quantity: String(i.quantity), unit: i.unit, note: i.note ?? "" }))
      : [blank(), blank(), blank()]
  );

  const update = (key: number, patch: Partial<Ing>) => setRows((r) => r.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  const submit = () => {
    const filled = rows.filter((r) => r.name.trim() || r.quantity.trim() || r.unit.trim());
    const bad = filled.find((r) => !r.name.trim() || !r.unit.trim() || !(Number(r.quantity.replace(",", ".")) > 0));
    if (bad) {
      setError(`Nguyên liệu "${bad.name || "(chưa có tên)"}": cần đủ tên, lượng (> 0) và đơn vị.`);
      return;
    }
    startTransition(async () => {
      const result = await withNetworkGuard(saveDish)(
        id,
        form,
        filled.map((r) => ({ name: r.name, quantity: Number(r.quantity.replace(",", ".")), unit: r.unit, note: r.note }))
      );
      if (!result.ok) {
        setError(result.message);
        return;
      }
      router.push(`/meals/dishes/${result.id}`);
      router.refresh();
    });
  };

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        submit();
      }}
    >
      {error && <p role="alert" className="alert-error">{error}</p>}

      <section className="card grid gap-3 p-4 sm:grid-cols-[1fr_14rem]">
        <label className="text-sm">
          <span className="mb-1 block font-medium text-neutral-700">Tên món *</span>
          <input className="input" required maxLength={150} placeholder="VD: Thịt kho trứng" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        <label className="text-sm">
          <span className="mb-1 block font-medium text-neutral-700">Loại món</span>
          <input
            className="input"
            list="meal-categories"
            maxLength={50}
            placeholder="Món mặn, Canh, Rau…"
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value })}
          />
          <datalist id="meal-categories">
            {[...new Set(["Món mặn", "Canh", "Rau / xào", "Tráng miệng", ...categories])].map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </label>
      </section>

      <section className="card p-4">
        <h2 className="text-sm font-semibold text-neutral-700">Nguyên liệu cho 1 suất</h2>
        <p className="mb-3 text-xs text-neutral-500">VD: Thịt ba chỉ 80 g · Trứng vịt 1 quả · Nước mắm 10 ml. Cùng tên + đơn vị ở các món sẽ được cộng dồn khi đi chợ.</p>
        <div className="space-y-2">
          {rows.map((r, index) => (
            <div key={r.key} className="grid grid-cols-[1fr_5rem_5rem_auto] gap-2 sm:grid-cols-[1fr_6rem_6rem_12rem_auto]">
              <input className="input" aria-label={`Nguyên liệu ${index + 1}`} placeholder="Tên nguyên liệu" maxLength={150} value={r.name} onChange={(e) => update(r.key, { name: e.target.value })} />
              <input className="input" aria-label={`Lượng ${index + 1}`} inputMode="decimal" placeholder="Lượng" value={r.quantity} onChange={(e) => update(r.key, { quantity: e.target.value })} />
              <input className="input" aria-label={`Đơn vị ${index + 1}`} placeholder="g, quả…" maxLength={20} value={r.unit} onChange={(e) => update(r.key, { unit: e.target.value })} />
              <input className="input hidden sm:block" aria-label={`Ghi chú ${index + 1}`} placeholder="Ghi chú (tùy chọn)" maxLength={200} value={r.note} onChange={(e) => update(r.key, { note: e.target.value })} />
              <button type="button" className="px-2 text-red-600" aria-label="Bỏ dòng" onClick={() => setRows((x) => x.filter((y) => y.key !== r.key))}>
                ✕
              </button>
            </div>
          ))}
        </div>
        <button type="button" className="btn-secondary mt-3 px-3 py-1.5 text-sm" onClick={() => setRows((x) => [...x, blank()])}>
          + Thêm nguyên liệu
        </button>
      </section>

      <section className="card p-4">
        <label className="text-sm">
          <span className="mb-1 block font-semibold text-neutral-700">Cách nấu</span>
          <textarea
            className="input min-h-40"
            maxLength={5000}
            placeholder={"1. Sơ chế…\n2. Ướp…\n3. Kho lửa nhỏ 30 phút…"}
            value={form.instructions}
            onChange={(e) => setForm({ ...form, instructions: e.target.value })}
          />
        </label>
      </section>

      <div className="flex gap-2">
        <button type="submit" className="btn-primary" disabled={pending}>{pending ? "Đang lưu…" : "Lưu món"}</button>
        <button type="button" className="btn-secondary" disabled={pending} onClick={() => router.back()}>Hủy</button>
      </div>
    </form>
  );
}
