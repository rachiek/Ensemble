const CM_PER_IN = 2.54;

// [bust, waist, hips, shoulder] in inches
const WOMEN_US_CHART = {
  XXS: [29.5, 22.0, 32.0, 13.8],
  XS: [31.5, 24.0, 34.0, 14.4],
  S: [33.5, 26.0, 36.0, 15.0],
  M: [35.5, 28.0, 38.0, 15.6],
  L: [38.0, 31.0, 41.0, 16.3],
  XL: [40.5, 33.5, 43.5, 17.0],
  XXL: [43.0, 36.0, 46.0, 17.8],
};

// [chest, waist, hips, shoulder] in inches
const MEN_US_CHART = {
  XS: [34.0, 28.0, 34.5, 16.2],
  S: [36.5, 30.5, 37.0, 17.0],
  M: [39.0, 33.0, 39.5, 17.8],
  L: [41.5, 35.5, 42.0, 18.6],
  XL: [44.5, 38.5, 44.5, 19.4],
  XXL: [47.5, 41.5, 47.0, 20.2],
};

const UK_CHART = {
  6: [31.5, 24.0, 34.0, 14.4],
  8: [32.5, 25.0, 35.0, 14.7],
  10: [34.0, 26.5, 36.5, 15.2],
  12: [36.0, 28.5, 38.5, 15.8],
  14: [38.0, 30.5, 40.5, 16.4],
  16: [40.0, 32.5, 42.5, 17.0],
  18: [42.0, 34.5, 44.5, 17.6],
};

const WOMEN_LETTERS = ["XXS", "XS", "S", "M", "L", "XL", "XXL"];
const MEN_LETTERS = ["XS", "S", "M", "L", "XL", "XXL"];

const WOMEN_EU_BY_LETTER = {
  XXS: "32",
  XS: "34",
  S: "36",
  M: "38",
  L: "40",
  XL: "42",
  XXL: "44",
};

const MEN_EU_BY_LETTER = {
  XS: "44",
  S: "46",
  M: "48",
  L: "50",
  XL: "52",
  XXL: "54",
};

const SIZE_RANK = {
  XXS: 0,
  XS: 1,
  S: 2,
  M: 3,
  L: 4,
  XL: 5,
  XXL: 6,
  6: 1,
  8: 2,
  10: 3,
  12: 4,
  14: 5,
  16: 6,
  18: 7,
};

const CHARTS = {
  "edikted.com": { chart: WOMEN_US_CHART, ease: 1.0, runs: "small" },
  "motelrocks.com": { chart: UK_CHART, ease: 0.8, runs: "small", system: "UK" },
  "brandymelvilleusa.com": { chart: WOMEN_US_CHART, ease: 0.0, runs: "true" },
  "allbirds.com": { chart: WOMEN_US_CHART, ease: 0.0, runs: "true" },
  "il.shein.com": { chart: WOMEN_US_CHART, ease: 0.3, runs: "small" },
  "us.shein.com": { chart: WOMEN_US_CHART, ease: 0.3, runs: "small" },
};

const GENERIC = { chart: WOMEN_US_CHART, ease: 0.4, runs: "true" };
const FIT_EASE = { fitted: -0.8, regular: 0.0, relaxed: 1.3, oversized: 2.2 };

// Standard shoe size conversion tables: [EU, US, UK, CM]
const SHOE_TABLE_WOMEN = [
  [34, 4, 2, 21.3],
  [35, 5, 2.5, 22.0],
  [35.5, 5.5, 3, 22.5],
  [36, 6, 3.5, 23.0],
  [36.5, 6.5, 4, 23.5],
  [37, 7, 4.5, 23.8],
  [37.5, 7.5, 5, 24.1],
  [38, 8, 5.5, 24.5],
  [38.5, 8.5, 6, 25.0],
  [39, 9, 6.5, 25.4],
  [40, 9.5, 7, 25.7],
  [40.5, 10, 7.5, 26.0],
  [41, 10.5, 8, 26.5],
  [42, 11, 8.5, 27.0],
  [42.5, 11.5, 9, 27.5],
  [43, 12, 9.5, 28.0],
  [44, 13, 10.5, 28.7],
  [45, 14, 11.5, 29.5],
];

const SHOE_TABLE_MEN = [
  [38.5, 6, 5, 24.0],
  [39, 6.5, 5.5, 24.5],
  [40, 7, 6, 25.0],
  [40.5, 7.5, 6.5, 25.5],
  [41, 8, 7, 26.0],
  [42, 8.5, 7.5, 26.5],
  [42.5, 9, 8, 27.0],
  [43, 9.5, 8.5, 27.5],
  [44, 10, 9, 28.0],
  [44.5, 10.5, 9.5, 28.5],
  [45, 11, 10, 29.0],
  [45.5, 11.5, 10.5, 29.5],
  [46, 12, 11, 30.0],
  [47, 13, 12, 30.5],
  [48, 14, 13, 31.0],
  [49, 15, 14, 31.5],
];

const UK_SHOE_DOMAINS = new Set(["motelrocks.com", "uk.shein.com"]);
const US_SHOE_DOMAINS = new Set([
  "us.shein.com",
  "ae.com",
  "edikted.com",
  "fashionnova.com",
  "ohpolly.com",
  "gymshark.com",
  "whitefoxboutique.com",
  "meshki.com",
  "brandymelvilleusa.com",
  "allbirds.com",
]);

const cmToIn = (value) => Number(value) / CM_PER_IN;

function isMaleProfile(profile) {
  return String(profile?.gender || "").toLowerCase() === "male";
}

function shoeTable(gender) {
  return String(gender || "").toLowerCase() === "male" ? SHOE_TABLE_MEN : SHOE_TABLE_WOMEN;
}

function interpolateColumns(value, fromCol, toCol, table) {
  if (!Number.isFinite(value)) return null;
  if (value <= table[0][fromCol]) {
    const slope = (table[1][toCol] - table[0][toCol]) / (table[1][fromCol] - table[0][fromCol]);
    return table[0][toCol] + (value - table[0][fromCol]) * slope;
  }
  const last = table.length - 1;
  if (value >= table[last][fromCol]) {
    const slope =
      (table[last][toCol] - table[last - 1][toCol]) /
      (table[last][fromCol] - table[last - 1][fromCol]);
    return table[last][toCol] + (value - table[last][fromCol]) * slope;
  }
  for (let i = 0; i < last; i += 1) {
    const lo = table[i][fromCol];
    const hi = table[i + 1][fromCol];
    if (value >= lo && value <= hi) {
      const ratio = hi === lo ? 0 : (value - lo) / (hi - lo);
      return table[i][toCol] + ratio * (table[i + 1][toCol] - table[i][toCol]);
    }
  }
  return null;
}

function toEuShoe(value, system, gender) {
  const sys = String(system || "EU").toUpperCase();
  if (sys === "EU" || sys === "EUR" || sys === "CN" || sys === "FR" || sys === "IT") {
    return value;
  }
  const table = shoeTable(gender);
  if (sys === "US") return interpolateColumns(value, 1, 0, table);
  if (sys === "UK") return interpolateColumns(value, 2, 0, table);
  if (sys === "CM" || sys === "JP") return interpolateColumns(value, 3, 0, table);
  return value;
}

