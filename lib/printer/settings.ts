"use client";

import { useSyncExternalStore } from "react";

/**
 * Cài đặt máy in lưu trên TỪNG THIẾT BỊ (localStorage): mỗi điện thoại / máy tính tự ghép máy in của nó,
 * nên không lưu vào CSDL.
 */
export type PrinterMode = "system" | "station" | "bluetooth" | "network";

export type PrinterSettings = {
  mode: PrinterMode;
  /** Khổ giấy: 58 mm (384 điểm) hoặc 80 mm (576 điểm) */
  paper: 58 | 80;
  /** Máy có dao cắt giấy tự động */
  autoCut: boolean;
  /** Số dòng đẩy giấy trước khi cắt */
  feedLines: number;
  copies: number;
  /** Cỡ chữ: phóng to toàn bộ phiếu */
  scale: 1 | 1.15 | 1.3;
  bluetooth: {
    /** Tên & id thiết bị đã ghép (id do trình duyệt cấp, chỉ dùng để nhận lại máy cũ) */
    name: string;
    id: string;
    /** Gửi chậm từng gói nhỏ — bật khi in bị mất chữ / đứt đoạn */
    slow: boolean;
  };
  /** Trạm in (máy tính Windows ở quán gửi lệnh tới máy in LAN cổng 9100) */
  station: { id: string; name: string };
  network: {
    host: string;
    port: number;
    https: boolean;
    /** Mã thiết bị ePOS, mặc định local_printer */
    deviceId: string;
  };
};

export const DEFAULT_PRINTER: PrinterSettings = {
  mode: "system",
  paper: 80,
  autoCut: true,
  feedLines: 4,
  copies: 1,
  scale: 1,
  bluetooth: { name: "", id: "", slow: false },
  station: { id: "", name: "" },
  network: { host: "", port: 443, https: true, deviceId: "local_printer" },
};

const KEY = "bmd:printer:v1";
const listeners = new Set<() => void>();
let cacheRaw: string | null | undefined;
let cacheValue: PrinterSettings = DEFAULT_PRINTER;

function parse(raw: string | null): PrinterSettings {
  if (!raw) return DEFAULT_PRINTER;
  try {
    const v = JSON.parse(raw) as Partial<PrinterSettings>;
    return {
      ...DEFAULT_PRINTER,
      ...v,
      bluetooth: { ...DEFAULT_PRINTER.bluetooth, ...v.bluetooth },
      station: { ...DEFAULT_PRINTER.station, ...v.station },
      network: { ...DEFAULT_PRINTER.network, ...v.network },
    };
  } catch {
    return DEFAULT_PRINTER;
  }
}

export function loadPrinterSettings(): PrinterSettings {
  if (typeof window === "undefined") return DEFAULT_PRINTER;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(KEY);
  } catch {
    /* chế độ riêng tư: không có localStorage */
  }
  if (raw !== cacheRaw) {
    cacheRaw = raw;
    cacheValue = parse(raw);
  }
  return cacheValue;
}

export function savePrinterSettings(next: PrinterSettings) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* bỏ qua */
  }
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) cb();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

/** Đọc cài đặt máy in (tự cập nhật khi đổi ở tab khác). Lần render trên server trả về mặc định. */
export function usePrinterSettings(): PrinterSettings {
  return useSyncExternalStore(subscribe, loadPrinterSettings, () => DEFAULT_PRINTER);
}

export function paperDots(paper: 58 | 80): number {
  return paper === 58 ? 384 : 576;
}

export function describePrinter(s: PrinterSettings): string {
  if (s.mode === "bluetooth") return s.bluetooth.name ? `Bluetooth · ${s.bluetooth.name}` : "Bluetooth (chưa ghép)";
  if (s.mode === "station") return s.station.id ? `Trạm in · ${s.station.name}` : "Trạm in (chưa chọn)";
  if (s.mode === "network") return s.network.host ? `Epson ePOS · ${s.network.host}` : "Epson ePOS (chưa nhập IP)";
  return "Hộp thoại in của máy";
}
