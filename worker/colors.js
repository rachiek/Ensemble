export const NAMED = [
  ["Ivory", "#f3ead9"],
  ["Cream", "#efe3cc"],
  ["Sand", "#d8c3a5"],
  ["Camel", "#b98b5e"],
  ["Tan", "#a97b52"],
  ["Chocolate", "#5a3b2e"],
  ["Espresso", "#3c2a23"],
  ["Black", "#171412"],
  ["Charcoal", "#3a3a3c"],
  ["Slate", "#5b6470"],
  ["Grey", "#9a9a9a"],
  ["Silver", "#c9c9c9"],
  ["White", "#f7f5f2"],
  ["Red", "#c22a2f"],
  ["Oxblood", "#6e1f2a"],
  ["Burgundy", "#5b1f31"],
  ["Rose", "#c98d90"],
  ["Blush", "#e6b7b3"],
  ["Pink", "#df7fa0"],
  ["Fuchsia", "#b3286b"],
  ["Coral", "#e2725b"],
  ["Orange", "#d97b29"],
  ["Rust", "#a34b2a"],
  ["Mustard", "#c8a13a"],
  ["Gold", "#c6a15b"],
  ["Yellow", "#e3c74a"],
  ["Olive", "#6d6b3c"],
  ["Sage", "#a3ab8c"],
  ["Green", "#3f7a4d"],
  ["Forest", "#274d33"],
  ["Emerald", "#1e6b52"],
  ["Mint", "#a9d6c1"],
  ["Teal", "#2b7a78"],
  ["Cyan", "#5bc8d6"],
  ["Sky", "#a8c8e8"],
  ["Blue", "#3b5fa8"],
  ["Cobalt", "#2b49a8"],
  ["Navy", "#20294a"],
  ["Denim", "#5a7391"],
  ["Lavender", "#b9a8d6"],
  ["Lilac", "#c9b3d9"],
  ["Purple", "#6b3fa0"],
  ["Plum", "#4a2748"],
  ["Mauve", "#a87e93"],
  ["Brown", "#7a563c"],
  ["Khaki", "#b3a17a"],
  ["Bronze", "#8c6239"],
];

const RGB_NAMED = NAMED.map(([name, hex]) => [
  name,
  hex,
  [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16)),
]);

function rgb(hex) {
  const value = String(hex || "").replace("#", "");
  return [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16));
}

