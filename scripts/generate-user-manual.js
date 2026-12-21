"use strict";

const fs = require("fs");
const path = require("path");
const { generateEmployeeUserManualPdf } = require("../server/userManualPdf");

const ROOT_DIR = path.resolve(__dirname, "..");
const OUTPUT_PDF = path.join(ROOT_DIR, "ABILITY_ERP_Employee_User_Manual.pdf");

async function main() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "package.json"), "utf8"));
  const buf = await generateEmployeeUserManualPdf({
    companyName: "Ability Automation Solutions Pvt. Ltd.",
    domain: process.env.ERP_DOMAIN || "erp.abilityautomation.com",
    officialEmail: process.env.MS_GRAPH_SENDER_EMAIL || "sales@ability-automation.com",
    version: pkg.version || "1.0.0",
  });
  fs.writeFileSync(OUTPUT_PDF, buf);
  console.log(`[USER-MANUAL] Generated ${OUTPUT_PDF} (${buf.length} bytes)`);
}

main().catch((err) => {
  console.error("[USER-MANUAL] ERROR:", err.message || err);
  process.exit(1);
});