function fromEuShoe(euValue, targetSystem, gender) {
  const sys = String(targetSystem || "EU").toUpperCase();
  if (sys === "EU" || sys === "EUR" || sys === "CN" || sys === "FR" || sys === "IT") {
    return Math.round(euValue * 2) / 2;
  }
  const table = shoeTable(gender);
  const col = sys === "US" ? 1 : sys === "UK" ? 2 : sys === "CM" || sys === "JP" ? 3 : 0;
  const raw = interpolateColumns(euValue, 0, col, table);
  if (raw === null || !Number.isFinite(raw)) return null;
  return col === 3 ? Math.round(raw * 10) / 10 : Math.round(raw * 2) / 2;
}

function formatNumber(n) {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
}

export function parseShoeSize(raw, fallbackSystem = "EU", gender = "neutral") {
  const text = String(raw || "").trim();
  if (!text) return null;
  const upper = text.toUpperCase().replace(",", ".");

  const explicitMatch =
    upper.match(/\b(EU|EUR|CN|FR|IT)\s*[-:]?\s*(\d{2}(?:\.\d)?)(?:\s*[-/]\s*(\d{2}(?:\.\d)?))?/) ||
    upper.match(/\b(US|UK)\s*[WM]?\s*[-:]?\s*(\d{1,2}(?:\.\d)?)(?:\s*[-/]\s*(\d{1,2}(?:\.\d)?))?/) ||
    upper.match(/(\d{2}(?:\.\d)?)\s*(CM|EU|EUR)\b/) ||
    upper.match(/(\d{1,2}(?:\.\d)?)\s*(US|UK)\b/) ||
    upper.match(/\b([WM])\s*(\d{1,2}(?:\.\d)?)\b/);

  let system = "";
  let num = NaN;
  let effectiveGender = gender;

  if (explicitMatch) {
    if (explicitMatch[1] === "W" || explicitMatch[1] === "M") {
      system = "US";
      effectiveGender = explicitMatch[1] === "M" ? "male" : "female";
      num = Number(explicitMatch[2]);
    } else if (/^\d/.test(explicitMatch[1])) {
      num = Number(explicitMatch[1]);
      system = explicitMatch[2];
    } else {
      system = explicitMatch[1];
      const first = Number(explicitMatch[2]);
      const second = explicitMatch[3] ? Number(explicitMatch[3]) : NaN;
      num = Number.isFinite(second) && Math.abs(second - first) <= 2 ? (first + second) / 2 : first;
    }
  } else {
    const bareMatch = upper.match(/(\d{1,2}(?:\.\d)?)(?:\s*[-/]\s*(\d{1,2}(?:\.\d)?))?/);
    if (!bareMatch) return null;
    const first = Number(bareMatch[1]);
    const second = bareMatch[2] ? Number(bareMatch[2]) : NaN;
    num = Number.isFinite(second) && Math.abs(second - first) <= 2 ? (first + second) / 2 : first;
    if (num >= 33 && num <= 50) {
      system = "EU";
    } else if (num >= 20 && num <= 32.5) {
      system = "CM";
    } else if (num >= 2 && num <= 16) {
      const fb = String(fallbackSystem || "US").toUpperCase();
      system = fb === "UK" ? "UK" : "US";
    } else {
      return null;
    }
  }

  if (system === "EUR" || system === "CN" || system === "FR" || system === "IT") system = "EU";
  if (!Number.isFinite(num)) return null;
  if (system === "EU" && (num < 32 || num > 51)) return null;
  if (system === "US" && (num < 3 || num > 17)) return null;
  if (system === "UK" && (num < 1.5 || num > 16)) return null;
  if (system === "CM" && (num < 19 || num > 34)) return null;

  const eu = toEuShoe(num, system, effectiveGender);
  if (eu === null || !Number.isFinite(eu)) return null;
  return { eu, system, value: num };
}

export function convertShoeSize(raw, fromSystem = "EU", toSystem = "US", gender = "neutral") {
  const parsed = parseShoeSize(raw, fromSystem, gender);
  if (!parsed) return "";
  const target = String(toSystem || "EU").toUpperCase();
  if (parsed.system === target) return formatNumber(parsed.value);
  const converted = fromEuShoe(parsed.eu, target, gender);
  if (converted === null || !Number.isFinite(converted)) return "";
  return formatNumber(converted);
}

