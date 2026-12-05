"use client";

import type { MonoImage } from "./render";
import type { PrinterSettings } from "./settings";

/* ---------------- ESC/POS (máy in nhiệt Bluetooth: Xprinter, Gprinter, Rongta, Epson, Sunmi…) ---------------- */

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Lệnh ESC/POS: khởi động → ảnh raster (GS v 0, chia dải 128 hàng) → đẩy giấy → cắt. */
export function buildEscPos(images: MonoImage[], s: Pick<PrinterSettings, "autoCut" | "feedLines">): Uint8Array {
  const parts: Uint8Array[] = [Uint8Array.of(0x1b, 0x40)]; // ESC @
  for (const img of images) {
    for (let y0 = 0; y0 < img.height; y0 += 128) {
      const h = Math.min(128, img.height - y0);
      parts.push(Uint8Array.of(0x1d, 0x76, 0x30, 0x00, img.bytesPerRow & 0xff, img.bytesPerRow >> 8, h & 0xff, h >> 8));
      parts.push(img.data.subarray(y0 * img.bytesPerRow, (y0 + h) * img.bytesPerRow));
    }
    parts.push(Uint8Array.of(0x1b, 0x64, Math.max(0, Math.min(10, s.feedLines)))); // ESC d n: đẩy giấy
    if (s.autoCut) parts.push(Uint8Array.of(0x1d, 0x56, 0x01)); // GS V 1: cắt một phần
  }
  return concat(parts);
}

/* ---------------- Web Bluetooth (BLE) ---------------- */

// Kiểu tối thiểu cho Web Bluetooth (TypeScript chưa có sẵn)
type BtCharacteristic = {
  uuid: string;
  properties: { write: boolean; writeWithoutResponse: boolean };
  writeValueWithResponse(data: BufferSource): Promise<void>;
  writeValueWithoutResponse(data: BufferSource): Promise<void>;
};
type BtService = { getCharacteristics(): Promise<BtCharacteristic[]> };
type BtServer = { connected: boolean; connect(): Promise<BtServer>; disconnect(): void; getPrimaryServices(): Promise<BtService[]> };
export type BtDevice = { id: string; name?: string; gatt?: BtServer };
type Bluetooth = {
  getAvailability?(): Promise<boolean>;
  requestDevice(o: { acceptAllDevices: boolean; optionalServices: string[] }): Promise<BtDevice>;
  getDevices?(): Promise<BtDevice[]>;
};

/** Dịch vụ in phổ biến của máy in nhiệt BLE (phải khai báo trước mới được đọc) */
const PRINTER_SERVICES = [
  "000018f0-0000-1000-8000-00805f9b34fb",
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
  "49535343-fe7d-4ae5-8fa9-9fafd205e455",
  "0000ff00-0000-1000-8000-00805f9b34fb",
  "0000ffe0-0000-1000-8000-00805f9b34fb",
  "0000fee7-0000-1000-8000-00805f9b34fb",
  "0000ae30-0000-1000-8000-00805f9b34fb",
  "0000af30-0000-1000-8000-00805f9b34fb",
];

function bt(): Bluetooth | null {
  if (typeof navigator === "undefined") return null;
  return (navigator as Navigator & { bluetooth?: Bluetooth }).bluetooth ?? null;
}

/** Trình duyệt có Web Bluetooth không (Chrome / Edge trên Android, Windows, macOS; KHÔNG có trên iPhone/iPad). */
export function bluetoothSupported(): boolean {
  return bt() !== null;
}

let current: { device: BtDevice; ch: BtCharacteristic } | null = null;

/** Mở danh sách thiết bị Bluetooth để chọn máy in (phải gọi ngay khi người dùng bấm nút). */
export async function pairBluetoothPrinter(): Promise<{ id: string; name: string }> {
  const b = bt();
  if (!b) throw new Error("Trình duyệt này không hỗ trợ Bluetooth. Dùng Chrome trên Android hoặc máy tính.");
  const device = await b.requestDevice({ acceptAllDevices: true, optionalServices: PRINTER_SERVICES });
  await connect(device);
  return { id: device.id, name: device.name || "Máy in Bluetooth" };
}

async function connect(device: BtDevice): Promise<BtCharacteristic> {
  if (current?.device === device && device.gatt?.connected) return current.ch;
  if (!device.gatt) throw new Error("Thiết bị không hỗ trợ kết nối BLE");
  const server = await device.gatt.connect();
  const services = await server.getPrimaryServices();
  for (const svc of services) {
    let chars: BtCharacteristic[] = [];
    try {
      chars = await svc.getCharacteristics();
    } catch {
      continue;
    }
    const ch = chars.find((c) => c.properties.writeWithoutResponse) ?? chars.find((c) => c.properties.write);
    if (ch) {
      current = { device, ch };
      return ch;
    }
  }
  server.disconnect();
  throw new Error("Không tìm thấy cổng in trên thiết bị này — có thể đây không phải máy in, hoặc máy in chỉ hỗ trợ Bluetooth cổ điển (SPP).");
}

