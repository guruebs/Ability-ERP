"use strict";

const SEGMENT_CATEGORIES = [
  "Energy, Power and Renewable",
  "Industrial and Manufacturing",
  "Water and Environmental",
  "Automation and Digital Solutions",
  "Electrical and Engineering",
  "Products and Services",
];

const DEFAULT_SEGMENT_CATALOG = [
  // Energy, Power and Renewable
  { category: "Energy, Power and Renewable", name: "Solar Power Plant", code: "EPR-SPP" },
  { category: "Energy, Power and Renewable", name: "Solar EPC", code: "EPR-SEPC" },
  { category: "Energy, Power and Renewable", name: "Solar Automation", code: "EPR-SAUT" },
  { category: "Energy, Power and Renewable", name: "Solar PPC", code: "EPR-SPPC" },
  { category: "Energy, Power and Renewable", name: "Power Generation", code: "EPR-PGEN" },
  { category: "Energy, Power and Renewable", name: "Hydro Power", code: "EPR-HYD" },
  { category: "Energy, Power and Renewable", name: "Thermal Power", code: "EPR-THM" },
  { category: "Energy, Power and Renewable", name: "Wind Energy", code: "EPR-WND" },
  { category: "Energy, Power and Renewable", name: "Battery Energy Storage System (BESS)", code: "EPR-BESS" },
  { category: "Energy, Power and Renewable", name: "Energy Management System", code: "EPR-EMS" },
  { category: "Energy, Power and Renewable", name: "Electrical Substations", code: "EPR-SUB" },
  { category: "Energy, Power and Renewable", name: "Transmission and Distribution", code: "EPR-TND" },
  { category: "Energy, Power and Renewable", name: "SLDC and Grid Automation", code: "EPR-SLDC" },

  // Industrial and Manufacturing
  { category: "Industrial and Manufacturing", name: "Sugar Industry", code: "IND-SUG" },
  { category: "Industrial and Manufacturing", name: "Cement Industry", code: "IND-CEM" },
  { category: "Industrial and Manufacturing", name: "Steel Industry", code: "IND-STL" },
  { category: "Industrial and Manufacturing", name: "Iron and Metal Industry", code: "IND-IRM" },
  { category: "Industrial and Manufacturing", name: "Pharmaceutical Industry", code: "IND-PHM" },
  { category: "Industrial and Manufacturing", name: "Chemical Industry", code: "IND-CHM" },
  { category: "Industrial and Manufacturing", name: "Fertilizer Industry", code: "IND-FRT" },
  { category: "Industrial and Manufacturing", name: "Food and Beverage Industry", code: "IND-FNB" },
  { category: "Industrial and Manufacturing", name: "Paper and Pulp Industry", code: "IND-PNP" },
  { category: "Industrial and Manufacturing", name: "Textile Industry", code: "IND-TXT" },
  { category: "Industrial and Manufacturing", name: "Automobile Industry", code: "IND-AUT" },
  { category: "Industrial and Manufacturing", name: "Oil and Gas", code: "IND-ONG" },
  { category: "Industrial and Manufacturing", name: "Mining Industry", code: "IND-MIN" },
  { category: "Industrial and Manufacturing", name: "Manufacturing Industry", code: "IND-MFG" },

  // Water and Environmental
  { category: "Water and Environmental", name: "Water Treatment Plant (WTP)", code: "WAT-WTP" },
  { category: "Water and Environmental", name: "Sewage Treatment Plant (STP)", code: "WAT-STP" },
  { category: "Water and Environmental", name: "Effluent Treatment Plant (ETP)", code: "WAT-ETP" },
  { category: "Water and Environmental", name: "Zero Liquid Discharge (ZLD)", code: "WAT-ZLD" },
  { category: "Water and Environmental", name: "Reverse Osmosis (RO)", code: "WAT-RO" },
  { category: "Water and Environmental", name: "Water Distribution Automation", code: "WAT-WDA" },
  { category: "Water and Environmental", name: "Wastewater Management", code: "WAT-WWM" },

  // Automation and Digital Solutions
  { category: "Automation and Digital Solutions", name: "PLC Automation", code: "AUT-PLC" },
  { category: "Automation and Digital Solutions", name: "SCADA Systems", code: "AUT-SCADA" },
  { category: "Automation and Digital Solutions", name: "DCS Automation", code: "AUT-DCS" },
  { category: "Automation and Digital Solutions", name: "RTU Systems", code: "AUT-RTU" },
  { category: "Automation and Digital Solutions", name: "Industrial IoT", code: "AUT-IIOT" },
  { category: "Automation and Digital Solutions", name: "Remote Monitoring", code: "AUT-RMON" },
  { category: "Automation and Digital Solutions", name: "Telemetry Systems", code: "AUT-TEL" },
  { category: "Automation and Digital Solutions", name: "Communication Gateways", code: "AUT-GW" },
  { category: "Automation and Digital Solutions", name: "Industrial Data Acquisition", code: "AUT-IDA" },
  { category: "Automation and Digital Solutions", name: "Digital Monitoring Solutions", code: "AUT-DMS" },
  { category: "Automation and Digital Solutions", name: "Building Management Systems", code: "AUT-BMS" },

  // Electrical and Engineering
  { category: "Electrical and Engineering", name: "LT Panels", code: "ELE-LT" },
  { category: "Electrical and Engineering", name: "HT Panels", code: "ELE-HT" },
  { category: "Electrical and Engineering", name: "PCC Panels", code: "ELE-PCC" },
  { category: "Electrical and Engineering", name: "MCC Panels", code: "ELE-MCC" },
  { category: "Electrical and Engineering", name: "IMCC Panels", code: "ELE-IMCC" },
  { category: "Electrical and Engineering", name: "APFC Panels", code: "ELE-APFC" },
  { category: "Electrical and Engineering", name: "RMU Panels", code: "ELE-RMU" },
  { category: "Electrical and Engineering", name: "VFD Panels", code: "ELE-VFD" },
  { category: "Electrical and Engineering", name: "Electrical Control Panels", code: "ELE-ECP" },
  { category: "Electrical and Engineering", name: "Turnkey Electrical Projects", code: "ELE-TRN" },

  // Products and Services
  { category: "Products and Services", name: "Robotics", code: "PRS-ROB" },
  { category: "Products and Services", name: "EV Charging Solutions", code: "PRS-EV" },
  { category: "Products and Services", name: "Industrial Automation Products", code: "PRS-IAP" },
  { category: "Products and Services", name: "Annual Maintenance Contract (AMC)", code: "PRS-AMC" },
  { category: "Products and Services", name: "Installation Services", code: "PRS-INS" },
  { category: "Products and Services", name: "Commissioning Services", code: "PRS-COM" },
  { category: "Products and Services", name: "Maintenance and Repair Services", code: "PRS-MNT" },
  { category: "Products and Services", name: "Engineering Consultancy", code: "PRS-CON" },
];

