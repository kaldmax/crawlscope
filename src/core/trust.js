'use strict';
/**
 * Trust, sourcing & compliance signals found in the HTML (no AI needed):
 * copyright & licences, references & studies, privacy / consent, disclosures and disclaimers.
 */

const SCHOLARLY =
  /(^|\.)(doi\.org|pubmed\.ncbi\.nlm\.nih\.gov|ncbi\.nlm\.nih\.gov|nih\.gov|scholar\.google\.[a-z.]+|arxiv\.org|jstor\.org|springer\.com|link\.springer\.com|wiley\.com|onlinelibrary\.wiley\.com|sciencedirect\.com|nature\.com|science\.org|thelancet\.com|nejm\.org|bmj\.com|jamanetwork\.com|researchgate\.net|ssrn\.com|cochranelibrary\.com|plos\.org|frontiersin\.org|mdpi\.com|tandfonline\.com|sagepub\.com|academic\.oup\.com|cambridge\.org|apa\.org|who\.int|cdc\.gov|oecd\.org|unesco\.org|unicef\.org|worldbank\.org|semanticscholar\.org|biorxiv\.org|medrxiv\.org|eric\.ed\.gov)$/i;
const AUTHORITY =
  /(\.gov|\.edu|\.ac\.[a-z]{2}|\.gov\.[a-z]{2}|\.int)$|(^|\.)(wikipedia\.org|reuters\.com|apnews\.com|bbc\.co\.uk|bbc\.com|statista\.com|pewresearch\.org|britannica\.com|un\.org|europa\.eu)$/i;
const STUDY_RE =
  /\b(stud(y|ies) (show|found|suggest|reveal|prove|indicate)s?|research (shows|suggests|found|has shown|indicates)|according to (a |the |recent )?(study|survey|research|report|experts?|scientists)|(a |one |recent |new )(study|survey|report|meta-analysis|trial) (by|from|published|found|showed)|scientists (say|found|believe)|experts (say|agree|recommend)|clinically (proven|tested)|scientifically (proven|backed)|evidence (shows|suggests)|statistics show|data shows?|\d+\s?% of (people|users|adults|children|parents|kids|customers|americans|respondents))\b|(دراس(ة|ات)|أبحاث|بحث علمي|وفق(ا|اً)? ل(دراسة|تقرير|إحصائية|الخبراء)|تشير (الدراسات|الأبحاث|الإحصائيات)|أظهرت (دراسة|الدراسات|الأبحاث)|يقول الخبراء|ثبت علمي(ا|اً)|إحصائي(ة|ات))/gi;
const AFFILIATE_URL =
  /([?&](tag|aff(iliate)?(_?id)?|ref(id)?|partner(id)?|irclickid|clickid|subid)=)|(amzn\.to|amazon\.[a-z.]+\/.*[?&]tag=|awin1\.com|shareasale\.com|anrdoezrs\.net|jdoqocy\.com|tkqlhce\.com|dpbolvw\.net|kqzyfj\.com|go\.skimresources\.com|click\.linksynergy\.com|impact\.com|prf\.hn|pntra\.com|avantlink\.com|rstyle\.me|shop-links\.co|geni\.us)/i;
const DISCLOSURE_RE =
  /\b(affiliate (link|commission|disclosure)|we (may )?(earn|receive) (a )?(small )?commission|sponsored( by| content| post)?|paid partnership|advertising disclosure|as an amazon associate)\b|(روابط تسويق|عمولة|محتوى (مدعوم|إعلاني)|برعاية)/i;
const YMYL_RE =
  /(?<![\p{L}\p{N}])(diagnos(is|e)|symptoms?|treatments?|medications?|dosage|diseases?|cancer|diabetes|pregnancy|vaccines?|therapy|mental health|investments?|investing|stocks|crypto(currency)?|loans?|mortgages?|insurance|weight loss|lose weight|supplements?|calories|cholesterol|blood pressure|nutrition(al)?|vitamins?|taxes|retirement|lawsuits?|legal advice|attorney|lawyers?|أعراض|تشخيص|جرعة|الجرعة|دواء|أدوية|علاج|العلاج|الحمل|استثمار|الاستثمار|قروض|قرض|تأمين|ضرائب|الضريبة|محامي|استشارة قانونية|الرهن العقاري|عملات رقمية)(?![\p{L}\p{N}])/giu;