export function hexToHsl(hex) {
  const [r, g, b] = rgb(hex).map((value) => value / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  const delta = max - min;
  let hue = 0;
  let saturation = 0;
  if (delta) {
    saturation = delta / (1 - Math.abs(2 * lightness - 1));
    if (max === r) hue = ((g - b) / delta) % 6;
    else if (max === g) hue = (b - r) / delta + 2;
    else hue = (r - g) / delta + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
  }
  return [hue, saturation, lightness];
}

export function nameForRgb(value) {
  let best = RGB_NAMED[0];
  let bestDistance = Infinity;
  for (const entry of RGB_NAMED) {
    const distance = entry[2].reduce(
      (sum, channel, index) => sum + (channel - value[index]) ** 2,
      0,
    );
    if (distance < bestDistance) {
      bestDistance = distance;
      best = entry;
    }
  }
  return best[0];
}

function isNeutral(hex) {
  const [, s, l] = hexToHsl(hex);
  return s < 0.14 || l > 0.9 || l < 0.1;
}

function hueGap(a, b) {
  const gap = Math.abs(a - b) % 360;
  return Math.min(gap, 360 - gap);
}

export function evaluatePalette(items, lang = "en") {
  const isHe = String(lang || "").toLowerCase() === "he";
  const colours = [];
  for (const item of items) {
    const colour = (item.colors || [])[0];
    if (colour) colours.push(colour);
  }
  if (!colours.length) {
    return {
      score: 0,
      label: isHe ? "בלי פלטה עדיין" : "No palette yet",
      notes: isHe ? "הוסיפו פריטים כדי לראות את פלטת הצבעים." : "Add pieces to see the colour story.",
      swatches: [],
    };
  }

  const nonNeutral = colours.filter((colour) => !isNeutral(colour.hex));
  const neutrals = colours.length - nonNeutral.length;
  const hues = nonNeutral.map((colour) => hexToHsl(colour.hex)[0]);
  const lightness = colours.map((colour) => hexToHsl(colour.hex)[2]);
  const contrast = Math.max(...lightness) - Math.min(...lightness);

  let label;
  let score;
  let notes;

  if (nonNeutral.length <= 1) {
    label = neutrals
      ? isHe ? "ניטרלי עם נגיעת צבע" : "Neutral with an accent"
      : isHe ? "טונאלי" : "Tonal";
    score = 84 + Math.min(8, Math.trunc(contrast * 22));
    if (nonNeutral.length === 0) {
      label = isHe ? "מונוכרום ניטרלי" : "Monochrome neutrals";
      score = 80 + Math.min(12, Math.trunc(contrast * 30));
    }
    notes = isHe
      ? "גוונים שקטים נותנים לגזרה ולטקסטורה לדבר."
      : "Quiet base colours let cut and texture do the talking.";
  } else {
    let maxGap = 0;
    for (let i = 0; i < hues.length; i += 1) {
      for (let j = i + 1; j < hues.length; j += 1) {
        maxGap = Math.max(maxGap, hueGap(hues[i], hues[j]));
      }
    }
    if (maxGap < 16) {
      label = isHe ? "משפחת גוונים מונוכרומית" : "Monochrome family";
      score = 93;
      notes = isHe
        ? "גוון אחד שמחזיק את כל הלוק — משחק של טקסטורות וגוונים משאיר אותו חי ועמוק."
        : "One hue carried through the look — vary shade and finish to keep it dimensional.";
    } else if (maxGap < 48) {
      label = isHe ? "גוונים שכנים בהרמוניה" : "Analogous blend";
      score = 89;
      notes = isHe
        ? "צבעים קרובים על גלגל הצבעים — שילוב רגוע שנראה הכי יוקרתי."
        : "Neighbouring hues on the colour wheel; an easy, expensive-looking harmony.";
    } else if (maxGap < 110) {
      label = isHe ? "ניגודיות מאוזנת" : "Balanced contrast";
      score = 76;
      notes = isHe
        ? "גוונים נפרדים שמתחברים יחד בזכות הפריטים הניטרליים."
        : "Distinct hues held together by the neutral pieces.";
    } else if (maxGap < 160) {
      label = isHe ? "ניגודיות מפתיעה" : "Split contrast";
      score = 80;
      notes = isHe
        ? "שילוב לא צפוי שעובד מעולה — תשמרו על הפריט השלישי רגוע."
        : "Unexpected but workable — keep the third piece quiet.";
    } else {
      label = isHe ? "צבעים משלימים" : "Complementary pairing";
      score = 86;
      notes = isHe
        ? "גוונים מנוגדים שנותנים אנרגיה ללוק — צבע אחד מוביל והשני נותן את הטאץ׳."
        : "Opposite hues create lift; let one colour lead and the other accent.";
    }
  }

  if (contrast > 0.5) {
    score += 3;
    notes += isHe ? " קונטרסט יפה בין בהיר לכהה." : " Strong light-to-dark range.";
  }

  const sheen = items.filter((item) => item.sheen).length;
  const matte = items.filter((item) => item.matte).length;
  if (sheen && matte) {
    score += 4;
    notes += isHe
      ? " השילוב בין ברק לטקסטורה מאט מוסיף המון עומק."
      : " Mixing a sheen piece with matte texture adds depth.";
  }

  return {
    score: Math.max(55, Math.min(97, Math.trunc(score))),
    label,
    notes: notes.trim(),
    swatches: colours,
  };
}