const LEGACY_SEGMENT_ALIASES = {
  "electrical lt and ht panels": "LT Panels",
  "pcc, mcc, imcc, apfc and rmu panels": "PCC Panels",
  "plc and scada automation": "PLC Automation",
  "rtu and sldc telemetry systems": "RTU Systems",
  "solar power plant automation": "Solar Automation",
  "ppc (power plant controller)": "Solar PPC",
  "remote monitoring systems": "Remote Monitoring",
  "industrial iot and communication gateways": "Industrial IoT",
  "solar and hydro power projects": "Solar Power Plant",
  "water and wastewater automation": "Wastewater Management",
  "industrial automation": "PLC Automation",
  "turnkey electrical and automation projects": "Turnkey Electrical Projects",
  "installation, commissioning and maintenance services": "Installation Services",
  "vfd panel": "VFD Panels",
  "ev": "EV Charging Solutions",
};

const REVENUE_TYPES = [
  "Product Sale",
  "Project",
  "Engineering",
  "Installation",
  "Commissioning",
  "Service",
  "AMC",
  "Maintenance",
];

function createDefaultSegmentSeed() {
  return DEFAULT_SEGMENT_CATALOG.map((item, idx) => ({
    id: idx + 1,
    code: item.code,
    name: item.name,
    category: item.category,
    description: `${item.name} (${item.category})`,
    display_order: idx + 1,
    is_active: true,
    created_by: 1,
    created_at: "2026-04-01T09:00:00Z",
    updated_at: "2026-04-01T09:00:00Z",
  }));
}

