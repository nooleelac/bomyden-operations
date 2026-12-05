"use client";

import { useState, useSyncExternalStore, useTransition, type FormEvent } from "react";
import { errorMessage, printReceipt, testReceipt } from "@/lib/printer/print";
import { savePrinterSettings, usePrinterSettings, type PrinterMode, type PrinterSettings } from "@/lib/printer/settings";
import { stationErrorText, stationOnline } from "@/lib/printer/station";
import { bluetoothSupported, forgetBluetooth, networkUrl, pairBluetoothPrinter } from "@/lib/printer/transports";
import { createPrintStation, deletePrintStation, rotatePrintStationToken, updatePrintStation } from "./actions";

export type StationView = {
  id: string;
  branchId: string;
  branchName: string;
  name: string;
  host: string;
  port: number;
  lastSeenAt: string | null;
  printerOk: boolean | null;
  printerError: string | null;
  printerCheckedAt: string | null;
  agent: string | null;
};

const MODES: { value: PrinterMode; icon: string; title: string; desc: string; tag?: string }[] = [
  {
    value: "station",
    icon: "🖥️",
    title: "Máy in LAN qua trạm in",
    tag: "Xprinter, Gprinter…",
    desc: "Máy in nhiệt cắm dây mạng / Wi-Fi (cổng 9100). Một máy tính Windows ở quán làm trạm in — mọi điện thoại (kể cả iPhone) bấm In là ra phiếu.",
  },
  {
    value: "system",
    icon: "🖨️",
    title: "Hộp thoại in của máy",
    desc: "Máy in đã cài driver trên máy tính, hoặc AirPrint trên iPhone. Mỗi lần in chọn máy in trong hộp thoại.",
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
    title: "Epson ePOS (Wi-Fi / LAN)",
    desc: "Chỉ máy Epson có ePOS-Print (TM-m30, TM-T82III, TM-T88VI…). Máy Xprinter / Gprinter dùng “Máy in LAN qua trạm in”.",
  },
];

const noop = () => () => {};

// Đồng hồ cập nhật mỗi 5 giây (trạng thái trạm in đang chạy / đã tắt). Trên server = 0 (chưa biết).
let nowValue = 0;
const tickers = new Set<() => void>();
let tickTimer: ReturnType<typeof setInterval> | undefined;
function subscribeNow(cb: () => void) {
  tickers.add(cb);
  if (!tickTimer) {
    nowValue = Date.now();
    tickTimer = setInterval(() => {
      nowValue = Date.now();
      tickers.forEach((l) => l());
    }, 5000);
  }
  return () => {
    tickers.delete(cb);
    if (!tickers.size && tickTimer) {
      clearInterval(tickTimer);
      tickTimer = undefined;
    }
  };
}
const useNow = () => useSyncExternalStore(subscribeNow, () => nowValue, () => 0);

