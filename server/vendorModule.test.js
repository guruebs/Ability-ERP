"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { encryptSensitive, decryptSensitive, maskAccountNumber, validateUploadedDocument } = require("./vendorCrypto");
const { validateVendorRegistrationPayload, validateVendorInvoiceSubmission, checkApprovalAuthority, checkSeparationOfDuties } = require("./vendorValidation");

test("AES-256-GCM bank detail encryption roundtrip and masking", () => {
  const plain = "50200019283746";
  const enc = encryptSensitive(plain);
  assert.ok(enc.startsWith("enc:v1:"), "Ciphertext must carry versioned enc:v1 prefix");
  assert.notEqual(enc, plain);
  assert.equal(decryptSensitive(enc), plain);
  assert.equal(maskAccountNumber(plain), "XXXXXXXXXX3746");
});

test("Magic-byte document validation blocks forged PDF/EXE and accepts valid PDF/PNG", () => {
  const validPdf = {
    originalname: "pan_card.pdf",
    mimetype: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n"),
  };
  assert.equal(validateUploadedDocument(validPdf, { vendor_max_upload_mb: "10" }), null);

  const fakePdf = {
    originalname: "malware.pdf",
    mimetype: "application/pdf",
    buffer: Buffer.from("MZ\x90\x00ThisIsAnExecutableNotPdf"),
  };
  assert.match(validateUploadedDocument(fakePdf, { vendor_max_upload_mb: "10" }), /does not match/i);

  const validPng = {
    originalname: "cheque.png",
    mimetype: "image/png",
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  };
  assert.equal(validateUploadedDocument(validPng, { vendor_max_upload_mb: "10" }), null);

  const oversized = {
    originalname: "huge.pdf",
    mimetype: "application/pdf",
    buffer: Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(2 * 1024 * 1024)]),
  };
  assert.match(validateUploadedDocument(oversized, { vendor_max_upload_mb: "1" }), /exceeds maximum/i);
});

test("Vendor registration payload validates PAN, GSTIN, IFSC, and declaration", () => {
  const validPayload = {
    company_name: "Apex Switchgear Components Pvt. Ltd.",
    business_type: "Private Limited",
    registered_address: "Plot 12, MIDC Bhosari",
    city: "Pune",
    state: "Maharashtra",
    pincode: "411026",
    country: "India",
    contact_person: "Rajesh Verma",
    designation: "Director",
    mobile: "+91 9822011223",
    email: "accounts@apexswitchgear.in",
    pan_number: "AABCA1234F",
    gst_status: "REGISTERED",
    gstin: "27AABCA1234F1Z5",
    gst_address: "Plot 12, MIDC Bhosari, Pune",
    account_holder_name: "Apex Switchgear Components Pvt. Ltd.",
    bank_name: "HDFC Bank",
    branch_name: "Bhosari",
    account_number: "50200019283746",
    ifsc_code: "HDFC0000123",
    account_type: "Current",
    nature_of_business: "Switchgear Manufacturing",
    products_services: "MCCBs, Contactor Assemblies",
    msme_registered: true,
    udyam_number: "UDYAM-MH-26-0012345",
    declaration_accepted: true,
  };
  assert.deepEqual(validateVendorRegistrationPayload(validPayload), []);

  const badPayload = { ...validPayload, pan_number: "BADPAN", ifsc_code: "1234", declaration_accepted: false };
  const errs = validateVendorRegistrationPayload(badPayload);
  assert.ok(errs.some((e) => /PAN/i.test(e)));
  assert.ok(errs.some((e) => /IFSC/i.test(e)));
  assert.ok(errs.some((e) => /Declaration/i.test(e)));
});

test("Vendor invoice submission checks duplicate invoice #, PO match, math, and PDF", () => {
  const vendor = { id: 10, vendor_code: "VND-0001", name: "Apex", is_active: true, onboarding_status: "APPROVED" };
  const pos = [{ id: 50, po_no: "PO-2627-0001", vendor_id: 10, status: "SENT", grand_total: 118000 }];
  const docs = [{ doc_role: "INVOICE_PDF" }];

  const okRes = validateVendorInvoiceSubmission({
    vendor,
    payload: {
      invoice_number: "INV-101",
      invoice_date: "2026-12-01",
      invoice_type: "PO_BASED",
      po_number: "PO-2627-0001",
      basic_amount: 100000,
      cgst_amount: 9000,
      sgst_amount: 9000,
      igst_amount: 0,
      other_charges: 0,
      tds_amount: 2000,
      total_amount: 116000,
    },
    existingInvoices: [],
    purchaseOrders: pos,
    attachments: docs,
  });
  assert.deepEqual(okRes.errors, []);
  assert.equal(okRes.matchedPo.id, 50);

  const dupRes = validateVendorInvoiceSubmission({
    vendor,
    payload: {
      invoice_number: "INV-101",
      invoice_date: "2026-12-01",
      invoice_type: "PO_BASED",
      po_number: "PO-2627-0001",
      basic_amount: 100000,
      cgst_amount: 9000,
      sgst_amount: 9000,
      tds_amount: 0,
      total_amount: 118000,
    },
    existingInvoices: [{ id: 99, vendor_id: 10, invoice_number: "INV-101", erp_invoice_ref: "VINV-2627-0001", status: "SUBMITTED" }],
    purchaseOrders: pos,
    attachments: docs,
  });
  assert.ok(dupRes.errors.some((e) => /Duplicate Invoice Number/i.test(e)));
});

test("Approval limits and separation of duties enforce payment security", () => {
  assert.match(checkSeparationOfDuties(5, 5) || "", /Separation of duties/i);
  assert.equal(checkSeparationOfDuties(5, 8), null);

  const limits = { "Accounts Manager": 500000 };
  assert.equal(
    checkApprovalAuthority({ role: { name: "Accounts Manager", level: "HEAD" }, dept: { code: "ACC" }, amount: 300000, limitsConfig: limits }).allowed,
    true
  );
  assert.equal(
    checkApprovalAuthority({ role: { name: "Accounts Manager", level: "HEAD" }, dept: { code: "ACC" }, amount: 750000, limitsConfig: limits }).allowed,
    false
  );
  assert.equal(
    checkApprovalAuthority({ role: { name: "Managing Director", level: "HEAD" }, dept: { code: "MGT" }, amount: 9000000, limitsConfig: limits }).allowed,
    true
  );
});
