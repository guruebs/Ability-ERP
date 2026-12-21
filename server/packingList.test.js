"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  formatDisplayDate,
  normalizePackingItems,
  buildPackingListData,
} = require("./packingList");

test("formatDisplayDate converts ISO dates to DD/MM/YYYY", () => {
  assert.equal(formatDisplayDate("2026-09-12"), "12/09/2026");
  assert.equal(formatDisplayDate("2026-09-12T10:30:00Z"), "12/09/2026");
  assert.equal(formatDisplayDate(""), "");
});

test("normalizePackingItems handles roll/meter weights and standard unit multipliers", () => {
  const items = normalizePackingItems([
    { description: "1.5SQMM X 4CORE Cable", quantity: 100, unit: "Mtr.", unit_wt_kg: 15.7 },
    { description: "0.75MM2 Shielded Cable", quantity: 40, unit: "Mtr.", unit_wt_kg: 11.0 },
    { description: "415V PCC Panel", quantity: 2, unit: "Nos", unit_wt_kg: 250 },
    { description: "Override Weight Item", quantity: 5, unit: "Nos", unit_wt_kg: 10, total_wt_kg: 48.5 },
  ]);
  assert.equal(items[0].total_wt_kg, 15.7);
  assert.equal(items[1].total_wt_kg, 11);
  assert.equal(items[2].total_wt_kg, 500);
  assert.equal(items[3].total_wt_kg, 48.5);
});

test("buildPackingListData computes total weight, packings count, and party headers", () => {
  const pl = buildPackingListData({
    dn: {
      id: 5,
      dn_no: "DN-2627-001",
      packing_list_no: "1",
      package_unit: "Roll",
      total_packages: 4,
      transporter: "VRL LOGISTICS",
      lr_no: "LR-882",
      vehicle_no: "MH-12-AB-1234",
      items: [
        { description: "Cable 1", quantity: 100, unit: "Mtr.", unit_wt_kg: 15.7, total_wt_kg: 15.7 },
        { description: "Cable 2", quantity: 40, unit: "Mtr.", unit_wt_kg: 11, total_wt_kg: 11 },
        { description: "Cable 3", quantity: 500, unit: "Mtr.", unit_wt_kg: 65.5, total_wt_kg: 65.5 },
        { description: "Cable 4", quantity: 200, unit: "Mtr.", unit_wt_kg: 19.95, total_wt_kg: 19.95 },
      ],
    },
    invoice: { invoice_no: "AASPL/INV-113", invoice_date: "2026-09-12" },
    customer: {
      name: "QUANTSOLAR TECHNOLOGIES PRIVATE LIMITED",
      address: "SHOP NO 9, ELLORA MARKET",
      city: "BEHALA",
      state: "WEST BENGAL",
      pincode: "700034",
      gstin: "19AAACQ4317K1ZA",
      contact_person: "Mr. Nitish Raj",
      contact_phone: "+91 7050053176",
    },
    settings: {
      company_name: "Ability Automation Solutions Pvt. Ltd.",
      company_address: "Plot B-42, Sector 63, Noida, UP - 201301",
      company_gstin: "09AAYCA0952C1ZJ",
    },
  });

  assert.equal(pl.packing_list_no, "1");
  assert.equal(pl.total_weight_display, "112.15");
  assert.equal(pl.total_packings_padded, "04");
  assert.equal(pl.package_unit, "Roll");
  assert.equal(pl.qty_unit_header, "Mtr.");
  assert.equal(pl.invoice_no, "AASPL/INV-113");
  assert.equal(pl.invoice_date_display, "12/09/2026");
  assert.equal(pl.consignor.gstin, "09AAYCA0952C1ZJ");
  assert.equal(pl.consignee.contact_person, "Mr. Nitish Raj");
  assert.equal(pl.transporter, "VRL LOGISTICS");
});
