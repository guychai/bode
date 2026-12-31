// Words of texts that have no spaces between them, which ICU's dictionaries find: Chinese, Japanese, Thai, Lao, Khmer and Burmese; the rules around them; `containing`.
'use strict';
const s = new Intl.Segmenter('en', { granularity: 'word' }), show = (t) => [...s.segment(t)].map((x) => x.segment + (x.isWordLike ? '' : '\u00ac')).join('|');
const texts = {
  zh: '人民共和国是一个历史悠久的国家,位于亚洲东部。今天天气很好我们一起去公园散步吧。計算機科學是研究資訊與計算的理論基礎。',
  ja: '吾輩は猫である。名前はまだ無い。どこで生れたかとんと見当がつかぬ。コンピューターサイエンスの歴史は、東京都渋谷区でｶﾞｷﾞｸﾞとはじまった。㍿と㌔グラム、いろいろなものをタベマシタ〜ーー々々',
  th: 'ประเทศไทยเป็นประเทศที่ตั้งอยู่ในเอเชียตะวันออกเฉียงใต้มีเมืองหลวงคือกรุงเทพมหานครฯลฯ และๆภาษาไทยเป็นภาษาราชการ เด็กๆชอบกินข้าวผัด ๑๒๓',
  lo: 'ປະເທດລາວເປັນປະເທດທີ່ບໍ່ມີທາງອອກສູ່ທະເລຕັ້ງຢູ່ໃນອາຊີຕາເວັນອອກສ່ຽງໃຕ້ ນະຄອນຫຼວງແມ່ນວຽງຈັນໆ ໑໒໓',
  km: 'ព្រះរាជាណាចក្រកម្ពុជាជាប្រទេសមួយនៅអាស៊ីអាគ្នេយ៍ដែលមានរាជធានីភ្នំពេញ។ ភាសាខ្មែរជាភាសាផ្លូវការៗ ១២៣',
  my: 'မြန်မာနိုင်ငံသည်အရှေ့တောင်အာရှရှိနိုင်ငံတစ်နိုင်ငံဖြစ်သည်။ ရန်ကုန်မြို့သည်အကြီးဆုံးမြို့ဖြစ်သည်၊ ၁၂၃',
  ko: '대한민국은 동아시아의 한반도 남부에 위치한 나라이다', en: "Can't stop 3.14, e.g. O'Neil's 1,000.5 _id_ naïve co-op",
  mixed: 'Node.jsは高速ですabcไทยประเทศไทย中文한국어ខ្មែរ123ລາວປະເທດ',
};
for (const [name, t] of Object.entries(texts)) console.log(name, show(t));

let h = 0; const add = (n) => { h = Math.imul(h ^ n, 16777619) >>> 0; }, all = (t) => { for (const x of s.segment(t)) add(x.index * 2 + Number(x.isWordLike)); };
// cut anywhere, at the beginning and at the end
for (const [name, t] of Object.entries(texts)) { h = 0; for (let i = 0; i < t.length; i++) { all(t.slice(i)); all(t.slice(0, i)); all(t.slice(i, i + 9)); } console.log(name, h); }
// each with each, and with marks and other characters between them
h = 0;
for (const a of Object.values(texts)) for (const b of Object.values(texts)) for (const m of ['', '\u0301', '\u200d', '\u200b', '\u2060', ' ', '.', '\uff9e', '\u{1f600}', '\ud800']) for (let i = 0; i < 24; i += 5) all(a.slice(i, i + 8) + m + b.slice(i, i + 8));
console.log('pairs', h);
const one = ['a', '1', ' ', '\r', '\n', '\u0301', '\u200d', '_', "'", '"', '.', ',', ':', 'א', 'ア', 'ー', 'ひ', '漢', '々', '〇', '한', 'ก', 'ๆ', 'ກ', 'ក', 'က', 'ᦀ', '\u{1f1e9}', '\u{1f600}', '\u{20000}'];
for (const a of one) { h = 0; for (const b of one) for (const c of one) all(a + b + c); console.log(a.codePointAt(0).toString(16), h); }

// the word at each place, asked in another order
for (const [name, t] of Object.entries(texts)) {
  const seg = s.segment(t); h = 0;
  for (let i = t.length - 1; i >= 0; i--) { const x = seg.containing(i); add(x.index * 4096 + x.segment.length * 2 + Number(x.isWordLike)); }
  console.log(name, h, seg.containing(-1), seg.containing(t.length), JSON.stringify(seg.containing(3)).slice(0, 30));
}
// texts without a space take time that grows with their length only
for (const name of ['zh', 'ja', 'th', 'lo', 'km', 'my']) { const t = texts[name].replace(/[^\p{L}\p{M}]/gu, ''), long = t.repeat(Math.ceil(2e5 / t.length)); let n = 0; for (const x of s.segment(long)) n += x.isWordLike; console.log(name, n > 2e4 && n < 2e5, n); }
// marks, signs of no script and odd characters between those of dictionaries
for (const t of ['a\u{16fe4}', ' \u{16fe4}', '漢\u{16fe4}\u0301漢', '1\u06001', '1٫5', 'a¸b', 'a\u0e83b', 'アｶﾞ漢', '〱ー漢', '漢〱ー々', '゠ｰ\ud800ｰ漢', '゠ｰ\ud800漢ー字ｰ漢', '𖿤1ໆー々ｰ', '゛1ໆー々ｰ', '①〇', '㌔㍿', 'ﾞ漢', '한국漢字한국', '_ア_漢_'])
  console.log(JSON.stringify(t), [...s.segment(t)].map((x) => x.index + (x.isWordLike ? 'w' : '-')).join(' '));
