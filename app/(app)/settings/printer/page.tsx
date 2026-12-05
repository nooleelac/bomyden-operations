import type { Metadata } from "next";
import Link from "next/link";
import { requireEmployee } from "@/lib/auth/session";
import { getManageableBranches } from "@/lib/branches";
import { createClient } from "@/lib/supabase/server";
import PrinterSettingsView, { type StationView } from "./PrinterSettingsView";

export const metadata: Metadata = { title: "Máy in" };

export default async function PrinterSettingsPage() {
  const actor = await requireEmployee();
  const supabase = await createClient();
  const [{ data: rows }, manageBranches] = await Promise.all([
    supabase
      .from("print_stations")
      .select("id, branch_id, name, printer_host, printer_port, last_seen_at, printer_ok, printer_error, printer_checked_at, agent_info, branches(name)")
      .order("created_at"),
    getManageableBranches(actor),
  ]);
  const stations: StationView[] = (rows ?? []).map((r) => ({
    id: r.id,
    branchId: r.branch_id,
    branchName: r.branches?.name ?? "",
    name: r.name,
    host: r.printer_host,
    port: r.printer_port,
    lastSeenAt: r.last_seen_at,
    printerOk: r.printer_ok,
    printerError: r.printer_error,
    printerCheckedAt: r.printer_checked_at,
    agent: r.agent_info,
  }));

  return (
    <div className="mx-auto w-full max-w-2xl">
      <Link href="/" className="text-sm text-neutral-500 hover:text-neutral-900">
        ← Trang chủ
      </Link>
      <div className="mb-6 mt-2">
        <h1 className="text-2xl font-bold tracking-tight">Máy in</h1>
        <p className="mt-1 text-sm text-neutral-500">
          Cách kết nối & khổ giấy lưu riêng trên <strong>thiết bị này</strong> (điện thoại / máy tính đang dùng). Mỗi máy cần chọn một lần.
        </p>
      </div>
      <PrinterSettingsView stations={stations} manageBranches={manageBranches} />
    </div>
  );
}
