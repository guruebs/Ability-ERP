"use strict";

const path = require("path");

const BUSINESS_TYPES = [
  { value: "LOCAL", label: "Local (Indian Business)" },
  { value: "EXPORT", label: "Export" },
];

const DEFAULT_ORDER_TYPES = ["Manufacturing", "AMC", "Service", "Trading"];

const PRIORITY_CURRENCIES = [
  "INR", "USD", "EUR", "GBP", "AED", "SAR", "SGD", "MYR",
  "BDT", "NPR", "JPY", "CNY", "AUD", "CAD", "CHF",
];

// Decimal precision overrides per ISO 4217
const CURRENCY_DECIMALS = {
  BHD: 3, BIF: 0, CLF: 4, CLP: 0, DJF: 0, GNF: 0, IQD: 3, ISK: 0,
  JOD: 3, JPY: 0, KMF: 0, KRW: 0, KWD: 3, LYD: 3, OMR: 3, PYG: 0,
  RWF: 0, TND: 3, UGX: 0, UYI: 0, VND: 0, VUV: 0, XAF: 0, XOF: 0, XPF: 0,
};

const CURRENCY_NAMES = {
  AED: "UAE Dirham",
  AFN: "Afghan Afghani",
  ALL: "Albanian Lek",
  AMD: "Armenian Dram",
  ANG: "Netherlands Antillean Guilder",
  AOA: "Angolan Kwanza",
  ARS: "Argentine Peso",
  AUD: "Australian Dollar",
  AWG: "Aruban Florin",
  AZN: "Azerbaijani Manat",
  BAM: "Bosnia-Herzegovina Convertible Mark",
  BBD: "Barbadian Dollar",
  BDT: "Bangladeshi Taka",
  BGN: "Bulgarian Lev",
  BHD: "Bahraini Dinar",
  BIF: "Burundian Franc",
  BMD: "Bermudian Dollar",
  BND: "Brunei Dollar",
  BOB: "Bolivian Boliviano",
  BRL: "Brazilian Real",
  BSD: "Bahamian Dollar",
  BTN: "Bhutanese Ngultrum",
  BWP: "Botswanan Pula",
  BYN: "Belarusian Ruble",
  BZD: "Belize Dollar",
  CAD: "Canadian Dollar",
  CDF: "Congolese Franc",
  CHF: "Swiss Franc",
  CLP: "Chilean Peso",
  CNY: "Chinese Yuan",
  COP: "Colombian Peso",
  CRC: "Costa Rican Colón",
  CUP: "Cuban Peso",
  CVE: "Cape Verdean Escudo",
  CZK: "Czech Koruna",
  DJF: "Djiboutian Franc",
  DKK: "Danish Krone",
  DOP: "Dominican Peso",
  DZD: "Algerian Dinar",
  EGP: "Egyptian Pound",
  ERN: "Eritrean Nakfa",
  ETB: "Ethiopian Birr",
  EUR: "Euro",
  FJD: "Fijian Dollar",
  FKP: "Falkland Islands Pound",
  GBP: "British Pound",
  GEL: "Georgian Lari",
  GHS: "Ghanaian Cedi",
  GIP: "Gibraltar Pound",
  GMD: "Gambian Dalasi",
  GNF: "Guinean Franc",
  GTQ: "Guatemalan Quetzal",
  GYD: "Guyanese Dollar",
  HKD: "Hong Kong Dollar",
  HNL: "Honduran Lempira",
  HTG: "Haitian Gourde",
  HUF: "Hungarian Forint",
  IDR: "Indonesian Rupiah",
  ILS: "Israeli New Shekel",
  INR: "Indian Rupee",
  IQD: "Iraqi Dinar",
  IRR: "Iranian Rial",
  ISK: "Icelandic Króna",
  JMD: "Jamaican Dollar",
  JOD: "Jordanian Dinar",
  JPY: "Japanese Yen",
  KES: "Kenyan Shilling",
  KGS: "Kyrgystani Som",
  KHR: "Cambodian Riel",
  KMF: "Comorian Franc",
  KPW: "North Korean Won",
  KRW: "South Korean Won",
  KWD: "Kuwaiti Dinar",
  KYD: "Cayman Islands Dollar",
  KZT: "Kazakhstani Tenge",
  LAK: "Laotian Kip",
  LBP: "Lebanese Pound",
  LKR: "Sri Lankan Rupee",
  LRD: "Liberian Dollar",
  LSL: "Lesotho Loti",
  LYD: "Libyan Dinar",
  MAD: "Moroccan Dirham",
  MDL: "Moldovan Leu",
  MGA: "Malagasy Ariary",
  MKD: "Macedonian Denar",
  MMK: "Myanmar Kyat",
  MNT: "Mongolian Tugrik",
  MOP: "Macanese Pataca",
  MRU: "Mauritanian Ouguiya",
  MUR: "Mauritian Rupee",
  MVR: "Maldivian Rufiyaa",
  MWK: "Malawian Kwacha",
  MXN: "Mexican Peso",
  MYR: "Malaysian Ringgit",
  MZN: "Mozambican Metical",
  NAD: "Namibian Dollar",
  NGN: "Nigerian Naira",
  NIO: "Nicaraguan Córdoba",
  NOK: "Norwegian Krone",
  NPR: "Nepalese Rupee",
  NZD: "New Zealand Dollar",
  OMR: "Omani Rial",
  PAB: "Panamanian Balboa",
  PEN: "Peruvian Sol",
  PGK: "Papua New Guinean Kina",
  PHP: "Philippine Peso",
  PKR: "Pakistani Rupee",
  PLN: "Polish Zloty",
  PYG: "Paraguayan Guarani",
  QAR: "Qatari Riyal",
  RON: "Romanian Leu",
  RSD: "Serbian Dinar",
  RUB: "Russian Ruble",
  RWF: "Rwandan Franc",
  SAR: "Saudi Riyal",
  SBD: "Solomon Islands Dollar",
  SCR: "Seychellois Rupee",
  SDG: "Sudanese Pound",
  SEK: "Swedish Krona",
  SGD: "Singapore Dollar",
  SHP: "St. Helena Pound",
  SLE: "Sierra Leonean Leone",
  SLL: "Sierra Leonean Leone (Old)",
  SOS: "Somali Shilling",
  SRD: "Surinamese Dollar",
  SSP: "South Sudanese Pound",
  STN: "São Tomé & Príncipe Dobra",
  SYP: "Syrian Pound",
  SZL: "Swazi Lilangeni",
  THB: "Thai Baht",
  TJS: "Tajikistani Somoni",
  TMT: "Turkmenistani Manat",
  TND: "Tunisian Dinar",
  TOP: "Tongan Paʻanga",
  TRY: "Turkish Lira",
  TTD: "Trinidad & Tobago Dollar",
  TWD: "New Taiwan Dollar",
  TZS: "Tanzanian Shilling",
  UAH: "Ukrainian Hryvnia",
  UGX: "Ugandan Shilling",
  USD: "US Dollar",
  UYU: "Uruguayan Peso",
  UZS: "Uzbekistani Som",
  VES: "Venezuelan Bolívar",
  VND: "Vietnamese Dong",
  VUV: "Vanuatu Vatu",
  WST: "Samoan Tala",
  XAF: "Central African CFA Franc",
  XCD: "East Caribbean Dollar",
  XCG: "Caribbean Guilder",
  XOF: "West African CFA Franc",
  XPF: "CFP Franc",
  YER: "Yemeni Rial",
  ZAR: "South African Rand",
  ZMW: "Zambian Kwacha",
  ZWG: "Zimbabwean Gold",
};

