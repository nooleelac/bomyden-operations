"use client";

import { useState, useSyncExternalStore } from "react";
import { errorMessage, printReceipt, testReceipt } from "@/lib/printer/print";
import { savePrinterSettings, usePrinterSettings, type PrinterMode, type PrinterSettings } from "@/lib/printer/settings";
import { bluetoothSupported, forgetBluetooth, networkUrl, pairBluetoothPrinter } from "@/lib/printer/transports";

const MODES: { value: PrinterMode; icon: string; title: string; desc: string }[] = [
  {
    value: "system",
    icon: "🖨️",
    title: "Hộp thoại in của máy",
    desc: "Máy in Wi-Fi / LAN / USB đã cài trên máy tính, hoặc AirPrint trên iPhone. Mỗi lần in chọn máy in trong hộp thoại.",
  },
  {
    value: "bluetooth",
    icon: "📶",
    title: "Bluetooth",
    desc: "Máy in nhiệt Bluetooth (BLE). In thẳng, không hiện hộp thoại. Cần Chrome / Edge trên Android hoặc máy tính.",
  },
  {
    value: "network",
    icon: "🌐",
    title: "Wi-Fi / LAN (IP)",
    desc: "Máy in nhiệt có ePOS-Print (Epson TM-m30, TM-T82III, TM-T88VI…). In thẳng qua địa chỉ IP trong mạng quán.",
  },
];

const noop = () => () => {};

