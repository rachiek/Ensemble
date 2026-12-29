const CM_PER_IN = 2.54;

// [bust, waist, hips, shoulder] in inches
const US_CHART = {
  XXS: [29.5, 22.0, 32.0, 13.8],
  XS: [31.5, 24.0, 34.0, 14.4],
  S: [33.5, 26.0, 36.0, 15.0],
  M: [35.5, 28.0, 38.0, 15.6],
  L: [38.0, 31.0, 41.0, 16.3],
  XL: [40.5, 33.5, 43.5, 17.0],
  XXL: [43.0, 36.0, 46.0, 17.8],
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
  "edikted.com": { chart: US_CHART, ease: 1.0, runs: "small" },
  "motelrocks.com": { chart: UK_CHART, ease: 0.8, runs: "small", system: "UK" },
  "brandymelvilleusa.com": { chart: US_CHART, ease: 0.0, runs: "true" },
  "allbirds.com": { chart: US_CHART, ease: 0.0, runs: "true" },
  "il.shein.com": { chart: US_CHART, ease: 0.3, runs: "small" },
  "us.shein.com": { chart: US_CHART, ease: 0.3, runs: "small" },
};

const GENERIC = { chart: US_CHART, ease: 0.4, runs: "true" };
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

function shoeTable(gender) {
  return String(gender || "").toLowerCase() === "male" ? SHOE_TABLE_MEN : SHOE_TABLE_WOMEN;
}

