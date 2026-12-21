export const BUSINESS_TYPES = [
  { value: "LOCAL", label: "Local (Indian Business)" },
  { value: "EXPORT", label: "Export" },
];

export const DEFAULT_ORDER_TYPES = ["Manufacturing", "AMC", "Service", "Trading"];

export const CURRENCY_DECIMALS = {
  BHD: 3, BIF: 0, CLF: 4, CLP: 0, DJF: 0, GNF: 0, IQD: 3, ISK: 0,
  JOD: 3, JPY: 0, KMF: 0, KRW: 0, KWD: 3, LYD: 3, OMR: 3, PYG: 0,
  RWF: 0, TND: 3, UGX: 0, UYI: 0, VND: 0, VUV: 0, XAF: 0, XOF: 0, XPF: 0,
};

export const FALLBACK_CURRENCIES = [
  { code: "INR", name: "Indian Rupee", decimals: 2 },
  { code: "USD", name: "US Dollar", decimals: 2 },
  { code: "EUR", name: "Euro", decimals: 2 },
  { code: "GBP", name: "British Pound", decimals: 2 },
  { code: "AED", name: "UAE Dirham", decimals: 2 },
  { code: "SAR", name: "Saudi Riyal", decimals: 2 },
  { code: "SGD", name: "Singapore Dollar", decimals: 2 },
  { code: "MYR", name: "Malaysian Ringgit", decimals: 2 },
  { code: "BDT", name: "Bangladeshi Taka", decimals: 2 },
  { code: "NPR", name: "Nepalese Rupee", decimals: 2 },
  { code: "JPY", name: "Japanese Yen", decimals: 0 },
  { code: "CNY", name: "Chinese Yuan", decimals: 2 },
  { code: "AUD", name: "Australian Dollar", decimals: 2 },
  { code: "CAD", name: "Canadian Dollar", decimals: 2 },
  { code: "CHF", name: "Swiss Franc", decimals: 2 },
];

export const FALLBACK_COUNTRIES = [
  "India", "Australia", "Bangladesh", "Canada", "China", "France", "Germany", "Indonesia",
  "Italy", "Japan", "Malaysia", "Nepal", "Netherlands", "Oman", "Qatar", "Saudi Arabia",
  "Singapore", "South Africa", "South Korea", "Spain", "Sri Lanka", "Switzerland",
  "Thailand", "United Arab Emirates", "United Kingdom", "United States", "Vietnam",
];

export function getCurrencyDecimals(code) {
  const c = String(code || "INR").trim().toUpperCase();
  return CURRENCY_DECIMALS[c] ?? 2;
}

export function businessTypeLabel(code) {
  if (code === "LOCAL") return "Local (Indian Business)";
  if (code === "EXPORT") return "Export";
  return "Unclassified";
}

export function formatCurrencyAmount(code, amount) {
  if (amount === null || amount === undefined || amount === "") return "—";
  const curr = String(code || "INR").trim().toUpperCase();
  const num = Number(amount);
  if (!Number.isFinite(num)) return "—";
  const dec = getCurrencyDecimals(curr);
  const locale = curr === "INR" ? "en-IN" : "en-US";
  return `${curr} ${num.toLocaleString(locale, {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  })}`;
}

const SCALE = 6;
const SCALE_FACTOR = 1000000n;

export function parseScaled(val, scale = SCALE) {
  if (val === null || val === undefined || val === "") return 0n;
  const s = String(val).trim().replace(/,/g, "");
  if (!s) return 0n;
  const neg = s.startsWith("-");
  const clean = neg ? s.slice(1) : s;
  if (!/^\d+(\.\d+)?$/.test(clean)) {
    const n = Number(s);
    if (!Number.isFinite(n)) return 0n;
    return parseScaled(n.toFixed(scale), scale);
  }
  const [intPart, fracRaw = ""] = clean.split(".");
  const fracPadded = (fracRaw + "0".repeat(scale + 2)).slice(0, scale);
  const extraDigit = Number((fracRaw + "0".repeat(scale + 2))[scale] || "0");
  let bi = BigInt(intPart) * 10n ** BigInt(scale) + BigInt(fracPadded);
  if (extraDigit >= 5) bi += 1n;
  return neg ? -bi : bi;
}