const ACTIVE_ISO_CURRENCIES = (() => {
  const fromIntl = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("currency") : [];
  const allCodes = Array.from(new Set([...PRIORITY_CURRENCIES, ...Object.keys(CURRENCY_NAMES), ...fromIntl])).filter(
    (c) => /^[A-Z]{3}$/.test(c) && !["XTS", "XXX", "XAU", "XAG", "XPD", "XPT", "XDR", "XSU", "XUA"].includes(c)
  );
  const dn = typeof Intl.DisplayNames === "function" ? new Intl.DisplayNames(["en"], { type: "currency" }) : null;
  const rank = new Map(PRIORITY_CURRENCIES.map((c, idx) => [c, idx]));
  allCodes.sort((a, b) => {
    const ra = rank.has(a) ? rank.get(a) : 999;
    const rb = rank.has(b) ? rank.get(b) : 999;
    if (ra !== rb) return ra - rb;
    return a.localeCompare(b);
  });
  return allCodes.map((code) => {
    let name = CURRENCY_NAMES[code] || "";
    if (!name && dn) {
      try { name = dn.of(code) || code; } catch { name = code; }
    }
    return {
      code,
      name: name || code,
      decimals: CURRENCY_DECIMALS[code] ?? 2,
    };
  });
})();

const CURRENCY_SET = new Set(ACTIVE_ISO_CURRENCIES.map((c) => c.code));