/** Tìm lại máy in đã ghép (không cần chọn lại nếu trình duyệt còn nhớ quyền). */
async function findDevice(id: string): Promise<BtDevice | null> {
  if (current && (!id || current.device.id === id)) return current.device;
  const b = bt();
  if (!b?.getDevices) return null;
  try {
    const list = await b.getDevices();
    return list.find((d) => d.id === id) ?? null;
  } catch {
    return null;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function sendBluetooth(
  data: Uint8Array,
  s: PrinterSettings,
  onProgress?: (pct: number) => void
): Promise<{ id: string; name: string } | null> {
  const b = bt();
  if (!b) throw new Error("Trình duyệt này không hỗ trợ Bluetooth. Dùng Chrome trên Android hoặc máy tính, hoặc chọn “Hộp thoại in”.");
  let device = await findDevice(s.bluetooth.id);
  let repaired: { id: string; name: string } | null = null;
  if (!device) {
    // Trình duyệt quên quyền sau khi tải lại trang → chọn lại máy (vẫn trong lượt bấm của người dùng)
    device = await b.requestDevice({ acceptAllDevices: true, optionalServices: PRINTER_SERVICES });
    repaired = { id: device.id, name: device.name || "Máy in Bluetooth" };
  }
  const ch = await connect(device);
  const noResp = ch.properties.writeWithoutResponse;
  const size = s.bluetooth.slow ? 100 : noResp ? 180 : 240;
  for (let o = 0, n = 0; o < data.length; o += size, n++) {
    const chunk = data.slice(o, o + size);
    if (noResp) await ch.writeValueWithoutResponse(chunk);
    else await ch.writeValueWithResponse(chunk);
    // Nghỉ đều đặn để bộ đệm máy in kịp xử lý
    if (s.bluetooth.slow) await sleep(20);
    else if (noResp && n % 16 === 15) await sleep(15);
    if (n % 20 === 0) onProgress?.(Math.round((o / data.length) * 100));
  }
  onProgress?.(100);
  return repaired;
}

export function forgetBluetooth() {
  try {
    current?.device.gatt?.disconnect();
  } catch {
    /* bỏ qua */
  }
  current = null;
}

/* ---------------- Wi-Fi / LAN: Epson ePOS-Print (TM-m30, TM-T82III, TM-T88VI…) ---------------- */

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function networkUrl(s: PrinterSettings): string {
  const { host, port, https, deviceId } = s.network;
  const scheme = https ? "https" : "http";
  const defPort = https ? 443 : 80;
  const h = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  return `${scheme}://${h}${port && port !== defPort ? `:${port}` : ""}/cgi-bin/epos/service.cgi?devid=${encodeURIComponent(deviceId || "local_printer")}&timeout=60000`;
}

export async function sendNetwork(images: MonoImage[], s: PrinterSettings): Promise<void> {
  if (!s.network.host.trim()) throw new Error("Chưa nhập địa chỉ IP máy in.");
  if (location.protocol === "https:" && !s.network.https) {
    throw new Error("App chạy HTTPS nên trình duyệt chặn gửi tới máy in qua HTTP. Bật “Dùng HTTPS” trong cài đặt máy in.");
  }
  const body = images
    .map(
      (img) =>
        `<image width="${img.width}" height="${img.height}" color="color_1" mode="mono">${toBase64(img.data)}</image>` +
        `<feed line="${Math.max(0, Math.min(10, s.feedLines))}"/>` +
        (s.autoCut ? `<cut type="feed"/>` : "")
    )
    .join("");
  const xml =
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>` +
    `<epos-print xmlns="http://www.epson-pos.com/schemas/2011/03/epos-print">${body}</epos-print>` +
    `</s:Body></s:Envelope>`;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  let res: Response;
  try {
    res = await fetch(networkUrl(s), {
      method: "POST",
      headers: { "Content-Type": "text/xml; charset=utf-8", "If-Modified-Since": "Thu, 01 Jan 1970 00:00:00 GMT", SOAPAction: '""' },
      body: xml,
      signal: ctrl.signal,
    });
  } catch {
    throw new Error(
      "Không kết nối được máy in. Kiểm tra: cùng mạng Wi-Fi, đúng IP, máy in đã bật ePOS-Print; " +
        "nếu dùng HTTPS hãy mở trang “Mở máy in để chấp nhận chứng chỉ” một lần; trình duyệt hỏi quyền “mạng cục bộ” thì bấm Cho phép."
    );
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text().catch(() => "");
  if (!res.ok || !/success="true"/.test(text)) {
    const code = text.match(/code="([^"]*)"/)?.[1];
    throw new Error(`Máy in báo lỗi${code ? ` (${code})` : ""}${res.ok ? "" : ` — HTTP ${res.status}`}. Kiểm tra giấy, nắp máy, mã thiết bị.`);
  }
}