function recommendShoes(item, profile, isHe = false) {
  const rawShoe = String(profile?.shoe_size ?? "").trim();
  const profileSystem = String(
    profile?.shoe_size_system || (String(profile?.country || "").toUpperCase() === "US" ? "US" : "EU"),
  ).toUpperCase();
  const gender = String(profile?.gender || "neutral").toLowerCase();

  if (!rawShoe) {
    return {
      size: isHe ? "הגדרת מידת נעליים" : "Set shoe size",
      recommended: null,
      confidence: 0,
      note: isHe
        ? "הוסיפו את מידת הנעליים במידות וגזרה להמלצה מדויקת"
        : "Add your shoe size in Sizing for a tailored shoe fit",
      alternate: "",
      basis: isHe ? "מידת נעליים לא הוגדרה" : "Shoe size not set",
    };
  }

  const parsedShopper = parseShoeSize(rawShoe, profileSystem, gender);
  if (!parsedShopper) {
    return {
      size: isHe ? "הגדרת מידת נעליים" : "Set shoe size",
      recommended: null,
      confidence: 0,
      note: isHe
        ? "הוסיפו את מידת הנעליים במידות וגזרה להמלצה מדויקת"
        : "Add your shoe size in Sizing for a tailored shoe fit",
      alternate: "",
      basis: isHe ? "מידת נעליים לא הוגדרה" : "Shoe size not set",
    };
  }

  const shopperLabel = `${parsedShopper.system} ${formatNumber(parsedShopper.value)}`;
  const rawSizes = (item.sizes || []).map((s) => String(s || "").trim()).filter(Boolean);
  if (!rawSizes.length) {
    return {
      size: shopperLabel,
      recommended: shopperLabel,
      estimated: true,
      confidence: 0.7,
      note: isHe
        ? `בול על מידת הנעליים שלך (${shopperLabel}) — כדאי לבדוק זמינות בחנות`
        : `Matches your ${shopperLabel} shoe size — check store availability`,
      alternate: "",
      basis: isHe ? `מידת נעליים ${shopperLabel}` : `Shoe size ${shopperLabel}`,
    };
  }

  const domain = String(item.domain || "").toLowerCase().replace(/^www\./, "");
  const storeDefaultSystem = UK_SHOE_DOMAINS.has(domain)
    ? "UK"
    : US_SHOE_DOMAINS.has(domain)
      ? "US"
      : profileSystem;

  const candidates = [];
  for (const raw of rawSizes) {
    const parsed = parseShoeSize(raw, storeDefaultSystem, gender);
    if (!parsed) continue;
    const diff = Math.abs(parsed.eu - parsedShopper.eu);
    candidates.push({ diff, raw, eu: parsed.eu });
  }

  if (!candidates.length) {
    if (rawSizes.some((s) => normaliseSize(s) === "OS")) {
      return {
        size: isHe ? "מידה אחת" : "One size",
        recommended: isHe ? "מידה אחת" : "One size",
        confidence: 0.6,
        note: isHe
          ? "נמכר במידה אחת — בדקו את פירוט המידות בחנות."
          : "Listed as one size — check store fit details.",
        alternate: "",
        basis: isHe ? `מידת נעליים ${shopperLabel}` : `Shoe size ${shopperLabel}`,
      };
    }
    return {
      size: shopperLabel,
      recommended: shopperLabel,
      estimated: true,
      confidence: 0.55,
      note: isHe
        ? `לא הצלחנו למפות את מידות החנות אוטומטית — חפשו ${shopperLabel}`
        : `Could not map store shoe labels automatically — look for ${shopperLabel}`,
      alternate: "",
      basis: isHe ? `מידת נעליים ${shopperLabel}` : `Shoe size ${shopperLabel}`,
    };
  }

  candidates.sort((a, b) => a.diff - b.diff || a.eu - b.eu);
  const best = candidates[0];
  const runner = candidates.length > 1 ? candidates[1] : null;
  const alternate = runner && runner.diff <= 1.25 && runner.raw !== best.raw ? runner.raw : "";

  let confidence;
  let note;
  if (best.diff <= 0.25) {
    confidence = 0.94;
    note = isHe
      ? `בול על מידת הנעליים שלך (${shopperLabel})`
      : `Matches your ${shopperLabel} shoe size`;
  } else if (best.diff <= 0.75) {
    confidence = 0.82;
    note = isHe
      ? `הכי קרוב למידת הנעליים שלך (${shopperLabel})`
      : `Closest available to your ${shopperLabel} shoe size`;
  } else if (best.diff <= 1.5) {
    confidence = 0.62;
    note = isHe
      ? `הכי קרוב למידת הנעליים שלך (${shopperLabel})`
      : `Closest available to your ${shopperLabel} shoe size`;
  } else {
    confidence = 0.4;
    note = isHe
      ? `המידה הזמינה הכי קרובה — ייתכן ש-${shopperLabel} אזלה במלאי`
      : `Nearest listed size — ${shopperLabel} may be out of stock`;
  }

  return {
    size: best.raw,
    recommended: best.raw,
    key: best.raw,
    confidence,
    note,
    alternate,
    basis: isHe ? `מידת נעליים ${shopperLabel}` : `Shoe size ${shopperLabel}`,
  };
}

