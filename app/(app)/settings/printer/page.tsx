import type { Metadata } from "next";
import Link from "next/link";
import { requireEmployee } from "@/lib/auth/session";
import PrinterSettingsView from "./PrinterSettingsView";

export const metadata: Metadata = { title: "Máy in" };

export default async function PrinterSettingsPage() {
  await requireEmployee();
  return (
    <div className="mx-auto w-full max-w-2xl">
      <Link href="/" className="text-sm text-neutral-500 hover:text-neutral-900">
        ← Trang chủ
      </Link>
      <div className="mb-6 mt-2">
        <h1 className="text-2xl font-bold tracking-tight">Máy in</h1>
        <p className="mt-1 text-sm text-neutral-500">
          Cài đặt lưu riêng trên <strong>thiết bị này</strong> (điện thoại / máy tính đang dùng). Mỗi máy cần cài một lần.
        </p>
      </div>
      <PrinterSettingsView />
    </div>
  );
}
