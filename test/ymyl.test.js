'use strict';
/** Content understanding and YMYL rating. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { understandContent, ymylReport } = require('../src/core/ymyl');
const { analyzeHtml } = require('../src/core/analyzer');

const page = (url, title, text, types = []) => ({
  url,
  title,
  h1: [title],
  contentText: text,
  words: text.split(/\s+/).length,
  types: new Set(types),
});

const HEALTH_EN =
  'Type 2 diabetes is a chronic disease. Common symptoms include thirst. Treatment includes metformin; the usual dose is 500 mg. Insulin may be needed. Side effects of the medication include nausea. You should see a doctor if your blood pressure is high. Diagnosis uses an HbA1c test. '.repeat(
    4,
  );
const HEALTH_AR =
  'السكري مرض مزمن. من أعراض السكري العطش الشديد. يشمل العلاج دواء الميتفورمين بجرعة 500 ملغ. قد يحتاج المريض إلى الأنسولين. من الآثار الجانبية للدواء الغثيان. يجب مراجعة الطبيب عند ارتفاع ضغط الدم. '.repeat(
    4,
  );
const STORY_AR =
  'كان يا ما كان في قديم الزمان أرنب صغير. مرض الأرنب يوما وذهب إلى الطبيب. قال الطبيب إن العلاج هو الراحة. وفي النهاية شفي الأرنب. العبرة من القصة أن نهتم بصحتنا. '.repeat(
    3,
  );
const FINANCE =
  'Investing in stocks and an ETF portfolio for retirement. A mortgage interest rate of 6% affects your debt. Taxes on dividends and your tax return. Credit score matters for a loan. '.repeat(
    4,
  );

test('medical articles are high-impact health YMYL, in English and Arabic', () => {
  const en = understandContent(page('https://x.com/diabetes-treatment', 'Type 2 diabetes treatment', HEALTH_EN, ['Article']));
  assert.equal(en.ymylCategory, 'health');
  assert.equal(en.ymylLevel, 'high');
  assert.equal(en.pageType, 'article');
  const ar = understandContent(page('https://x.com/a', 'علاج مرض السكري: الأدوية والجرعات', HEALTH_AR));
  assert.equal(ar.ymylCategory, 'health');
  assert.equal(ar.ymylLevel, 'high');
  // Arabic words with attached prefixes count once
  assert.ok(!ar.ymylTerms.some(t => /^[وبلف]/.test(t) && ar.ymylTerms.includes(t.slice(1))));
});

test('a children’s story that mentions a doctor is not YMYL', () => {
  const r = understandContent(page('https://x.com/stories/rabbit', 'قصة الأرنب المريض | قصص أطفال', STORY_AR));
  assert.equal(r.pageType, 'story');
  assert.equal(r.contentPurpose, 'fiction');
  assert.equal(r.ymylLevel, 'none');
});

test('finance guides are YMYL; privacy policies and recipes are not', () => {
  assert.equal(understandContent(page('https://x.com/invest', 'How to start investing for retirement', FINANCE)).ymylCategory, 'finance');
  const loan = understandContent(page('https://x.com/loan-terms', 'Terms of your personal loan explained', FINANCE, ['Article']));
  assert.equal(loan.pageType, 'article');
  assert.notEqual(loan.ymylLevel, 'none');
  const privacy = understandContent(
    page('https://x.com/privacy-policy', 'Privacy Policy', 'We comply with the law, legislation and court rulings. '.repeat(10)),
  );
  assert.equal(privacy.pageType, 'policy');
  assert.equal(privacy.ymylLevel, 'none');
  const recipe = understandContent(
    page('https://x.com/cake', 'Chocolate cake', 'Mix flour, sugar and cocoa. Bake. '.repeat(10), ['Recipe']),
  );
  assert.equal(recipe.ymylLevel, 'none');
});

test('a real card form makes a checkout page; a "checkout" menu link does not', () => {
  const form = understandContent({
    ...page('https://x.com/pay', 'Pay', 'Pay now'),
    html: '<form><input autocomplete="cc-number"></form>',
  });
  assert.equal(form.pageType, 'checkout');
  assert.equal(form.ymylLevel, 'high');
  const menu = understandContent({ ...page('https://x.com/cake', 'Cake', 'Cake. '.repeat(20)), html: '<a href="/checkout">Checkout</a>' });
  assert.notEqual(menu.pageType, 'checkout');
});

test('the rating names this article and recommends fixes in its language', () => {
  const html = `<html lang="ar"><head><title>علاج مرض السكري</title></head><body><main><h1>علاج مرض السكري</h1>
    <p>${HEALTH_AR}</p><p>هذا الدواء علاج نهائي للسكري وبدون آثار جانبية.</p></main></body></html>`;
  const { data } = analyzeHtml(html, 'https://example.com/diabetes', {});
  data.url = 'https://example.com/diabetes';
  assert.equal(data.ymylLevel, 'high');
  assert.ok(data.ymylScore < 50, `score ${data.ymylScore}`);
  assert.ok(data.ymylFailed.includes('safe_claims'), 'risky claim found');
  const rep = ymylReport(data);
  const byId = Object.fromEntries(rep.recommendations.map(x => [x.id, x]));
  assert.match(byId.author.fix, /علاج مرض السكري/);
  assert.match(byId.disclaimer.fix, /لا يغني عن استشارة الطبيب/);
  assert.match(byId.safe_claims.issue, /علاج نهائي/);
  assert.equal(rep.recommendations[0].priority, 'high');
});

test('a well-sourced, reviewed, dated medical article rates High or better', () => {
  const html = `<html lang="en"><head><title>Type 2 diabetes treatment</title>
    <meta name="author" content="Dr. Jane Smith, MD"><meta property="article:modified_time" content="${new Date().toISOString()}">
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"MedicalWebPage","author":{"@type":"Person","name":"Jane Smith","jobTitle":"Endocrinologist"},"reviewedBy":{"@type":"Person","name":"Dr Lee"}}</script>
    </head><body><a href="/about">About</a><a href="/editorial-policy">Editorial policy</a><main><h1>Type 2 diabetes treatment</h1>
    <p>Medically reviewed by Dr Lee, MD.</p><p>${HEALTH_EN} ${HEALTH_EN}</p>
    <p>See <a href="https://www.who.int/news-room/fact-sheets/detail/diabetes">WHO</a> and <a href="https://pubmed.ncbi.nlm.nih.gov/123">this trial</a>.</p>
    <p>This article is not a substitute for professional medical advice. Consult your doctor.</p></main></body></html>`;
  const { data } = analyzeHtml(html, 'https://example.com/diabetes', {});
  data.url = 'https://example.com/diabetes';
  assert.equal(data.ymylLevel, 'high');
  assert.ok(data.ymylScore >= 70, `score ${data.ymylScore}, failed ${data.ymylFailed}`);
});
