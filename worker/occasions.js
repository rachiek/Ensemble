// Server-rendered Hebrew occasion landing pages for organic SEO discovery.
// Every item links to a live, verified Israeli store product page with a live
// image URL that passes Ensemble's /api/image allowlist.

export const OCCASION_PAGES = [
  {
    slug: "wedding-guest",
    path: "/he/wedding-guest",
    navLabel: "מה ללבוש לחתונה",
    title: "מה ללבוש לחתונה בישראל — 3 לוקים מוכנים מחנויות אמיתיות | Ensemble",
    metaDescription:
      "מתלבטת מה ללבוש לחתונה? 3 לוקים מלאים ומעוצבים לחתונת גן, חתונת ערב וחתונה בתקציב חכם — עם פריטים אמיתיים מ-Tres, Sack's, Zara Israel, Steve Madden ו-Twentyfourseven במחירי ₪.",
    eyebrow: "מדריך סטיילינג · חתונות ואירועים",
    h1: "מה ללבוש לחתונה",
    subtitle:
      "מחתונת גן בשקיעה ועד אירוע ערב תל־אביבי — שלוש הצעות לבוש מלאות מחנויות ישראליות אמיתיות, עם פריטים שאפשר לקנות עכשיו ולהתאים אישית למידות ולתקציב שלך.",
    heroCtaLabel: "הרכיבי לוק אישי לחתונה עם הסטייליסטית",
    heroCtaPrompt:
      "אני מחפשת מה ללבוש לחתונה בישראל. אשמח ללוק שלם מחנויות ישראליות שמתאים למזג האוויר, למידות ולתקציב שלי.",
    looks: [
      {
        id: "garden-sunset",
        badge: "לוק 01 · חתונת גן בשקיעה",
        title: "בורדו עמוק ונגיעות מטאליות",
        note: "שמלת קופרו נשפכת של Tres בגוון בורדו יין עובדת מושלם בשעת הזהב, ומתאזנת עם עקבי סירה משובצים וקלאץ׳ נקי שמרים את כל הלוק בלי להתאמץ.",
        ctaPrompt:
          "אהבתי את לוק חתונת הגן עם שמלת הבורדו של Tres והעקבים השחורים. אפשר להתאים לי גרסה דומה לפי המידות והתקציב שלי?",
        items: [
          {
            store: "Tres",
            domain: "trestlv.com",
            title: "Kate Cupro Dress Bordeoux",
            price: 686,
            currency: "ILS",
            category: "שמלה",
            url: "https://trestlv.com/products/kate-cupro-dress-bordeoux",
            image:
              "https://cdn.shopify.com/s/files/1/0699/4415/files/tres7.5117551.jpg?v=1778287301",
          },
          {
            store: "Steve Madden IL",
            domain: "stevemadden.co.il",
            title: "נעלי עקב סירה TREMBLE בשחור משובץ",
            price: 384.9,
            currency: "ILS",
            category: "נעליים",
            url: "https://stevemadden.co.il/products/tremble-%D7%A9%D7%97%D7%95%D7%A8",
            image:
              "https://cdn.shopify.com/s/files/1/0080/6230/4356/files/SM__0013_DSCF3651.jpg?v=1790256891",
          },
          {
            store: "Zara Israel",
            domain: "www.zara.com",
            title: "METAL DETAIL CLUTCH",
            price: 129.5,
            currency: "ILS",
            category: "תיק ערב",
            url: "https://www.zara.com/il/en/metal-detail-clutch-p16206810.html?v1=545485795",
            image:
              "https://static.zara.net/assets/public/5dde/079a/4954479fa74e/e3215d41b525/16206810800-f1/16206810800-f1.jpg?ts=1793358462052&w=850",
          },
        ],
      },
      {
        id: "tel-aviv-satin",
        badge: "לוק 02 · חתונת שישי או גן פתוח",
        title: "סאטן קליל וסנדלי עור שטוחים",
        note: "לחתונות דשא וכרמים שבהן עקב דק פשוט שוקע: שמלת סאטן מדויקת של Sack's עם סנדלי עור מוצלבים ותיק יד שחור-זהב שמחזיק את הגלאם עד הרחבה.",
        ctaPrompt:
          "אהבתי את לוק הסאטן הקליל לחתונת שישי עם סנדלים שטוחים. תבני לי וריאציה מתאימה לחתונת צהריים או גן בישראל.",
        items: [
          {
            store: "Sack's",
            domain: "sacksfashion.com",
            title: "Satin Tank Top Dress",
            price: 374,
            currency: "ILS",
            category: "שמלה",
            url: "https://sacksfashion.com/products/satin-tank-top-dress-5",
            image:
              "https://cdn.shopify.com/s/files/1/0658/9153/3047/files/73105_1.jpg?v=1724230086",
          },
          {
            store: "Steve Madden IL",
            domain: "stevemadden.co.il",
            title: "תיק יד לנשים BJUDE-5 בשחור זהב",
            price: 274.95,
            currency: "ILS",
            category: "תיק",
            url: "https://stevemadden.co.il/products/bjude-5-%D7%A9%D7%97%D7%95%D7%A8-%D7%96%D7%94%D7%91",
            image:
              "https://cdn.shopify.com/s/files/1/0080/6230/4356/files/STEVEMADDEN_HANDBAGS_BJUDE-5_SMD-14092__BLACK.jpg?v=1775731797",
          },
          {
            store: "Zara Israel",
            domain: "www.zara.com",
            title: "CRISS-CROSS FLAT LEATHER SANDALS",
            price: 155,
            currency: "ILS",
            category: "סנדלים",
            url: "https://www.zara.com/il/en/criss-cross-flat-leather-sandals-p12600810.html?v1=545409804",
            image:
              "https://static.zara.net/assets/public/9b7a/0643/61fe41339c10/801b78b3da40/12600810002-f1/12600810002-f1.jpg?ts=1781017829815&w=850",
          },
        ],
      },
      {
        id: "smart-budget-glam",
        badge: "לוק 03 · גלאם חכם מתחת ל-₪550",
        title: "מקסי נייבי מבריק בתקציב מדויק",
        note: "הוכחה שלא צריך להוציא אלפי שקלים כדי להיראות מושלם באירוע: שמלת מקסי גלוסי בגוון נייבי עמוק, תיק צד קומפקטי וסנדלי רצועות עדינים.",
        ctaPrompt:
          "אני מחפשת לוק לחתונה בתקציב של עד 550 ש\"ח בסגנון שמלת המקסי הנייבי. מה עוד יש עכשיו במלאי בחנויות בארץ?",
        items: [
          {
            store: "Twentyfourseven",
            domain: "twentyfourseven.co.il",
            title: "שמלת גלוסי מקסי נייבי ניו",
            price: 229.9,
            currency: "ILS",
            category: "שמלה",
            url: "https://twentyfourseven.co.il/products/717501219",
            image:
              "https://cdn.shopify.com/s/files/1/0949/1936/0828/files/717501219-1.jpg?v=1786628122",
          },
          {
            store: "Steve Madden IL",
            domain: "stevemadden.co.il",
            title: "תיק צד לנשים BMORT בשחור",
            price: 174.9,
            currency: "ILS",
            category: "תיק",
            url: "https://stevemadden.co.il/products/bmort-%D7%A9%D7%97%D7%95%D7%A8",
            image:
              "https://cdn.shopify.com/s/files/1/0080/6230/4356/files/STEVEMADDEN_HANDBAGS_BMORT_BLK_FRONT.jpg?v=1759645220",
          },
          {
            store: "Zara Israel",
            domain: "www.zara.com",
            title: "MULTI-STRAP FLAT SANDALS",
            price: 101.5,
            currency: "ILS",
            category: "סנדלים",
            url: "https://www.zara.com/il/en/multi-strap-flat-sandals-p12609810.html?v1=568363238",
            image:
              "https://static.zara.net/assets/public/c720/05bb/e77b4ddf9001/8e709a4bdb7e/12605810600-f1/12605810600-f1.jpg?ts=1780046279830&w=850",
          },
        ],
      },
    ],
    faqs: [
      {
        q: "מה ההבדל בין לבוש לחתונת שישי בצהריים לחתונת ערב בישראל?",
        a: "בחתונת שישי בצהריים כדאי לבחור בדים נושמים כמו סאטן קליל, קופרו או ויסקוזה בצבעים בהירים או פסטליים, וסנדל שטוח או עקב בלוק שנוח על דשא. בחתונת ערב אפשר ללכת על גוונים עמוקים יותר כמו בורדו, נייבי או שחור, ולהוסיף קלאץ׳ מטאלי ותכשיטים דומיננטיים.",
      },
      {
        q: "איך מתאימים נעליים לחתונת גן בלי לוותר על שיק?",
        a: "אם החופה או קבלת הפנים על דשא או חצץ, ותרו על סטילטו דק ובחרו בעקב סירה נמוך, עקב בלוק או סנדל עור שטוח עם רצועות עדינות. כך תישארו אלגנטיות גם בחופה וגם ברחבה עד מאוחר.",
      },
      {
        q: "איך מוצאים לוק שלם לחתונה שמתאים בדיוק למידות ולתקציב שלי?",
        a: "לוחצים על כפתור הסטייליסטית של Ensemble, מציינים את סוג החתונה (גן, אולם, שישי צהריים), התקציב בשקלים והמידות — והסטייליסטית סורקת בזמן אמת חנויות ישראליות כמו Zara, Terminal X, Tres, Sack's ו-Steve Madden ומחזירה לוק שלם עם קישורים ישירים לקנייה.",
      },
    ],
  },
  {
    slug: "work-outfits",
    path: "/he/work-outfits",
    navLabel: "לוקים לעבודה",
    title: "לוקים לעבודה ולמשרד בישראל — 3 אאוטפיטים מחנויות אמיתיות | Ensemble",
    metaDescription:
      "מחפשת לוקים לעבודה שנראים מוקפדים ונוחים כל היום? 3 אאוטפיטים בסגנון סמארט-קז׳ואל למשרד ההייטק, לפגישות ולקיץ הישראלי — מ-Terminal X, Belle & Sue, Renuar, Sack's, Zara ו-Steve Madden.",
    eyebrow: "מדריך סטיילינג · משרד וסמארט-קז׳ואל",
    h1: "לוקים לעבודה",
    subtitle:
      "איזון מדויק בין מזגן משרדי קפוא לדרך הביתה בשמש התל־אביבית — שלושה אאוטפיטים מחויטים-קלילים שמשלבים חנויות ישראליות אהובות ומתאימים מהבוקר ועד הדרינק של אחרי העבודה.",
    heroCtaLabel: "בני איתי לוק לעבודה לפי המידות שלך",
    heroCtaPrompt:
      "אני רוצה לבנות 2-3 לוקים לעבודה בסגנון סמארט-קז׳ואל מחנויות ישראליות. אשמח להצעות שנוחות ליום שלם במשרד ומתאימות לתקציב שלי.",
    looks: [
      {
        id: "tlv-smart-casual",
        badge: "לוק 01 · סמארט-קז׳ואל למשרד בתל אביב",
        title: "בלייזר מחויט, מכופתרת לבנה ומוקסינים",
        note: "הנוסחה שלא מאכזבת אף פעם: בלייזר נקי של Terminal X מעל מכופתרת ארוכה של Belle & Sue, מכנסיים מחויטים של Renuar ומוקסינים מעור שחור שסוגרים את ההופעה בול.",
        ctaPrompt:
          "אהבתי את לוק הסמארט-קז׳ואל עם הבלייזר, המכופתרת הלבנה והמוקסינים. אפשר לבנות לי גרסה מותאמת למידות ולתקציב שלי?",
        items: [
          {
            store: "Terminal X",
            domain: "www.terminalx.com",
            title: "בלייזר מחויט - TERMINAL X",
            price: 229.9,
            currency: "ILS",
            category: "בלייזר",
            url: "https://www.terminalx.com/k037400001?color=20183",
            image:
              "https://media.terminalx.com/pub/media/catalog/product/cache/f112238e8de94b6d480bd02e7a9501b8/k/0/k037400001-11794983405.jpg?image_type_mobile=webp_jpeg_like_70",
          },
          {
            store: "Belle & Sue",
            domain: "belleandsue.co.il",
            title: "חולצה מכופתרת ארוכה",
            price: 320,
            currency: "ILS",
            category: "חולצה",
            url: "https://belleandsue.co.il/products/%D7%97%D7%95%D7%9C%D7%A6%D7%94-%D7%9E%D7%9B%D7%95%D7%A4%D7%AA%D7%A8%D7%AA-%D7%90%D7%A8%D7%95%D7%9B%D7%94-copy",
            image:
              "https://cdn.shopify.com/s/files/1/0527/6745/7454/files/white-button-shirt1_be8405dd-9907-4dff-a074-6ca4a6bed9c0.jpg?v=1788345965",
          },
          {
            store: "Renuar",
            domain: "renuar.co.il",
            title: "מכנסיים בילי",
            price: 179.9,
            currency: "ILS",
            category: "מכנסיים",
            url: "https://renuar.co.il/products/217407134",
            image:
              "https://cdn.shopify.com/s/files/1/0628/9676/7063/files/217407134-1.jpg?v=1796224390",
          },
          {
            store: "Steve Madden IL",
            domain: "stevemadden.co.il",
            title: "נעלי מוקסין מעור לנשים ADISON בשחור",
            price: 314.9,
            currency: "ILS",
            category: "נעליים",
            url: "https://stevemadden.co.il/products/adison-%D7%A9%D7%97%D7%95%D7%A8",
            image:
              "https://cdn.shopify.com/s/files/1/0080/6230/4356/files/STEVEMADDEN_SHOES_ADISON_BLACK-LEATHER11_1600x2000-Shopify_Grey-Original-Shadow.webp?v=1765722357",
          },
        ],
      },
      {
        id: "client-meetings",
        badge: "לוק 02 · יום פגישות ופרזנטציות",
        title: "חליפה רכה ותיק לפטופ מינימליסטי",
        note: "לימים שצריך לשדר ביטחון חד בלי להיראות מעונבים מדי: בלייזר בטנת פסים, מכנסי Marge המחוייטים של Belle & Sue, תיק לפטופ 13 אינץ׳ נקי של Story ומוקסין חום עמוק.",
        ctaPrompt:
          "אני צריכה לוק מרשים ליום פגישות במשרד שכולל גם מקום ללפטופ, בסגנון הבלייזר והמכנסיים המחויטים. תעזרי לי להתאים?",
        items: [
          {
            store: "Renuar",
            domain: "renuar.co.il",
            title: "בלייזר בטנת פסים",
            price: 249.9,
            currency: "ILS",
            category: "בלייזר",
            url: "https://renuar.co.il/products/216147002",
            image:
              "https://cdn.shopify.com/s/files/1/0628/9676/7063/files/216147002-1.jpg?v=1797426770",
          },
          {
            store: "Belle & Sue",
            domain: "belleandsue.co.il",
            title: "מכנסיים מחוייטים Marge",
            price: 440,
            currency: "ILS",
            category: "מכנסיים",
            url: "https://belleandsue.co.il/products/%D7%9E%D7%9B%D7%A0%D7%A1%D7%99%D7%99%D7%9D-%D7%9E%D7%97%D7%95%D7%99%D7%99%D7%98%D7%99%D7%9D-marge-1",
            image:
              "https://cdn.shopify.com/s/files/1/0527/6745/7454/files/marge-pants-black4.jpg?v=1793275976",
          },
          {
            store: "Story",
            domain: "storyonline.co.il",
            title: "תיק גב למחשב נייד 13 אינץ' - Backpack Mini",
            price: 429.9,
            currency: "ILS",
            category: "תיק עבודה",
            url: "https://storyonline.co.il/products/180130200101",
            image:
              "https://cdn.shopify.com/s/files/1/0503/0779/3054/files/180130200101_6a49e4f3-f0e9-4f9e-bfd3-301560a6caa2.jpg?v=1705409388",
          },
          {
            store: "Steve Madden IL",
            domain: "stevemadden.co.il",
            title: "נעלי מוקסין מעור לנשים CRIMSEN בחום",
            price: 314.9,
            currency: "ILS",
            category: "נעליים",
            url: "https://stevemadden.co.il/products/crimsen-%D7%97%D7%95%D7%9D",
            image:
              "https://cdn.shopify.com/s/files/1/0080/6230/4356/files/STEVEMADDEN_SHOES_CRIMSEN_BROWNLEATHER_SIDE.jpg?v=1790257033",
          },
        ],
      },
      {
        id: "summer-office",
        badge: "לוק 03 · משרד ישראלי בקיץ",
        title: "וואל אוורירי, גזרה ישרה וטוט ענק",
        note: "לימים חמים שבהם אי אפשר לסבול שכבות כבדות: חולצת וואל מכופתרת של Sack's עם מכנסיים ישרים קלילים, תיק טוט שמכיל הכול וסנדלי MONA בקאמל.",
        ctaPrompt:
          "מחפשת לוק קיצי ואוורירי לעבודה במשרד, עם חולצה נושמת ומכנסיים ישרים כמו הלוק של Sack's ו-Zara. מה תמליצי?",
        items: [
          {
            store: "Sack's",
            domain: "sacksfashion.com",
            title: "Buttoned voile shirt",
            price: 249,
            currency: "ILS",
            category: "חולצה",
            url: "https://sacksfashion.com/products/buttoned-voile-shirt-4",
            image:
              "https://cdn.shopify.com/s/files/1/0658/9153/3047/files/31502_1_229a8c53-87ba-4fa7-bdca-45d05a588989.jpg?v=1770562039",
          },
          {
            store: "Zara Israel",
            domain: "www.zara.com",
            title: "MID-WAIST STRAIGHT-LEG TROUSERS",
            price: 71.5,
            currency: "ILS",
            category: "מכנסיים",
            url: "https://www.zara.com/il/en/mid-waist-straight-leg-trousers-p01608225.html?v1=594772476",
            image:
              "https://static.zara.net/assets/public/1d9b/b3b8/405d43a1aff6/b3dbf28668d4/01608225800-p/01608225800-p.jpg?ts=1788261230009&w=850",
          },
          {
            store: "Zara Israel",
            domain: "www.zara.com",
            title: "GATHERED MAXI TOTE BAG",
            price: 119.5,
            currency: "ILS",
            category: "תיק טוט",
            url: "https://www.zara.com/il/en/maxi-tote-bag-with-gathering-p16498810.html?v1=580335945",
            image:
              "https://static.zara.net/assets/public/3172/0c0b/19864f6fbbe7/55a851ccd621/16498810700-f1/16498810700-f1.jpg?ts=1795177533294&w=850",
          },
          {
            store: "Steve Madden IL",
            domain: "stevemadden.co.il",
            title: "סנדלים לנשים MONA בקאמל לבן",
            price: 399.9,
            currency: "ILS",
            category: "סנדלים",
            url: "https://stevemadden.co.il/products/mona-%D7%A7%D7%90%D7%9E%D7%9C",
            image:
              "https://cdn.shopify.com/s/files/1/0080/6230/4356/files/STEVEMADDEN_SHOES_LINESHEET_MONA_COGNAC.jpg?v=1752653852",
          },
        ],
      },
    ],
    faqs: [
      {
        q: "איך מתלבשים למשרד ישראלי כשחם בחוץ וקפוא במזגן?",
        a: "הסוד הוא בסיס נושם (חולצת וואל, כותנה או טנסל) עם שכבה עליונה אחת שקל להוריד — בלייזר קל או קרדיגן דק שנשאר על הכיסא במשרד. כך נשארים רעננים בדרך לעבודה ונראים חדים בישיבות.",
      },
      {
        q: "מה נחשב סמארט-קז׳ואל נכון בהייטק ובמשרדים בתל אביב?",
        a: "מכנסיים מחויטים בגזרה ישרה או רחבה, חולצה מכופתרת לא מתאמצת ומוקסין מעור או סניקרס נקיות. השילוב הזה מכבד פגישת לקוחות אבל לא מרגיש רשמי מדי.",
      },
      {
        q: "אפשר לבקש מהסטייליסטית לוקים לעבודה רק מהחנויות שאני אוהבת?",
        a: "לגמרי. ב-Ensemble אפשר לסמן חנויות מועדפות (למשל Zara, Terminal X, Belle & Sue ו-Renuar), להגדיר תקציב לכל אאוטפיט ולקבל המלצות מידה מדויקות לפי המידות שלך.",
      },
    ],
  },
  {
    slug: "date-night",
    path: "/he/date-night",
    navLabel: "מה ללבוש לדייט",
    title: "מה ללבוש לדייט בתל אביב — 3 לוקים מוכנים מחנויות אמיתיות | Ensemble",
    metaDescription:
      "יוצאת לדייט ומתלבטת מה ללבוש? 3 לוקים מדויקים לדרינק ברוטשילד, ארוחת ערב בפלורנטין או בר יין בשקיעה — עם פריטים אמיתיים מ-Adika, H&M Israel, Story, Twentyfourseven, American Eagle ו-Steve Madden.",
    eyebrow: "מדריך סטיילינג · דייט נייט ויציאה",
    h1: "מה ללבוש לדייט",
    subtitle:
      "מה שבאמת עובד בדייט בתל אביב הוא לוק שנראה כאילו לא חשבת עליו שעה — אבל כל פריט בו יושב בול. שלושה שילובים מנצחים מחנויות ישראליות, מדרינק קליל ועד ערב מושקע.",
    heroCtaLabel: "הרכיבי לוק לדייט עם הסטייליסטית",
    heroCtaPrompt:
      "יש לי דייט הערב ואני מחפשת לוק מחמיא ולא מתאמץ מחנויות ישראליות. אשמח להצעה לפי הסגנון והתקציב שלי.",
    looks: [
      {
        id: "rothschild-cocktail",
        badge: "לוק 01 · דרינק ברוטשילד",
        title: "מיני סאטן, בלייזר אוברסייז ומגפוני עקב",
        note: "הטריק התל־אביבי הכי טוב לדייט ערב: שמלת מיני סאטן של Adika מאוזנת מיד עם בלייזר אוברסייז של H&M ומגפוני עקב מעור שנותנים אדג׳ וביטחון.",
        ctaPrompt:
          "אהבתי את לוק הדייט לדרינק ברוטשילד עם שמלת המיני והבלייזר אוברסייז. אפשר לבנות לי גרסה מותאמת למידות שלי?",
        items: [
          {
            store: "Adika",
            domain: "adikastyle.com",
            title: "שמלת מיני סאטן Satin Night",
            price: 79.9,
            currency: "ILS",
            category: "שמלה",
            url: "https://adikastyle.com/products/7396015",
            image:
              "https://cdn.shopify.com/s/files/1/0983/4810/6038/files/7396015_102_a.jpg?v=1796924096",
          },
          {
            store: "H&M Israel",
            domain: "www2.hm.com",
            title: "בלייזר אוברסייז",
            price: 114.5,
            currency: "ILS",
            category: "בלייזר",
            url: "https://www2.hm.com/hw_il/productpage.1353504001.html",
            image:
              "https://image.hm.com/assets/hm/34/fe/34fe20beeca6ea147621cd5e024041f2931e2ee7.jpg",
          },
          {
            store: "Steve Madden IL",
            domain: "stevemadden.co.il",
            title: "מגפוני עקב מעור LINK-IN בשחור",
            price: 454.9,
            currency: "ILS",
            category: "מגפונים",
            url: "https://stevemadden.co.il/products/link-in-%D7%A9%D7%97%D7%95%D7%A8",
            image:
              "https://cdn.shopify.com/s/files/1/0080/6230/4356/files/STEVEMADDEN_SHOES_LINK-IN_BLACK-LEATHER_01.jpg?v=1795011620",
          },
        ],
      },
      {
        id: "florentin-dinner",
        badge: "לוק 02 · ארוחת ערב בפלורנטין או ביפו",
        title: "ג׳ינס מדויק, טופ מחמיא ותיק ערב חד",
        note: "לדייט ראשון או מסעדה שכונתית שלא דורשת שמלה: חולצת כיווצים מחמיאה של Twentyfourseven, ג׳ינס בגזרה ישרה של American Eagle ותיק שחור-זהב שמקפיץ את כל האאוטפיט.",
        ctaPrompt:
          "אני מעדיפה לוק לדייט עם ג׳ינס ישר וחולצה מחמיאה כמו לוק פלורנטין. תרכיבי לי אאוטפיט דומה בתקציב שלי?",
        items: [
          {
            store: "Twentyfourseven",
            domain: "twentyfourseven.co.il",
            title: "חולצת כיווצים בצד לוקאל",
            price: 89.9,
            currency: "ILS",
            category: "חולצה",
            url: "https://twentyfourseven.co.il/products/727601034",
            image:
              "https://cdn.shopify.com/s/files/1/0949/1936/0828/files/727601034-1.jpg?v=1798112096",
          },
          {
            store: "American Eagle Israel",
            domain: "americaneagle.terminalx.com",
            title: "ג׳ינס נשים בגזרה ישרה - AMERICAN EAGLE",
            price: 269.9,
            currency: "ILS",
            category: "ג׳ינס",
            url: "https://www.terminalx.com/k440695896?color=9171",
            image:
              "https://media.terminalx.com/pub/media/catalog/product/cache/f112238e8de94b6d480bd02e7a9501b8/k/4/k440695896-11798111390.jpg?image_type_mobile=webp_jpeg_like_70",
          },
          {
            store: "Steve Madden IL",
            domain: "stevemadden.co.il",
            title: "תיק יד לנשים BCORDOVA בשחור זהב",
            price: 419.9,
            currency: "ILS",
            category: "תיק",
            url: "https://stevemadden.co.il/products/bcordova-%D7%A9%D7%97%D7%95%D7%A8-%D7%96%D7%94%D7%91",
            image:
              "https://cdn.shopify.com/s/files/1/0080/6230/4356/files/STEVEMADDEN_HANDBAGS_BCORDOVA_SMD-14357_BLACK.jpg?v=1778068638",
          },
        ],
      },
      {
        id: "sunset-wine-bar",
        badge: "לוק 03 · בר יין בשקיעה",
        title: "מידי שחורה קלאסית עם נגיעה קלילה",
        note: "שמלת מידי Oasis של Story שנראית נהדר מהכוס הראשונה ועד ההליכה ברגל הביתה, עם סנדלי עור שחורים ותיק צד קטן שמשאיר ידיים חופשיות.",
        ctaPrompt:
          "מחפשת לוק לבר יין בשקיעה בסגנון שמלת המידי השחורה של Story והסנדלים השטוחים. אשמח להצעות נוספות!",
        items: [
          {
            store: "Story",
            domain: "storyonline.co.il",
            title: "שמלת מידי לנשים Oasis",
            price: 264.95,
            currency: "ILS",
            category: "שמלה",
            url: "https://storyonline.co.il/products/82p39blk01",
            image:
              "https://cdn.shopify.com/s/files/1/0503/0779/3054/files/82P39BLK01_3.jpg?v=1757853111",
          },
          {
            store: "Adika",
            domain: "adikastyle.com",
            title: "תיק צד Sweet Heart",
            price: 69.9,
            currency: "ILS",
            category: "תיק צד",
            url: "https://adikastyle.com/products/7397702-114",
            image:
              "https://cdn.shopify.com/s/files/1/0983/4810/6038/files/7397702_114_a_fefff1da-4b65-482c-ab61-149f4844685e.jpg?v=1787755079",
          },
          {
            store: "Steve Madden IL",
            domain: "stevemadden.co.il",
            title: "סנדלים מעור לנשים MONA בשחור",
            price: 399.9,
            currency: "ILS",
            category: "סנדלים",
            url: "https://stevemadden.co.il/products/mona-%D7%A9%D7%97%D7%95%D7%A8",
            image:
              "https://cdn.shopify.com/s/files/1/0080/6230/4356/files/SM_2023_APRIL_LEGS-DOWN_40_MONA_0538-CROPPED.jpg?v=1683032113",
          },
        ],
      },
    ],
    faqs: [
      {
        q: "מה ללבוש לדייט ראשון בלי להרגיש אובר-דרסד?",
        a: "השילוב המנצח לדייט ראשון בישראל הוא פריט אחד קז׳ואל (כמו ג׳ינס ישר טוב או בלייזר אוברסייז) יחד עם פריט אחד חגיגי יותר (טופ כיווצים, שמלת סאטן או תיק ערב עם אבזם זהב). ככה נראים מושקעים אבל נינוחים.",
      },
      {
        q: "נעלי עקב או שטוח לדייט בתל אביב?",
        a: "תחשבו על הלוגיסטיקה: אם מתכננים הליכה בשדרה או דילוג בין בר יין לגלידה, סנדל עור איכותי או מגפון עם עקב יציב ייתנו לוק מדויק בלי כאב רגליים.",
      },
      {
        q: "איך הסטייליסטית של Ensemble יכולה לעזור לי לבחור לוק לדייט?",
        a: "ספרו לה איפה הדייט (בר יין, מסעדה, קפה בשקיעה), מה הסגנון שלכן ומה התקציב — ותקבלו לוק שלם מחנויות אמיתיות בארץ, עם התאמת מידות והשוואת מחירים בשקלים.",
      },
    ],
  },
];

