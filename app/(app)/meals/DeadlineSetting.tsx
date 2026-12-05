"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { withNetworkGuard } from "@/lib/action-state";
import { setMealDeadline } from "./actions";

/** QTV đổi giờ hạn chót đăng ký / hủy suất ăn trong ngày. */
export default function DeadlineSetting({ deadline }: { deadline: string }) {
  const router = useRouter();
  const [value, setValue] = useState(deadline);
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  return (
    <section className="card mt-6 p-4">
      <h2 className="text-sm font-semibold text-neutral-700">⚙️ Hạn đăng ký suất ăn (QTV)</h2>
      <p className="mb-3 text-xs text-neutral-500">Nhân viên tự đăng ký / hủy suất ăn của ngày hôm đó trước giờ này. Áp dụng mọi chi nhánh. Thông báo đẩy: nhắc NV chưa đăng ký 1 tiếng trước hạn; đúng giờ chốt báo Quản lý + Bếp chính số suất từng món.</p>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          startTransition(async () => {
            const result = await withNetworkGuard(setMealDeadline)(value);
            setMessage({ ok: result.ok, text: result.message });
            if (result.ok) router.refresh();
          });
        }}
      >
        <input type="time" className="input w-32" aria-label="Hạn đăng ký" required value={value} onChange={(e) => setValue(e.target.value)} />
        <button type="submit" className="btn-primary" disabled={pending || value === deadline}>
          {pending ? "Đang lưu…" : "Lưu"}
        </button>
      </form>
      {message && <p role="status" className={`mt-2 ${message.ok ? "alert-success" : "alert-error"}`}>{message.text}</p>}
    </section>
  );
}
