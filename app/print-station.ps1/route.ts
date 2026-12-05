import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/lib/env";
import { stationScript } from "@/lib/printer/station-script";

// Script trạm in cho máy tính Windows ở quán (công khai: không chứa bí mật — mã trạm do người cài dán vào lệnh).
export async function GET(request: Request) {
  const origin = new URL(request.url).origin;
  const body = stationScript({
    supabaseUrl: SUPABASE_URL,
    apiKey: SUPABASE_PUBLISHABLE_KEY,
    scriptUrl: `${origin}/print-station.ps1`,
  });
  return new Response(body, {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