const DISCLAIMER_RE =
  /\b(disclaimer|not (intended as |a substitute for )?(medical|financial|legal|professional) advice|consult (your|a) (doctor|physician|healthcare|financial|legal)|for (informational|educational) purposes only)\b|(إخلاء (ال)?مسؤولية|لا يغني عن استشارة|لأغراض تعليمية|استشر طبيبك)/i;
const KIDS_RE =
  /\b(kids?|children|child|toddlers?|preschool|bedtime stor(y|ies)|parents?|nursery)\b|(أطفال|طفل|الأطفال|قصص قبل النوم|الصغار|حضانة)/gi;
const CONSENT_RE =
  /(cookiebot|consentmanager|onetrust|cookielaw\.org|cookieyes|osano|termly|iubenda|quantcast\.mgr|quantcast\.com\/choice|didomi|usercentrics|complianz|cookie-script|cookiehub|klaro|trustarc|truste|borlabs|cmp\.|gdpr-consent|tarteaucitron|cookieconsent|cookie-notice|cookie-law-info|google-funding-choices|fundingchoicesmessages)/i;
const TRACKERS = [
  ['Google Analytics', /google-analytics\.com|googletagmanager\.com\/gtag|gtag\(['"]config['"]\s*,\s*['"](G|UA)-/i],
  ['Google Tag Manager', /googletagmanager\.com\/gtm\.js|GTM-[A-Z0-9]{4,}/],
  ['Meta Pixel', /connect\.facebook\.net\/[^"']*fbevents|fbq\(['"]init/i],
  ['TikTok Pixel', /analytics\.tiktok\.com/i],
  ['Hotjar', /static\.hotjar\.com|hotjar\.com\/c\/hotjar/i],
  ['Microsoft Clarity', /clarity\.ms\/tag/i],
  ['LinkedIn Insight', /snap\.licdn\.com/i],
  ['X / Twitter Pixel', /static\.ads-twitter\.com/i],
  ['Snap Pixel', /sc-static\.net\/scevent/i],
  ['Yandex Metrica', /mc\.yandex\.ru/i],
  ['Mixpanel', /cdn\.mxpnl\.com|mixpanel\.init/i],
  ['Segment', /cdn\.segment\.com/i],
];
const ADS_RE =
  /(adsbygoogle|pagead2\.googlesyndication\.com|googletagservices\.com|securepubads\.g\.doubleclick\.net|amazon-adsystem\.com|taboola\.com|outbrain\.com|ezoic|mediavine|adthrive|propellerads|media\.net)/i;
const CC_RE = /creativecommons\.org\/(licenses|publicdomain)\/([a-z-]+)\/?([\d.]+)?/i;

function hostOf(u) {
  try {
    return new URL(u).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

/**
 * @param {*} $ cheerio root
 * @param {object} p { html, bodyText, contentText, links, entities, types, pageUrl, mainEl, findValues }
 */
function extractTrust($, p) {
  const t = {};
  const { html, bodyText, contentText, links, entities, pageUrl } = p;
  const host = hostOf(pageUrl);

  // ---- copyright ----
  const footer = $('footer, [role="contentinfo"], .footer, #footer').text() || '';
  const crText = footer + ' ' + bodyText.slice(-3000);
  const cm = crText.match(/(©|&copy;|\(c\)|copyright|جميع الحقوق|حقوق (النشر|الطبع)|all rights reserved)[^.\n]{0,120}/i);
  t.copyrightNotice = cm ? cm[0].replace(/\s+/g, ' ').trim().slice(0, 140) : '';
  const years = (t.copyrightNotice.match(/\b(19|20)\d{2}\b/g) || []).map(Number);
  t.copyrightYear = years.length ? Math.max(...years) : null;
  const schemaCr = p.findValues(entities, 'copyrightHolder');
  const schemaCrYear = p.findValues(entities, 'copyrightYear');
  t.copyrightSchema = schemaCr.length > 0 || schemaCrYear.length > 0;

  // ---- licences ----
  const lic = [];
  $('link[rel~="license" i][href], a[rel~="license" i][href]').each((i, el) => lic.push($(el).attr('href')));
  links.forEach(l => {
    if (CC_RE.test(l.url)) lic.push(l.url);
  });
  const schemaLic = p
    .findValues(entities, 'license')
    .flat()
    .map(v => (typeof v === 'string' ? v : (v && (v.url || v['@id'] || v.name)) || ''))
    .filter(Boolean);
  lic.push(...schemaLic);
  const ccm = lic.map(u => String(u).match(CC_RE)).find(Boolean);
  t.license = ccm ? `CC ${ccm[2].toUpperCase()}${ccm[3] ? ' ' + ccm[3] : ''}` : lic.length ? String(lic[0]).slice(0, 120) : '';
  t.licenseDeclared = lic.length > 0;
  // image licence metadata (Google Images "Licensable" badge)
  const imgObjs = entities.filter(e => [].concat(e['@type'] || []).includes('ImageObject'));
  t.imageLicenseMeta = imgObjs.filter(e => e.license || e.acquireLicensePage || e.creditText || e.copyrightNotice).length;
  t.imageCredits = $('figcaption, .credit, .photo-credit, [class*="credit"], [class*="attribution"]').filter((i, el) =>
    /(photo|image|credit|courtesy|via|©|unsplash|shutterstock|getty|istock|pexels|freepik|adobe stock|صورة|المصدر)/i.test($(el).text()),
  ).length;
  t.stockImages = (
    html.match(
      /(shutterstock|gettyimages|istockphoto|depositphotos|dreamstime|123rf|alamy|adobestock|freepik)\.[a-z]+\/[^"'\s]*\.(jpe?g|png|webp)/gi,
    ) || []
  ).length;

  // ---- references / studies ----
  const ext = links.filter(l => {
    const h = hostOf(l.url);
    return h && h !== host && !h.endsWith('.' + host);
  });
  const inContent = ext.filter(l => l.inContent);
  const refs = [];
  const seen = new Set();
  for (const l of inContent) {
    if (seen.has(l.url) || /^(mailto|tel):/i.test(l.url)) continue;
    const h = hostOf(l.url);
    if (/(facebook|twitter|x|instagram|linkedin|youtube|tiktok|pinterest|whatsapp|t\.me|snapchat)\.com$|^(x|t)\.co$|wa\.me$/i.test(h))
      continue;
    seen.add(l.url);
    refs.push({
      url: l.url,
      anchor: l.anchor,
      host: h,
      scholarly: SCHOLARLY.test(h),
      authority: SCHOLARLY.test(h) || AUTHORITY.test(h),
      nofollow: l.nofollow,
    });
  }
  t.references = refs.slice(0, 40);
  t.referenceCount = refs.length;
  t.scholarlyReferences = refs.filter(r => r.scholarly).length;
  t.authorityReferences = refs.filter(r => r.authority).length;
  const mainEl = p.mainEl;
  t.footnotes = mainEl.find(
    'sup a[href^="#"], a[href^="#fn"], a[href^="#cite"], .footnote, .footnotes li, ol.references li, .references li, .reflist li',
  ).length;
  t.citeTags = mainEl.find('cite, blockquote[cite], q[cite]').length;
  t.quotesWithoutSource = mainEl.find('blockquote').filter((i, el) => !$(el).attr('cite') && !$(el).find('cite, footer, a').length).length;
  const sm = contentText.match(STUDY_RE) || [];
  t.studyMentions = sm.length;
  t.studyMentionSamples = [...new Set(sm.map(s => s.trim()))].slice(0, 6);
  t.unsourcedClaims = t.studyMentions > 0 && !t.referenceCount && !t.footnotes;
  t.doiCount = (html.match(/\b10\.\d{4,9}\/[-._;()/:a-z0-9]+/gi) || []).length;

  // ---- legal / compliance ----
  const linkTxt = l => (l.url + ' ' + l.anchor).toLowerCase();
  t.privacyLink = links.some(l => /privacy|الخصوصية|privacidad|datenschutz|confidentialit/i.test(linkTxt(l)));
  t.termsLink = links.some(l => /terms|conditions|tos\b|الشروط|الأحكام|condiciones|agb|conditions-generales/i.test(linkTxt(l)));
  t.cookiePolicyLink = links.some(l => /cookie|ملفات تعريف الارتباط/i.test(linkTxt(l)));
  t.accessibilityLink = links.some(l => /accessibility|إمكانية الوصول/i.test(linkTxt(l)));
  t.editorialPolicyLink = links.some(l => /editorial|fact-?check|corrections|methodology|السياسة التحريرية/i.test(linkTxt(l)));
  t.consentManager = CONSENT_RE.test(html);
  t.trackers = TRACKERS.filter(([, re]) => re.test(html)).map(([n]) => n);
  t.ads = ADS_RE.test(html);
  t.affiliateLinks = links.filter(l => AFFILIATE_URL.test(l.url) || /\bsponsored\b/.test(l.rel || '')).length;
  t.affiliateNotSponsored = links.filter(l => AFFILIATE_URL.test(l.url) && !/\b(sponsored|nofollow)\b/.test(l.rel || '')).length;
  t.disclosure = DISCLOSURE_RE.test(bodyText);
  const ym = (contentText.match(YMYL_RE) || []).map(x => x.toLowerCase().replace(/s$/, ''));
  // several different health / money / legal terms, used repeatedly — not a story that mentions an illness once
  t.ymyl = new Set(ym).size >= 3 && ym.length >= 6;
  t.ymylTerms = [...new Set(ym)].slice(0, 6);
  t.disclaimer = DISCLAIMER_RE.test(bodyText);
  t.kidsAudience = (bodyText.match(KIDS_RE) || []).length >= 5 || (p.types.has('Book') && /child|kid|أطفال/i.test(bodyText.slice(0, 4000)));
  t.emailOnPage = /(?<![\w.+-])[\w.+-]+@[\w-]+\.[\w.]{2,}/.test(bodyText) || $('a[href^="mailto:"]').length > 0;
  t.phoneOnPage = $('a[href^="tel:"]').length > 0;
  return t;
}

/** Simple 0–100 trust & compliance score from the signals above (plus author/date from the analyzer). */
function trustScore(r) {
  const checks = [
    ['Copyright notice', !!r.copyrightNotice, 6],
    ['Copyright year is current', !r.copyrightYear || r.copyrightYear >= new Date().getFullYear() - 1, 4],
    ['Content licence declared', !!r.licenseDeclared, 4],
    ['Privacy policy link', !!r.privacyLink, 10],
    ['Terms link', !!r.termsLink, 5],
    ['Consent manager when tracking', !(r.trackers || []).length || !!r.consentManager, 12],
    ['Named author', !!r.author || (r.contentWordCount || 0) < 300, 8],
    ['Published / updated date', !!(r.datePublished || r.dateModified) || (r.contentWordCount || 0) < 300, 5],
    ['Sources cited for claims', !r.unsourcedClaims, 14],
    ['Quotes attributed', !(r.quotesWithoutSource > 0), 4],
    ['Affiliate disclosure', !(r.affiliateLinks > 0) || !!r.disclosure, 10],
    ['YMYL disclaimer', !r.ymyl || !!r.disclaimer, 10],
    ['About / contact reachable', !!(r.hasAboutLink || r.hasContactLink), 8],
  ];
  const total = checks.reduce((a, c) => a + c[2], 0);
  const got = checks.reduce((a, c) => a + (c[1] ? c[2] : 0), 0);
  return { score: Math.round((got / total) * 100), failed: checks.filter(c => !c[1]).map(c => c[0]) };
}

module.exports = { extractTrust, trustScore, SCHOLARLY, AUTHORITY };