const COUNTRIES = [
  "India", "Afghanistan", "Albania", "Algeria", "Andorra", "Angola", "Antigua and Barbuda", "Argentina", "Armenia",
  "Australia", "Austria", "Azerbaijan", "Bahamas", "Bahrain", "Bangladesh", "Barbados", "Belarus", "Belgium",
  "Belize", "Benin", "Bhutan", "Bolivia", "Bosnia and Herzegovina", "Botswana", "Brazil", "Brunei", "Bulgaria",
  "Burkina Faso", "Burundi", "Cabo Verde", "Cambodia", "Cameroon", "Canada", "Central African Republic", "Chad",
  "Chile", "China", "Colombia", "Comoros", "Congo", "Costa Rica", "Côte d'Ivoire", "Croatia", "Cuba", "Cyprus",
  "Czechia", "Democratic Republic of the Congo", "Denmark", "Djibouti", "Dominica", "Dominican Republic",
  "Ecuador", "Egypt", "El Salvador", "Equatorial Guinea", "Eritrea", "Estonia", "Eswatini", "Ethiopia", "Fiji",
  "Finland", "France", "Gabon", "Gambia", "Georgia", "Germany", "Ghana", "Greece", "Grenada", "Guatemala",
  "Guinea", "Guinea-Bissau", "Guyana", "Haiti", "Honduras", "Hong Kong", "Hungary", "Iceland", "Indonesia",
  "Iran", "Iraq", "Ireland", "Israel", "Italy", "Jamaica", "Japan", "Jordan", "Kazakhstan", "Kenya", "Kiribati",
  "Kuwait", "Kyrgyzstan", "Laos", "Latvia", "Lebanon", "Lesotho", "Liberia", "Libya", "Liechtenstein", "Lithuania",
  "Luxembourg", "Madagascar", "Malawi", "Malaysia", "Maldives", "Mali", "Malta", "Marshall Islands", "Mauritania",
  "Mauritius", "Mexico", "Micronesia", "Moldova", "Monaco", "Mongolia", "Montenegro", "Morocco", "Mozambique",
  "Myanmar", "Namibia", "Nauru", "Nepal", "Netherlands", "New Zealand", "Nicaragua", "Niger", "Nigeria",
  "North Korea", "North Macedonia", "Norway", "Oman", "Pakistan", "Palau", "Palestine", "Panama",
  "Papua New Guinea", "Paraguay", "Peru", "Philippines", "Poland", "Portugal", "Qatar", "Romania", "Russia",
  "Rwanda", "Saint Kitts and Nevis", "Saint Lucia", "Saint Vincent and the Grenadines", "Samoa", "San Marino",
  "Sao Tome and Principe", "Saudi Arabia", "Senegal", "Serbia", "Seychelles", "Sierra Leone", "Singapore",
  "Slovakia", "Slovenia", "Solomon Islands", "Somalia", "South Africa", "South Korea", "South Sudan", "Spain",
  "Sri Lanka", "Sudan", "Suriname", "Sweden", "Switzerland", "Syria", "Taiwan", "Tajikistan", "Tanzania",
  "Thailand", "Timor-Leste", "Togo", "Tonga", "Trinidad and Tobago", "Tunisia", "Turkey", "Turkmenistan",
  "Tuvalu", "Uganda", "Ukraine", "United Arab Emirates", "United Kingdom", "United States", "Uruguay",
  "Uzbekistan", "Vanuatu", "Vatican City", "Venezuela", "Vietnam", "Yemen", "Zambia", "Zimbabwe",
];

