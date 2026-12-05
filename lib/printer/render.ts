"use client";

import type { Receipt, ReceiptBlock } from "./receipt";

/** Ảnh đen trắng 1 bit/điểm, mỗi hàng `bytesPerRow` byte, bit cao = điểm bên trái, 1 = in đen. */
export type MonoImage = { width: number; height: number; bytesPerRow: number; data: Uint8Array };

const FONT = 'Arial, "Helvetica Neue", Helvetica, "Noto Sans", sans-serif';
const PAD = 8;

/**
 * Vẽ phiếu thành ảnh (tiếng Việt có dấu in đúng trên mọi máy in nhiệt, không phụ thuộc bảng mã của máy).
 * Trả về một ảnh cho mỗi đoạn giữa các lệnh cắt giấy.
 */
export function renderReceipt(receipt: Receipt, width: number, scale = 1): MonoImage[] {
  const segments: ReceiptBlock[][] = [[]];
  for (const b of receipt) {
    if (b.t === "cut") segments.push([]);
    else segments[segments.length - 1].push(b);
  }
  return segments.filter((s) => s.length > 0).map((s) => renderSegment(s, width, scale));
}

type Ctx = CanvasRenderingContext2D;


function wrap(ctx: Ctx, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    const words = para.split(/\s+/).filter(Boolean);
    let line = "";
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (ctx.measureText(next).width <= maxWidth) {
        line = next;
        continue;
      }
      if (line) out.push(line);
      // Từ quá dài: cắt theo ký tự
      let rest = w;
      while (ctx.measureText(rest).width > maxWidth && rest.length > 1) {
        let n = rest.length - 1;
        while (n > 1 && ctx.measureText(rest.slice(0, n)).width > maxWidth) n--;
        out.push(rest.slice(0, n));
        rest = rest.slice(n);
      }
      line = rest;
    }
    out.push(line);
  }
  return out;
}

type Op = (ctx: Ctx, y: number) => void;

function renderSegment(blocks: ReceiptBlock[], width: number, k: number): MonoImage {
  // Cỡ chữ gốc theo khổ giấy × hệ số phóng to
  const base = (width >= 576 ? 26 : 22) * k;
  const fontPx = (size?: "sm" | "md" | "lg") => Math.round(size === "lg" ? base * 1.35 : size === "sm" ? base * 0.85 : base);
  const measure = document.createElement("canvas").getContext("2d");
  if (!measure) throw new Error("Trình duyệt không hỗ trợ canvas");
  const inner = width - PAD * 2;
  const ops: Op[] = [];
  let y = 4;

  const setFont = (ctx: Ctx, px: number, bold?: boolean) => {
    ctx.font = `${bold ? "700" : "400"} ${px}px ${FONT}`;
  };

  for (const b of blocks) {
    if (b.t === "text") {
      const px = fontPx(b.size);
      const bold = b.bold || b.size === "lg";
      setFont(measure, px, bold);
      for (const line of wrap(measure, b.text, inner)) {
        const yy = y;
        ops.push((ctx) => {
          setFont(ctx, px, bold);
          ctx.textAlign = b.align ?? "left";
          const x = b.align === "center" ? width / 2 : b.align === "right" ? width - PAD : PAD;
          ctx.fillText(line, x, yy);
        });
        y += Math.round(px * 1.3);
      }
    } else if (b.t === "heading") {
      const px = fontPx("md");
      setFont(measure, px, true);
      y += Math.round(px * 0.35);
      for (const line of wrap(measure, b.text.toUpperCase(), inner)) {
        const yy = y;
        ops.push((ctx) => {
          setFont(ctx, px, true);
          ctx.textAlign = "left";
          ctx.fillText(line, PAD, yy);
        });
        y += Math.round(px * 1.25);
      }
      const ly = y;
      ops.push((ctx) => ctx.fillRect(PAD, ly, inner, 2));
      y += 6;
    } else if (b.t === "row") {
      const px = fontPx("md");
      setFont(measure, px, true);
      const rightW = b.right ? measure.measureText(b.right).width : 0;
      const boxW = b.box ? Math.round(px * 0.8) : 0;
      const leftX = PAD + (boxW ? boxW + 8 : 0);
      setFont(measure, px, b.bold);
      const lines = wrap(measure, b.left, Math.max(40, inner - (leftX - PAD) - rightW - 10));
      const top = y;
      lines.forEach((line, i) => {
        const yy = y;
        ops.push((ctx) => {
          setFont(ctx, px, b.bold);
          ctx.textAlign = "left";
          ctx.fillText(line, leftX, yy);
          if (i === 0 && b.right) {
            setFont(ctx, px, true);
            ctx.textAlign = "right";
            ctx.fillText(b.right, width - PAD, yy);
          }
        });
        y += Math.round(px * 1.3);
      });
      if (boxW) {
        ops.push((ctx) => {
          ctx.lineWidth = 2;
          ctx.strokeRect(PAD + 1, top + Math.round(px * 0.15), boxW, boxW);
        });
      }
      y += 2;
    } else if (b.t === "line") {
      y += 6;
      const ly = y;
      ops.push((ctx) => {
        if (b.dashed) for (let x = PAD; x < width - PAD; x += 12) ctx.fillRect(x, ly, 6, 2);
        else ctx.fillRect(PAD, ly, inner, 2);
      });
      y += 10;
    } else if (b.t === "blank") {
      const px = fontPx("md");
      setFont(measure, px);
      const lw = measure.measureText(b.label).width;
      y += 8;
      const yy = y;
      ops.push((ctx) => {
        setFont(ctx, px);
        ctx.textAlign = "left";
        ctx.fillText(b.label, PAD, yy);
        for (let x = PAD + lw + 8; x < width - PAD; x += 6) ctx.fillRect(x, yy + px - 4, 2, 2);
      });
      y += Math.round(px * 1.4);
    } else if (b.t === "feed") {
      y += Math.round(fontPx("md") * 1.3 * (b.lines ?? 1));
    }
  }
  const height = Math.max(8, y + 6);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Trình duyệt không hỗ trợ canvas");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#000";
  ctx.strokeStyle = "#000";
  ctx.textBaseline = "top";
  for (const op of ops) op(ctx, 0);

  const px = ctx.getImageData(0, 0, width, height).data;
  const bytesPerRow = Math.ceil(width / 8);
  const data = new Uint8Array(bytesPerRow * height);
  for (let yy = 0; yy < height; yy++) {
    for (let x = 0; x < width; x++) {
      const i = (yy * width + x) * 4;
      const lum = px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114;
      if (lum < 150) data[yy * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return { width, height, bytesPerRow, data };
}