function interpolateToEu(value, colIndex, table) {
  if (!Number.isFinite(value)) return null;
  if (value <= table[0][colIndex]) {
    const slope = (table[1][0] - table[0][0]) / (table[1][colIndex] - table[0][colIndex]);
    return table[0][0] + (value - table[0][colIndex]) * slope;
  }
  const last = table.length - 1;
  if (value >= table[last][colIndex]) {
    const slope =
      (table[last][0] - table[last - 1][0]) /
      (table[last][colIndex] - table[last - 1][colIndex]);
    return table[last][0] + (value - table[last][colIndex]) * slope;
  }
  for (let i = 0; i < last; i += 1) {
    const lo = table[i][colIndex];
    const hi = table[i + 1][colIndex];
    if (value >= lo && value <= hi) {
      const ratio = hi === lo ? 0 : (value - lo) / (hi - lo);
      return table[i][0] + ratio * (table[i + 1][0] - table[i][0]);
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
  if (sys === "US") return interpolateToEu(value, 1, table);
  if (sys === "UK") return interpolateToEu(value, 2, table);
  if (sys === "CM" || sys === "JP") return interpolateToEu(value, 3, table);
  return value;
}

function parseShoeSize(raw, fallbackSystem = "EU", gender = "neutral") {
  const text = String(raw || "").trim();
  if (!text) return null;
  const upper = text.toUpperCase().replace(",", ".");

  // Check explicit system tags first (handles dual labels like "EU 38 / US 7.5" too)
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

function formatNumber(n) {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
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
  text = text.replace("(", "").replace(")", "").trim();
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
  return aliases[text] || text;
}

export function bodyShape(profile) {
  const bust = Number(profile.bust_cm || 0);
  const waist = Number(profile.waist_cm || 0);
  const hips = Number(profile.hips_cm || 0);
  if (!(bust && waist && hips)) return { shape: "unrecorded", note: "" };

  if (hips - bust >= 5) {
    return {
      shape: "pear",
      note: "Hips read wider than the bust — balanced looks often add interest up top.",
    };
  }
  if (bust - hips >= 5) {
    return {
      shape: "inverted triangle",
      note: "Shoulder and bust line lead — volume through the lower half balances the line.",
    };
  }
  if (waist <= Math.min(bust, hips) - 18) {
    return {
      shape: "hourglass",
      note: "A defined waist — pieces that follow it will flatter most.",
    };
  }
  if (waist >= bust - 4) {
    return {
      shape: "apple",
      note: "A softer waistline — open necklines and straight or fluid cuts skim nicely.",
    };
  }
  return {
    shape: "rectangle",
    note: "A straight through-line — layering and belts create shape.",
  };
}

function mapEuClothingNumeric(numeric) {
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

function looksLikeWaistInches(sizes, category) {
  if (category !== "bottom") return false;
  const nums = sizes
    .map((s) => {
      const m = String(s).match(/^W?(\d{2})(?:\/\d{2})?$/);
      return m ? Number(m[1]) : NaN;
    })
    .filter((n) => Number.isFinite(n));
  if (!nums.length) return false;
  const inDenimBand = nums.filter((n) => n >= 23 && n <= 33);
  const hasUnder32 = nums.some((n) => n >= 23 && n <= 31);
  const hasOdd = nums.some((n) => n >= 23 && n <= 35 && n % 2 === 1);
  return inDenimBand.length > 0 && (hasUnder32 || hasOdd);
}

function sizeOrderValue(key, rawLabel) {
  if (Object.prototype.hasOwnProperty.call(SIZE_RANK, key)) return SIZE_RANK[key];
  const n = Number(String(rawLabel || key).replace(/[^\d.]/g, ""));
  return Number.isFinite(n) ? n : 0;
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

  if (!sizes.length) return null;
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

  const domain = String(item.domain || "").toLowerCase().replace(/^www\./, "");
  const config = CHARTS[domain] || GENERIC;
  const chart = config.chart;
  const system = config.system || "US";

  const bust = cmToIn(profile.bust_cm || 0);
  const waist = cmToIn(profile.waist_cm || 0);
  const hips = cmToIn(profile.hips_cm || 0);
  const shoulder = cmToIn(profile.shoulder_cm || 0);
  const inseamCm = Number(profile.inseam_cm || 0);
  const heightCm = Number(profile.height_cm || 0);

  const isTop = category === "top" || category === "outerwear";
  const isBottom = category === "bottom";

  if (isTop && !bust) return null;
  if (isBottom && !(waist || hips)) return null;
  if (!isTop && !isBottom && !(bust && waist && hips)) return null;

  const fit = String(profile.fit || "regular").toLowerCase();
  const ease = Number(config.ease || 0) + (FIT_EASE[fit] ?? 0);
  const waistInchMode = looksLikeWaistInches(sizes, category);

  const scored = [];
  for (let i = 0; i < sizes.length; i += 1) {
    const size = sizes[i];
    const rawLabel = rawSizes[i] || size;
    let key = size;

    if (waistInchMode) {
      const m = size.match(/^W?(\d{2})(?:\/\d{2})?$/);
      if (m) {
        const wIn = Number(m[1]);
        const targetWaist = (waist || hips - 10) + ease;
        const distance = Math.abs(targetWaist - wIn) * 1.4;
        scored.push([distance, String(wIn), rawLabel, wIn]);
        continue;
      }
    }

    let values = chart[key];
    if (!values && chart !== US_CHART) values = US_CHART[key];
    if (!values && /^\d+$/.test(key)) {
      const numeric = Number(key);
      if (numeric >= 32 && numeric <= 48) {
        key = mapEuClothingNumeric(numeric);
      } else if (numeric <= 20) {
        key = mapUsClothingNumeric(numeric);
      }
      values = US_CHART[key];
    }
    if (!values) continue;

    let distance = 0;
    if (isTop) {
      distance += Math.abs(bust + ease - values[0]) * 1.35;
      if (shoulder > 0 && values[3]) {
        distance += Math.abs(shoulder + ease * 0.3 - values[3]) * 0.85;
      }
    } else if (isBottom) {
      if (waist > 0) distance += Math.abs(waist + ease - values[1]) * 1.25;
      if (hips > 0) distance += Math.abs(hips + ease - values[2]) * 1.05;
    } else {
      distance += Math.abs(bust + ease - values[0]);
      distance += Math.abs(waist + ease - values[1]) * 1.3;
      distance += Math.abs(hips + ease - values[2]);
    }

    scored.push([distance, key, rawLabel, sizeOrderValue(key, rawLabel)]);
  }

  if (!scored.length) return null;

  scored.sort((a, b) => a[0] - b[0]);
  const [bestDistance, bestKey, bestLabel, bestOrder] = scored[0];
  const runner = scored.length > 1 ? scored[1] : null;
  const alternate = runner ? runner[2] : "";
  const alternateKey = runner ? runner[1] : "";
  const alternateOrder = runner ? runner[3] : bestOrder;
  const gap = runner ? runner[0] - bestDistance : 9.0;

  let confidence = Math.max(
    0.34,
    Math.min(0.96, 0.96 - bestDistance * 0.055 - Math.max(0, 1.6 - gap) * 0.12),
  );
  confidence = Math.round(confidence * 100) / 100;

  const noteBits = [];
  if (gap < 1.4 && alternate && alternateKey !== bestKey) {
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
      shoulder > 0
        ? isHe ? "ההתאמה הכי מדויקת לחזה ולכתפיים" : "Closest match for your bust and shoulder"
        : isHe ? "ההתאמה הכי מדויקת להיקף החזה" : "Closest match for your bust",
    );
  } else if (isBottom) {
    noteBits.push(
      isHe ? "ההתאמה הכי מדויקת למותן ולירכיים" : "Closest match for your waist and hips",
    );
  } else {
    noteBits.push(
      isHe ? "ההתאמה הכי מדויקת לחזה, מותן וירכיים" : "Closest match across bust, waist and hips",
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

  let basis;
  if (isTop) {
    const parts = [isHe ? `חזה ${profile.bust_cm} ס״מ` : `Bust ${profile.bust_cm} cm`];
    if (profile.shoulder_cm) {
      parts.push(isHe ? `כתפיים ${profile.shoulder_cm} ס״מ` : `Shoulder ${profile.shoulder_cm} cm`);
    }
    basis = parts.join(" · ");
  } else if (isBottom) {
    const parts = [];
    if (profile.waist_cm) parts.push(isHe ? `מותן ${profile.waist_cm} ס״מ` : `Waist ${profile.waist_cm} cm`);
    if (profile.hips_cm) parts.push(isHe ? `ירכיים ${profile.hips_cm} ס״מ` : `Hips ${profile.hips_cm} cm`);
    if (profile.inseam_cm) parts.push(isHe ? `אורך פנימי ${profile.inseam_cm} ס״מ` : `Inseam ${profile.inseam_cm} cm`);
    basis = parts.join(" · ");
  } else {
    const parts = [
      isHe ? `חזה ${profile.bust_cm} ס״מ` : `Bust ${profile.bust_cm} cm`,
      isHe ? `מותן ${profile.waist_cm} ס״מ` : `Waist ${profile.waist_cm} cm`,
      isHe ? `ירכיים ${profile.hips_cm} ס״מ` : `Hips ${profile.hips_cm} cm`,
    ];
    if (profile.height_cm && category === "dress") {
      parts.push(isHe ? `גובה ${profile.height_cm} ס״מ` : `Height ${profile.height_cm} cm`);
    }
    basis = parts.join(" · ");
  }

  return {
    size: bestLabel,
    recommended: bestLabel,
    key: bestKey,
    confidence,
    note: noteBits.join("; ").trim(),
    alternate,
    basis,
  };
}

export function serialiseItem(item, profile) {
  return { ...item, size_recommendation: recommend(item, profile) };
}