function syncActiveSegmentsArray(state) {
  const list = Array.isArray(state.businessSegments) ? state.businessSegments : [];
  state.SEGMENTS = list
    .filter((s) => s.is_active !== false)
    .sort((a, b) => Number(a.display_order || 0) - Number(b.display_order || 0) || a.id - b.id)
    .map((s) => s.name);
}

function ensureBusinessSegmentsInitialized(state) {
  if (!Array.isArray(state.businessSegments) || state.businessSegments.length === 0) {
    state.businessSegments = createDefaultSegmentSeed();
  } else {
    const byName = new Map(state.businessSegments.map((s) => [String(s.name || "").trim().toLowerCase(), s]));
    let maxId = state.businessSegments.reduce((m, s) => Math.max(m, Number(s.id || 0)), 0);
    for (const def of DEFAULT_SEGMENT_CATALOG) {
      const key = def.name.toLowerCase();
      if (!byName.has(key)) {
        maxId += 1;
        state.businessSegments.push({
          id: maxId,
          code: def.code,
          name: def.name,
          category: def.category,
          description: `${def.name} (${def.category})`,
          display_order: maxId,
          is_active: true,
          created_by: 1,
          created_at: "2026-04-01T09:00:00Z",
          updated_at: "2026-04-01T09:00:00Z",
        });
      }
    }
  }
  state.salesTargets = state.salesTargets || [];
  state.salesTargetRevisions = state.salesTargetRevisions || [];
  syncActiveSegmentsArray(state);
  return state.businessSegments;
}

function resolveSegmentFromState(state, input, { allowInactive = false } = {}) {
  const list = ensureBusinessSegmentsInitialized(state);
  const rawId =
    input && typeof input === "object"
      ? input.business_segment_id ?? input.segment_id ?? input.id
      : typeof input === "number"
      ? input
      : null;
  const rawName =
    input && typeof input === "object"
      ? input.business_segment ?? input.segment_name ?? input.name
      : typeof input === "string"
      ? input
      : null;

  let found = null;
  if (rawId !== null && rawId !== undefined && rawId !== "") {
    found = list.find((s) => Number(s.id) === Number(rawId)) || null;
  }
  if (!found && rawName !== null && rawName !== undefined) {
    const trimmed = String(rawName).trim();
    if (!trimmed) return { ok: false, error: "Business Segment is required." };
    const lower = trimmed.toLowerCase();
    found =
      list.find((s) => String(s.name || "").trim().toLowerCase() === lower) ||
      list.find((s) => String(s.code || "").trim().toLowerCase() === lower) ||
      null;
    if (!found && LEGACY_SEGMENT_ALIASES[lower]) {
      const mapped = LEGACY_SEGMENT_ALIASES[lower].toLowerCase();
      found = list.find((s) => String(s.name || "").trim().toLowerCase() === mapped) || null;
    }
  }

  if (!found) {
    return {
      ok: false,
      error: rawName
        ? `Invalid Business Segment "${String(rawName).trim()}". Select an active segment from the Business Segment Master.`
        : "Business Segment is required.",
    };
  }
  if (!allowInactive && found.is_active === false) {
    return {
      ok: false,
      error: `Business Segment "${found.name}" is inactive and cannot be assigned to new records.`,
    };
  }
  return { ok: true, segment: found };
}

function normalizeRevenueType(val) {
  const s = String(val || "").trim();
  if (!s) return null;
  const match = REVENUE_TYPES.find((rt) => rt.toLowerCase() === s.toLowerCase());
  return match || s;
}

function validateRevenueType(val, { required = false } = {}) {
  const s = String(val || "").trim();
  if (!s) {
    if (required) return { ok: false, error: `Revenue Type is required (${REVENUE_TYPES.join(", ")})` };
    return { ok: true, value: null };
  }
  const match = REVENUE_TYPES.find((rt) => rt.toLowerCase() === s.toLowerCase());
  if (!match) {
    return { ok: false, error: `Invalid Revenue Type "${s}". Allowed: ${REVENUE_TYPES.join(", ")}` };
  }
  return { ok: true, value: match };
}

module.exports = {
  SEGMENT_CATEGORIES,
  DEFAULT_SEGMENT_CATALOG,
  LEGACY_SEGMENT_ALIASES,
  REVENUE_TYPES,
  createDefaultSegmentSeed,
  syncActiveSegmentsArray,
  ensureBusinessSegmentsInitialized,
  resolveSegmentFromState,
  normalizeRevenueType,
  validateRevenueType,
};
