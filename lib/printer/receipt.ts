/**
 * Mô tả phiếu in dạng khối đơn giản (dùng chung server + client), để vẽ thành ảnh rồi gửi thẳng tới máy in nhiệt
 * (Bluetooth / Wi-Fi-LAN). In qua hộp thoại của hệ điều hành vẫn dùng HTML như cũ.
 */
export type ReceiptBlock =
  | { t: "text"; text: string; align?: "left" | "center" | "right"; bold?: boolean; size?: "sm" | "md" | "lg" }
  /** Một dòng hai cột: tên bên trái (tự xuống dòng), số lượng bên phải. `box` = ô vuông để tích. */
  | { t: "row"; left: string; right: string; bold?: boolean; box?: boolean }
  /** Tiêu đề mục có gạch chân */
  | { t: "heading"; text: string }
  | { t: "line"; dashed?: boolean }
  /** Dòng để viết tay: "Người mua: ........" */
  | { t: "blank"; label: string }
  | { t: "feed"; lines?: number }
  /** Cắt giấy (máy có dao cắt) giữa hai phiếu */
  | { t: "cut" };

export type Receipt = ReceiptBlock[];
