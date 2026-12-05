"use client";

import type { Receipt } from "./receipt";
import { renderReceipt } from "./render";
import { loadPrinterSettings, paperDots, savePrinterSettings, type PrinterSettings } from "./settings";
import { sendViaStation } from "./station";
import { buildEscPos, sendBluetooth, sendNetwork } from "./transports";

/**
 * In một phiếu theo cài đặt máy in của thiết bị này.
 * - system: mở hộp thoại in của trình duyệt (máy in Wi-Fi/LAN/USB đã cài trên máy, AirPrint…) — dùng HTML của trang.
 * - station: gửi qua trạm in (máy tính ở quán) tới máy in LAN cổng 9100, chờ tới khi in xong.
 * - bluetooth / network: vẽ phiếu thành ảnh rồi gửi thẳng tới máy in, không qua hộp thoại.
 * Phải gọi ngay trong sự kiện bấm nút (Bluetooth cần thao tác người dùng để mở danh sách thiết bị).
 */
export async function printReceipt(receipt: Receipt, opts?: {
    settings?: PrinterSettings;
    onProgress?: (pct: number) => void;
    /** Trạng thái chữ (trạm in: đang gửi / chờ trạm / đang in) */
    onStatus?: (text: string) => void;
    /** Tên phiếu (hiện trong nhật ký trạm in) */
    label?: string;
    /** Chế độ hộp thoại: in phiếu dạng ảnh trong khung ẩn thay vì in cả trang đang mở */
    dialogAsImage?: boolean;
  }) {
  const s = opts?.settings ?? loadPrinterSettings();
  if (s.mode === "system") {
    if (opts?.dialogAsImage) printImageViaDialog(receipt, s);
    else window.print();
    return;
  }
  const images = renderReceipt(receipt, paperDots(s.paper), s.scale);
  const copies = Math.max(1, Math.min(5, s.copies));
  const all = Array.from({ length: copies }, () => images).flat();
  if (s.mode === "station") {
    await sendViaStation(s.station.id, buildEscPos(all, s), opts?.label ?? "Phiếu in", opts?.onStatus);
  } else if (s.mode === "bluetooth") {
    const repaired = await sendBluetooth(buildEscPos(all, s), s, opts?.onProgress);
    if (repaired) savePrinterSettings({ ...s, bluetooth: { ...s.bluetooth, ...repaired } });
  } else {
    await sendNetwork(all, s);
  }
}

/** Vẽ phiếu thành ảnh, đặt vào iframe ẩn khổ giấy đã chọn rồi mở hộp thoại in. */
function printImageViaDialog(receipt: Receipt, s: PrinterSettings) {
  const imgs = renderReceipt(receipt, paperDots(s.paper), s.scale);
  const urls = imgs.map((img) => {
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext("2d");
    if (!ctx) return "";
    const out = ctx.createImageData(img.width, img.height);
    for (let y = 0; y < img.height; y++)
      for (let x = 0; x < img.width; x++) {
        const v = img.data[y * img.bytesPerRow + (x >> 3)] & (0x80 >> (x & 7)) ? 0 : 255;
        const i = (y * img.width + x) * 4;
        out.data[i] = out.data[i + 1] = out.data[i + 2] = v;
        out.data[i + 3] = 255;
      }
    ctx.putImageData(out, 0, 0);
    return c.toDataURL("image/png");
  });
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  if (!doc || !win) return;
  const w = s.paper === 58 ? 48 : 72;
  doc.open();
  doc.write(
    `<!doctype html><html><head><style>@page{size:${s.paper}mm auto;margin:0}body{margin:0}img{display:block;width:${w}mm;margin:0 auto;break-after:page}</style></head><body>` +
      urls.map((u) => `<img src="${u}">`).join("") +
      "</body></html>"
  );
  doc.close();
  const done = () => setTimeout(() => frame.remove(), 1000);
  win.addEventListener("afterprint", done);
  setTimeout(() => {
    win.focus();
    win.print();
  }, 50);
  setTimeout(() => frame.remove(), 60000);
}

export function errorMessage(e: unknown): string {
  if (e instanceof DOMException) {
    if (e.name === "NotFoundError") return "Đã hủy chọn máy in.";
    if (e.name === "SecurityError") return "Trình duyệt chặn Bluetooth — hãy bấm nút In trực tiếp (không mở từ thông báo).";
    if (e.name === "NetworkError") return "Mất kết nối Bluetooth — bật lại máy in, để gần điện thoại rồi thử lại.";
  }
  return e instanceof Error ? e.message : "In không thành công.";
}

/** Phiếu in thử */
export function testReceipt(s: PrinterSettings): Receipt {
  const when = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" }).format(new Date());
  return [
    { t: "text", text: "IN THỬ", align: "center", size: "lg" },
    { t: "text", text: `Khổ ${s.paper} mm · ${when}`, align: "center", size: "sm" },
    { t: "line", dashed: true },
    { t: "text", text: "Tiếng Việt: Bò Mỹ Đen — Phở bò tái, nạm, gầu. Ă Â Đ Ê Ô Ơ Ư ạ ả ã ấ ầ ẩ ẫ ậ" },
    { t: "heading", text: "Bảng thử" },
    { t: "row", left: "Thịt bò Mỹ", right: "2,5 kg", box: true },
    { t: "row", left: "Hành tây, gừng, quế, hoa hồi (tên dài để thử tự xuống dòng)", right: "300 g", box: true },
    { t: "row", left: "Tổng", right: "12 suất", bold: true },
    { t: "line" },
    { t: "blank", label: "Ký tên:" },
    { t: "text", text: "Nếu chữ bị cắt mép: đổi khổ giấy. Nếu mất chữ: bật “Gửi chậm”.", align: "center", size: "sm" },
  ];
}