export const OCCASION_PATHS = OCCASION_PAGES.map((p) => p.path);

const BY_SLUG = new Map(OCCASION_PAGES.map((p) => [p.slug, p]));

export function getOccasionPage(slug) {
  const clean = String(slug || "")
    .trim()
    .toLowerCase()
    .replace(/^\/+|\/+$/g, "");
  return BY_SLUG.get(clean) || null;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeJsonLd(obj) {
  return JSON.stringify(obj).replace(/</g, "\\u003c");
}

function formatIls(amount) {
  const num = Number(amount || 0);
  if (!Number.isFinite(num)) return "₪0";
  const rounded = Math.round(num);
  return `₪${rounded.toLocaleString("en-US")}`;
}

function lookTotal(look) {
  return look.items.reduce((sum, item) => sum + Number(item.price || 0), 0);
}

function stylistHref(slug, prompt) {
  const params = new URLSearchParams({
    lang: "he",
    occasion: slug,
    prompt,
  });
  return `/?${params.toString()}`;
}

function proxiedImage(remoteUrl) {
  return `/api/image?u=${encodeURIComponent(remoteUrl)}`;
}

export function renderOccasionPage(page, origin = "https://styledbyensemble.com") {
  const canonicalOrigin = "https://styledbyensemble.com";
  const canonicalUrl = `${canonicalOrigin}${page.path}`;
  const heroImageRemote = page.looks?.[0]?.items?.[0]?.image || "";
  const ogImageUrl = heroImageRemote
    ? `${canonicalOrigin}${proxiedImage(heroImageRemote)}`
    : "";

  const otherPages = OCCASION_PAGES.filter((p) => p.slug !== page.slug);
  const allStores = Array.from(
    new Set(page.looks.flatMap((look) => look.items.map((item) => item.store))),
  );
  const totals = page.looks.map((look) => lookTotal(look));
  const minTotal = Math.min(...totals);
  const maxTotal = Math.max(...totals);

  const collectionLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: page.h1,
    description: page.metaDescription,
    url: canonicalUrl,
    inLanguage: "he-IL",
    isPartOf: {
      "@type": "WebSite",
      name: "Ensemble",
      url: `${canonicalOrigin}/`,
    },
  };

  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      {
        "@type": "ListItem",
        position: 1,
        name: "Ensemble",
        item: `${canonicalOrigin}/?lang=he`,
      },
      {
        "@type": "ListItem",
        position: 2,
        name: page.h1,
        item: canonicalUrl,
      },
    ],
  };

  const faqLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: page.faqs.map((faq) => ({
      "@type": "Question",
      name: faq.q,
      acceptedAnswer: {
        "@type": "Answer",
        text: faq.a,
      },
    })),
  };

  const looksHtml = page.looks
    .map((look) => {
      const total = lookTotal(look);
      const storesInLook = Array.from(new Set(look.items.map((i) => i.store)));
      const itemsHtml = look.items
        .map(
          (item) => `
          <article class="item-card">
            <a class="item-card__media" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(item.title)} — ${escapeHtml(item.store)}">
              <img src="${escapeHtml(proxiedImage(item.image))}" alt="${escapeHtml(item.title)} — ${escapeHtml(item.store)}" loading="lazy" decoding="async" />
              <span class="item-card__cat">${escapeHtml(item.category)}</span>
            </a>
            <div class="item-card__body">
              <div class="item-card__meta">
                <span class="item-card__store">${escapeHtml(item.store)}</span>
                <span class="price" dir="ltr">${escapeHtml(formatIls(item.price))}</span>
              </div>
              <h3 class="item-card__title" dir="auto">${escapeHtml(item.title)}</h3>
              <a class="item-card__link" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">לפריט בחנות <span aria-hidden="true">↗</span></a>
            </div>
          </article>`,
        )
        .join("");

      return `
      <section class="look-section" id="${escapeHtml(look.id)}">
        <div class="look-section__head">
          <div>
            <p class="eyebrow">${escapeHtml(look.badge)}</p>
            <h2>${escapeHtml(look.title)}</h2>
            <p class="look-section__note">${escapeHtml(look.note)}</p>
          </div>
          <div class="look-section__total">
            <span class="look-section__total-label">סה״כ ללוק (${look.items.length} פריטים · ${escapeHtml(storesInLook.join(", "))})</span>
            <strong class="price price--lg" dir="ltr">${escapeHtml(formatIls(total))}</strong>
          </div>
        </div>
        <div class="item-grid item-grid--${look.items.length}">
          ${itemsHtml}
        </div>
        <div class="look-section__foot">
          <a class="btn btn--oxblood" href="${escapeHtml(stylistHref(page.slug, look.ctaPrompt))}">התאימי את הלוק הזה למידות ולתקציב שלך ←</a>
        </div>
      </section>`;
    })
    .join("");

  const faqHtml = page.faqs
    .map(
      (faq) => `
      <details class="faq-item">
        <summary>${escapeHtml(faq.q)}</summary>
        <p>${escapeHtml(faq.a)}</p>
      </details>`,
    )
    .join("");

  const crossLinksHtml = otherPages
    .map(
      (other) => `
      <a class="guide-card" href="${escapeHtml(other.path)}">
        <span class="eyebrow">${escapeHtml(other.eyebrow)}</span>
        <strong>${escapeHtml(other.h1)}</strong>
        <p>${escapeHtml(other.subtitle)}</p>
        <span class="guide-card__more">למדריך המלא ←</span>
      </a>`,
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(page.title)}</title>
<meta name="description" content="${escapeHtml(page.metaDescription)}" />
<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />
<link rel="alternate" hreflang="he-IL" href="${escapeHtml(canonicalUrl)}" />
<link rel="alternate" hreflang="x-default" href="${escapeHtml(canonicalUrl)}" />
<meta property="og:type" content="website" />
<meta property="og:locale" content="he_IL" />
<meta property="og:site_name" content="Ensemble" />
<meta property="og:title" content="${escapeHtml(page.title)}" />
<meta property="og:description" content="${escapeHtml(page.metaDescription)}" />
<meta property="og:url" content="${escapeHtml(canonicalUrl)}" />
${ogImageUrl ? `<meta property="og:image" content="${escapeHtml(ogImageUrl)}" />` : ""}
<meta name="twitter:card" content="${ogImageUrl ? "summary_large_image" : "summary"}" />
<meta name="twitter:title" content="${escapeHtml(page.title)}" />
<meta name="twitter:description" content="${escapeHtml(page.metaDescription)}" />
${ogImageUrl ? `<meta name="twitter:image" content="${escapeHtml(ogImageUrl)}" />` : ""}
<script type="application/ld+json">${safeJsonLd(collectionLd)}</script>
<script type="application/ld+json">${safeJsonLd(breadcrumbLd)}</script>
<script type="application/ld+json">${safeJsonLd(faqLd)}</script>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600;700&family=Noto+Serif+Hebrew:wght@300;400;500;600&family=Assistant:wght@300;400;500;600;700&display=swap" rel="stylesheet" />
<style>
:root {
  --paper: #f4efe5;
  --paper-deep: #ebe3d4;
  --paper-light: #faf7f0;
  --ink: #1a1613;
  --ink-soft: #3d3630;
  --muted: #6f665c;
  --line: rgba(26, 22, 19, 0.14);
  --line-strong: rgba(26, 22, 19, 0.28);
  --oxblood: #782f3a;
  --oxblood-deep: #5c2029;
  --serif-wordmark: "Cormorant Garamond", Georgia, serif;
  --serif: "Noto Serif Hebrew", "Cormorant Garamond", Georgia, serif;
  --sans: "Assistant", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --shadow-card: 0 1px 2px rgba(26, 22, 19, 0.04), 0 12px 28px -18px rgba(26, 22, 19, 0.28);
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  background: var(--paper);
  color: var(--ink);
  font-family: var(--sans);
  font-size: 16px;
  line-height: 1.65;
  -webkit-font-smoothing: antialiased;
}
a { color: inherit; }
.price {
  direction: ltr;
  unicode-bidi: isolate;
  display: inline-block;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}