export default function PrinterSettingsView() {
  const s = usePrinterSettings();
  // Chỉ biết trình duyệt có Bluetooth hay không ở phía trình duyệt
  const btOk = useSyncExternalStore(noop, bluetoothSupported, () => true);
  const [busy, setBusy] = useState<"" | "pair" | "test">("");
  const [progress, setProgress] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const update = (patch: Partial<PrinterSettings>) => {
    savePrinterSettings({ ...s, ...patch });
    setMsg(null);
  };
  const updateNet = (patch: Partial<PrinterSettings["network"]>) => update({ network: { ...s.network, ...patch } });
  const updateBt = (patch: Partial<PrinterSettings["bluetooth"]>) => update({ bluetooth: { ...s.bluetooth, ...patch } });

  const pair = async () => {
    setBusy("pair");
    setMsg(null);
    try {
      const dev = await pairBluetoothPrinter();
      updateBt(dev);
      setMsg({ ok: true, text: `Đã kết nối “${dev.name}”. Bấm “In thử” để kiểm tra.` });
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    } finally {
      setBusy("");
    }
  };

  const test = async () => {
    setBusy("test");
    setMsg(null);
    setProgress(null);
    try {
      await printReceipt(testReceipt(s), { settings: s, onProgress: setProgress, dialogAsImage: true });
      if (s.mode !== "system") setMsg({ ok: true, text: "Đã gửi phiếu in thử." });
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    } finally {
      setBusy("");
      setProgress(null);
    }
  };

  return (
    <div className="space-y-6">
      <section className="card space-y-3 p-4 sm:p-6">
        <h2 className="font-semibold">Cách kết nối</h2>
        <div className="grid gap-2">
          {MODES.map((m) => {
            const active = s.mode === m.value;
            const disabled = m.value === "bluetooth" && !btOk;
            return (
              <label
                key={m.value}
                className={`flex cursor-pointer gap-3 rounded-xl border p-3 transition ${
                  active ? "border-brand bg-neutral-50 ring-1 ring-brand" : "border-neutral-200 hover:bg-neutral-50"
                } ${disabled ? "opacity-60" : ""}`}
              >
                <input type="radio" name="mode" className="mt-1" checked={active} onChange={() => update({ mode: m.value })} />
                <span className="text-xl" aria-hidden>{m.icon}</span>
                <span className="min-w-0">
                  <span className="block font-medium">{m.title}</span>
                  <span className="block text-sm text-neutral-500">{m.desc}</span>
                  {disabled && (
                    <span className="mt-1 block text-xs font-medium text-amber-700">
                      Trình duyệt này không có Bluetooth (iPhone/iPad, Firefox, Safari). Hãy dùng Chrome trên Android hoặc máy tính.
                    </span>
                  )}
                </span>
              </label>
            );
          })}
        </div>
      </section>

      {s.mode === "bluetooth" && (
        <section className="card space-y-4 p-4 sm:p-6">
          <h2 className="font-semibold">Máy in Bluetooth</h2>
          <div className="flex flex-wrap items-center gap-3">
            <span className="min-w-0 flex-1">
              {s.bluetooth.name ? (
                <>
                  <span className="block text-sm text-neutral-500">Đã ghép</span>
                  <span className="block truncate font-medium">{s.bluetooth.name}</span>
                </>
              ) : (
                <span className="text-sm text-neutral-500">Chưa ghép máy in nào.</span>
              )}
            </span>
            <button type="button" className="btn-primary" disabled={busy !== "" || !btOk} onClick={pair}>
              {busy === "pair" ? "Đang tìm…" : s.bluetooth.name ? "Đổi máy in" : "Tìm máy in"}
            </button>
            {s.bluetooth.name && (
              <button
                type="button"
                className="btn-secondary"
                disabled={busy !== ""}
                onClick={() => {
                  forgetBluetooth();
                  updateBt({ name: "", id: "" });
                }}
              >
                Quên
              </button>
            )}
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={s.bluetooth.slow} onChange={(e) => updateBt({ slow: e.target.checked })} />
            <span>
              Gửi chậm <span className="text-neutral-500">— bật nếu phiếu in bị mất chữ, đứt đoạn hoặc ra ký tự lạ.</span>
            </span>
          </label>
          <ul className="list-disc space-y-1 pl-5 text-xs text-neutral-500">
            <li>Bật máy in, bật Bluetooth điện thoại. Không cần ghép trong Cài đặt của điện thoại — chọn trực tiếp trong danh sách hiện ra.</li>
            <li>Máy in phải hỗ trợ Bluetooth Low Energy (BLE) — đa số máy in nhiệt đời mới (Xprinter, Gprinter, Rongta, máy in mini) có.</li>
            <li>Sau khi tải lại trang, lần in đầu có thể phải chọn lại máy in một lần.</li>
          </ul>
        </section>
      )}

      {s.mode === "network" && (
        <section className="card space-y-4 p-4 sm:p-6">
          <h2 className="font-semibold">Máy in Wi-Fi / LAN</h2>
          <div className="grid gap-3 sm:grid-cols-[1fr_7rem]">
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Địa chỉ IP</span>
              <input
                className="input"
                inputMode="decimal"
                placeholder="192.168.1.100"
                value={s.network.host}
                onChange={(e) => updateNet({ host: e.target.value.trim() })}
              />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Cổng</span>
              <input
                className="input"
                type="number"
                min={1}
                max={65535}
                value={s.network.port}
                onChange={(e) => updateNet({ port: Number(e.target.value) || (s.network.https ? 443 : 80) })}
              />
            </label>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={s.network.https}
              onChange={(e) => updateNet({ https: e.target.checked, port: e.target.checked ? 443 : 80 })}
            />
            <span>
              Dùng HTTPS <span className="text-neutral-500">— bắt buộc khi mở app qua https:// (Epson: cổng 443 hoặc 8043).</span>
            </span>
          </label>
          <details className="text-sm">
            <summary className="cursor-pointer text-neutral-500">Nâng cao</summary>
            <label className="mt-2 block">
              <span className="mb-1 block font-medium">Mã thiết bị (devid)</span>
              <input className="input" value={s.network.deviceId} onChange={(e) => updateNet({ deviceId: e.target.value.trim() })} />
            </label>
          </details>
          {s.network.host && (
            <a href={networkUrl(s).replace(/\/cgi-bin.*$/, "/")} target="_blank" rel="noreferrer" className="btn-secondary inline-flex">
              Mở máy in để chấp nhận chứng chỉ ↗
            </a>
          )}
          <ul className="list-disc space-y-1 pl-5 text-xs text-neutral-500">
            <li>Điện thoại / máy tính phải cùng mạng Wi-Fi với máy in. Nên đặt IP tĩnh cho máy in trong router.</li>
            <li>
              Lần đầu dùng HTTPS: bấm “Mở máy in để chấp nhận chứng chỉ”, chọn “Nâng cao → Tiếp tục truy cập” rồi quay lại in thử. Nếu trình
              duyệt hỏi quyền truy cập thiết bị trong mạng cục bộ, bấm Cho phép.
            </li>
            <li>
              Máy in LAN không có ePOS (Xprinter, Gprinter…): cài driver trên máy tính rồi chọn “Hộp thoại in của máy”. Trình duyệt không gửi
              thẳng được tới cổng 9100.
            </li>
          </ul>
        </section>
      )}

      <section className="card space-y-4 p-4 sm:p-6">
        <h2 className="font-semibold">Giấy & bản in</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <fieldset className="text-sm">
            <legend className="mb-1 font-medium">Khổ giấy</legend>
            <div className="flex gap-2">
              {([80, 58] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  className={s.paper === p ? "btn-primary flex-1" : "btn-secondary flex-1"}
                  onClick={() => update({ paper: p })}
                >
                  {p} mm
                </button>
              ))}
            </div>
          </fieldset>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Cỡ chữ</span>
            <select className="input" value={s.scale} onChange={(e) => update({ scale: Number(e.target.value) as PrinterSettings["scale"] })}>
              <option value={1}>Vừa</option>
              <option value={1.15}>Lớn</option>
              <option value={1.3}>Rất lớn</option>
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Số liên</span>
            <select className="input" value={s.copies} onChange={(e) => update({ copies: Number(e.target.value) })}>
              {[1, 2, 3].map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Đẩy giấy cuối phiếu</span>
            <select className="input" value={s.feedLines} onChange={(e) => update({ feedLines: Number(e.target.value) })}>
              {[0, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>{n} dòng</option>
              ))}
            </select>
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={s.autoCut} onChange={(e) => update({ autoCut: e.target.checked })} />
          Tự cắt giấy sau mỗi phiếu <span className="text-neutral-500">(máy có dao cắt)</span>
        </label>
        {s.mode === "system" && (
          <p className="text-xs text-neutral-500">
            Với hộp thoại in: các tùy chọn trên chỉ áp dụng khi in Bluetooth / Wi-Fi. Trong hộp thoại hãy chọn khổ 80 mm, lề “Không”, tỉ lệ 100%, tắt
            “Đầu trang và chân trang”.
          </p>
        )}
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="btn-primary"
          disabled={busy !== "" || (s.mode === "bluetooth" && !btOk) || (s.mode === "network" && !s.network.host)}
          onClick={test}
        >
          {busy === "test" ? (progress !== null ? `Đang gửi ${progress}%…` : "Đang in…") : "🧾 In thử"}
        </button>
        {msg && <p className={msg.ok ? "alert-success flex-1" : "alert-error flex-1"} role="status">{msg.text}</p>}
      </div>
    </div>
  );
}
