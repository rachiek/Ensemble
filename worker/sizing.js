const CM_PER_IN = 2.54;

const US_CHART = {
  XXS: [29.5, 22.0, 32.0],
  XS: [31.5, 24.0, 34.0],
  S: [33.5, 26.0, 36.0],
  M: [35.5, 28.0, 38.0],
  L: [38.0, 31.0, 41.0],
  XL: [40.5, 33.5, 43.5],
  XXL: [43.0, 36.0, 46.0],
};

const UK_CHART = {
  6: [31.5, 24.0, 34.0],
  8: [32.5, 25.0, 35.0],
  10: [34.0, 26.5, 36.5],
  12: [36.0, 28.5, 38.5],
  14: [38.0, 30.5, 40.5],
  16: [40.0, 32.5, 42.5],
  18: [42.0, 34.5, 44.5],
};

const CHARTS = {
  "edikted.com": { chart: US_CHART, ease: 1.0, runs: "small" },
  "motelrocks.com": { chart: UK_CHART, ease: 0.8, runs: "small", system: "UK" },
  "brandymelvilleusa.com": { chart: US_CHART, ease: 0.0, runs: "true" },
  "allbirds.com": { chart: US_CHART, ease: 0.0, runs: "true" },
  "il.shein.com": { chart: US_CHART, ease: 0.3, runs: "small" },
};

const GENERIC = { chart: US_CHART, ease: 0.4, runs: "true" };
const FIT_EASE = { fitted: -0.8, regular: 0.0, relaxed: 1.3 };

const cmToIn = (value) => Number(value) / CM_PER_IN;

export function normaliseSize(label) {
  let text = String(label || "").trim().toUpperCase();
  for (const token of ["UK", "US", "EU", "SIZE", "#"]) {
    text = text.replace(token, "").trim();
  }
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
    "ONE SIZE": "OS",
    ONESIZE: "OS",
    "O/S": "OS",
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

export function recommend(item, profile) {
  const sizes = (item.sizes || []).map(normaliseSize).filter((size) => String(size).trim());
  if (!sizes.length) {
    if (["accessory", "bag"].includes(String(item.category || ""))) {
      return {
        size: "One size",
        confidence: 0.7,
        note: "Sold as a one-size accessory.",
        alternate: "",
      };
    }
    return null;
  }
  if (sizes.includes("OS")) {
    return {
      size: "One size",
      confidence: 0.6,
      note: "This piece is sold in one size — check the listed measurements if you like a precise fit.",
      alternate: "",
    };
  }

  const domain = String(item.domain || "");
  const config = CHARTS[domain] || GENERIC;
  const chart = config.chart;
  const system = config.system || "US";

  const bust = cmToIn(profile.bust_cm || 0);
  const waist = cmToIn(profile.waist_cm || 0);
  const hips = cmToIn(profile.hips_cm || 0);
  if (!(bust && waist && hips)) return null;

  const ease = Number(config.ease || 0) + (FIT_EASE[String(profile.fit || "regular")] || 0);
  const target = [bust + ease, waist + ease, hips + ease];

  const scored = [];
  for (const size of sizes) {
    let key = normaliseSize(size);
    let values = chart[key];
    if (!values && chart !== US_CHART) values = US_CHART[key];
    if (!values) {
      if (/^\d+$/.test(key)) {
        const numeric = Number(key);
        key = numeric <= 2 ? "XS" : numeric <= 6 ? "S" : numeric <= 10 ? "M" : numeric <= 14 ? "L" : "XL";
        values = US_CHART[key];
      }
      if (!values) continue;
    }
    let distance = values.reduce((sum, value, index) => sum + Math.abs(target[index] - value), 0);
    distance += Math.abs(target[1] - values[1]) * 0.4;
    scored.push([distance, key, size]);
  }

  if (!scored.length) return null;

  scored.sort((a, b) => a[0] - b[0]);
  const [bestDistance, bestKey, bestLabel] = scored[0];
  const alternate = scored.length > 1 ? scored[1][2] : "";
  const alternateKey = scored.length > 1 ? scored[1][1] : "";
  const gap = scored.length > 1 ? scored[1][0] - bestDistance : 9.0;

  let confidence = Math.max(
    0.34,
    Math.min(0.96, 0.96 - bestDistance * 0.055 - Math.max(0, 1.6 - gap) * 0.12),
  );
  confidence = Math.round(confidence * 100) / 100;

  const noteBits = [];
  if (gap < 1.4 && alternate) {
    noteBits.push(`Between ${bestKey} and ${alternateKey}`);
    if (String(profile.fit) === "relaxed") {
      noteBits.push(`— take ${alternateKey} for the ease you prefer`);
    } else {
      noteBits.push(`— ${bestKey} sits closer to the body, ${alternateKey} is roomier`);
    }
  } else {
    noteBits.push("Closest match across bust, waist and hip");
  }
  if (config.runs === "small") noteBits.push("this label runs small");
  else if (config.runs === "large") noteBits.push("this label runs generous");
  if (system === "UK") noteBits.push("sizing is UK");

  return {
    size: bestLabel,
    key: bestKey,
    confidence,
    note: noteBits.join("; ").trim(),
    alternate,
    basis: `Bust ${profile.bust_cm} cm · Waist ${profile.waist_cm} cm · Hips ${profile.hips_cm} cm`,
  };
}

export function serialiseItem(item, profile) {
  return { ...item, size_recommendation: recommend(item, profile) };
}
