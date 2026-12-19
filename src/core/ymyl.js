'use strict';
/**
 * Content understanding and YMYL ("Your Money or Your Life") rating, with no AI:
 *  - what kind of page it is (article, product, story, policy…) and what it is about (key phrases)
 *  - which YMYL category it belongs to (health, finance, legal, safety, news & civics, shopping) and how
 *    much harm bad advice could cause (none / low / medium / high)
 *  - a 0–100 rating against the standards Google's quality raters apply to YMYL pages (E-E-A-T, sources,
 *    freshness, disclaimers, safe claims), and recommendations that name what is on this article.
 * English and Arabic vocabulary.
 */

/* ---------- text normalisation (Arabic letter forms and diacritics) ---------- */
function norm(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, '') // tashkeel, tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي');
}
const AR = /[؀-ۿ]/;
const AR_PREFIX = '(?:وال|بال|فال|كال|لل|ال|و|ب|ل|ف)?';
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** One regex for a word list: whole words (Unicode-aware), Arabic words may carry ال/و/ب/ل prefixes. */
function wordsRe(list) {
  const en = list.filter(w => !AR.test(w)).map(w => escRe(norm(w)).replace(/ /g, '[\\s-]+'));
  const ar = list.filter(w => AR.test(w)).map(w => AR_PREFIX + escRe(norm(w)).replace(/ /g, '\\s+'));
  const alt = [...en, ...ar].sort((a, b) => b.length - a.length).join('|');
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${alt})(?![\\p{L}\\p{N}])`, 'giu');
}

/* ---------- YMYL vocabulary: strong terms count 3, supporting terms 1 ---------- */
const CATEGORIES = {
  health: {
    label: 'Health & medical',
    strong: [
      'diagnosis',
      'diagnose',
      'diagnosed',
      'symptom',
      'symptoms',
      'treatment',
      'treatments',
      'medication',
      'medications',
      'medicine',
      'dosage',
      'dose',
      'doses',
      'side effects',
      'prescription',
      'disease',
      'diseases',
      'cancer',
      'tumor',
      'diabetes',
      'hypertension',
      'blood pressure',
      'cholesterol',
      'pregnancy',
      'pregnant',
      'vaccine',
      'vaccines',
      'vaccination',
      'surgery',
      'chemotherapy',
      'antibiotic',
      'antibiotics',
      'infection',
      'mental health',
      'depression',
      'anxiety disorder',
      'suicide',
      'overdose',
      'insulin',
      'heart attack',
      'stroke',
      'asthma',
      'allergic reaction',
      'clinical',
      'contraception',
      'fertility',
      'miscarriage',
      'breastfeeding',
      'chronic',
      'syndrome',
      'disorder',
      'pediatrician',
      'physician',
      'medical advice',
      'أعراض',
      'الأعراض',
      'تشخيص',
      'علاج',
      'دواء',
      'أدوية',
      'جرعة',
      'جرعات',
      'آثار جانبية',
      'الآثار الجانبية',
      'وصفة طبية',
      'مرض',
      'أمراض',
      'سرطان',
      'السكري',
      'مرض السكري',
      'ضغط الدم',
      'ارتفاع ضغط الدم',
      'كوليسترول',
      'الكوليسترول',
      'الحامل',
      'أثناء الحمل',
      'الحمل والولادة',
      'لقاح',
      'لقاحات',
      'تطعيم',
      'جراحة',
      'عملية جراحية',
      'مضاد حيوي',
      'مضادات حيوية',
      'عدوى',
      'التهاب',
      'الصحة النفسية',
      'اكتئاب',
      'انتحار',
      'أنسولين',
      'نوبة قلبية',
      'جلطة',
      'ربو',
      'الربو',
      'حساسية',
      'الرضاعة الطبيعية',
      'الخصوبة',
      'إجهاض',
      'مزمن',
      'متلازمة',
      'اضطراب',
      'طبيب الأطفال',
    ],
    weak: [
      'health',
      'healthy',
      'nutrition',
      'diet',
      'supplement',
      'supplements',
      'vitamin',
      'vitamins',
      'calories',
      'weight loss',
      'lose weight',
      'pain',
      'fever',
      'cough',
      'injury',
      'first aid',
      'doctor',
      'hospital',
      'clinic',
      'therapy',
      'therapist',
      'patients',
      'patient',
      'immune',
      'صحة',
      'الصحة',
      'صحي',
      'تغذية',
      'حمية',
      'رجيم',
      'مكملات',
      'فيتامين',
      'فيتامينات',
      'سعرات حرارية',
      'إنقاص الوزن',
      'خسارة الوزن',
      'ألم',
      'حمى',
      'سعال',
      'إصابة',
      'إسعافات أولية',
      'طبيب',
      'مستشفى',
      'عيادة',
      'المريض',
      'مريض',
      'المناعة',
    ],
  },
  finance: {
    label: 'Money & finance',
    strong: [
      'invest',
      'investing',
      'investment',
      'investments',
      'stocks',
      'dividend',
      'dividends',
      'portfolio',
      'cryptocurrency',
      'crypto',
      'bitcoin',
      'trading',
      'forex',
      'loan',
      'loans',
      'mortgage',
      'mortgages',
      'credit card',
      'credit cards',
      'credit score',
      'interest rate',
      'interest rates',
      'debt',
      'bankruptcy',
      'insurance',
      'tax',
      'taxes',
      'tax return',
      'retirement',
      'pension',
      '401(k)',
      'roth ira',
      'savings account',
      'financial advice',
      'financial planning',
      'refinance',
      'annuity',
      'brokerage',
      'etf',
      'mutual fund',
      'استثمار',
      'الاستثمار',
      'الأسهم',
      'أسهم',
      'توزيعات الأرباح',
      'محفظة استثمارية',
      'العملات الرقمية',
      'العملات المشفرة',
      'بيتكوين',
      'تداول',
      'الفوركس',
      'قرض',
      'قروض',
      'رهن عقاري',
      'تمويل عقاري',
      'بطاقة ائتمان',
      'بطاقات الائتمان',
      'سعر الفائدة',
      'نسبة الفائدة',
      'ديون',
      'إفلاس',
      'تأمين',
      'ضريبة',
      'ضرائب',
      'الضريبة',
      'تقاعد',
      'التقاعد',
      'معاش',
      'حساب توفير',
      'التخطيط المالي',
      'صناديق الاستثمار',
    ],
    weak: [
      'money',
      'budget',
      'budgeting',
      'savings',
      'income',
      'salary',
      'bank',
      'banking',
      'inflation',
      'wealth',
      'profit',
      'financial',
      'finance',
      'مال',
      'المال',
      'ميزانية',
      'ادخار',
      'دخل',
      'راتب',
      'بنك',
      'البنك',
      'التضخم',
      'الثروة',
      'أرباح',
      'مالي',
      'المالية',
      'الزكاة',
    ],
  },
  legal: {
    label: 'Legal',
    strong: [
      'lawyer',
      'lawyers',
      'attorney',
      'legal advice',
      'lawsuit',
      'lawsuits',
      'court ruling',
      'court case',
      'divorce',
      'custody',
      'inheritance',
      'immigration',
      'visa',
      'citizenship',
      'tenant rights',
      'employment law',
      'criminal',
      'arrest',
      'bail',
      'liability',
      'personal injury',
      'compensation claim',
      'last will',
      'power of attorney',
      'statute',
      'legislation',
      'محامي',
      'محامٍ',
      'استشارة قانونية',
      'دعوى',
      'دعوى قضائية',
      'محكمة',
      'المحكمة',
      'طلاق',
      'حضانة',
      'ميراث',
      'الإرث',
      'هجرة',
      'تأشيرة',
      'الجنسية',
      'الإقامة',
      'قانون العمل',
      'جنائي',
      'اعتقال',
      'كفالة',
      'تعويض',
      'وكالة قانونية',
    ],
    weak: ['law', 'laws', 'legal', 'contract', 'rights', 'regulation', 'قانون', 'القانون', 'قانوني', 'عقد', 'حقوق', 'نظام'],
  },
  safety: {
    label: 'Safety',
    strong: [
      'poison',
      'poisoning',
      'toxic',
      'recall',
      'child safety',
      'car seat',
      'fire safety',
      'firearm',
      'firearms',
      'drowning',
      'choking',
      'electrocution',
      'carbon monoxide',
      'evacuation',
      'self-defense',
      'hazardous',
      'safety warning',
      'تسمم',
      'سام',
      'سامة',
      'سحب المنتج',
      'سلامة الأطفال',
      'مقعد السيارة',
      'السلامة من الحرائق',
      'أسلحة نارية',
      'الغرق',
      'الاختناق',
      'صعق كهربائي',
      'أول أكسيد الكربون',
      'إخلاء',
      'الدفاع عن النفس',
      'مواد خطرة',
    ],
    weak: [
      'safety',
      'dangerous',
      'danger',
      'hazard',
      'emergency',
      'warning',
      'سلامة',
      'السلامة',
      'خطر',
      'خطير',
      'طوارئ',
      'الطوارئ',
      'تحذير',
    ],
  },
  news: {
    label: 'News & civics',
    strong: [
      'election',
      'elections',
      'voting',
      'parliament',
      'legislation',
      'breaking news',
      'public health',
      'referendum',
      'government policy',
      'انتخابات',
      'الانتخابات',
      'تصويت',
      'البرلمان',
      'مجلس النواب',
      'عاجل',
      'استفتاء',
      'الصحة العامة',
    ],
    weak: [
      'government',
      'president',
      'minister',
      'policy',
      'war',
      'protest',
      'official',
      'الحكومة',
      'الرئيس',
      'الوزير',
      'الحرب',
      'احتجاج',
      'رسمي',
    ],
  },
};
for (const c of Object.values(CATEGORIES)) {
  c.strongRe = wordsRe(c.strong);
  c.weakRe = wordsRe(c.weak);
  c.canon = new Set(c.strong.map(norm));
}

/* ---------- purpose and page-type signals ---------- */
const FICTION_RE = wordsRe([
  'once upon a time',
  'the end',
  'fairy tale',
  'bedtime story',
  'short story',
  'moral of the story',
  'chapter',
  'كان يا ما كان',
  'كان ياما كان',
  'في قديم الزمان',
  'قصة',
  'قصص',
  'حكاية',
  'حكايات',
  'الحكاية',
  'النهاية',
  'العبرة من القصة',
  'الأميرة',
  'الأرنب',
]);
const ADVICE_RE = wordsRe([
  'you should',
  'you can',
  'you need',
  'make sure',
  'how to',
  'steps',
  'tips',
  'avoid',
  'recommended',
  'we recommend',
  'consider',
  'يجب',
  'ينصح',
  'يُنصح',
  'عليك',
  'كيف',
  'نصائح',
  'خطوات',
  'تجنب',
  'احرص',
  'ننصح',
  'يفضل',
]);
const CRED_RE =
  /(?<![\p{L}])(m\.?d\.?|ph\.?d\.?|pharm\.?d|d\.?o\.?|r\.?n\.?|n\.?p\.?|rdn?|mph|mbbs|frcp|cfa|cfp|cpa|chfc|j\.?d\.?|esq\.?|ll\.?m|dr\.?|professor|prof\.|board[- ]certified|licensed|certified|registered dietitian|nurse|pharmacist|طبيب|الطبيب|الدكتور|الدكتورة|د\.|استشاري|استشارية|أخصائي|أخصائية|اخصائي|صيدلي|صيدلانية|محامي|محامية|محاسب قانوني|مستشار مالي|أستاذ)(?![\p{L}])/iu;
const REVIEW_RE =
  /(medically reviewed|medical(ly)? review(ed)?|clinically reviewed|expert[- ]reviewed|reviewed by|fact[- ]checked( by)?|verified by|(page )?last reviewed|next review due|راجعه|راجعته|مراجعة طبية|تمت مراجعته|تمت المراجعة|مراجعة علمية|دققه|تدقيق)/i;
const SAFETY_ADVICE_RE =
  /(see (a|your) (doctor|gp|physician)|(contact|speak to|talk to|ask) (a|your) (doctor|gp|pharmacist|physician|midwife|health visitor)|consult (a|your) (doctor|physician|pharmacist|healthcare)|call (911|999|111|112|emergency)|go to (a&e|the emergency)|urgent (gp )?(advice|appointment)|non-urgent advice|seek (immediate |urgent )?medical (help|attention|care|advice)|emergency (room|services|department)|راجع (ال)?طبيب|استشر (ال)?طبيب|استشارة (ال)?طبيب|اتصل ب(ال)?طوارئ|توجه إلى (ال)?طوارئ|راجعي (ال)?طبيب|استشيري)/i;
const RISKY_RE =
  /(miracle (cure|treatment)|cures? (cancer|diabetes|all|everything)|guaranteed (results|returns|profit|income|cure|approval)|risk[- ]free|100% (safe|natural|effective|guaranteed)|no side effects|doctors hate|get rich (quick|fast)|double your money|instant (cure|weight loss|approval)|lose \d+ ?(kg|pounds|lbs) in \d+ days|without (a )?doctor|stop taking your (medication|medicine)|علاج نهائي|يشفي تماما|يشفي تمامًا|شفاء تام|علاج سحري|بدون آثار جانبية|مضمون 100|ربح مضمون|أرباح مضمونة|أرباح مضمونه|بدون مخاطر|اربح المال بسرعة|ثراء سريع|تخلص من .{1,20} نهائيا)/giu;
const POLICY_PATH_RE = /\/(privacy|terms|tos|cookies?|disclaimer|legal|imprint|impressum|refund|returns-policy|policy|policies)(\/|-|$)/i;
const POLICY_TITLE_RE =
  /^\s*(privacy( policy| notice)?|terms (of (use|service)|and conditions|& conditions)|cookie (policy|notice)|disclaimer|legal notice|imprint|refund policy|سياسة الخصوصية|الشروط والأحكام|شروط الاستخدام|سياسة ملفات تعريف الارتباط|إخلاء المسؤولية|سياسة الاسترجاع)/i;
// a real card-payment form on the page, not just a "checkout" link in the menu
const PAYMENT_RE =
  /<input[^>]+(autocomplete=["']cc-(number|csc|exp)|name=["'][^"']*(card[-_]?number|cardnumber|cc[-_]?number|cvv|cvc)[^"']*["'])/i;
/(cc-number|card[-_ ]?number|cardnumber|cvv|cvc|checkout|payment-form|stripe\.com\/v3|js\.braintreegateway|paypal\.com\/sdk)/i;
const CART_RE = /(add to cart|add to basket|buy now|أضف إلى السلة|اشتر الآن|إضافة للسلة)/i;

const STOP = new Set(
  norm(
    `the a an and or of to in on for with is are was were be been it its it’s it's help find need this that these those as at by from your you we our they their
    can will not but if so do does how what why when which who about into more most also than then there here have has had such may
    one two all any each other some very just out up over only new use using get make like page home read more include includes including
    common usual usually may might need needed often many much well also even still back first last best way ways
    should would could uses used see take takes made
    في من على إلى الى عن مع هذا هذه ذلك التي الذي التى الذى هو هي كان كانت أن ان إن او أو ثم لا ما لم لن قد كل بعض عند كما بين حتى
    هل نحن انت أنت هم هن ذات ايضا أيضا لكن بل اذا إذا لها له لهم منها منه فيها فيه اكثر أكثر جدا عليه عليها وهو وهي يكون تكون`,
  ).split(/\s+/),
);

/** Most frequent meaningful words and two-word phrases: what the page is about, in its own words. */
function keyPhrases(text, max = 6) {
  const freq = new Map();
  const add = (k, n) => freq.set(k, (freq.get(k) || 0) + n);
  // phrases never cross a sentence or a stop word
  for (const seg of norm(text).split(/[.!?؟،,;:()\n"“”«»|–—]+/)) {
    const toks = seg.split(/\s+/).filter(Boolean);
    for (let i = 0; i < toks.length; i++) {
      const w = toks[i];
      if (w.length < 3 || STOP.has(w) || /^\d+$/.test(w)) continue;
      add(w, 1);
      const n = toks[i + 1];
      if (n && n.length > 2 && !STOP.has(n) && !/^\d+$/.test(n)) add(w + ' ' + n, 1.6);
    }
  }
  const out = [];
  for (const [k, n] of [...freq].sort((a, b) => b[1] - a[1])) {
    if (n < 2.5 || out.length >= max) break;
    if (out.some(o => o.includes(k) || k.includes(o))) continue;
    out.push(k);
  }
  return out;
}

function countIn(re, text, keep, canon) {
  re.lastIndex = 0;
  let n = 0;
  let m;
  while ((m = re.exec(text))) {
    n++;
    if (keep) {
      let t = m[0].trim().replace(/[\s-]+/g, ' ');
      if (AR.test(t)) {
        // map "لعلاج", "بالعلاج", "ومرض" to the listed word
        const opts = [
          t,
          t.replace(/^(وال|بال|فال|كال|لل)(?=..)/, 'ال'),
          t.replace(/^(وال|بال|فال|كال|لل|ال)(?=...)/, ''),
          t.replace(/^[وبلف](?=...)/, ''),
        ];
        t = (canon && opts.find(o => canon.has(o))) || opts[2];
        if (canon && canon.has(t.replace(/^ال(?=...)/, ''))) t = t.replace(/^ال(?=...)/, '');
      } else if (canon && canon.has(t.replace(/s$/, ''))) t = t.replace(/s$/, '');
      keep.add(t);
    }
  }
  return n;
}

/**
 * Understand a page: type, key phrases, YMYL category and level.
 * @param {object} p  { url, title, h1:[], contentText, bodyText, html, types:Set, words, ogType }
 */
function understandContent(p) {
  const path = (() => {
    try {
      return decodeURI(new URL(p.url).pathname);
    } catch {
      return '';
    }
  })();
  const head = norm(`${p.title || ''} ${(p.h1 || []).join(' ')} ${path.replace(/[-_/]+/g, ' ')}`);
  const text = norm(p.contentText || '');
  const words = Math.max(1, p.words || 0);
  const types = p.types || new Set();
  const has = (...t) => t.some(x => types.has(x));

  // what kind of page
  const fictionHits = countIn(FICTION_RE, `${head} ${text.slice(0, 6000)}`);
  const payment = PAYMENT_RE.test(p.html || '');
  let type = 'page';
  if (path === '/' || path === '') type = 'homepage';
  else if ((POLICY_PATH_RE.test(path) || POLICY_TITLE_RE.test(p.title || '')) && !has('Article', 'BlogPosting', 'NewsArticle'))
    type = 'policy';
  else if (
    /\/(about|about-us|contact|contact-us|team)(\/|$)/i.test(path) ||
    /^\s*(about us|contact us|من نحن|اتصل بنا|تواصل معنا)/i.test(p.title || '')
  )
    type = 'about';
  else if (payment) type = 'checkout';
  else if (has('Product') || /product/i.test(p.ogType || '') || CART_RE.test(p.bodyText || '')) type = 'product';
  else if (has('Recipe')) type = 'recipe';
  else if (has('NewsArticle', 'ReportageNewsArticle')) type = 'news';
  else if (has('MedicalWebPage', 'MedicalCondition', 'Drug')) type = 'article';
  else if (has('ShortStory', 'Book', 'Chapter') || fictionHits >= 3) type = 'story';
  else if (has('FAQPage') && words < 600) type = 'faq';
  else if (/calculator|حاسبة|calculate|احسب/i.test(head)) type = 'tool';
  else if ((p.linkWordShare || 0) >= 0.55 && !has('Article', 'BlogPosting', 'MedicalWebPage')) type = 'listing';
  else if (has('Article', 'BlogPosting', 'TechArticle', 'ScholarlyArticle') || words >= 400) type = 'article';
  else if ((p.linkCount || 0) > 40 && words < 400) type = 'listing';

  // which YMYL topics, how strongly
  const scored = [];
  for (const [id, c] of Object.entries(CATEGORIES)) {
    const terms = new Set();
    const strong = countIn(c.strongRe, text, terms, c.canon);
    const weak = countIn(c.weakRe, text);
    const headHits = countIn(c.strongRe, head) * 2 + countIn(c.weakRe, head);
    const weighted = strong * 3 + weak;
    const density = (weighted / words) * 1000;
    scored.push({
      id,
      label: c.label,
      strong,
      weak,
      distinct: terms.size,
      headHits,
      density: Math.round(density * 10) / 10,
      terms: [...terms],
    });
  }
  scored.sort((a, b) => b.distinct * 2 + b.density + b.headHits * 3 - (a.distinct * 2 + a.density + a.headHits * 3));
  const top = scored[0];

  // purpose
  const adviceHits = countIn(ADVICE_RE, text);
  let purpose = 'informational';
  if (type === 'story' || fictionHits >= 3) purpose = 'fiction';
  else if (type === 'checkout' || type === 'product') purpose = 'transactional';
  else if (type === 'news') purpose = 'news';
  else if ((adviceHits / words) * 1000 >= 4) purpose = 'advice';

  // harm level
  const LEVELS = ['none', 'low', 'medium', 'high'];
  let lvl = 0;
  if (top && top.strong > 0) {
    const inHead = top.headHits > 0;
    if ((top.density >= 15 && top.distinct >= 4) || (inHead && top.density >= 8 && top.distinct >= 3)) lvl = 3;
    else if ((top.density >= 7 && top.distinct >= 3) || (inHead && top.distinct >= 2)) lvl = 2;
    else if (top.distinct >= 2 && top.strong >= 3) lvl = 1;
    if ((top.id === 'safety' || top.id === 'news') && !inHead) lvl = Math.min(lvl, 2);
    if (purpose === 'advice' && lvl >= 1 && lvl < 3 && top.distinct >= 4) lvl++;
  }
  if (purpose === 'fiction') lvl = Math.max(0, lvl - 2);
  if (type === 'policy' || type === 'about') lvl = 0;
  // hubs and listings point to YMYL articles; the articles themselves carry the advice
  if ((type === 'listing' || type === 'homepage') && lvl > 1) lvl = 1;
  let category = lvl > 0 ? top.id : '';
  if (type === 'checkout') {
    lvl = 3;
    category = category || 'shopping';
  } else if (type === 'product' && lvl < 1) {
    lvl = 1;
    category = 'shopping';
  }

  return {
    pageType: type,
    contentPurpose: purpose,
    contentTopics: keyPhrases(`${p.title || ''} ${(p.h1 || []).join(' ')} ${p.contentText || ''}`),
    ymylLevel: LEVELS[lvl],
    ymylCategory: category,
    ymylCategories: scored
      .filter(s => s.strong > 0)
      .slice(0, 3)
      .map(s => ({ id: s.id, density: s.density, distinct: s.distinct })),
    ymylTerms: lvl > 0 && top ? top.terms.slice(0, 8) : [],
  };
}

const OFFICIAL_HOST =
  /(\.gov|\.gov\.[a-z]{2}|\.edu|\.edu\.[a-z]{2}|\.ac\.[a-z]{2}|\.int|\.mil)$|(^|\.)(nhs\.uk|nhs\.scot|nhsinform\.scot|europa\.eu|un\.org|who\.int|nih\.gov|cdc\.gov)$/i;
const MONTHS =
  'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec';
const TEXT_DATE_RE = new RegExp(
  `(last (?:reviewed|updated|modified)|updated(?: on)?|reviewed(?: on)?|published(?: on)?|next review due)[:\\s]+(\\d{1,2}(?:st|nd|rd|th)? (?:${MONTHS})\\.?,? \\d{4}|(?:${MONTHS})\\.? \\d{1,2}(?:st|nd|rd|th)?,? \\d{4}|\\d{4}-\\d{2}-\\d{2})`,
  'gi',
);
/** Latest "last reviewed / updated" date written in the page text (ignores "next review due"). */
function textDate(text) {
  let best = null;
  let m;
  TEXT_DATE_RE.lastIndex = 0;
  while ((m = TEXT_DATE_RE.exec(text || ''))) {
    if (/next review/i.test(m[1])) continue;
    const t = Date.parse(m[2].replace(/(\d)(st|nd|rd|th)/, '$1'));
    if (!isNaN(t) && t <= Date.now() + 864e5 && (!best || t > best)) best = t;
  }
  return best ? new Date(best).toISOString().slice(0, 10) : '';
}

/** Page facts the YMYL rating needs, read from the HTML. */
function ymylSignals($, { contentText, bodyText, entities, findValues, author, pageUrl }) {
  const authorBlock = [
    author || '',
    $('[rel="author"], [itemprop="author"], .author, .byline, [class*="author"], [class*="byline"], [class*="bio"]').slice(0, 6).text(),
  ]
    .join(' ')
    .slice(0, 1500);
  const persons = findValues(entities, 'author').flat();
  const personCred = persons.some(
    p => p && typeof p === 'object' && (p.jobTitle || p.honorificSuffix || p.hasCredential || p.description || p.sameAs),
  );
  const authorLink = $('a[rel="author"], a[href*="/author/"], a[href*="/authors/"], a[href*="/team/"], a[href*="/doctors/"]').length > 0;
  const risky = [];
  RISKY_RE.lastIndex = 0;
  let m;
  while ((m = RISKY_RE.exec(contentText)) && risky.length < 5) {
    const s = Math.max(0, m.index - 60);
    risky.push(contentText.slice(s, m.index + m[0].length + 60).trim());
  }
  const host = (() => {
    try {
      return new URL(pageUrl).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  })();
  return {
    officialPublisher: OFFICIAL_HOST.test(host) ? host : '',
    textDate: textDate(bodyText),
    authorCredentials: CRED_RE.test(authorBlock) || personCred,
    authorProfileLink: authorLink,
    expertReviewed:
      REVIEW_RE.test(bodyText) || findValues(entities, 'reviewedBy').length > 0 || findValues(entities, 'lastReviewed').length > 0,
    safetyAdvice: SAFETY_ADVICE_RE.test(contentText),
    riskyClaims: risky,
  };
}

/* ---------- rating ---------- */
const REVIEWER = {
  health: 'a licensed physician, pharmacist or (for nutrition) a registered dietitian',
  finance: 'a certified financial planner (CFP), CFA charterholder or chartered accountant',
  legal: "a lawyer licensed in the reader's jurisdiction",
  safety: 'a certified safety professional or the relevant public authority',
  news: 'an editor, with a corrections policy',
  shopping: 'your customer-service or compliance lead',
};
const SOURCES = {
  health: 'WHO, NIH / PubMed, CDC, NHS, Mayo Clinic or your national ministry of health',
  finance: 'the central bank, the securities / financial regulator (SEC, FCA…), or the official tax authority',
  legal: 'the official text of the law, government portals or court decisions',
  safety: 'national safety agencies, product-recall databases or emergency services',
  news: 'primary sources: official statements, documents and named witnesses',
  shopping: 'manufacturer specifications and official warranty / returns terms',
};
const DISCLAIMER = {
  en: {
    health:
      'This article is for general information only and is not a substitute for professional medical advice. Always consult a doctor about your own situation.',
    finance:
      'This article is for general information only and is not financial advice. Consider your own circumstances and speak to a licensed adviser before you decide.',
    legal: 'This article is general information, not legal advice. Laws differ by country; consult a qualified lawyer about your case.',
    safety: 'Follow official safety guidance and call emergency services if anyone is in danger.',
    news: 'Last updated on [date]. We correct errors promptly — see our corrections policy.',
    shopping: 'Prices and availability may change. See our returns and warranty terms.',
  },
  ar: {
    health: 'هذا المقال لأغراض التوعية العامة فقط ولا يغني عن استشارة الطبيب المختص. استشر طبيبك بخصوص حالتك.',
    finance: 'هذا المقال لأغراض المعلومات العامة فقط ولا يُعد نصيحة مالية. راجع ظروفك الخاصة واستشر مستشارًا ماليًا مرخّصًا قبل اتخاذ أي قرار.',
    legal: 'هذا المقال معلومات عامة وليس استشارة قانونية. تختلف القوانين من بلد لآخر، فاستشر محاميًا مختصًا بخصوص قضيتك.',
    safety: 'اتبع إرشادات السلامة الرسمية واتصل بالطوارئ إذا كان أي شخص في خطر.',
    news: 'آخر تحديث: [التاريخ]. نصحح الأخطاء فور اكتشافها — راجع سياسة التصحيح لدينا.',
    shopping: 'قد تتغير الأسعار والتوفر. راجع شروط الإرجاع والضمان.',
  },
};
const LABEL = s => (s >= 85 ? 'Highest' : s >= 70 ? 'High' : s >= 50 ? 'Medium' : s >= 30 ? 'Low' : 'Lowest');
const monthsSince = d => {
  const t = Date.parse(d || '');
  return isNaN(t) ? null : Math.floor((Date.now() - t) / (30.44 * 864e5));
};
const isArabic = r => /^ar/i.test(r.lang || '') || AR.test(`${r.title || ''} ${(r.h1 || [])[0] || ''}`);
const q = s => `“${String(s || '').slice(0, 90)}${String(s || '').length > 90 ? '…' : ''}”`;

/**
 * Checks a YMYL page against the standards for its category. Every check carries a detail about this page
 * and a fix written for this page.
 */
function ymylChecks(r) {
  const cat = r.ymylCategory || 'health';
  const strict = ['health', 'finance', 'legal'].includes(cat);
  const high = r.ymylLevel === 'high';
  const title = r.h1 && r.h1[0] ? r.h1[0] : r.title || 'this page';
  const topic = (r.ymylTerms || [])[0] || (r.contentTopics || [])[0] || '';
  const official = r.officialPublisher;
  const dates = [r.dateModified, r.datePublished, r.textDate]
    .filter(Boolean)
    .map(d => Date.parse(d))
    .filter(t => !isNaN(t));
  const newest = dates.length ? new Date(Math.max(...dates)).toISOString() : '';
  const age = monthsSince(newest);
  const maxAge = strict ? 24 : 36;
  const refs = r.referenceCount || 0;
  const goodRefs = (r.scholarlyReferences || 0) + (r.authorityReferences || 0);
  const words = r.contentWordCount || 0;
  const minWords = high ? 600 : 400;
  const lang = isArabic(r) ? 'ar' : 'en';
  const disc = DISCLAIMER[lang][cat] || DISCLAIMER[lang].health;
  const C = [];
  const add = (id, label, pass, weight, detail, fix, group) => C.push({ id, label, pass, weight, detail, fix, group });

  add(
    'author',
    'Named author or accountable publisher',
    !!(r.author || official),
    14,
    r.author
      ? `Written by ${r.author}.`
      : official
        ? `Published by ${official}, an official public body.`
        : `No author is named on ${q(title)}.`,
    `Add a visible byline to ${q(title)} naming the person who wrote it${strict ? `, ideally ${REVIEWER[cat]}` : ''}, and link it to an author page.`,
    'Expertise',
  );
  add(
    'credentials',
    'Author expertise shown',
    !!(r.authorCredentials || r.authorProfileLink || official),
    12,
    r.authorCredentials
      ? 'The author’s qualifications are shown.'
      : official
        ? `${official} is an official body: its expertise is institutional.`
        : r.authorProfileLink
          ? 'The author links to a profile page.'
          : 'No qualifications, bio or author-profile link found on the page.',
    `Show why the author is qualified to write about ${topic || 'this topic'}: degree or licence, years of experience, and a short bio with a link to a profile page (add Person schema with jobTitle and sameAs).`,
    'Expertise',
  );
  add(
    'reviewed',
    'Reviewed by an expert',
    !!r.expertReviewed,
    strict ? 12 : 4,
    r.expertReviewed ? 'The page says it was reviewed or fact-checked.' : 'No “reviewed by” or fact-check line.',
    `Have ${REVIEWER[cat] || 'a qualified expert'} review ${q(title)} and show “Reviewed by [name, credentials] on [date]” near the top (schema: reviewedBy and lastReviewed).`,
    'Expertise',
  );
  add(
    'dated',
    'Published / updated date',
    !!newest,
    8,
    newest ? `Last dated ${newest.slice(0, 10)}.` : 'No date on the page.',
    'Show the published date and a “Last updated” date on the page, and add datePublished / dateModified to the Article schema.',
    'Freshness',
  );
  add(
    'fresh',
    `Updated in the last ${maxAge} months`,
    age == null ? null : age <= maxAge,
    8,
    age == null ? 'Unknown — no date.' : `Last dated ${age} month${age === 1 ? '' : 's'} ago.`,
    `Re-check ${q(title)} against current guidance${cat === 'finance' ? ' (rates, limits and tax rules change yearly)' : cat === 'health' ? ' (treatment guidelines and dosages change)' : cat === 'legal' ? ' (laws and fees change)' : ''}, update what changed and the “Last updated” date.`,
    'Freshness',
  );
  add(
    'sources',
    strict ? 'Cites authoritative sources' : 'Cites sources',
    official ? true : strict ? refs >= 2 && goodRefs >= 1 : refs >= 1,
    14,
    official
      ? `Published by ${official}, itself a primary authoritative source (${refs} outside source link${refs === 1 ? '' : 's'}).`
      : `${refs} source link${refs === 1 ? '' : 's'} in the article, ${goodRefs} from official, academic or authoritative sites.`,
    `Back the key statements about ${topic || 'the topic'} with links to ${SOURCES[cat] || 'primary sources'}, placed next to the sentence they support.`,
    'Sources',
  );
  add(
    'claims_sourced',
    'Study claims have sources',
    !r.unsourcedClaims,
    8,
    r.unsourcedClaims
      ? `Mentions research without a link: ${(r.studyMentionSamples || []).slice(0, 2).map(q).join('; ')}`
      : 'No unsourced “studies show” claims found.',
    'Name each study (authors, journal, year) and link to it, or remove the claim.',
    'Sources',
  );
  add(
    'safe_claims',
    'No exaggerated or unsafe claims',
    !(r.riskyClaims || []).length,
    10,
    (r.riskyClaims || []).length
      ? `Risky wording: ${(r.riskyClaims || []).slice(0, 3).map(q).join('; ')}`
      : 'No “miracle cure”, “guaranteed returns” style claims.',
    'Rewrite absolute promises (cures, guaranteed results, no risk) as accurate, qualified statements, and mention risks and limits.',
    'Accuracy & safety',
  );
  if (cat === 'health' && high)
    add(
      'safety_advice',
      'Tells readers when to see a doctor',
      !!r.safetyAdvice,
      6,
      r.safetyAdvice ? 'Includes when to seek medical help.' : 'Does not say when to see a doctor or call emergency services.',
      `Add a short “When to see a doctor” section to ${q(title)} listing the warning signs that need medical help or emergency care.`,
      'Accuracy & safety',
    );
  add(
    'disclaimer',
    'Disclaimer',
    !!r.disclaimer,
    strict ? 8 : 3,
    r.disclaimer ? 'Has a disclaimer.' : 'No disclaimer.',
    `Add a short disclaimer near the end, for example: “${disc}”`,
    'Trust & transparency',
  );
  add(
    'about',
    'Who is behind the site',
    !!(r.hasAboutLink || r.hasContactLink),
    4,
    r.hasAboutLink || r.hasContactLink ? 'Links to About / Contact.' : 'No About or Contact link.',
    'Link to an About page that names the organisation and the people responsible, and to a Contact page.',
    'Trust & transparency',
  );
  add(
    'editorial',
    'Editorial / fact-check policy',
    !!r.editorialPolicyLink,
    strict ? 4 : 2,
    r.editorialPolicyLink ? 'Links to an editorial or corrections policy.' : 'No editorial, fact-checking or corrections policy linked.',
    'Publish an editorial policy (how content is written, reviewed, sourced and corrected) and link it from YMYL articles.',
    'Trust & transparency',
  );
  if ((r.affiliateLinks || 0) > 0)
    add(
      'disclosure',
      'Affiliate / sponsorship disclosed',
      !!r.disclosure,
      6,
      r.disclosure ? 'Disclosure present.' : `${r.affiliateLinks} affiliate link(s) without a disclosure.`,
      'Add a clear disclosure before the first affiliate link that you may earn a commission.',
      'Trust & transparency',
    );
  const schemaOk = (r.schemaTypes || []).some(t => /Article|MedicalWebPage|NewsArticle|BlogPosting|FAQPage|HowTo|Product/.test(t));
  add(
    'schema',
    'Article schema with author',
    schemaOk && !!r.authorSchema,
    4,
    schemaOk
      ? r.authorSchema
        ? 'Structured data names the author.'
        : 'Structured data has no author.'
      : 'No Article / MedicalWebPage schema.',
    `Add ${cat === 'health' ? 'MedicalWebPage' : 'Article'} JSON-LD with author (Person with jobTitle), datePublished, dateModified${strict ? ', reviewedBy and lastReviewed' : ''}.`,
    'Trust & transparency',
  );
  add(
    'depth',
    `In-depth (≥ ${minWords} words)`,
    words >= minWords,
    5,
    `${words} words of main content.`,
    `Expand ${q(title)}: explain causes, options, risks and limits, and answer the follow-up questions readers have about ${topic || 'the topic'}.`,
    'Content',
  );
  add(
    'https',
    'Secure page (HTTPS)',
    /^https:/i.test(r.url || ''),
    4,
    /^https:/i.test(r.url || '') ? 'Served over HTTPS.' : 'Served over HTTP.',
    'Serve the site over HTTPS only.',
    'Trust & transparency',
  );
  return C;
}

function ymylRate(r) {
  if (!r.ymylLevel || r.ymylLevel === 'none') return null;
  const checks = ymylChecks(r);
  const applicable = checks.filter(c => c.pass !== null);
  const total = applicable.reduce((a, c) => a + c.weight, 0);
  const got = applicable.reduce((a, c) => a + (c.pass ? c.weight : 0), 0);
  const score = Math.round((got / total) * 100);
  return { score, label: LABEL(score), failed: checks.filter(c => c.pass === false).map(c => c.id) };
}

/** The full report for one page: checks plus recommendations, most important first. */
function ymylReport(r) {
  if (!r.ymylLevel || r.ymylLevel === 'none') return null;
  const checks = ymylChecks(r);
  const rate = ymylRate(r);
  const high = r.ymylLevel === 'high';
  const recs = checks
    .filter(c => c.pass === false)
    .map(c => ({
      id: c.id,
      priority: c.weight >= 12 || (high && c.weight >= 8) ? 'high' : c.weight >= 6 ? 'medium' : 'low',
      group: c.group,
      issue: c.detail,
      fix: c.fix,
    }))
    .sort((a, b) => ['high', 'medium', 'low'].indexOf(a.priority) - ['high', 'medium', 'low'].indexOf(b.priority));
  return {
    level: r.ymylLevel,
    category: r.ymylCategory,
    categoryLabel: (CATEGORIES[r.ymylCategory] || { label: 'Shopping & payments' }).label,
    purpose: r.contentPurpose,
    type: r.pageType,
    topics: r.contentTopics || [],
    terms: r.ymylTerms || [],
    score: rate.score,
    label: rate.label,
    checks: checks.map(({ weight, ...c }) => c),
    recommendations: recs,
  };
}

const CATEGORY_LABELS = {
  ...Object.fromEntries(Object.entries(CATEGORIES).map(([k, v]) => [k, v.label])),
  shopping: 'Shopping & payments',
};

module.exports = { understandContent, ymylSignals, ymylChecks, ymylRate, ymylReport, keyPhrases, norm, CATEGORY_LABELS };