const COUNTRY_SET = new Set(COUNTRIES.map((c) => c.toLowerCase()));

function getCurrencyDecimals(code) {
  const norm = String(code || "INR").trim().toUpperCase();
  return CURRENCY_DECIMALS[norm] ?? 2;
}

function isValidCurrencyCode(code) {
  return CURRENCY_SET.has(String(code || "").trim().toUpperCase());
}

function getOrderTypes(db) {
  const raw = db?.settings?.order_types;
  if (typeof raw === "string" && raw.trim()) {
    const list = raw.split(",").map((x) => x.trim()).filter(Boolean);
    if (list.length > 0) return list;
  }
  if (Array.isArray(db?.ORDER_TYPES) && db.ORDER_TYPES.length > 0) {
    return db.ORDER_TYPES;
  }
  return [...DEFAULT_ORDER_TYPES];
}

// --- Exact BigInt Decimal Arithmetic (scale = 10^6) ---
const SCALE = 6;
const SCALE_FACTOR = 1000000n;

function parseScaled(val) {
  if (val === null || val === undefined || val === "") return 0n;
  const s = typeof val === "number" ? (Number.isFinite(val) ? val.toFixed(SCALE) : "0") : String(val).trim();
  if (!s) return 0n;
  const clean = s.replace(/,/g, "");
  const m = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(clean);
  if (!m) {
    const n = Number(clean);
    if (!Number.isFinite(n)) throw new Error(`Invalid decimal value "${val}"`);
    return parseScaled(n.toFixed(SCALE));
  }
  const sign = m[1] === "-" ? -1n : 1n;
  const intPart = BigInt(m[2]);
  const fracRaw = (m[3] || "").padEnd(SCALE + 1, "0");
  const fracMain = BigInt(fracRaw.slice(0, SCALE));
  const roundDigit = Number(fracRaw[SCALE] || "0");
  let mag = intPart * SCALE_FACTOR + fracMain;
  if (roundDigit >= 5) mag += 1n;
  return sign * mag;
}

function scaledToNumber(scaled, decimals = 2) {
  const rounded = roundScaled(scaled, decimals);
  const sign = rounded < 0n ? -1 : 1;
  const abs = rounded < 0n ? -rounded : rounded;
  const intPart = abs / SCALE_FACTOR;
  const fracPart = String(abs % SCALE_FACTOR).padStart(SCALE, "0").slice(0, decimals);
  const str = decimals > 0 ? `${sign < 0 ? "-" : ""}${intPart}.${fracPart}` : `${sign < 0 ? "-" : ""}${intPart}`;
  return Number(str);
}

function roundScaled(scaled, decimals = 2) {
  const d = Math.max(0, Math.min(SCALE, Number(decimals)));
  const step = 10n ** BigInt(SCALE - d);
  if (step === 1n) return scaled;
  const sign = scaled < 0n ? -1n : 1n;
  const abs = scaled < 0n ? -scaled : scaled;
  const rem = abs % step;
  let q = abs / step;
  if (rem * 2n >= step) q += 1n;
  return sign * q * step;
}

