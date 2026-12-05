"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireEmployee } from "@/lib/auth/session";
import { friendlyDbError } from "@/lib/action-state";

export type StationResult = { ok: boolean; message: string; id?: string; token?: string };

const stationSchema = z.object({
  name: z.string().trim().min(1, "Nhập tên trạm in.").max(80, "Tên tối đa 80 ký tự."),
  host: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9.-]{1,100}$/, "Địa chỉ IP không hợp lệ (VD 192.168.1.234)."),
  port: z.number().int().min(1, "Cổng từ 1 đến 65535.").max(65535, "Cổng từ 1 đến 65535."),
});

function firstIssue(e: z.ZodError) {
  return e.issues[0]?.message ?? "Dữ liệu không hợp lệ.";
}

function revalidate() {
  revalidatePath("/settings/printer");
}

/** Tạo trạm in (QTV / QL chi nhánh) → trả mã bí mật (chỉ hiện 1 lần) để cài trên máy tính. */
export async function createPrintStation(branchId: string, name: string, host: string, port: number): Promise<StationResult> {
  await requireEmployee();
  const b = z.uuid().safeParse(branchId);
  if (!b.success) return { ok: false, message: "Chọn chi nhánh." };
  const parsed = stationSchema.safeParse({ name, host, port });
  if (!parsed.success) return { ok: false, message: firstIssue(parsed.error) };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_print_station", {
    p_branch_id: b.data,
    p_name: parsed.data.name,
    p_host: parsed.data.host,
    p_port: parsed.data.port,
  });
  if (error || !data?.[0]) return { ok: false, message: friendlyDbError(error) };
  revalidate();
  return { ok: true, message: "Đã tạo trạm in.", id: data[0].id, token: data[0].token };
}

export async function updatePrintStation(id: string, name: string, host: string, port: number): Promise<StationResult> {
  await requireEmployee();
  const i = z.uuid().safeParse(id);
  const parsed = stationSchema.safeParse({ name, host, port });
  if (!i.success) return { ok: false, message: "Dữ liệu không hợp lệ." };
  if (!parsed.success) return { ok: false, message: firstIssue(parsed.error) };

  const supabase = await createClient();
  const { error } = await supabase.rpc("update_print_station", {
    p_id: i.data,
    p_name: parsed.data.name,
    p_host: parsed.data.host,
    p_port: parsed.data.port,
  });
  if (error) return { ok: false, message: friendlyDbError(error) };
  revalidate();
  return { ok: true, message: "Đã lưu. Trạm in sẽ dùng địa chỉ mới trong vài giây." };
}

export async function rotatePrintStationToken(id: string): Promise<StationResult> {
  await requireEmployee();
  const i = z.uuid().safeParse(id);
  if (!i.success) return { ok: false, message: "Dữ liệu không hợp lệ." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("rotate_print_station_token", { p_id: i.data });
  if (error || !data) return { ok: false, message: friendlyDbError(error) };
  revalidate();
  return { ok: true, message: "Đã tạo mã mới — mã cũ hết hiệu lực.", token: data };
}

export async function deletePrintStation(id: string): Promise<StationResult> {
  await requireEmployee();
  const i = z.uuid().safeParse(id);
  if (!i.success) return { ok: false, message: "Dữ liệu không hợp lệ." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_print_station", { p_id: i.data });
  if (error) return { ok: false, message: friendlyDbError(error) };
  revalidate();
  return { ok: true, message: "Đã xóa trạm in." };
}

// ---------------------------------------------------------------------
// GỬI LỆNH IN + THEO DÕI KẾT QUẢ
// ---------------------------------------------------------------------
export async function sendPrintJob(stationId: string, payload: string, label: string): Promise<StationResult> {
  await requireEmployee();
  const parsed = z
    .object({ stationId: z.uuid(), payload: z.string().min(4).max(3_000_000), label: z.string().max(100) })
    .safeParse({ stationId, payload, label });
  if (!parsed.success) return { ok: false, message: "Phiếu in quá dài hoặc không hợp lệ." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_print_job", {
    p_station_id: parsed.data.stationId,
    p_payload: parsed.data.payload,
    p_label: parsed.data.label,
  });
  if (error || !data) return { ok: false, message: friendlyDbError(error) };
  return { ok: true, message: "", id: data };
}

export type PrintJobState = {
  status: "queued" | "printing" | "done" | "failed" | "missing";
  error: string | null;
  station: { name: string; host: string; port: number; lastSeenAt: string | null } | null;
};

export async function getPrintJobState(id: string): Promise<PrintJobState> {
  await requireEmployee();
  const i = z.uuid().safeParse(id);
  if (!i.success) return { status: "missing", error: null, station: null };
  const supabase = await createClient();
  const { data } = await supabase
    .from("print_jobs")
    .select("status, error, print_stations(name, printer_host, printer_port, last_seen_at)")
    .eq("id", i.data)
    .maybeSingle();
  if (!data) return { status: "missing", error: null, station: null };
  const s = data.print_stations;
  return {
    status: data.status,
    error: data.error,
    station: s ? { name: s.name, host: s.printer_host, port: s.printer_port, lastSeenAt: s.last_seen_at } : null,
  };
}