.price--lg {
  font-size: 22px;
  color: var(--ink);
}
.eyebrow {
  margin: 0 0 8px;
  font-size: 12px;
  letter-spacing: 0.08em;
  color: var(--oxblood);
  font-weight: 700;
}
.masthead {
  position: sticky;
  top: 0;
  z-index: 20;
  background: rgba(244, 239, 229, 0.94);
  backdrop-filter: blur(8px);
  border-bottom: 1px solid var(--line);
}
.masthead__inner {
  max-width: 1120px;
  margin: 0 auto;
  padding: 12px 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}
.brand {
  display: inline-flex;
  align-items: center;
  gap: 11px;
  text-decoration: none;
}
.brand__mark {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  border: 1px solid var(--ink);
  display: grid;
  place-items: center;
  font-family: var(--serif-wordmark);
  font-size: 19px;
  font-weight: 600;
  padding-bottom: 1px;
}
.brand__wordmark {
  font-family: var(--serif-wordmark);
  font-size: 22px;
  font-weight: 600;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  line-height: 1;
}
.topnav {
  display: flex;
  align-items: center;
  gap: 18px;
  flex-wrap: wrap;
  font-size: 14px;
}
.topnav a {
  text-decoration: none;
  color: var(--ink-soft);
  padding: 4px 0;
  border-bottom: 1px solid transparent;
}
.topnav a[aria-current="page"] {
  color: var(--oxblood);
  border-bottom-color: var(--oxblood);
  font-weight: 600;
}
.topnav a:hover { color: var(--ink); }
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 11px 22px;
  border-radius: 999px;
  font-family: var(--sans);
  font-size: 15px;
  font-weight: 600;
  text-decoration: none;
  border: 1px solid transparent;
  transition: background 0.15s ease, transform 0.15s ease;
}
.btn--oxblood {
  background: var(--oxblood);
  color: var(--paper-light);
}
.btn--oxblood:hover { background: var(--oxblood-deep); }
.btn--line {
  background: transparent;
  border-color: var(--line-strong);
  color: var(--ink);
  padding: 7px 16px;
  font-size: 14px;
}
.btn--line:hover { background: var(--paper-deep); }
.container {
  max-width: 1120px;
  margin: 0 auto;
  padding: 28px 20px 64px;
}
.breadcrumbs {
  font-size: 13px;
  color: var(--muted);
  margin-bottom: 20px;
  display: flex;
  gap: 8px;
  align-items: center;
}
.breadcrumbs a { text-decoration: none; }
.breadcrumbs a:hover { text-decoration: underline; }
.hero {
  background: var(--paper-light);
  border: 1px solid var(--line);
  border-radius: 20px;
  padding: 36px 32px;
  box-shadow: var(--shadow-card);
  margin-bottom: 36px;
}
.hero h1 {
  font-family: var(--serif);
  font-size: clamp(32px, 5vw, 48px);
  font-weight: 500;
  line-height: 1.18;
  margin: 0 0 14px;
}
.hero__sub {
  max-width: 680px;
  color: var(--ink-soft);
  font-size: 17px;
  margin: 0 0 22px;
}
.hero__actions {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
}
.hero__pill {
  font-size: 13px;
  color: var(--muted);
  background: var(--paper);
  border: 1px solid var(--line);
  border-radius: 999px;
  padding: 7px 14px;
}
.look-section {
  background: var(--paper-light);
  border: 1px solid var(--line);
  border-radius: 20px;
  padding: 28px;
  margin-bottom: 28px;
  box-shadow: var(--shadow-card);
}
.look-section__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
  flex-wrap: wrap;
  margin-bottom: 22px;
  padding-bottom: 18px;
  border-bottom: 1px solid var(--line);
}
.look-section__head h2 {
  font-family: var(--serif);
  font-size: clamp(22px, 3vw, 28px);
  font-weight: 500;
  margin: 0 0 8px;
  line-height: 1.25;
}
.look-section__note {
  margin: 0;
  max-width: 620px;
  color: var(--ink-soft);
  font-size: 15px;
}
.look-section__total {
  background: var(--paper);
  border: 1px solid var(--line);
  border-radius: 14px;
  padding: 12px 16px;
  text-align: end;
  min-width: 190px;
}
.look-section__total-label {
  display: block;
  font-size: 12px;
  color: var(--muted);
  margin-bottom: 4px;
}
.item-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 18px;
}
.item-grid--4 {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}
.item-card {
  background: #fff;
  border: 1px solid var(--line);
  border-radius: 14px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.item-card__media {
  position: relative;
  display: block;
  aspect-ratio: 3 / 4;
  background: var(--paper-deep);
  overflow: hidden;
}
.item-card__media img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  transition: transform 0.25s ease;
}
.item-card__media:hover img { transform: scale(1.03); }
.item-card__cat {
  position: absolute;
  top: 10px;
  inset-inline-start: 10px;
  background: rgba(250, 247, 240, 0.92);
  color: var(--ink);
  font-size: 11px;
  font-weight: 600;
  padding: 3px 9px;
  border-radius: 999px;
  border: 1px solid var(--line);
}
.item-card__body {
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: 1;
}
.item-card__meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
}
.item-card__store {
  color: var(--oxblood);
  font-weight: 600;
}
.item-card__title {
  margin: 0;
  font-size: 15px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--ink);
  flex: 1;
}
.item-card__link {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-soft);
  text-decoration: none;
  border-top: 1px solid var(--line);
  padding-top: 10px;
  margin-top: 4px;
}
.item-card__link:hover { color: var(--oxblood); }
.look-section__foot {
  margin-top: 22px;
  display: flex;
  justify-content: flex-start;
}
.faq-section {
  margin-top: 44px;
  background: var(--paper-light);
  border: 1px solid var(--line);
  border-radius: 20px;
  padding: 28px;
}
.faq-section h2, .guides-section h2 {
  font-family: var(--serif);
  font-size: 26px;
  font-weight: 500;
  margin: 0 0 18px;
}
.faq-item {
  border-top: 1px solid var(--line);
  padding: 14px 0;
}
.faq-item:first-of-type { border-top: 0; padding-top: 4px; }
.faq-item summary {
  cursor: pointer;
  font-weight: 600;
  font-size: 16px;
  list-style: none;
}
.faq-item p {
  margin: 10px 0 0;
  color: var(--ink-soft);
  font-size: 15px;
}
.guides-section {
  margin-top: 44px;
}
.guides-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18px;
}
.guide-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  background: var(--paper-light);
  border: 1px solid var(--line);
  border-radius: 16px;
  padding: 22px;
  text-decoration: none;
  transition: border-color 0.15s ease;
}
.guide-card:hover { border-color: var(--oxblood); }
.guide-card strong {
  font-family: var(--serif);
  font-size: 22px;
  font-weight: 500;
}
.guide-card p {
  margin: 0;
  font-size: 14px;
  color: var(--ink-soft);
}
.guide-card__more {
  margin-top: 6px;
  font-size: 14px;
  font-weight: 600;
  color: var(--oxblood);
}
.site-footer {
  border-top: 1px solid var(--line);
  padding: 24px 20px 40px;
  font-size: 14px;
  color: var(--muted);
}
.site-footer__inner {
  max-width: 1120px;
  margin: 0 auto;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 14px;
}
.site-footer__links {
  display: flex;
  gap: 16px;
  flex-wrap: wrap;
}
.site-footer a { text-decoration: none; }
.site-footer a:hover { color: var(--ink); text-decoration: underline; }
@media (max-width: 900px) {
  .item-grid, .item-grid--4 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 600px) {
  .hero { padding: 24px 20px; }
  .look-section { padding: 20px 16px; }
  .item-grid, .item-grid--4, .guides-grid { grid-template-columns: 1fr; }
  .topnav { display: none; }
}
</style>
</head>
<body>
<header class="masthead">
  <div class="masthead__inner">
    <a class="brand" href="/?lang=he" aria-label="Ensemble — דף הבית">
      <span class="brand__mark" aria-hidden="true">E</span>
      <span class="brand__wordmark">Ensemble</span>
    </a>
    <nav class="topnav" aria-label="מדריכי סטיילינג">
      ${OCCASION_PAGES.map(
        (p) =>
          `<a href="${escapeHtml(p.path)}"${p.slug === page.slug ? ' aria-current="page"' : ""}>${escapeHtml(p.navLabel)}</a>`,
      ).join("")}
    </nav>
    <a class="btn btn--line" href="${escapeHtml(stylistHref(page.slug, page.heroCtaPrompt))}">לסטייליסטית AI ←</a>
  </div>
