// Browser-side mirror of worker/sizing.js for instant zero-lag size summaries
// and EU <-> US shoe conversion inside the Fit & Sizes modal.

const CM_PER_IN = 2.54;

const WOMEN_US_CHART = {
  XXS: [29.5, 22.0, 32.0, 13.8],
  XS: [31.5, 24.0, 34.0, 14.4],
  S: [33.5, 26.0, 36.0, 15.0],
  M: [35.5, 28.0, 38.0, 15.6],
  L: [38.0, 31.0, 41.0, 16.3],
  XL: [40.5, 33.5, 43.5, 17.0],
  XXL: [43.0, 36.0, 46.0, 17.8],
};

const MEN_US_CHART = {
  XS: [34.0, 28.0, 34.5, 16.2],
  S: [36.5, 30.5, 37.0, 17.0],
  M: [39.0, 33.0, 39.5, 17.8],
  L: [41.5, 35.5, 42.0, 18.6],
  XL: [44.5, 38.5, 44.5, 19.4],
  XXL: [47.5, 41.5, 47.0, 20.2],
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

const GENERIC_EASE = 0.4;
const FIT_EASE = { fitted: -0.8, regular: 0.0, relaxed: 1.3, oversized: 2.2 };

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

export const AVERAGE_MEASUREMENTS = {
  female: {
    height_cm: 165,
    bust_cm: 86,
    waist_cm: 68,
    hips_cm: 94,
    inseam_cm: 76,
    shoulder_cm: 38,
    underbust_cm: 74,
  },
  neutral: {
    height_cm: 165,
    bust_cm: 86,
    waist_cm: 68,
    hips_cm: 94,
    inseam_cm: 76,
    shoulder_cm: 38,
    underbust_cm: 74,
  },
  male: {
    height_cm: 178,
    bust_cm: 98,
    waist_cm: 84,
    hips_cm: 98,
    inseam_cm: 81,
    shoulder_cm: 45,
    underbust_cm: null,
  },
};

const cmToIn = (v) => Number(v) / CM_PER_IN;

function formatNumber(n) {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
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
  if (sys === "EU" || sys === "EUR" || sys === "CN" || sys === "FR" || sys === "IT") return value;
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
    if (num >= 33 && num <= 50) system = "EU";
    else if (num >= 20 && num <= 32.5) system = "CM";
    else if (num >= 2 && num <= 16) {
      const fb = String(fallbackSystem || "US").toUpperCase();
      system = fb === "UK" ? "UK" : "US";
    } else return null;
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

function bodyShape(profile, isHe) {
  const bust = Number(profile?.bust_cm || 0);
  const waist = Number(profile?.waist_cm || 0);
  const hips = Number(profile?.hips_cm || 0);
  if (!(bust && waist && hips)) return { shape: "unrecorded", label: "", note: "" };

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

function estimateFromHeightWeight(profile) {
  const heightCm = Number(profile?.height_cm || 0);
  const weightKg = Number(profile?.weight_kg || 0);
  if (!(heightCm > 0 && weightKg > 0)) return null;
  const male = String(profile?.gender || "").toLowerCase() === "male";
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

function bestChartLetter(profile, category) {
  const male = String(profile?.gender || "").toLowerCase() === "male";
  const chart = male ? MEN_US_CHART : WOMEN_US_CHART;
  const euMap = male ? MEN_EU_BY_LETTER : WOMEN_EU_BY_LETTER;
  const bust = cmToIn(profile?.bust_cm || 0);
  const waist = cmToIn(profile?.waist_cm || 0);
  const hips = cmToIn(profile?.hips_cm || 0);
  const shoulder = cmToIn(profile?.shoulder_cm || 0);
  const fit = String(profile?.fit || "regular").toLowerCase();
  const ease = GENERIC_EASE + (FIT_EASE[fit] ?? 0);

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
    return { letter: hw.letter, eu: hw.eu, approximate: true };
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
    if (weightSum > 0) scored.push({ letter, distance: distance / weightSum });
  }
  scored.sort((a, b) => a.distance - b.distance);
  if (!scored.length) return null;
  const best = scored[0];
  return { letter: best.letter, eu: euMap[best.letter] || "", approximate: false };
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
          ? isHe ? "משוער לפי גובה ומשקל" : "Approx. from height & weight"
          : bust > 0 && shoulder > 0
            ? isHe ? "לפי חזה וכתפיים" : "From bust & shoulder"
            : bust > 0
              ? isHe ? "לפי היקף חזה" : "From bust/chest"
              : isHe ? "משוער לפי כתפיים" : "Estimated from shoulder",
      };
    }
  }

  let bottoms = null;
  if (waist > 0 || hips > 0 || hwOnly) {
    const res = bestChartLetter(profile, "bottom");
    if (res) {
      const ease = GENERIC_EASE + (FIT_EASE[fit] ?? 0);
      let waistInch = null;
      if (waist > 0) waistInch = Math.round(waist + ease);
      else if (hips > 0) waistInch = Math.round(hips - (male ? 6.5 : 10) + ease);
      else if (res.approximate) {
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
          ? isHe ? "משוער לפי גובה ומשקל" : "Approx. from height & weight"
          : waist > 0 && hips > 0
            ? isHe ? "לפי מותן וירכיים" : "From waist & hips"
            : waist > 0
              ? isHe ? "לפי היקף מותן" : "From waist"
              : isHe ? "לפי היקף ירכיים" : "From hips",
      };
    }
  }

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
          ? isHe ? "משוער לפי גובה ומשקל" : "Approx. from height & weight"
          : bust > 0 && waist > 0 && hips > 0
            ? isHe ? "לפי חזה, מותן וירכיים" : "From bust, waist & hips"
            : isHe ? "לפי ההיקפים שהוזנו" : "From entered measurements",
      };
    }
  }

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
  const shape = bodyShape(profile, isHe);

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