function multiplyScaled(aScaled, bScaled, outDecimals = 2) {
  // Product has scale 10^12; divide by 10^(12 - outDecimals) with half-up rounding, then return Number
  const prod = aScaled * bScaled;
  const d = Math.max(0, Math.min(SCALE, Number(outDecimals)));
  const div = 10n ** BigInt(SCALE * 2 - d);
  const sign = prod < 0n ? -1n : 1n;
  const abs = prod < 0n ? -prod : prod;
  const rem = abs % div;
  let q = abs / div;
  if (rem * 2n >= div) q += 1n;
  const finalInt = sign * q;
  const pow = 10n ** BigInt(d);
  const iPart = (finalInt < 0n ? -finalInt : finalInt) / pow;
  const fPart = String((finalInt < 0n ? -finalInt : finalInt) % pow).padStart(d, "0");
  const str = d > 0 ? `${finalInt < 0n ? "-" : ""}${iPart}.${fPart}` : `${finalInt < 0n ? "-" : ""}${iPart}`;
  return Number(str);
}

function calcOrderFinancials({
  basic_value = 0,
  tax_amount = 0,
  freight_charges = 0,
  other_charges = 0,
  discount_amount = 0,
  order_currency = "INR",
  exchange_rate = 1,
}) {
  const cur = String(order_currency || "INR").trim().toUpperCase();
  const decimals = getCurrencyDecimals(cur);
  const basic = parseScaled(basic_value);
  const tax = parseScaled(tax_amount);
  const freight = parseScaled(freight_charges);
  const other = parseScaled(other_charges);
  const discount = parseScaled(discount_amount);

  const totalScaled = roundScaled(basic + tax + freight + other - discount, decimals);
  const rateScaled = cur === "INR" ? SCALE_FACTOR : parseScaled(exchange_rate || 0);
  const inrEquivalent = multiplyScaled(totalScaled, rateScaled, 2);

  return {
    order_currency: cur,
    decimals,
    basic_value: scaledToNumber(basic, decimals),
    tax_amount: scaledToNumber(tax, decimals),
    freight_charges: scaledToNumber(freight, decimals),
    other_charges: scaledToNumber(other, decimals),
    discount_amount: scaledToNumber(discount, decimals),
    total_order_value: scaledToNumber(totalScaled, decimals),
    exchange_rate: cur === "INR" ? 1 : scaledToNumber(rateScaled, 6),
    inr_equivalent_value: inrEquivalent,
  };
}

function calcPoFinancials({
  po_currency = "INR",
  po_basic_value = 0,
  po_tax_amount = 0,
  po_other_charges = 0,
  po_discount = 0,
  po_exchange_rate = null,
}) {
  const cur = String(po_currency || "INR").trim().toUpperCase();
  const decimals = getCurrencyDecimals(cur);
  const basic = parseScaled(po_basic_value);
  const tax = parseScaled(po_tax_amount);
  const other = parseScaled(po_other_charges);
  const discount = parseScaled(po_discount);
  const totalScaled = roundScaled(basic + tax + other - discount, decimals);

  let poConvertedValue = null;
  let poExchangeRateNum = null;
  if (po_exchange_rate !== null && po_exchange_rate !== undefined && po_exchange_rate !== "" && Number(po_exchange_rate) > 0) {
    const rateScaled = parseScaled(po_exchange_rate);
    poExchangeRateNum = scaledToNumber(rateScaled, 6);
    poConvertedValue = multiplyScaled(totalScaled, rateScaled, 2);
  }

  return {
    po_currency: cur,
    po_basic_value: scaledToNumber(basic, decimals),
    po_tax_amount: scaledToNumber(tax, decimals),
    po_other_charges: scaledToNumber(other, decimals),
    po_discount: scaledToNumber(discount, decimals),
    po_total_value: scaledToNumber(totalScaled, decimals),
    po_exchange_rate: poExchangeRateNum,
    po_converted_value: poConvertedValue,
  };
}

