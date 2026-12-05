"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { errorMessage, printReceipt } from "@/lib/printer/print";
import type { Receipt } from "@/lib/printer/receipt";
import { describePrinter, usePrinterSettings } from "@/lib/printer/settings";

type Props = {
  branchId: string;
  from: string;
  to: string;
  part: "all" | "market" | "cook";
  servings: number | null;
  registered: { date: string; servings: number }[];
  /** Phiếu dạng khối để in thẳng qua Bluetooth / Wi-Fi */
  receipt: Receipt;
};

const PARTS = [
  { value: "all", label: "Đi chợ + nấu" },
  { value: "market", label: "Chỉ phiếu đi chợ" },
  { value: "cook", label: "Chỉ phiếu nấu" },
] as const;

/** Thanh điều khiển trên màn hình (không in ra): chọn phần in, số suất, bấm In. */
export default function PrintToolbar({ branchId, from, to, part, servings, registered, receipt }: Props) {
  const router = useRouter();
  const printer = usePrinterSettings();
  const [printing, setPrinting] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const doPrint = async () => {
    setError("");
    setDone("");
    setPrinting("Đang in…");
    try {
      await printReceipt(receipt, {
        settings: printer,
        label: "Phiếu cơm " + from,
        onProgress: (p) => setPrinting(`Đang gửi ${p}%…`),
        onStatus: setPrinting,
      });
      if (printer.mode !== "system") setDone("✅ Đã in xong.");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPrinting(null);
    }
  };
  const [s, setS] = useState(servings ? String(servings) : "");
  const go = (patch: Record<string, string>) => {
    const q = new URLSearchParams({ branch: branchId, from, to, part, ...(servings && { s: String(servings) }), ...patch });
    if (!q.get("s")) q.delete("s");
    router.replace(`/print/meals?${q}`);
  };
  const regTotal = registered.reduce((sum, d) => sum + d.servings, 0);

  return (
    <div className="no-print sticky top-0 z-10 border-b border-neutral-200 bg-white/95 px-4 py-3 shadow-sm backdrop-blur">
      <div className="mx-auto flex max-w-xl flex-wrap items-center gap-2 text-sm">
        <Link href={`/meals/market?branch=${branchId}&from=${from}&to=${to}`} className="text-neutral-500 hover:underline">← Quay lại</Link>
        <select className="input w-auto py-1.5" aria-label="Phần cần in" value={part} onChange={(e) => go({ part: e.target.value })}>
          {PARTS.map((p) => (
            <option key={p.value} value={p.value}>{p.label}</option>
          ))}
        </select>
        <form
          className="flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            go({ s });
          }}
        >
          <input
            type="number"
            min={1}
            max={500}
            className="input w-20 py-1.5"
            placeholder={String(regTotal)}
            aria-label="Số suất in"
            value={s}
            onChange={(e) => setS(e.target.value)}
          />
          <button type="submit" className="btn-secondary px-3 py-1.5">Đổi suất</button>
        </form>
        <button type="button" className="btn-primary ml-auto px-4 py-1.5" disabled={printing !== null} onClick={doPrint}>
          {printing ?? "🖨️ In"}
        </button>
      </div>
      <p className="mx-auto mt-1 flex max-w-xl flex-wrap items-center gap-x-2 text-xs">
        <span className="text-neutral-500">Máy in:</span>
        <span className="font-medium">{describePrinter(printer)}</span>
        <Link href="/settings/printer" className="text-neutral-500 underline">Cài đặt máy in</Link>
      </p>
      {error && <p className="alert-error mx-auto mt-2 max-w-xl text-sm" role="alert">{error}</p>}
      {done && <p className="alert-success mx-auto mt-2 max-w-xl text-sm" role="status">{done}</p>}
      <p className="mx-auto mt-1 max-w-xl text-xs text-neutral-500">
        Số suất theo đăng ký: {registered.length ? registered.map((d) => d.servings).join(" + ") : 0}
        {servings ? ` → đang in theo ${servings} suất/ngày` : ""}.
        {printer.mode === "system" && " Khi in: chọn máy in hóa đơn, khổ giấy 80 mm, lề “Không”, tỉ lệ 100%, tắt “Đầu trang và chân trang”."}
      </p>
    </div>
  );
}
