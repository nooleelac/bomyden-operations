"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";

/**
 * Khung cuộn của app: nội dung cuộn trong khung này thay vì cuộn cả trang.
 *
 * Lý do: Safari iOS 26 có lỗi sau khi bàn phím / bảng chọn (select) đóng, khung nhìn bị lệch
 * (visualViewport.offsetTop không về 0) nên các thanh `position: fixed` (menu dưới, nút Lưu, thông báo)
 * bị kẹt giữa màn hình. Khi trang (document) không cuộn, lỗi không xảy ra.
 * Xem https://developer.apple.com/forums/thread/800125 — https://bugs.webkit.org/show_bug.cgi?id=297779
 *
 * Vì không còn cuộn cả trang, khung này tự làm việc trình duyệt vẫn làm: lên đầu trang khi chuyển trang,
 * giữ vị trí cuộn khi bấm Quay lại.
 */
export default function ScrollShell({ className, children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  const popped = useRef(false);
  /** Trang đang hiển thị (sự kiện cuộn có thể đến trễ sau khi địa chỉ đã đổi → không dùng location) */
  const pageKey = useRef<string | null>(null);
  const keyOf = () => `scroll:${location.pathname}${location.search}`;

  // Lưu vị trí cuộn theo từng địa chỉ (để Quay lại về đúng chỗ)
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const save = () => {
      // Chốt trang + vị trí ngay lúc cuộn (ghi trễ để đỡ tốn)
      const key = pageKey.current ?? keyOf();
      const top = Math.round(el.scrollTop);
      clearTimeout(t);
      t = setTimeout(() => {
        try {
          sessionStorage.setItem(key, String(top));
        } catch {
          /* bỏ qua */
        }
      }, 120);
    };
    let popTimer: ReturnType<typeof setTimeout> | undefined;
    const onPop = () => {
      popped.current = true;
      // Quay lại mà không đổi trang (chỉ đổi bộ lọc) → không có gì dùng cờ này, tự xóa
      clearTimeout(popTimer);
      popTimer = setTimeout(() => (popped.current = false), 1000);
    };
    el.addEventListener("scroll", save, { passive: true });
    window.addEventListener("popstate", onPop);
    return () => {
      clearTimeout(t);
      clearTimeout(popTimer);
      el.removeEventListener("scroll", save);
      window.removeEventListener("popstate", onPop);
    };
  }, []);

  // Sang trang khác → lên đầu; Quay lại / Tiến tới → về vị trí cũ (đổi bộ lọc trên cùng trang thì giữ nguyên)
  const first = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    pageKey.current = keyOf();
    if (first.current) {
      first.current = false;
      return;
    }
    const key = pageKey.current;
    // Next.js có thể vẽ trang mới ngay trong sự kiện "popstate" (Quay lại), trước khi mình nhận được sự kiện đó
    // → đợi một nhịp để biết chắc đây là Quay lại / Tiến tới hay sang trang mới.
    const decide = setTimeout(() => {
      if (!popped.current) {
        el.scrollTo({ top: 0 });
        return;
      }
      popped.current = false;
      let saved = 0;
      try {
        saved = Number(sessionStorage.getItem(key)) || 0;
      } catch {
        /* bỏ qua */
      }
      // Nội dung trang cũ có thể hiện chậm (chưa đủ cao để cuộn tới) → thử lại vài lần
      [0, 80, 250, 600].forEach((ms) =>
        setTimeout(() => {
          if (Math.abs(el.scrollTop - saved) > 2) el.scrollTo({ top: saved });
        }, ms)
      );
    }, 0);
    return () => clearTimeout(decide);
  }, [pathname]);

  // Phòng hờ: bàn phím / bảng chọn đóng mà trang vẫn bị đẩy lệch → kéo về đúng chỗ
  useEffect(() => {
    const reset = () => {
      setTimeout(() => {
        const a = document.activeElement;
        const typing = a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || a instanceof HTMLSelectElement;
        if (!typing && (window.scrollY !== 0 || document.documentElement.scrollTop !== 0)) window.scrollTo(0, 0);
      }, 150);
    };
    document.addEventListener("focusout", reset);
    window.visualViewport?.addEventListener("resize", reset);
    return () => {
      document.removeEventListener("focusout", reset);
      window.visualViewport?.removeEventListener("resize", reset);
    };
  }, []);

  return (
    <div id="app-scroll" ref={ref} className={className}>
      {children}
    </div>
  );
}