function orderInrEquivalent(o) {
  if (!o) return 0;
  if (o.inr_equivalent_value !== null && o.inr_equivalent_value !== undefined && Number.isFinite(Number(o.inr_equivalent_value))) {
    return Number(o.inr_equivalent_value);
  }
  const cur = String(o.order_currency || o.currency || "INR").trim().toUpperCase();
  const baseVal = o.total_order_value !== null && o.total_order_value !== undefined
    ? Number(o.total_order_value)
    : Number(o.order_value || 0);
  if (cur === "INR") return Number.isFinite(baseVal) ? baseVal : 0;
  if (o.exchange_rate && Number(o.exchange_rate) > 0) {
    return multiplyScaled(parseScaled(baseVal), parseScaled(o.exchange_rate), 2);
  }
  return 0;
}

function orderOriginalTotal(o) {
  if (!o) return 0;
  if (o.total_order_value !== null && o.total_order_value !== undefined && Number.isFinite(Number(o.total_order_value))) {
    return Number(o.total_order_value);
  }
  return Number(o.order_value || 0);
}

// Validate PO Document Upload (PDF, XLS, XLSX only, using extension + magic bytes)
const ALLOWED_PO_DOC_EXTS = new Set(["pdf", "xls", "xlsx"]);
const ALLOWED_PO_DOC_MIMES = new Set([
  "application/pdf",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/octet-stream",
]);

function hasValidPoMagicBytes(ext, buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return false;
  if (ext === "pdf") {
    return buffer.slice(0, 5).toString("ascii") === "%PDF-";
  }
  if (ext === "xls") {
    // Legacy Excel OLE2 compound file header: D0 CF 11 E0 A1 B1 1A E1
    return buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0;
  }
  if (ext === "xlsx") {
    // ZIP/OOXML container: PK\x03\x04 or PK\x05\x06
    return buffer[0] === 0x50 && buffer[1] === 0x4b && (buffer[2] === 0x03 || buffer[2] === 0x05);
  }
  return false;
}

function validatePoUploadFile(file, maxMb = 25) {
  if (!file || !file.buffer) return "File is required";
  if (file.buffer.length === 0) return "Uploaded file is empty";
  if (file.buffer.length > maxMb * 1024 * 1024) {
    return `File exceeds maximum allowed size of ${maxMb} MB`;
  }
  const origName = String(file.originalname || "");
  const ext = path.extname(origName).replace(/^\./, "").toLowerCase();
  if (!ext || !ALLOWED_PO_DOC_EXTS.has(ext)) {
    return `Unsupported file format ".${ext || "?"}". Only PDF, XLS, and XLSX files are allowed for Customer PO documents.`;
  }
  const mime = String(file.mimetype || "").toLowerCase();
  if (mime && !ALLOWED_PO_DOC_MIMES.has(mime)) {
    return `Unsupported MIME type (${mime}). Only PDF, XLS, and XLSX files are allowed.`;
  }
  if (!hasValidPoMagicBytes(ext, file.buffer)) {
    return `Uploaded file content does not match declared .${ext.toUpperCase()} format.`;
  }
  return null;
}

module.exports = {
  BUSINESS_TYPES,
  DEFAULT_ORDER_TYPES,
  ACTIVE_ISO_CURRENCIES,
  COUNTRIES,
  COUNTRY_SET,
  getCurrencyDecimals,
  isValidCurrencyCode,
  getOrderTypes,
  parseScaled,
  scaledToNumber,
  roundScaled,
  multiplyScaled,
  calcOrderFinancials,
  calcPoFinancials,
  orderInrEquivalent,
  orderOriginalTotal,
  hasValidPoMagicBytes,
  validatePoUploadFile,
};
