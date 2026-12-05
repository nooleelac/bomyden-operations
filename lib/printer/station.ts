"use client";

import { getPrintJobState, sendPrintJob } from "@/app/(app)/settings/printer/actions";

/** Trạm in coi là đang chạy nếu báo "còn sống" trong 45 giây gần nhất (trạm hỏi việc mỗi 2 giây, ghi mỗi 15 giây). */
export const STATION_ONLINE_MS = 45_000;

export function stationOnline(lastSeenAt: string | null, now = Date.now()): boolean {
  return !!lastSeenAt && now - new Date(lastSeenAt).getTime() < STATION_ONLINE_MS;
}

/** Lỗi trạm in gửi về dạng "mã|chi tiết" → câu tiếng Việt dễ hiểu. Lỗi do CSDL đặt (đã là tiếng Việt) giữ nguyên. */
export function stationErrorText(error: string | null | undefined, host?: string, port?: number): string {
  if (!error) return "Lỗi không rõ.";
  const at = host ? ` ${host}:${port ?? 9100}` : "";
  const [code, ...rest] = error.split("|");
  const detail = rest.join("|").trim();
  if (!rest.length) return error;
  if (code === "connect") {
    const why =
      detail === "timeout" || /timed out|did not properly respond/i.test(detail)
        ? " — máy in không phản hồi (tắt máy, rút dây mạng hoặc sai IP)"
        : /refused/i.test(detail)
          ? " — máy in từ chối kết nối (sai cổng, thường là 9100)"
          : /no such host|not known|unreachable/i.test(detail)
            ? " — không tìm thấy địa chỉ này trong mạng"
            : "";
    return `Máy tính trạm in không kết nối được máy in${at}${why}. Kiểm tra: máy in đã bật, đèn mạng sáng; máy tính và máy in cùng một mạng; đúng địa chỉ IP (giữ nút FEED khi bật máy in để in trang cấu hình xem IP).`;
  }
  if (code === "paper_out") return "Máy in hết giấy hoặc nắp chưa đóng chặt.";
  if (code === "send") return `Gửi dữ liệu tới máy in${at} bị ngắt giữa chừng${detail ? ` (${detail})` : ""}. Thử in lại.`;
  return detail || error;
}

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(bin);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Gửi lệnh ESC/POS tới trạm in và chờ tới khi in xong (hoặc lỗi).
 * Ném lỗi tiếng Việt nếu không in được.
 */
export async function sendViaStation(
  stationId: string,
  data: Uint8Array,
  label: string,
  onStatus?: (text: string) => void
): Promise<void> {
  if (!stationId) throw new Error("Chưa chọn trạm in — vào Cài đặt → Máy in để chọn.");
  onStatus?.("Đang gửi…");
  const sent = await sendPrintJob(stationId, toBase64(data), label);
  if (!sent.ok || !sent.id) throw new Error(sent.message || "Không gửi được lệnh in.");

  const started = Date.now();
  let warned = false;
  for (;;) {
    await sleep(1200);
    const st = await getPrintJobState(sent.id);
    if (st.status === "done") return;
    if (st.status === "failed") throw new Error(stationErrorText(st.error, st.station?.host, st.station?.port));
    if (st.status === "missing") throw new Error("Không tìm thấy lệnh in (trạm in có thể vừa bị xóa).");
    const waited = Date.now() - started;
    if (st.status === "queued") {
      const offline = !stationOnline(st.station?.lastSeenAt ?? null);
      if (offline && waited > 6000) {
        throw new Error(
          `Trạm in “${st.station?.name ?? ""}” đang tắt — bật máy tính trạm in (lệnh sẽ tự in nếu trạm bật lại trong 5 phút).`
        );
      }
      onStatus?.("Chờ trạm in nhận lệnh…");
    } else {
      onStatus?.("Máy in đang in…");
    }
    if (!warned && waited > 30_000) {
      warned = true;
      onStatus?.("Trạm in phản hồi chậm…");
    }
    if (waited > 60_000) throw new Error("Trạm in chưa báo kết quả sau 1 phút — kiểm tra máy in và máy tính trạm in.");
  }
}