export function normaliseSize(label) {
  let text = String(label || "").trim().toUpperCase().replace(/\s+/g, " ");
  if (
    text === "מידה אחת" ||
    text === "ONE SIZE" ||
    text === "ONE-SIZE" ||
    text === "ONESIZE" ||
    text === "O/S" ||
    text === "OS" ||
    text === "FREE" ||
    text === "FREE SIZE" ||
    text === "F"
  ) {
    return "OS";
  }
  for (const token of ["UK", "US", "EU", "EUR", "SIZE"]) {
    text = text.replace(new RegExp(`\\b${token}\\b`, "g"), "").trim();
  }
  text = text.replace(/#/g, "").trim();
  text = text.replace(/\bTALL\b/g, "").replace(/\s+/g, " ").trim();
  text = text.replace(/[()]/g, "").trim();
  const aliases = {
    "EXTRA SMALL": "XS",
    "X-SMALL": "XS",
    XSMALL: "XS",
    "EXTRA LARGE": "XL",
    "X-LARGE": "XL",
    XLARGE: "XL",
    "2XL": "XXL",
    "XX-LARGE": "XXL",
    ONE: "OS",
    "ONE SIZE": "OS",
    "ONE-SIZE": "OS",
    ONESIZE: "OS",
    "O/S": "OS",
    FREE: "OS",
    "FREE SIZE": "OS",
    F: "OS",
  };
  if (aliases[text]) return aliases[text];
  // Normalise spaced dual letter ranges like "XS / S" or "S - M" -> "XS/S", "S/M"
  const dualLetter = text.match(/^(XXS|XS|S|M|L|XL|XXL)\s*[/\-–]\s*(XXS|XS|S|M|L|XL|XXL)$/);
  if (dualLetter) return `${dualLetter[1]}/${dualLetter[2]}`;
  return text;
}

export function bodyShape(profile, lang = "en") {
  const isHe = String(lang || "en").toLowerCase() === "he";
  const bust = Number(profile?.bust_cm || 0);
  const waist = Number(profile?.waist_cm || 0);
  const hips = Number(profile?.hips_cm || 0);
  if (!(bust && waist && hips)) {
    return { shape: "unrecorded", label: "", note: "" };
  }

  if (hips - bust >= 5) {
    return {
      shape: "pear",
      label: isHe ? "אגס" : "Pear",
      note: isHe
        ? "הירכיים מעט רחבות יותר מהחזה — עניין בחלק העליון מאזן יפה את הפרופורציות."
        : "Hips read wider than the bust — balanced looks often add interest up top.",
    };
  }
  if (bust - hips >= 5) {
    return {
      shape: "inverted triangle",
      label: isHe ? "משולש הפוך" : "Inverted triangle",
      note: isHe
        ? "קו הכתפיים והחזה מוביל — נפח קל בחלק התחתון יוצר איזון מחמיא."
        : "Shoulder and bust line lead — volume through the lower half balances the line.",
    };
  }
  if (waist <= Math.min(bust, hips) - 18) {
    return {
      shape: "hourglass",
      label: isHe ? "שעון חול" : "Hourglass",
      note: isHe
        ? "מותן מודגשת — גזרות שמלוות את קו המותן יושבות בצורה הכי מחמיאה."
        : "A defined waist — pieces that follow it will flatter most.",
    };
  }
  if (waist >= bust - 4) {
    return {
      shape: "apple",
      label: isHe ? "תפוח" : "Apple",
      note: isHe
        ? "קו מותן רך יותר — מחשופים פתוחים ובדים נשפכים או ישרים יושבים קליל ונוח."
        : "A softer waistline — open necklines and straight or fluid cuts skim nicely.",
    };
  }
  return {
    shape: "rectangle",
    label: isHe ? "מלבן" : "Rectangle",
    note: isHe
      ? "קו ישר ומאוזן — שכבות, חגורות וגזרות עם תנועה מוסיפות עומק וצורה."
      : "A straight through-line — layering and belts create shape.",
  };
}

function mapEuClothingNumeric(numeric, male = false) {
  if (male) {
    if (numeric <= 44) return "XS";
    if (numeric <= 46) return "S";
    if (numeric <= 48) return "M";
    if (numeric <= 50) return "L";
    if (numeric <= 52) return "XL";
    return "XXL";
  }
  if (numeric <= 32) return "XXS";
  if (numeric <= 34) return "XS";
  if (numeric <= 36) return "S";
  if (numeric <= 38) return "M";
  if (numeric <= 40) return "L";
  if (numeric <= 42) return "XL";
  return "XXL";
}

function mapUsClothingNumeric(numeric) {
  if (numeric <= 0) return "XXS";
  if (numeric <= 2) return "XS";
  if (numeric <= 6) return "S";
  if (numeric <= 10) return "M";
  if (numeric <= 14) return "L";
  if (numeric <= 18) return "XL";
  return "XXL";
}

const BOUTIQUE_NUMERIC_MAP = {
  "00": "XXS",
  "0": "XS",
  "1": "S",
  "2": "M",
  "3": "L",
  "4": "XL",
  "5": "XXL",
};

function looksLikeBoutiqueNumeric(sizes) {
  const numeric = sizes.filter((s) => /^(?:00|[0-9]+)$/.test(s));
  if (!numeric.length) return false;
  const allSmall = numeric.every((s) => Object.prototype.hasOwnProperty.call(BOUTIQUE_NUMERIC_MAP, s));
  if (!allSmall) return false;
  // Distinguish Israeli/French boutique 0/1/2/3/4 from US even sizes (0, 2, 4)
  return numeric.some((s) => s === "1" || s === "3" || s === "5") || (numeric.includes("0") && numeric.includes("2") && numeric.length <= 4);
}

function parseExplicitDenim(raw) {
  const text = String(raw || "").trim().toUpperCase();
  // Explicit W28/L32, W28 L32, W28-L32, W28
  let m = text.match(/^W\s*(\d{2})(?:\s*[/X\-–\s]\s*L?\s*(\d{2}))?$/);
  if (m) {
    const waist = Number(m[1]);
    const length = m[2] ? Number(m[2]) : null;
    if (waist >= 22 && waist <= 48 && (length === null || (length >= 26 && length <= 38))) {
      return { waist, length };
    }
  }
  // Explicit 28X32, 28x32, 28 X 32
  m = text.match(/^(\d{2})\s*[X×]\s*(\d{2})$/);
  if (m) {
    const waist = Number(m[1]);
    const length = Number(m[2]);
    if (waist >= 22 && waist <= 48 && length >= 26 && length <= 38) {
      return { waist, length };
    }
  }
  return null;
}

function looksLikeWaistInches(sizes, category, male = false) {
  if (sizes.some((s) => parseExplicitDenim(s) !== null)) return true;
  if (category !== "bottom") return false;

  // Check slash pairs like 28/32 or 30/32 (distinct from EU dual range like 36/38)
  const slashPairs = sizes
    .map((s) => {
      const m = String(s).match(/^(\d{2})\/(\d{2})$/);
      return m ? [Number(m[1]), Number(m[2])] : null;
    })
    .filter(Boolean);
  if (slashPairs.length) {
    const looksEuDual = slashPairs.every(([a, b]) => b === a + 2 && a >= 32 && a <= 54 && a % 2 === 0);
    if (!looksEuDual && slashPairs.every(([w, l]) => w >= 22 && w <= 46 && l >= 26 && l <= 38)) {
      return true;
    }
  }

  const nums = sizes
    .map((s) => {
      const m = String(s).match(/^W?(\d{2})(?:[/X]\d{2})?$/);
      return m ? Number(m[1]) : NaN;
    })
    .filter((n) => Number.isFinite(n));
  if (!nums.length) return false;
  if (male) {
    // Men's denim waist is typically 28-42 (EU pants are 44-58)
    const inMenDenim = nums.filter((n) => n >= 26 && n <= 42);
    const hasUnder42 = nums.every((n) => n >= 26 && n <= 42);
    const hasOdd = nums.some((n) => n >= 27 && n <= 41 && n % 2 === 1);
    return inMenDenim.length > 0 && (hasUnder42 || hasOdd);
  }
  const inDenimBand = nums.filter((n) => n >= 23 && n <= 33);
  const hasUnder32 = nums.some((n) => n >= 23 && n <= 31);
  const hasOdd = nums.some((n) => n >= 23 && n <= 35 && n % 2 === 1);
  return inDenimBand.length > 0 && (hasUnder32 || hasOdd);
}

function parseDenimCandidate(size, waistInchMode) {
  const explicit = parseExplicitDenim(size);
  if (explicit) return explicit;
  if (!waistInchMode) return null;
  const m = String(size).match(/^W?(\d{2})(?:[/\-](\d{2}))?$/);
  if (!m) return null;
  const waist = Number(m[1]);
  const length = m[2] ? Number(m[2]) : null;
  if (waist < 22 || waist > 48) return null;
  if (length !== null && (length < 26 || length > 38)) return null;
  return { waist, length };
}

function averageVectors(a, b) {
  return [
    (a[0] + b[0]) / 2,
    (a[1] + b[1]) / 2,
    (a[2] + b[2]) / 2,
    (a[3] + b[3]) / 2,
  ];
}

function resolveChartEntry(size, chart, defaultChart, male, boutiqueMode) {
  let values = chart[size];
  if (values) return { key: size, values, order: sizeOrderValue(size, size) };
  if (chart !== defaultChart && defaultChart[size]) {
    return { key: size, values: defaultChart[size], order: sizeOrderValue(size, size) };
  }

  // Dual letter range: XS/S, S/M, M/L, L/XL
  const dualLetter = size.match(/^(XXS|XS|S|M|L|XL|XXL)\/(XXS|XS|S|M|L|XL|XXL)$/);
  if (dualLetter) {
    const v1 = chart[dualLetter[1]] || defaultChart[dualLetter[1]];
    const v2 = chart[dualLetter[2]] || defaultChart[dualLetter[2]];
    if (v1 && v2) {
      const o1 = sizeOrderValue(dualLetter[1], dualLetter[1]);
      const o2 = sizeOrderValue(dualLetter[2], dualLetter[2]);
      return { key: size, values: averageVectors(v1, v2), order: (o1 + o2) / 2 };
    }
  }

  // Dual numeric EU range: 34/36, 36/38, 38-40, 48/50
  const dualNum = size.match(/^(\d{2})\s*[/\-–]\s*(\d{2})$/);
  if (dualNum) {
    const a = Number(dualNum[1]);
    const b = Number(dualNum[2]);
    if (a >= 30 && b <= 58 && Math.abs(b - a) <= 4) {
      const k1 = mapEuClothingNumeric(a, male);
      const k2 = mapEuClothingNumeric(b, male);
      const v1 = defaultChart[k1];
      const v2 = defaultChart[k2];
      if (v1 && v2) {
        const o1 = sizeOrderValue(k1, k1);
        const o2 = sizeOrderValue(k2, k2);
        return { key: size, values: averageVectors(v1, v2), order: (o1 + o2) / 2 };
      }
    }
  }

  // Single numeric: Israeli boutique 00/0/1/2/3/4, EU 32..56, or US 0..20
  if (/^(?:00|\d+)$/.test(size)) {
    if (boutiqueMode && Object.prototype.hasOwnProperty.call(BOUTIQUE_NUMERIC_MAP, size)) {
      const mapped = BOUTIQUE_NUMERIC_MAP[size];
      const v = defaultChart[mapped];
      if (v) return { key: mapped, values: v, order: sizeOrderValue(mapped, size) };
    }
    const numeric = Number(size);
    let mapped = "";
    if (male && numeric >= 42 && numeric <= 58) {
      mapped = mapEuClothingNumeric(numeric, true);
    } else if (!male && numeric >= 32 && numeric <= 48) {
      mapped = mapEuClothingNumeric(numeric, false);
    } else if (!male && numeric <= 20) {
      mapped = mapUsClothingNumeric(numeric);
    }
    if (mapped && defaultChart[mapped]) {
      return { key: mapped, values: defaultChart[mapped], order: sizeOrderValue(mapped, size) };
    }
  }

  return null;
}

function sizeOrderValue(key, rawLabel) {
  if (Object.prototype.hasOwnProperty.call(SIZE_RANK, key)) return SIZE_RANK[key];
  const n = Number(String(rawLabel || key).replace(/[^\d.]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

function estimateFromHeightWeight(profile) {
  const heightCm = Number(profile?.height_cm || 0);
  const weightKg = Number(profile?.weight_kg || 0);
  if (!(heightCm > 0 && weightKg > 0)) return null;
  const male = isMaleProfile(profile);
  const fit = String(profile?.fit || "regular").toLowerCase();
  const fitShift = { fitted: -0.4, regular: 0, relaxed: 0.6, oversized: 1.0 }[fit] ?? 0;
  const letters = male ? MEN_LETTERS : WOMEN_LETTERS;
  const rawIdx = male
    ? 1 + (weightKg - 65) / 10 + (heightCm - 175) / 28 + fitShift
    : 1 + (weightKg - 49) / 8.5 + (heightCm - 162) / 28 + fitShift;
  const idx = Math.max(0, Math.min(letters.length - 1, Math.round(rawIdx)));
  const letter = letters[idx];
  const eu = male ? MEN_EU_BY_LETTER[letter] : WOMEN_EU_BY_LETTER[letter];
  return { letter, eu, approximate: true };
}

function bestChartLetter(profile, category, easeOverride = null) {
  const male = isMaleProfile(profile);
  const chart = male ? MEN_US_CHART : WOMEN_US_CHART;
  const euMap = male ? MEN_EU_BY_LETTER : WOMEN_EU_BY_LETTER;
  const bust = cmToIn(profile?.bust_cm || 0);
  const waist = cmToIn(profile?.waist_cm || 0);
  const hips = cmToIn(profile?.hips_cm || 0);
  const shoulder = cmToIn(profile?.shoulder_cm || 0);
  const fit = String(profile?.fit || "regular").toLowerCase();
  const ease = (easeOverride !== null ? easeOverride : GENERIC.ease) + (FIT_EASE[fit] ?? 0);

  const isTop = category === "top" || category === "outerwear";
  const isBottom = category === "bottom";

  const hasInputs = isTop
    ? bust > 0 || shoulder > 0
    : isBottom
      ? waist > 0 || hips > 0
      : bust > 0 || waist > 0 || hips > 0;

  if (!hasInputs) {
    const hw = estimateFromHeightWeight(profile);
    if (!hw) return null;
    return {
      letter: hw.letter,
      eu: hw.eu,
      distance: 1.5,
      approximate: true,
      partial: false,
    };
  }

  const scored = [];
  for (const [letter, values] of Object.entries(chart)) {
    let distance = 0;
    let weightSum = 0;
    if (isTop) {
      if (bust > 0) {
        distance += Math.abs(bust + ease - values[0]) * 1.35;
        weightSum += 1.35;
      }
      if (shoulder > 0 && values[3]) {
        distance += Math.abs(shoulder + ease * 0.3 - values[3]) * 0.85;
        weightSum += 0.85;
      }
    } else if (isBottom) {
      if (waist > 0) {
        distance += Math.abs(waist + ease - values[1]) * 1.25;
        weightSum += 1.25;
      }
      if (hips > 0) {
        distance += Math.abs(hips + ease - values[2]) * 1.05;
        weightSum += 1.05;
      }
    } else {
      if (bust > 0) {
        distance += Math.abs(bust + ease - values[0]);
        weightSum += 1;
      }
      if (waist > 0) {
        distance += Math.abs(waist + ease - values[1]) * 1.3;
        weightSum += 1.3;
      }
      if (hips > 0) {
        distance += Math.abs(hips + ease - values[2]);
        weightSum += 1;
      }
    }
    if (weightSum > 0) {
      scored.push({ letter, distance: distance / weightSum });
    }
  }

  scored.sort((a, b) => a.distance - b.distance);
  if (!scored.length) return null;
  const best = scored[0];
  const partial =
    (!isTop && !isBottom && !(bust > 0 && waist > 0 && hips > 0)) ||
    (isTop && !(bust > 0));
  return {
    letter: best.letter,
    eu: euMap[best.letter] || "",
    distance: best.distance,
    approximate: false,
    partial,
  };
}

function fitPreferenceLabel(fit, isHe) {
  const key = String(fit || "regular").toLowerCase();
  if (isHe) {
    return (
      {
        fitted: "גזרה צמודה",
        regular: "מידה רגילה (True to size)",
        relaxed: "גזרה משוחררת",
        oversized: "גזרת אוברסייז",
      }[key] || "מידה רגילה"
    );
  }
  return (
    {
      fitted: "close fit",
      regular: "true-to-size fit",
      relaxed: "relaxed fit",
      oversized: "oversized fit",
    }[key] || "true-to-size fit"
  );
}

export function summarizeSizes(profile = {}, lang = null) {
  const isHe = String(lang ?? profile?.language ?? "en").toLowerCase() === "he";
  const gender = String(profile?.gender || "neutral").toLowerCase();
  const male = gender === "male";
  const fit = String(profile?.fit || "regular").toLowerCase();

  const bust = cmToIn(profile?.bust_cm || 0);
  const waist = cmToIn(profile?.waist_cm || 0);
  const hips = cmToIn(profile?.hips_cm || 0);
  const shoulder = cmToIn(profile?.shoulder_cm || 0);
  const heightCm = Number(profile?.height_cm || 0);
  const inseamCm = Number(profile?.inseam_cm || 0);
  const weightKg = Number(profile?.weight_kg || 0);
  const rawShoe = String(profile?.shoe_size ?? "").trim();
  const shoeSystem = String(
    profile?.shoe_size_system || (String(profile?.country || "").toUpperCase() === "US" ? "US" : "EU"),
  ).toUpperCase();

  const hasBodyMeasurements = bust > 0 || waist > 0 || hips > 0 || shoulder > 0;
  const hwOnly = !hasBodyMeasurements && heightCm > 0 && weightKg > 0;

  // Tops & outerwear
  let tops = null;
  if (bust > 0 || shoulder > 0 || hwOnly) {
    const res = bestChartLetter(profile, "top");
    if (res) {
      tops = {
        key: "tops",
        label: isHe ? "חולצות וז׳קטים" : "Tops & outerwear",
        letter: res.letter,
        eu: res.eu,
        display: `${res.letter} (EU ${res.eu})`,
        approximate: Boolean(res.approximate),
        note: res.approximate
          ? isHe
            ? "משוער לפי גובה ומשקל"
            : "Approx. from height & weight"
          : bust > 0 && shoulder > 0
            ? isHe
              ? "לפי חזה וכתפיים"
              : "From bust & shoulder"
            : bust > 0
              ? isHe
                ? "לפי היקף חזה"
                : "From bust/chest"
              : isHe
                ? "משוער לפי כתפיים"
                : "Estimated from shoulder",
      };
    }
  }

  // Bottoms & jeans
  let bottoms = null;
  if (waist > 0 || hips > 0 || hwOnly) {
    const res = bestChartLetter(profile, "bottom");
    if (res) {
      const ease = GENERIC.ease + (FIT_EASE[fit] ?? 0);
      let waistInch = null;
      if (waist > 0) {
        waistInch = Math.round(waist + ease);
      } else if (hips > 0) {
        waistInch = Math.round(hips - (male ? 6.5 : 10) + ease);
      } else if (res.approximate) {
        const chart = male ? MEN_US_CHART : WOMEN_US_CHART;
        waistInch = Math.round(chart[res.letter][1]);
      }
      const waistTag = waistInch && waistInch >= 22 && waistInch <= 48 ? `W${waistInch}` : "";
      bottoms = {
        key: "bottoms",
        label: isHe ? "מכנסיים וג׳ינסים" : "Bottoms & jeans",
        letter: res.letter,
        eu: res.eu,
        waist_in: waistTag,
        display: waistTag ? `${res.letter} · EU ${res.eu} · ${waistTag}` : `${res.letter} (EU ${res.eu})`,
        approximate: Boolean(res.approximate),
        note: res.approximate
          ? isHe
            ? "משוער לפי גובה ומשקל"
            : "Approx. from height & weight"
          : waist > 0 && hips > 0
            ? isHe
              ? "לפי מותן וירכיים"
              : "From waist & hips"
            : waist > 0
              ? isHe
                ? "לפי היקף מותן"
                : "From waist"
              : isHe
                ? "לפי היקף ירכיים"
                : "From hips",
      };
    }
  }

  // Dresses (women / neutral only)
  let dresses = null;
  if (!male && (bust > 0 || waist > 0 || hips > 0 || hwOnly)) {
    const res = bestChartLetter(profile, "dress");
    if (res) {
      dresses = {
        key: "dresses",
        label: isHe ? "שמלות" : "Dresses",
        letter: res.letter,
        eu: res.eu,
        display: `${res.letter} (EU ${res.eu})`,
        approximate: Boolean(res.approximate),
        note: res.approximate
          ? isHe
            ? "משוער לפי גובה ומשקל"
            : "Approx. from height & weight"
          : bust > 0 && waist > 0 && hips > 0
            ? isHe
              ? "לפי חזה, מותן וירכיים"
              : "From bust, waist & hips"
            : isHe
              ? "לפי ההיקפים שהוזנו"
              : "From entered measurements",
      };
    }
  }

  // Shoes
  let shoes = null;
  if (rawShoe) {
    const parsed = parseShoeSize(rawShoe, shoeSystem, gender);
    if (parsed) {
      const euVal = formatNumber(Math.round(parsed.eu * 2) / 2);
      const usVal = convertShoeSize(rawShoe, shoeSystem, "US", gender);
      const display =
        parsed.system === "US" && usVal
          ? `US ${usVal} / EU ${euVal}`
          : usVal
            ? `EU ${euVal} / US ${usVal}`
            : `EU ${euVal}`;
      shoes = {
        key: "shoes",
        label: isHe ? "נעליים" : "Shoes",
        eu: euVal,
        us: usVal,
        display,
        approximate: false,
        note: "",
      };
    }
  }

  const items = [tops, bottoms, dresses, shoes].filter(Boolean);
  const hasMeasurements = items.length > 0;
  const shape = bodyShape(profile, isHe ? "he" : "en");

  const fitNotes = [];
  if (hasMeasurements) {
    if (hwOnly) {
      fitNotes.push(
        isHe
          ? "הערכה משוערת לפי גובה ומשקל — הוסיפו היקפים לדיוק מלא."
          : "Approximate estimate from height & weight — add bust, waist & hips for precision.",
      );
    } else if (fit !== "regular") {
      fitNotes.push(
        isHe
          ? `מותאם להעדפת ${fitPreferenceLabel(fit, true)}.`
          : `Adjusted for your ${fitPreferenceLabel(fit, false)} preference.`,
      );
    }
    if (shape.note) fitNotes.push(shape.note);
    if (inseamCm >= 81 || heightCm >= 175) {
      fitNotes.push(
        isHe
          ? "לגובה שלך שווה לחפש גזרות Tall / ארוכות במכנסיים."
          : "For your height, look for tall/long inseams in trousers & denim.",
      );
    } else if ((inseamCm > 0 && inseamCm <= 70) || (heightCm > 0 && heightCm <= 158)) {
      fitNotes.push(
        isHe
          ? "לגובה שלך גזרות פטיט או קרופ ישבו הכי מדויק באורך."
          : "For your height, petite or cropped lengths will sit cleanly.",
      );
    }
  }

  return {
    has_measurements: hasMeasurements,
    approximate: hwOnly,
    gender,
    fit,
    categories: { tops, bottoms, dresses, shoes },
    items,
    body_shape: shape,
    fit_note: fitNotes.join(" "),
  };
}

function buildBasis(profile, category, isHe, isApprox) {
  if (isApprox) {
    return isHe
      ? `גובה ${profile.height_cm} ס״מ · משקל ${profile.weight_kg} ק״ג`
      : `Height ${profile.height_cm} cm · Weight ${profile.weight_kg} kg`;
  }
  const isTop = category === "top" || category === "outerwear";
  const isBottom = category === "bottom";
  const parts = [];
  if (isTop) {
    if (profile.bust_cm) parts.push(isHe ? `חזה ${profile.bust_cm} ס״מ` : `Bust ${profile.bust_cm} cm`);
    if (profile.shoulder_cm) parts.push(isHe ? `כתפיים ${profile.shoulder_cm} ס״מ` : `Shoulder ${profile.shoulder_cm} cm`);
  } else if (isBottom) {
    if (profile.waist_cm) parts.push(isHe ? `מותן ${profile.waist_cm} ס״מ` : `Waist ${profile.waist_cm} cm`);
    if (profile.hips_cm) parts.push(isHe ? `ירכיים ${profile.hips_cm} ס״מ` : `Hips ${profile.hips_cm} cm`);
    if (profile.inseam_cm) parts.push(isHe ? `אורך פנימי ${profile.inseam_cm} ס״מ` : `Inseam ${profile.inseam_cm} cm`);
  } else {
    if (profile.bust_cm) parts.push(isHe ? `חזה ${profile.bust_cm} ס״מ` : `Bust ${profile.bust_cm} cm`);
    if (profile.waist_cm) parts.push(isHe ? `מותן ${profile.waist_cm} ס״מ` : `Waist ${profile.waist_cm} cm`);
    if (profile.hips_cm) parts.push(isHe ? `ירכיים ${profile.hips_cm} ס״מ` : `Hips ${profile.hips_cm} cm`);
    if (profile.height_cm && category === "dress") {
      parts.push(isHe ? `גובה ${profile.height_cm} ס״מ` : `Height ${profile.height_cm} cm`);
    }
  }
  return parts.join(" · ");
}

function estimatedFallbackRecommendation(item, profile, category, isHe) {
  const res = bestChartLetter(profile, category);
  if (!res) return null;
  const male = isMaleProfile(profile);
  const label = `${res.letter} (EU ${res.eu})`;
  const checkNote = res.approximate
    ? isHe
      ? "הערכה משוערת לפי גובה ומשקל — בדקו זמינות בחנות"
      : "Approximate from height & weight — check store availability"
    : isHe
      ? male
        ? "לפי המידות שלך — בדוק זמינות בחנות"
        : "לפי המידות שלך — בדקי זמינות בחנות"
      : "Based on your measurements — check store availability";

  const noteBits = [checkNote];
  const inseamCm = Number(profile?.inseam_cm || 0);
  const heightCm = Number(profile?.height_cm || 0);
  if (category === "bottom") {
    if (inseamCm >= 81 || heightCm >= 175) {
      noteBits.push(isHe ? "שווה לחפש גזרת Tall / ארוכה" : "look for tall/long inseam");
    } else if ((inseamCm > 0 && inseamCm <= 70) || (heightCm > 0 && heightCm <= 158)) {
      noteBits.push(
        isHe
          ? "עלול להיות קצת ארוך — כדאי לבדוק אורך פטיט או קרופ"
          : "may run long — check petite or cropped lengths",
      );
    }
  }

  return {
    size: label,
    recommended: label,
    key: res.letter,
    estimated: true,
    approximate: Boolean(res.approximate),
    confidence: res.approximate ? 0.5 : 0.68,
    note: noteBits.join("; "),
    alternate: "",
    basis: buildBasis(profile, category, isHe, Boolean(res.approximate)),
  };
}

export function recommend(item, profile = {}, lang = null) {
  const isHe = String(lang ?? profile?.language ?? "en").toLowerCase() === "he";
  const category = String(item?.category || "other").toLowerCase();

  // 1. Shoes: strictly shoe sizing, never bust/waist/hip
  if (category === "shoes") {
    return recommendShoes(item, profile, isHe);
  }

  const rawSizes = (item?.sizes || []).map((s) => String(s || "").trim()).filter(Boolean);
  const sizes = rawSizes.map(normaliseSize).filter((size) => String(size).trim());

  // 2. Bags & accessories: one size / accessory guidance, never bust/waist/hip
  if (category === "bag" || category === "accessory") {
    if (!sizes.length || sizes.includes("OS")) {
      const label = category === "bag" ? "bag" : "accessory";
      const heLabel = category === "bag" ? "תיק" : "אקססורי";
      return {
        size: isHe ? "מידה אחת" : "One size",
        recommended: isHe ? "מידה אחת" : "One size",
        confidence: 0.8,
        note: isHe ? `נמכר כ${heLabel} במידה אחת.` : `Sold as a one-size ${label}.`,
        alternate: "",
        basis: isHe ? `${heLabel} במידה אחת` : `One-size ${label}`,
      };
    }
    return {
      size: rawSizes[0],
      recommended: rawSizes[0],
      confidence: 0.65,
      note: isHe
        ? "מידת אקססורי סטנדרטית — בדקו את אורך הרצועה או הפירוט בחנות."
        : "Standard accessory sizing — check the store's strap or length details.",
      alternate: rawSizes.length > 1 ? rawSizes[1] : "",
      basis: isHe ? "מידות אקססוריז" : "Accessory sizing",
    };
  }

  if (sizes.includes("OS")) {
    return {
      size: isHe ? "מידה אחת" : "One size",
      recommended: isHe ? "מידה אחת" : "One size",
      confidence: 0.6,
      note: isHe
        ? "הפריט נמכר במידה אחת — מומלץ לבדוק את המידות בחנות להתאמה מדויקת."
        : "This piece is sold in one size — check the listed measurements if you like a precise fit.",
      alternate: "",
      basis: isHe ? "מידה אחת" : "One size",
    };
  }

  const male = isMaleProfile(profile);
  const defaultChart = male ? MEN_US_CHART : WOMEN_US_CHART;
  const domain = String(item?.domain || "").toLowerCase().replace(/^www\./, "");
  const rawConfig = CHARTS[domain] || GENERIC;
  const config = male
    ? { chart: MEN_US_CHART, ease: rawConfig.ease ?? 0.4, runs: rawConfig.runs || "true", system: "US" }
    : rawConfig;
  const chart = config.chart;
  const system = config.system || "US";

  const bust = cmToIn(profile?.bust_cm || 0);
  const waist = cmToIn(profile?.waist_cm || 0);
  const hips = cmToIn(profile?.hips_cm || 0);
  const shoulder = cmToIn(profile?.shoulder_cm || 0);
  const inseamCm = Number(profile?.inseam_cm || 0);
  const heightCm = Number(profile?.height_cm || 0);
  const weightKg = Number(profile?.weight_kg || 0);

  const isTop = category === "top" || category === "outerwear";
  const isBottom = category === "bottom";

  const hasExactMeasurements = isTop
    ? bust > 0 || shoulder > 0
    : isBottom
      ? waist > 0 || hips > 0
      : bust > 0 || waist > 0 || hips > 0;
  const hwEstimate = !hasExactMeasurements && heightCm > 0 && weightKg > 0
    ? estimateFromHeightWeight(profile)
    : null;

  if (!hasExactMeasurements && !hwEstimate) return null;

  // When item has no listed sizes (e.g. Zara / unhydrated catalog item), suggest shopper's ideal size
  if (!sizes.length) {
    return estimatedFallbackRecommendation(item, profile, category, isHe);
  }

  const fit = String(profile?.fit || "regular").toLowerCase();
  const ease = Number(config.ease || 0) + (FIT_EASE[fit] ?? 0);
  const waistInchMode = looksLikeWaistInches(sizes, category, male);
  const boutiqueMode = looksLikeBoutiqueNumeric(sizes);
  const targetInseamIn = inseamCm > 0 ? cmToIn(inseamCm) : heightCm > 0 ? cmToIn(heightCm * 0.455) : 0;

  // When only height+weight are known, derive synthetic target vector from the estimated letter
  const hwVector = hwEstimate ? defaultChart[hwEstimate.letter] : null;
  const effBust = bust > 0 ? bust : hwVector ? hwVector[0] : 0;
  const effWaist = waist > 0 ? waist : hwVector ? hwVector[1] : 0;
  const effHips = hips > 0 ? hips : hwVector ? hwVector[2] : 0;
  const effShoulder = shoulder > 0 ? shoulder : hwVector ? hwVector[3] : 0;
  const effEase = hwEstimate ? 0 : ease;

  const scored = [];
  for (let i = 0; i < sizes.length; i += 1) {
    const size = sizes[i];
    const rawLabel = rawSizes[i] || size;

    const denim = parseDenimCandidate(size, waistInchMode);
    if (denim && (effWaist > 0 || effHips > 0)) {
      const targetWaist = (effWaist || effHips - (male ? 6.5 : 10)) + effEase;
      let distance = Math.abs(targetWaist - denim.waist) * 1.4;
      if (denim.length && targetInseamIn > 0) {
        distance += Math.abs(targetInseamIn - denim.length) * 0.35;
      }
      scored.push([distance, rawLabel, rawLabel, denim.waist + (denim.length ? denim.length * 0.01 : 0)]);
      continue;
    }

    const entry = resolveChartEntry(size, chart, defaultChart, male, boutiqueMode);
    if (!entry) continue;
    const { key, values, order } = entry;

    let distance = 0;
    let terms = 0;
    if (isTop) {
      if (effBust > 0) {
        distance += Math.abs(effBust + effEase - values[0]) * 1.35;
        terms += 1;
      }
      if (effShoulder > 0 && values[3]) {
        distance += Math.abs(effShoulder + effEase * 0.3 - values[3]) * 0.85;
        terms += 1;
      }
    } else if (isBottom) {
      if (effWaist > 0) {
        distance += Math.abs(effWaist + effEase - values[1]) * 1.25;
        terms += 1;
      }
      if (effHips > 0) {
        distance += Math.abs(effHips + effEase - values[2]) * 1.05;
        terms += 1;
      }
    } else {
      if (effBust > 0) {
        distance += Math.abs(effBust + effEase - values[0]);
        terms += 1;
      }
      if (effWaist > 0) {
        distance += Math.abs(effWaist + effEase - values[1]) * 1.3;
        terms += 1;
      }
      if (effHips > 0) {
        distance += Math.abs(effHips + effEase - values[2]);
        terms += 1;
      }
    }

    if (terms === 0) continue;
    scored.push([distance, key, rawLabel, order]);
  }

  if (!scored.length) {
    return estimatedFallbackRecommendation(item, profile, category, isHe);
  }

  scored.sort((a, b) => a[0] - b[0]);
  const [bestDistance, bestKey, bestLabel, bestOrder] = scored[0];
  const runner = scored.length > 1 ? scored[1] : null;
  const alternate = runner ? runner[2] : "";
  const alternateKey = runner ? runner[1] : "";
  const alternateOrder = runner ? runner[3] : bestOrder;
  const gap = runner ? runner[0] - bestDistance : 9.0;

  let confidence = hwEstimate
    ? 0.52
    : Math.max(
        0.34,
        Math.min(0.96, 0.96 - bestDistance * 0.055 - Math.max(0, 1.6 - gap) * 0.12),
      );
  confidence = Math.round(confidence * 100) / 100;

  const noteBits = [];
  if (hwEstimate) {
    noteBits.push(
      isHe
        ? "הערכה משוערת לפי גובה ומשקל"
        : "Approximate match from height & weight",
    );
  } else if (gap < 1.4 && alternate && alternateKey !== bestKey) {
    const smaller = bestOrder <= alternateOrder ? bestKey : alternateKey;
    const larger = bestOrder <= alternateOrder ? alternateKey : bestKey;
    noteBits.push(isHe ? `בין ${bestKey} ל-${alternateKey}` : `Between ${bestKey} and ${alternateKey}`);
    if (fit === "relaxed" || fit === "oversized") {
      noteBits.push(
        isHe
          ? `— עדיף ${larger} לגזרה המשוחררת שאתם אוהבים`
          : `— take ${larger} for the roomier fit you prefer`,
      );
    } else if (fit === "fitted") {
      noteBits.push(
        isHe ? `— עדיף ${smaller} לגזרה צמודה יותר` : `— take ${smaller} for a closer fit`,
      );
    } else {
      noteBits.push(
        isHe
          ? `— ${smaller} ישב צמוד יותר, ${larger} יותר נינוח`
          : `— ${smaller} sits closer to the body, ${larger} is roomier`,
      );
    }
  } else if (isTop) {
    noteBits.push(
      bust > 0 && shoulder > 0
        ? isHe ? "ההתאמה הכי מדויקת לחזה ולכתפיים" : "Closest match for your bust and shoulder"
        : bust > 0
          ? isHe ? "ההתאמה הכי מדויקת להיקף החזה" : "Closest match for your bust"
          : isHe ? "ההתאמה הכי מדויקת לרוחב הכתפיים" : "Closest match for your shoulder width",
    );
  } else if (isBottom) {
    noteBits.push(
      waist > 0 && hips > 0
        ? isHe ? "ההתאמה הכי מדויקת למותן ולירכיים" : "Closest match for your waist and hips"
        : waist > 0
          ? isHe ? "ההתאמה הכי מדויקת להיקף המותן" : "Closest match for your waist"
          : isHe ? "ההתאמה הכי מדויקת להיקף הירכיים" : "Closest match for your hips",
    );
  } else {
    noteBits.push(
      bust > 0 && waist > 0 && hips > 0
        ? isHe ? "ההתאמה הכי מדויקת לחזה, מותן וירכיים" : "Closest match across bust, waist and hips"
        : isHe ? "ההתאמה הכי מדויקת למידות שהזנת" : "Closest match for your entered measurements",
    );
  }

  if (isBottom) {
    if (inseamCm >= 81 || heightCm >= 175) {
      noteBits.push(isHe ? "שווה לחפש גזרת Tall / ארוכה" : "look for tall/long inseam");
    } else if ((inseamCm > 0 && inseamCm <= 70) || (heightCm > 0 && heightCm <= 158)) {
      noteBits.push(
        isHe
          ? "עלול להיות קצת ארוך — כדאי לבדוק אורך פטיט או קרופ"
          : "may run long — check petite or cropped lengths",
      );
    }
  } else if (category === "dress") {
    if (heightCm >= 175) {
      noteBits.push(isHe ? "כדאי לבדוק את אורך השמלה לגובה שלכם" : "check hem length for your height");
    } else if (heightCm > 0 && heightCm <= 158) {
      noteBits.push(isHe ? "אורך מידי/מקסי עשוי לשבת קצת יותר ארוך" : "midi/maxi hems may sit longer");
    }
  }

  if (config.runs === "small") {
    noteBits.push(isHe ? "המותג נוטה למידות קטנות יותר" : "this label runs small");
  } else if (config.runs === "large") {
    noteBits.push(isHe ? "המותג נוטה למידות רחבות יותר" : "this label runs generous");
  }
  if (system === "UK") noteBits.push(isHe ? "המידות הן לפי סולם UK" : "sizing is UK");

  return {
    size: bestLabel,
    recommended: bestLabel,
    key: bestKey,
    estimated: false,
    ...(hwEstimate ? { approximate: true } : {}),
    confidence,
    note: noteBits.join("; ").trim(),
    alternate,
    basis: buildBasis(profile, category, isHe, Boolean(hwEstimate)),
  };
}

export function serialiseItem(item, profile) {
  return { ...item, size_recommendation: recommend(item, profile) };
}
