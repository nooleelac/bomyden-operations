"use client";

import { useState } from "react";
import { formatQty, type ShoppingLine } from "@/lib/meals";

/** Danh sách nguyên liệu cần mua: tích "đã mua" khi đi chợ (chỉ trên máy này), in được. */
export default function ShoppingChecklist({ lines }: { lines: ShoppingLine[] }) {
  const [bought, setBought] = useState<Set<string>>(new Set());
  const key = (l: ShoppingLine) => `${l.name}|${l.unit}`;
  const toggle = (k: string) =>
    setBought((s) => {
      const next = new Set(s);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  if (lines.length === 0) return <p className="card p-6 text-center text-neutral-500">Các món chưa có nguyên liệu.</p>;

  return (
    <section className="card overflow-hidden">
      <div className="flex items-center justify-between gap-2 border-b border-neutral-100 bg-neutral-50 px-4 py-2">
        <h2 className="text-sm font-semibold text-neutral-600">
          Cần mua ({lines.length}) {bought.size > 0 && <span className="font-normal">· đã mua {bought.size}</span>}
        </h2>
        <button type="button" className="text-sm text-neutral-600 hover:underline print:hidden" onClick={() => window.print()}>
          🖨️ In
        </button>
      </div>
      <ul className="divide-y divide-neutral-100">
        {lines.map((l) => {
          const k = key(l);
          const done = bought.has(k);
          return (
            <li key={k}>
              <label className="flex cursor-pointer items-center gap-3 px-4 py-2.5">
                <input type="checkbox" className="h-5 w-5 shrink-0" checked={done} onChange={() => toggle(k)} />
                <span className={`min-w-0 flex-1 ${done ? "text-neutral-400 line-through" : ""}`}>
                  <span className="font-medium">{l.name}</span>
                  <span className="block truncate text-xs text-neutral-500">{l.usedIn.join(", ")}</span>
                </span>
                <span className={`shrink-0 whitespace-nowrap font-semibold ${done ? "text-neutral-400" : ""}`}>
                  {formatQty(l.quantity)} {l.unit}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