</header>

<main class="container">
  <nav class="breadcrumbs" aria-label="פירורי לחם">
    <a href="/?lang=he">Ensemble</a>
    <span aria-hidden="true">/</span>
    <span>${escapeHtml(page.h1)}</span>
  </nav>

  <section class="hero">
    <p class="eyebrow">${escapeHtml(page.eyebrow)}</p>
    <h1>${escapeHtml(page.h1)}</h1>
    <p class="hero__sub">${escapeHtml(page.subtitle)}</p>
    <div class="hero__actions">
      <a class="btn btn--oxblood" href="${escapeHtml(stylistHref(page.slug, page.heroCtaPrompt))}">${escapeHtml(page.heroCtaLabel)} ←</a>
      <span class="hero__pill">${allStores.length} חנויות ישראליות · טווח לוקים <span class="price" dir="ltr">${escapeHtml(formatIls(minTotal))}–${escapeHtml(formatIls(maxTotal))}</span></span>
    </div>
  </section>

  ${looksHtml}

  <section class="faq-section" aria-labelledby="faq-heading">
    <p class="eyebrow">טיפים מהסטייליסטית</p>
    <h2 id="faq-heading">שאלות נפוצות</h2>
    ${faqHtml}
  </section>

  <section class="guides-section" aria-labelledby="guides-heading">
    <p class="eyebrow">המשך קריאה</p>
    <h2 id="guides-heading">עוד מדריכי סטיילינג מ-Ensemble</h2>
    <div class="guides-grid">
      ${crossLinksHtml}
    </div>
  </section>
</main>

<footer class="site-footer">
  <div class="site-footer__inner">
    <span>Ensemble — סטייליסטית AI מחנויות ישראליות ובינלאומיות בזמן אמת</span>
    <div class="site-footer__links">
      <a href="/?lang=he">לסטייליסטית</a>
      ${OCCASION_PAGES.map((p) => `<a href="${escapeHtml(p.path)}">${escapeHtml(p.navLabel)}</a>`).join("")}
    </div>
  </div>
</footer>
</body>
</html>
`;
}
