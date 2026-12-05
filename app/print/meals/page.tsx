import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireEmployee } from "@/lib/auth/session";
import { canViewMealRecipes } from "@/lib/auth/roles";
import { getMyBranches } from "@/lib/branches";
import { getBranding } from "@/lib/branding";
import { loadMealPlan } from "@/lib/meals-data";
import { addDays, buildShoppingList, dayLabel, formatAmount, MARKET_GROUP_LABELS, marketGroupOf, type MarketGroup } from "@/lib/meals";
import { isValidDateString, vnDateString } from "@/lib/time";
import type { Receipt } from "@/lib/printer/receipt";
import PrintToolbar from "./PrintToolbar";

export const metadata: Metadata = { title: "In phiếu cơm nhân viên" };
export const instant = false;

const MAX_DAYS = 14;
type Part = "all" | "market" | "cook";

/**
 * Phiếu in khổ giấy 80 mm (máy in hóa đơn nhiệt): phiếu đi chợ + phiếu nấu (công thức đã nhân theo số suất).
 * Nằm ngoài nhóm (app) để không có thanh đầu trang / điều hướng.
 */
export default async function PrintMealsPage({ searchParams }: PageProps<"/print/meals">) {
  const me = await requireEmployee();
  if (!canViewMealRecipes(me.role)) redirect("/meals");
  const params = await searchParams;
  const branches = await getMyBranches(me);
  const branchId = typeof params.branch === "string" && branches.some((b) => b.id === params.branch) ? params.branch : branches[0]?.id;
  if (!branchId) redirect("/meals");

  const today = vnDateString();
  const from = isValidDateString(params.from) ? params.from : today;
  let to = isValidDateString(params.to) && params.to >= from ? params.to : from;
  if (to > addDays(from, MAX_DAYS - 1)) to = addDays(from, MAX_DAYS - 1);
  const part: Part = params.part === "market" || params.part === "cook" ? params.part : "all";
  const override = Math.round(Number(params.s));
  const fixedServings = Number.isFinite(override) && override > 0 && override <= 500 ? override : null;

  const [plan, branding] = await Promise.all([loadMealPlan(branchId, from, to), getBranding()]);
  // Số suất nhập tay áp dụng cho mọi món; không nhập thì mỗi món theo số người đăng ký ăn món đó
  const days = plan.map((d) => ({
    ...d,
    servings: fixedServings ?? d.servings,
    dishes: d.dishes.map((dish) => ({ ...dish, servings: fixedServings ?? dish.servings })),
  }));
  /** "Thịt kho 10 · Rau 12" — chỉ ghi số khi các món khác nhau */
  const dishSummary = (d: (typeof days)[number]) =>
    d.dishes.every((x) => x.servings === d.servings) ? d.dishes.map((x) => x.name).join(" · ") : d.dishes.map((x) => `${x.name} ${x.servings}`).join(" · ");
  const branchName = branches.find((b) => b.id === branchId)?.name ?? "";
  const totalServings = days.reduce((s, d) => s + d.servings, 0);

  const lines = buildShoppingList(
    days.flatMap((d) => d.dishes.map((dish) => ({ dishName: dish.name, servings: dish.servings, ingredients: dish.ingredients })))
  );
  const groups = (["protein", "veg", "spice"] as MarketGroup[])
    .map((g) => ({ group: g, lines: lines.filter((l) => marketGroupOf(l.name) === g) }))
    .filter((g) => g.lines.length > 0);
  const printedAt = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" }).format(new Date());
  const range = from === to ? `${dayLabel(from)}/${from.slice(0, 4)}` : `${dayLabel(from)} → ${dayLabel(to)}`;

  // Cùng nội dung như HTML bên dưới, dạng khối — để in thẳng qua Bluetooth / Wi-Fi (xem lib/printer)
  const receipt: Receipt = [];
  if (days.length === 0) {
    receipt.push({ t: "text", text: "Không có thực đơn trong ngày đã chọn.", align: "center" });
  } else {
    if (part !== "cook") {
      receipt.push(
        { t: "text", text: "PHIẾU ĐI CHỢ", align: "center", size: "lg" },
        { t: "text", text: `${branding.brandName} · ${branchName}`, align: "center", size: "sm" },
        { t: "text", text: range, align: "center", bold: true },
        { t: "line", dashed: true }
      );
      for (const d of days) {
        receipt.push({ t: "row", left: dayLabel(d.date), right: `${d.servings} suất`, bold: true });
        receipt.push({ t: "text", text: dishSummary(d), size: "sm" });
      }
      if (days.length > 1) receipt.push({ t: "row", left: "Tổng", right: `${totalServings} suất` });
      if (totalServings === 0) {
        receipt.push({ t: "text", text: "Chưa có suất nào — nhập số suất ở thanh trên rồi in lại.", align: "center" });
      } else {
        for (const g of groups) {
          receipt.push({ t: "heading", text: MARKET_GROUP_LABELS[g.group] });
          for (const l of g.lines) receipt.push({ t: "row", left: l.name, right: formatAmount(l.quantity, l.unit), box: true });
        }
      }
      receipt.push({ t: "line", dashed: true }, { t: "blank", label: "Người mua:" }, { t: "blank", label: "Tổng tiền:" });
      receipt.push({ t: "text", text: `In lúc ${printedAt}`, align: "center", size: "sm" });
      if (part === "all") receipt.push({ t: "cut" });
    }
    if (part !== "market") {
      for (const d of days) {
        receipt.push({ t: "text", text: "PHIẾU NẤU", align: "center", size: "lg" });
        receipt.push({ t: "text", text: `${dayLabel(d.date)} · ${d.servings} suất`, align: "center", bold: true });
        if (d.note) receipt.push({ t: "text", text: `Ghi chú: ${d.note}`, align: "center", size: "sm" });
        for (const dish of d.dishes) {
          receipt.push({ t: "heading", text: dish.servings === d.servings ? dish.name : `${dish.name} · ${dish.servings} suất` });
          for (const i of dish.ingredients) {
            receipt.push({ t: "row", left: `- ${i.name}${i.note ? ` (${i.note})` : ""}`, right: formatAmount(i.quantity * dish.servings, i.unit) });
          }
          for (const step of (dish.instructions ?? "").split("\n").map((x) => x.trim()).filter(Boolean)) {
            receipt.push({ t: "text", text: step });
          }
        }
        receipt.push({ t: "cut" });
      }
    }
  }

  return (
    <>
      <style>{`
        @page { size: 80mm auto; margin: 0; }
        @media print {
          html, body { background: #fff !important; }
          .no-print { display: none !important; }
          .receipt { margin: 0 !important; box-shadow: none !important; }
          .cut { break-after: page; }
        }
        .receipt { width: 72mm; margin: 12px auto; padding: 3mm 2mm; background: #fff; color: #000;
          font-family: Arial, Helvetica, sans-serif; font-size: 12.5px; line-height: 1.35; box-shadow: 0 1px 4px rgb(0 0 0 / .15); }
        .receipt * { color: #000 !important; }
        .receipt h1 { font-size: 16px; font-weight: 800; text-align: center; text-transform: uppercase; margin: 0; }
        .receipt h2 { font-size: 13.5px; font-weight: 800; text-transform: uppercase; margin: 8px 0 3px; border-bottom: 1px solid #000; }
        .receipt .center { text-align: center; }
        .receipt .muted { font-size: 11px; }
        .receipt .row { display: flex; gap: 4px; align-items: baseline; }
        .receipt .row .name { flex: 1; min-width: 0; }
        .receipt .row .qty { font-weight: 700; white-space: nowrap; }
        .receipt .box { display: inline-block; width: 11px; height: 11px; border: 1.5px solid #000; margin-right: 4px; flex: none; transform: translateY(1px); }
        .receipt .dash { border-top: 1px dashed #000; margin: 6px 0; }
        .receipt .scissor { border-top: 1px dashed #000; margin: 10px 0 2px; text-align: center; font-size: 10px; }
        .receipt ol { margin: 2px 0 0; padding-left: 0; list-style: none; }
        .receipt li.step { margin-bottom: 3px; }
        .receipt .blank { border-bottom: 1px dotted #000; flex: 1; height: 14px; }
      `}</style>

      <PrintToolbar
        branchId={branchId}
        from={from}
        to={to}
        part={part}
        servings={fixedServings}
        registered={plan.map((d) => ({ date: d.date, servings: d.servings }))}
        receipt={receipt}
      />

      {days.length === 0 ? (
        <div className="receipt"><p className="center">Không có thực đơn trong ngày đã chọn.</p></div>
      ) : (
        <div className="receipt">
          {part !== "cook" && (
            <section className={part === "all" ? "cut" : undefined}>
              <h1>Phiếu đi chợ</h1>
              <p className="center muted">{branding.brandName} · {branchName}</p>
              <p className="center"><strong>{range}</strong></p>
              <div className="dash" />
              {days.map((d) => (
                <div key={d.date}>
                  <div className="row">
                    <span className="name"><strong>{dayLabel(d.date)}</strong></span>
                    <span className="qty">{d.servings} suất</span>
                  </div>
                  <p className="muted">{dishSummary(d)}</p>
                </div>
              ))}
              {days.length > 1 && <p className="row"><span className="name">Tổng</span><span className="qty">{totalServings} suất</span></p>}
              {totalServings === 0 ? (
                <p className="center" style={{ marginTop: 8 }}>Chưa có suất nào — nhập số suất ở thanh trên rồi in lại.</p>
              ) : (
                groups.map((g) => (
                  <div key={g.group}>
                    <h2>{MARKET_GROUP_LABELS[g.group]}</h2>
                    {g.lines.map((l) => (
                      <div key={`${l.name}|${l.unit}`} className="row" style={{ marginBottom: 2 }}>
                        <span className="box" />
                        <span className="name">{l.name}</span>
                        <span className="qty">{formatAmount(l.quantity, l.unit)}</span>
                      </div>
                    ))}
                  </div>
                ))
              )}
              <div className="dash" />
              <div className="row"><span>Người mua:</span><span className="blank" /></div>
              <div className="row"><span>Tổng tiền:</span><span className="blank" /></div>
              <p className="muted center" style={{ marginTop: 4 }}>In lúc {printedAt}</p>
              {part === "all" && <p className="scissor">✂ - - - - - - - - - - - - - - - - - - - -</p>}
            </section>
          )}

          {part !== "market" &&
            days.map((d) => (
              <section key={d.date}>
                <h1 style={{ marginTop: 4 }}>Phiếu nấu</h1>
                <p className="center"><strong>{dayLabel(d.date)} · {d.servings} suất</strong></p>
                {d.note && <p className="center muted">Ghi chú: {d.note}</p>}
                {d.dishes.map((dish) => (
                  <div key={dish.id}>
                    <h2>{dish.name}{dish.servings !== d.servings && ` · ${dish.servings} suất`}</h2>
                    {dish.ingredients.map((i, idx) => (
                      <div key={idx} className="row">
                        <span className="name">- {i.name}{i.note ? ` (${i.note})` : ""}</span>
                        <span className="qty">{formatAmount(i.quantity * dish.servings, i.unit)}</span>
                      </div>
                    ))}
                    {dish.instructions && (
                      <ol>
                        {dish.instructions.split("\n").filter((s) => s.trim()).map((s, idx) => (
                          <li key={idx} className="step">{s.trim()}</li>
                        ))}
                      </ol>
                    )}
                  </div>
                ))}
                <p className="scissor">✂ - - - - - - - - - - - - - - - - - - - -</p>
              </section>
            ))}
        </div>
      )}
    </>
  );
}
