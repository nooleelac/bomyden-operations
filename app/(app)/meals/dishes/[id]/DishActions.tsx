"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { withNetworkGuard } from "@/lib/action-state";
import { deleteDish, setDishActive } from "../../actions";

/** QTV / QL: ngừng dùng / dùng lại / xóa món. */
export default function DishActions({ id, active }: { id: string; active: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  return (
    <div className="mt-6 flex flex-wrap items-center gap-3">
      <button
        type="button"
        className="btn-secondary"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const r = await withNetworkGuard(setDishActive)(id, !active);
            setMessage({ ok: r.ok, text: r.message });
            if (r.ok) router.refresh();
          })
        }
      >
        {active ? "Ngừng dùng món" : "Dùng lại món"}
      </button>
      <button
        type="button"
        className="text-sm text-red-600 hover:underline disabled:opacity-50"
        disabled={pending}
        onClick={() =>
          confirm("Xóa hẳn món này? (chỉ được khi món chưa từng có trong thực đơn)") &&
          startTransition(async () => {
            const r = await withNetworkGuard(deleteDish)(id);
            if (r.ok) {
              router.push("/meals/dishes");
              router.refresh();
            } else setMessage({ ok: false, text: r.message });
          })
        }
      >
        Xóa món
      </button>
      {message && <p role="status" className={message.ok ? "alert-success" : "alert-error"}>{message.text}</p>}
    </div>
  );
}