function hhmm(iso: string) {
  return new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

function ago(iso: string, now: number) {
  const m = Math.round((now - new Date(iso).getTime()) / 60000);
  if (m < 1) return "vừa xong";
  if (m < 60) return `${m} phút trước`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} giờ trước`;
  return `${Math.round(h / 24)} ngày trước`;
}

function parsePort(v: string): number | null {
  const n = Number(v.trim());
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
}

const HOST_RE = /^[A-Za-z0-9.-]{1,100}$/;

export default function PrinterSettingsView({ stations, manageBranches }: { stations: StationView[]; manageBranches: { id: string; name: string }[] }) {
  const s = usePrinterSettings();
  // Chỉ biết trình duyệt có Bluetooth hay không ở phía trình duyệt
  const btOk = useSyncExternalStore(noop, bluetoothSupported, () => true);
  const [busy, setBusy] = useState<"" | "pair" | "test">("");
  const [progress, setProgress] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const update = (patch: Partial<PrinterSettings>) => {
    savePrinterSettings({ ...s, ...patch });
    setMsg(null);
  };
  const updateNet = (patch: Partial<PrinterSettings["network"]>) => update({ network: { ...s.network, ...patch } });
  const updateBt = (patch: Partial<PrinterSettings["bluetooth"]>) => update({ bluetooth: { ...s.bluetooth, ...patch } });
  const chooseStation = (st: StationView) => update({ mode: "station", station: { id: st.id, name: st.name } });

  const selectMode = (mode: PrinterMode) => {
    // Chọn "Trạm in" lần đầu → tự chọn trạm (nếu chi nhánh chỉ có 1 trạm)
    if (mode === "station" && !stations.some((x) => x.id === s.station.id) && stations.length) {
      update({ mode, station: { id: stations[0].id, name: stations[0].name } });
    } else {
      update({ mode });
    }
  };

  const selectedStation = stations.find((x) => x.id === s.station.id) ?? null;

  const pair = async () => {
    setBusy("pair");
    setMsg(null);
    try {
      const dev = await pairBluetoothPrinter();
      updateBt(dev);
      setMsg({ ok: true, text: `✅ Đã kết nối “${dev.name}”. Bấm “In thử” để kiểm tra.` });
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
      await printReceipt(testReceipt(s), {
        settings: s,
        label: "In thử",
        onProgress: (p) => setProgress(`Đang gửi ${p}%…`),
        onStatus: setProgress,
        dialogAsImage: true,
      });
      if (s.mode === "station" && selectedStation) {
        setMsg({ ok: true, text: `✅ Kết nối thành công — đã in xong trên máy in ${selectedStation.host}:${selectedStation.port}.` });
      } else if (s.mode === "bluetooth") {
        setMsg({ ok: true, text: `✅ Đã gửi phiếu in thử tới “${s.bluetooth.name}”.` });
      } else if (s.mode === "network") {
        setMsg({ ok: true, text: `✅ Kết nối thành công — máy in ${s.network.host} đã nhận phiếu in thử.` });
      }
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    } finally {
      setBusy("");
      setProgress(null);
    }
  };

  const testDisabled =
    busy !== "" ||
    (s.mode === "bluetooth" && !btOk) ||
    (s.mode === "network" && !s.network.host) ||
    (s.mode === "station" && !selectedStation);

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
                <input type="radio" name="mode" className="mt-1" checked={active} onChange={() => selectMode(m.value)} />
                <span className="text-xl" aria-hidden>{m.icon}</span>
                <span className="min-w-0">
                  <span className="block font-medium">
                    {m.title}
                    {m.tag && <span className="ml-2 rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-normal text-neutral-600">{m.tag}</span>}
                  </span>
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

      {s.mode === "station" && (
        <StationSection
          stations={stations}
          manageBranches={manageBranches}
          selectedId={s.station.id}
          onChoose={chooseStation}
        />
      )}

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
          <h2 className="font-semibold">Máy in Epson ePOS</h2>
          <div className="grid gap-3 sm:grid-cols-[1fr_7rem]">
            <DraftInput
              label="Địa chỉ IP"
              inputMode="decimal"
              placeholder="192.168.1.100"
              value={s.network.host}
              validate={(v) => (v === "" || HOST_RE.test(v) ? null : "Địa chỉ IP không hợp lệ.")}
              onCommit={(v) => updateNet({ host: v })}
            />
            <DraftInput
              label="Cổng"
              inputMode="numeric"
              value={String(s.network.port)}
              validate={(v) => (parsePort(v) ? null : "Cổng từ 1 đến 65535.")}
              onCommit={(v) => updateNet({ port: parsePort(v) ?? s.network.port })}
            />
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
            <div className="mt-2">
              <DraftInput label="Mã thiết bị (devid)" value={s.network.deviceId} onCommit={(v) => updateNet({ deviceId: v || "local_printer" })} />
            </div>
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
              Máy in Xprinter / Gprinter (cổng 9100) không có ePOS — trình duyệt không gửi thẳng tới được. Hãy chọn “Máy in LAN qua trạm in”.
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
            Với hộp thoại in: các tùy chọn trên chỉ áp dụng khi in thẳng (trạm in / Bluetooth / ePOS). Trong hộp thoại hãy chọn khổ 80 mm, lề
            “Không”, tỉ lệ 100%, tắt “Đầu trang và chân trang”.
          </p>
        )}
      </section>

      <div className="space-y-2">
        <button type="button" className="btn-primary w-full sm:w-auto" disabled={testDisabled} onClick={test}>
          {busy === "test" ? progress ?? "Đang in…" : "🧾 In thử"}
        </button>
        {s.mode === "station" && !selectedStation && <p className="text-sm text-neutral-500">Chọn một trạm in ở trên để in thử.</p>}
        {msg && (
          <p className={msg.ok ? "alert-success" : "alert-error"} role={msg.ok ? "status" : "alert"}>
            {msg.text}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * Ô nhập "nháp": gõ thoải mái (xóa hết, gõ lại), chỉ lưu khi rời ô / bấm Enter.
 * Trước đây mỗi phím gõ đều lưu cài đặt → ô cổng tự điền lại số cũ khi xóa trắng, và giật trên điện thoại.
 */
function DraftInput({
  label,
  value,
  onCommit,
  validate,
  inputMode,
  placeholder,
}: {
  label: string;
  value: string;
  onCommit: (v: string) => void;
  validate?: (v: string) => string | null;
  inputMode?: "decimal" | "numeric" | "text";
  placeholder?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const v = draft.trim();
    const err = validate?.(v) ?? null;
    setError(err);
    if (!err && v !== value) onCommit(v);
    if (!err) setDraft(null);
  };
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium">{label}</span>
      <input
        className="input"
        inputMode={inputMode}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        enterKeyHint="done"
        placeholder={placeholder}
        value={draft ?? value}
        onFocus={() => setDraft(value)}
        onChange={(e) => {
          setDraft(e.target.value);
          if (error) setError(null);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setDraft(null);
            setError(null);
          }
        }}
        aria-invalid={!!error}
      />
      {error && <span className="field-error block">{error}</span>}
    </label>
  );
}

// ---------------------------------------------------------------------
// TRẠM IN
// ---------------------------------------------------------------------
function StationSection({
  stations,
  manageBranches,
  selectedId,
  onChoose,
}: {
  stations: StationView[];
  manageBranches: { id: string; name: string }[];
  selectedId: string;
  onChoose: (st: StationView) => void;
}) {
  const now = useNow();
  const canManage = (st: StationView) => manageBranches.some((b) => b.id === st.branchId);
  const [editing, setEditing] = useState<string | null>(null);
  const [install, setInstall] = useState<{ stationId: string; token: string } | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const multiBranch = new Set(stations.map((x) => x.branchId)).size > 1;

  const rotate = (st: StationView) => {
    if (!confirm(`Tạo mã cài đặt mới cho “${st.name}”? Mã cũ hết hiệu lực — cần chạy lại lệnh cài trên máy tính trạm in.`)) return;
    start(async () => {
      const r = await rotatePrintStationToken(st.id);
      setNote(r.ok ? null : { ok: false, text: r.message });
      if (r.ok && r.token) setInstall({ stationId: st.id, token: r.token });
    });
  };
  const remove = (st: StationView) => {
    if (!confirm(`Xóa trạm in “${st.name}”? Máy tính trạm in sẽ ngừng nhận lệnh.`)) return;
    start(async () => {
      const r = await deletePrintStation(st.id);
      setNote({ ok: r.ok, text: r.message });
      if (install?.stationId === st.id) setInstall(null);
    });
  };

  return (
    <section className="card space-y-4 p-4 sm:p-6">
      <div>
        <h2 className="font-semibold">Trạm in</h2>
        <p className="mt-1 text-sm text-neutral-500">
          Điện thoại gửi phiếu lên máy chủ → máy tính trạm in ở quán nhận và gửi tới máy in qua mạng nội bộ.
        </p>
      </div>

      {stations.length === 0 && (
        <p className="alert-info">
          Chưa có trạm in nào.{" "}
          {manageBranches.length ? "Bấm “Thêm trạm in” bên dưới để cài lần đầu." : "Nhờ Quản lý chi nhánh vào trang này để tạo trạm in."}
        </p>
      )}

      <div className="grid gap-2">
        {stations.map((st) => {
          const active = st.id === selectedId;
          const online = now ? stationOnline(st.lastSeenAt, now) : null;
          return (
            <div key={st.id} className={`rounded-xl border p-3 ${active ? "border-brand ring-1 ring-brand" : "border-neutral-200"}`}>
              <label className="flex cursor-pointer gap-3">
                <input type="radio" name="station" className="mt-1" checked={active} onChange={() => onChoose(st)} />
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="block font-medium">
                    {st.name}
                    {multiBranch && <span className="font-normal text-neutral-500"> · {st.branchName}</span>}
                  </span>
                  <span className="block text-sm text-neutral-600">
                    Máy in <span className="font-mono">{st.host}:{st.port}</span>
                  </span>
                  <StationStatus st={st} online={online} now={now} />
                </span>
              </label>
              {canManage(st) && (
                <div className="mt-3 flex flex-wrap gap-2 border-t border-neutral-100 pt-3">
                  <button type="button" className="btn-secondary px-3 py-1.5" onClick={() => setEditing(editing === st.id ? null : st.id)}>
                    {editing === st.id ? "Đóng" : "✏️ Sửa IP / cổng"}
                  </button>
                  <button type="button" className="btn-secondary px-3 py-1.5" disabled={pending} onClick={() => rotate(st)}>
                    {st.lastSeenAt ? "🔑 Cài lại trên máy tính" : "⬇️ Lấy lệnh cài đặt"}
                  </button>
                  <button type="button" className="btn-secondary px-3 py-1.5 text-red-600" disabled={pending} onClick={() => remove(st)}>
                    Xóa
                  </button>
                </div>
              )}
              {editing === st.id && (
                <StationForm
                  initial={st}
                  submitLabel="Lưu"
                  onSubmit={async (v) => {
                    const r = await updatePrintStation(st.id, v.name, v.host, v.port);
                    if (r.ok) {
                      setEditing(null);
                      setNote({ ok: true, text: r.message });
                      if (active) onChoose({ ...st, name: v.name });
                    }
                    return r;
                  }}
                />
              )}
              {install?.stationId === st.id && <InstallBox token={install.token} onClose={() => setInstall(null)} />}
            </div>
          );
        })}
      </div>

      {note && <p className={note.ok ? "alert-success" : "alert-error"}>{note.text}</p>}

      {manageBranches.length > 0 && (
        <details className="rounded-xl border border-dashed border-neutral-300 p-3" open={stations.length === 0}>
          <summary className="cursor-pointer font-medium">➕ Thêm trạm in</summary>
          <StationForm
            branches={manageBranches}
            initial={{ name: "Máy tính quầy", host: "", port: 9100, branchId: manageBranches[0].id }}
            submitLabel="Tạo trạm in"
            onSubmit={async (v) => {
              const r = await createPrintStation(v.branchId ?? manageBranches[0].id, v.name, v.host, v.port);
              if (r.ok && r.id && r.token) {
                onChoose({
                  id: r.id,
                  branchId: v.branchId ?? "",
                  branchName: "",
                  name: v.name,
                  host: v.host,
                  port: v.port,
                  lastSeenAt: null,
                  printerOk: null,
                  printerError: null,
                  printerCheckedAt: null,
                  agent: null,
                });
                setInstall({ stationId: r.id, token: r.token });
              }
              return r;
            }}
          />
        </details>
      )}

      <ul className="list-disc space-y-1 pl-5 text-xs text-neutral-500">
        <li>Máy tính trạm in: Windows 10 / 11, luôn bật trong giờ bán, cùng mạng (cùng modem / router) với máy in.</li>
        <li>Nên đặt IP tĩnh cho máy in (in trang cấu hình: tắt máy in, giữ nút FEED rồi bật lại) để IP không tự đổi.</li>
        <li>Điện thoại không cần cùng mạng với máy in — có Internet là in được.</li>
      </ul>
    </section>
  );
}

function StationStatus({ st, online, now }: { st: StationView; online: boolean | null; now: number }) {
  return (
    <span className="block space-y-0.5 text-sm">
      <span className="flex items-center gap-1.5">
        <span
          className={`inline-block size-2 shrink-0 rounded-full ${online ? "bg-emerald-500" : online === false ? "bg-neutral-400" : "bg-neutral-200"}`}
          aria-hidden
        />
        {!st.lastSeenAt ? (
          <span className="text-amber-700">Chưa cài trên máy tính nào</span>
        ) : online ? (
          <span className="text-emerald-700">Trạm in đang chạy</span>
        ) : online === false ? (
          <span className="text-neutral-600">Trạm in đang tắt — lần cuối {ago(st.lastSeenAt, now)}</span>
        ) : (
          <span className="text-neutral-500">Đang kiểm tra…</span>
        )}
      </span>
      {st.lastSeenAt && st.printerOk === true && (
        <span className="block text-emerald-700">✅ Kết nối máy in tốt{st.printerCheckedAt && ` (kiểm tra lúc ${hhmm(st.printerCheckedAt)})`}</span>
      )}
      {st.lastSeenAt && st.printerOk === false && (
        <span className="block text-red-700">⚠️ {stationErrorText(st.printerError, st.host, st.port)}</span>
      )}
      {st.lastSeenAt && st.printerOk === null && <span className="block text-neutral-500">Chưa kiểm tra máy in.</span>}
    </span>
  );
}

type StationFormValue = { name: string; host: string; port: number; branchId?: string };

function StationForm({
  initial,
  branches,
  submitLabel,
  onSubmit,
}: {
  initial: StationFormValue;
  branches?: { id: string; name: string }[];
  submitLabel: string;
  onSubmit: (v: StationFormValue) => Promise<{ ok: boolean; message: string }>;
}) {
  const [name, setName] = useState(initial.name);
  const [host, setHost] = useState(initial.host);
  const [port, setPort] = useState(String(initial.port));
  const [branchId, setBranchId] = useState(initial.branchId ?? "");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const h = host.trim();
    const p = parsePort(port);
    if (!name.trim()) return setError("Nhập tên trạm in.");
    if (!HOST_RE.test(h)) return setError("Nhập địa chỉ IP của máy in, VD 192.168.1.234.");
    if (!p) return setError("Cổng từ 1 đến 65535 (máy in nhiệt thường là 9100).");
    setError("");
    start(async () => {
      const r = await onSubmit({ name: name.trim(), host: h, port: p, branchId: branchId || undefined });
      if (!r.ok) setError(r.message);
    });
  };

  return (
    <form className="mt-3 space-y-3" onSubmit={submit} noValidate>
      {branches && branches.length > 1 && (
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Chi nhánh</span>
          <select className="input" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
        </label>
      )}
      <label className="block text-sm">
        <span className="mb-1 block font-medium">Tên trạm in</span>
        <input className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="grid grid-cols-[1fr_6.5rem] gap-3">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">IP máy in</span>
          <input
            className="input font-mono"
            inputMode="decimal"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="192.168.1.234"
            value={host}
            onChange={(e) => setHost(e.target.value)}
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Cổng</span>
          <input
            className="input font-mono"
            inputMode="numeric"
            autoComplete="off"
            placeholder="9100"
            value={port}
            onChange={(e) => setPort(e.target.value.replace(/[^\d]/g, "").slice(0, 5))}
          />
        </label>
      </div>
      {error && <p className="alert-error">{error}</p>}
      <button type="submit" className="btn-primary" disabled={pending}>
        {pending ? "Đang lưu…" : submitLabel}
      </button>
    </form>
  );
}

function InstallBox({ token, onClose }: { token: string; onClose: () => void }) {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const url = `${origin}/print-station.ps1`;
  const cmd = `[Net.ServicePointManager]::SecurityProtocol='Tls12'; $uninstall=$null; $t='${token}'; iex (iwr '${url}' -UseBasicParsing).Content`;
  const uninstall = `[Net.ServicePointManager]::SecurityProtocol='Tls12'; $uninstall=1; iex (iwr '${url}' -UseBasicParsing).Content`;
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="mt-3 space-y-3 rounded-xl bg-sky-50 p-3 text-sm text-sky-900">
      <p className="font-semibold">Cài trạm in trên máy tính Windows ở quán</p>
      <ol className="list-decimal space-y-1 pl-5">
        <li>
          Trên máy tính đó, mở trang này (đăng nhập app), hoặc gửi lệnh bên dưới qua Zalo cho chính mình.
        </li>
        <li>
          Bấm nút <strong>Start</strong> (cửa sổ), gõ <strong>PowerShell</strong>, mở <strong>Windows PowerShell</strong>.
        </li>
        <li>
          Dán lệnh dưới đây (chuột phải để dán) rồi bấm <strong>Enter</strong>:
        </li>
      </ol>
      <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-white p-2.5 font-mono text-xs text-neutral-800 select-all">{cmd}</pre>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary px-3 py-1.5" onClick={copy}>
          {copied ? "✅ Đã sao chép" : "📋 Sao chép lệnh"}
        </button>
        <button type="button" className="btn-secondary px-3 py-1.5" onClick={onClose}>
          Xong
        </button>
      </div>
      <p>
        Thấy chữ <strong>DA CAI XONG TRAM IN</strong> là xong — trạm in chạy ẩn, tự bật cùng Windows. Vài giây sau trạng thái ở trên chuyển
        sang “Trạm in đang chạy”, rồi bấm <strong>In thử</strong>.
      </p>
      <p className="text-xs text-sky-800">
        Mã trong lệnh chỉ hiện một lần, đừng gửi cho người ngoài. Lộ mã → bấm “Cài lại trên máy tính” để đổi mã. Nếu phần mềm diệt virus chặn,
        cho phép PowerShell chạy lệnh này.
      </p>
      <details className="text-xs">
        <summary className="cursor-pointer">Gỡ trạm in khỏi máy tính</summary>
        <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-white p-2 font-mono text-neutral-800 select-all">{uninstall}</pre>
      </details>
    </div>
  );
}