export function roundScaled(scaledVal, targetDecimals = 2, srcScale = SCALE) {
  if (targetDecimals >= srcScale) {
    const mul = 10n ** BigInt(targetDecimals - srcScale);
    return scaledVal * mul;
  }
  const shift = BigInt(srcScale - targetDecimals);
  const div = 10n ** shift;
  const neg = scaledVal < 0n;
  const abs = neg ? -scaledVal : scaledVal;
  const q = abs / div;
  const r = abs % div;
  const half = div / 2n;
  const rounded = r >= half ? q + 1n : q;
  return (neg ? -rounded : rounded) * div;
}

export function scaledToNumber(scaledVal, targetDecimals = 2, srcScale = SCALE) {
  const rounded = roundScaled(scaledVal, targetDecimals, srcScale);
  const neg = rounded < 0n;
  const abs = neg ? -rounded : rounded;
  const str = abs.toString().padStart(srcScale + 1, "0");
  const intPart = str.slice(0, str.length - srcScale) || "0";
  const fracPart = targetDecimals > 0 ? `.${str.slice(str.length - srcScale, str.length - srcScale + targetDecimals)}` : "";
  return Number(`${neg ? "-" : ""}${intPart}${fracPart}`);
}

export function multiplyScaled(aScaled, bScaled, targetDecimals = 2) {
  const product = aScaled * bScaled;
  const neg = product < 0n;
  const abs = neg ? -product : product;
  const q = abs / SCALE_FACTOR;
  const r = abs % SCALE_FACTOR;
  const roundedUnit = r >= SCALE_FACTOR / 2n ? q + 1n : q;
  return scaledToNumber(neg ? -roundedUnit : roundedUnit, targetDecimals, SCALE);
}

export function calcOrderFinancials({
  basic_value = 0,
  tax_amount = 0,
  freight_charges = 0,
  other_charges = 0,
  discount_amount = 0,
  order_currency = "INR",
  exchange_rate = 1,
}) {
  const curr = String(order_currency || "INR").trim().toUpperCase();
  const dec = getCurrencyDecimals(curr);
  const b = parseScaled(basic_value);
  const t = parseScaled(tax_amount);
  const fr = parseScaled(freight_charges);
  const ot = parseScaled(other_charges);
  const di = parseScaled(discount_amount);
  const totalScaled = b + t + fr + ot - di;
  const totalOrderValue = scaledToNumber(totalScaled, dec);

  const exRateScaled = curr === "INR" ? parseScaled(1) : parseScaled(exchange_rate || 1);
  const exRateNum = curr === "INR" ? 1 : scaledToNumber(exRateScaled, 6);
  const inrScaledDirect = curr === "INR" ? roundScaled(totalScaled, 2) : null;
  const inrEquivalent =
    curr === "INR"
      ? scaledToNumber(inrScaledDirect, 2)
      : multiplyScaled(totalScaled, exRateScaled, 2);

  return {
    order_currency: curr,
    decimals: dec,
    total_order_value: totalOrderValue,
    exchange_rate: exRateNum,
    inr_equivalent_value: inrEquivalent,
  };
}

export function calcPoFinancials({
  po_currency = "INR",
  po_basic_value = 0,
  po_tax_amount = 0,
  po_other_charges = 0,
  po_discount = 0,
  po_exchange_rate = null,
}) {
  const curr = String(po_currency || "INR").trim().toUpperCase();
  const dec = getCurrencyDecimals(curr);
  const b = parseScaled(po_basic_value);
  const t = parseScaled(po_tax_amount);
  const o = parseScaled(po_other_charges);
  const d = parseScaled(po_discount);
  const totalScaled = b + t + o - d;
  const poTotal = scaledToNumber(totalScaled, dec);
  const hasEx = po_exchange_rate !== null && po_exchange_rate !== undefined && po_exchange_rate !== "" && Number(po_exchange_rate) > 0;
  const exNum = hasEx ? scaledToNumber(parseScaled(po_exchange_rate), 6) : null;
  const converted = hasEx ? multiplyScaled(totalScaled, parseScaled(po_exchange_rate), 2) : null;

  return {
    po_currency: curr,
    decimals: dec,
    po_total_value: poTotal,
    po_exchange_rate: exNum,
    po_converted_value: converted,
  };
}
