// Sets up the Archive Health Check in SendVault through its own API, from a signed-in SendVault page.
// It is the browser twin of setup_health_check.py: image library, form, landing page, one tracked QR link,
// plus a draft email campaign. It sends nothing. Running it again updates in place.
// Input: window.__HC = { assets: '<base address of page.html, logo.png, hero.jpg>', account: { code, name } }
const { assets, account } = window.__HC;
const csrf = (document.cookie.match(/(?:^|; )sv_csrf=([^;]+)/) || [])[1];
if (!csrf) throw new Error('Not signed in to SendVault in this tab');
const api = async (method, path, body) => {
  const isForm = body instanceof FormData;
  const res = await fetch(path, { method, credentials: 'include', headers: Object.assign({ 'X-CSRF-Token': csrf }, isForm || !body ? {} : { 'Content-Type': 'application/json' }),
    body: isForm ? body : body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 300)}`);
  try { return JSON.parse(text); } catch (e) { return text; }
};
const grab = async name => { const r = await fetch(assets + name, { cache: 'no-store' }); if (!r.ok) throw new Error(`${name} -> ${r.status}`); return r; };
const out = { steps: [] };

// ---- images: reuse a library file with the same name and size
const library = await api('GET', '/api/uploads/images');
const image = async (name, type) => {
  const buf = await (await grab(name)).arrayBuffer();
  const have = library.find(i => i.filename === name && i.size === buf.byteLength);
  if (have) { out.steps.push(`image ${name}: reused`); return have.url; }
  const fd = new FormData(); fd.append('file', new File([buf], name, { type }));
  const up = await api('POST', '/api/uploads/image', fd); out.steps.push(`image ${name}: uploaded`); return up.url;
};
const logoUrl = await image('logo.png', 'image/png');
const heroUrl = await image('hero.jpg', 'image/jpeg');

// ---- form
const FORM = 'Archive Health Check';
const CONSENT = 'I agree that CaptureDoc may contact me by email and phone about document digitization services. I can unsubscribe at any time. / ' +
  'أوافق على أن تتواصل معي CaptureDoc عبر البريد الإلكتروني والهاتف بخصوص خدمات رقمنة المستندات، ويمكنني إلغاء الاشتراك في أي وقت.';
const formBody = {
  name: FORM, form_type: 'embedded', title: FORM, description: '', button_text: 'Show my full estimate',
  style: { backgroundColor: '#ffffff', textColor: '#0B0B0C', buttonColor: '#D90023', buttonTextColor: '#ffffff', borderRadius: 12, width: 480, fontFamily: 'inherit', image: '' },
  behavior: { trigger: 'immediate', delay_seconds: 5, scroll_percent: 50, frequency: 'days', frequency_days: 7, show_on_mobile: true, position: 'bottom' },
  double_opt_in: false, gdpr_enabled: true, gdpr_text: CONSENT, success_action: 'message',
  success_message: 'Thank you. We will call you within one working day.', redirect_url: null, list_ids: [], tag_ids: [],
  fields: [
    { field_key: 'email', label: 'Work email', field_type: 'email', placeholder: '', required: true, options: [] },
    { field_key: 'first_name', label: 'Full name', field_type: 'text', placeholder: '', required: true, options: [] },
    { field_key: 'company', label: 'Organization', field_type: 'text', placeholder: '', required: true, options: [] }
  ]
};
let form = (await api('GET', '/api/forms?q=' + encodeURIComponent(FORM))).find(f => f.name === FORM);
if (form) { form = await api('PUT', `/api/forms/${form.id}`, formBody); out.steps.push('form: updated'); }
else { form = await api('POST', '/api/forms', formBody); out.steps.push('form: created'); }
form = await api('POST', `/api/forms/${form.id}/publish`);

// ---- landing page holding page.html
const PAGE = 'Archive Health Check', SLUG = 'health-check';
const source = await (await grab('page.html')).text();
const fragment = (formId, pageId) => {
  const head = source.match(/<head>([\s\S]*?)<\/head>/)[1].replace(/<meta[^>]*>|<title>[\s\S]*?<\/title>/g, '');
  let html = head + source.match(/<body>([\s\S]*?)<\/body>/)[1];
  for (const [from, to] of [["SENDVAULT_FORM_ID: ''", `SENDVAULT_FORM_ID: '${formId}'`], ["SENDVAULT_PAGE_ID: ''", `SENDVAULT_PAGE_ID: '${pageId}'`],
    ['src="logo.png"', `src="${logoUrl}"`], ['src="hero.jpg"', `src="${heroUrl}"`]]) {
    if (html.split(from).length !== 2) throw new Error(`page.html: expected exactly one ${from}`);
    html = html.replace(from, () => to);
  }
  return html;
};
const design = html => ({ settings: { backgroundColor: '#F4F5F7', textColor: '#0B0B0C', primaryColor: '#D90023', maxWidth: 10000 },
  sections: [{ id: 'hc-s1', style: { padding: '0' }, columns: [{ id: 'hc-c1', width: 100, blocks: [{ id: 'hc-b1', type: 'html', data: { html }, style: { padding: '0' } }] }] }] });
const pageBody = { name: PAGE, slug: SLUG, seo_title: 'Archive Health Check | CaptureDoc',
  meta_description: 'Answer five questions about your documents and see how many pages you hold. CaptureDoc digitizes them inside your own premises.', form_id: form.id };
let page = (await api('GET', '/api/landing-pages?q=' + encodeURIComponent(PAGE))).find(p => p.slug === SLUG);
if (page && page.name !== PAGE) throw new Error(`Another landing page already uses the slug ${SLUG}`);
if (!page) { page = await api('POST', '/api/landing-pages', Object.assign({ design: design('') }, pageBody)); out.steps.push('landing page: created'); }
else out.steps.push('landing page: updated');
await api('PUT', `/api/landing-pages/${page.id}`, Object.assign({ design: design(fragment(form.id, page.id)) }, pageBody));
page = await api('POST', `/api/landing-pages/${page.id}/publish`);
out.pageUrl = page.url;

// ---- tracked link for the account (its short link is the QR target)
const label = `QR card · ${account.name}`;
const linkBody = { label, base_url: `${page.url}?c=${account.code}`, utm_source: 'qr-card', utm_medium: 'print', utm_campaign: 'new-year-2027', utm_content: account.code };
let link = (await api('GET', '/api/tools/utm-links?q=' + encodeURIComponent(label))).items.find(l => l.label === label && l.base_url === linkBody.base_url);
if (!link) { link = await api('POST', '/api/tools/utm-links', linkBody); out.steps.push('tracked link: created'); } else out.steps.push('tracked link: reused');
if (!link.short_link) link = await api('POST', `/api/tools/utm-links/${link.id}/short-link`);
out.shortUrl = link.short_link.url;

// ---- draft email campaign (never sent from here)
const CAMPAIGN = 'New Year 2027 · Archive Health Check';
const cta = `${page.url}?utm_source=newsletter&utm_medium=email&utm_campaign=new-year-2027`;
const INK = '#0B0B0C', RED = '#D90023', MUTED = '#5A5F66', FONT = 'Tahoma, Arial, Helvetica, sans-serif';
let n = 0; const id = () => `hc${++n}${Math.random().toString(16).slice(2, 8)}`;
const block = (type, data, style) => ({ id: id(), type, data, style: style || {} });
const row = (blocks, bg, padding) => ({ id: id(), style: Object.assign({ padding: padding || '0' }, bg ? { backgroundColor: bg } : {}), stackOnMobile: true,
  columns: [{ id: id(), width: 100, style: {}, blocks }] });
const ar = (html, size, color, weight) => ({ html: `<div dir="rtl" style="text-align:right;font-size:${size}px;line-height:1.8;color:${color};font-weight:${weight}">${html}</div>` });
const en = (html, size, color, weight) => ({ html: `<div dir="ltr" style="text-align:left;font-size:${size}px;line-height:1.6;color:${color};font-weight:${weight}">${html}</div>` });
const button = (text, align) => block('button', { text, href: cta, backgroundColor: RED, textColor: '#ffffff', borderRadius: 8, padding: '13px 28px', fontSize: 16, fontWeight: '700' },
  { padding: '18px 28px 8px 28px', align });
const emailDesign = {
  settings: { width: 600, backgroundColor: '#F4F5F7', contentBackground: '#ffffff', fontFamily: FONT, textColor: INK, linkColor: RED, fontSize: 16, lineHeight: 1.7, borderRadius: 12, preheader: '' },
  rows: [
    row([block('image', { src: logoUrl, alt: 'CaptureDoc', href: cta, width: 220 }, { padding: '26px 28px 18px 28px', align: 'center' })]),
    row([
      block('text', { html: '<div dir="rtl" style="text-align:center;font-size:13px;line-height:1.6;color:#ffffff;font-weight:700;letter-spacing:0">عرض العام الجديد &nbsp;&middot;&nbsp; NEW YEAR OFFER</div>' }, { padding: '20px 24px 0 24px', align: 'center' }),
      block('text', { html: '<div dir="rtl" style="text-align:center;font-size:26px;line-height:1.5;color:#ffffff;font-weight:700">هدية لأول ١٠ مؤسسات</div>' }, { padding: '6px 24px 0 24px', align: 'center' }),
      block('text', { html: '<div dir="ltr" style="text-align:center;font-size:24px;line-height:1.35;color:#ffffff;font-weight:700">A gift for the first 10 organizations</div>' }, { padding: '2px 24px 0 24px', align: 'center' }),
      block('text', { html: '<div style="text-align:center;font-size:15px;line-height:1.7;color:#ffffff;font-weight:400"><span dir="rtl">أول ١٠ مؤسسات تُكمل فحص صحة الأرشيف قبل ٣١ يناير ٢٠٢٧ تحصل على هدية العام الجديد من CaptureDoc.</span><br>The first 10 organizations to complete the Health Check by 31 January 2027 receive a New Year gift from CaptureDoc.</div>' }, { padding: '10px 24px 0 24px', align: 'center' }),
      block('button', { text: 'ابدأ الآن  ·  Start now', href: cta, backgroundColor: '#ffffff', textColor: RED, borderRadius: 8, padding: '12px 26px', fontSize: 16, fontWeight: '700' }, { padding: '16px 24px 22px 24px', align: 'center' })
    ], RED),
    row([block('image', { src: heroUrl, alt: 'An office buried in paper files', href: cta, width: 600 }, { padding: '0', align: 'center' })]),
    row([
      block('text', ar('كل عام وأنتم بخير', 15, RED, '700'), { padding: '28px 28px 0 28px', align: 'right' }),
      block('text', ar('اجعل ٢٠٢٧ آخر عام للورق', 26, INK, '700'), { padding: '4px 28px 0 28px', align: 'right' }),
      block('text', ar('{{first_name|عميلنا العزيز}}، نتمنى لكم ولفريقكم عامًا ناجحًا.<br>إن كانت الملفات الورقية ما زالت تملأ دواليبكم، فهذا العام فرصة للتغيير. تُرقمن CaptureDoc مستنداتكم داخل مقرّكم، ويقرأ الذكاء الاصطناعي كل صفحة، مطبوعة أو بخط اليد، ليبحث فيها فريقكم ويسألها مباشرة.', 16, INK, '400'), { padding: '10px 28px 0 28px', align: 'right' }),
      block('text', ar('أجب عن خمسة أسئلة واعرف كم صفحة لديكم. دقيقتان فقط، وقد تكون مؤسستكم من أول ١٠ تحصل على هدية العام الجديد.', 16, MUTED, '400'), { padding: '8px 28px 0 28px', align: 'right' }),
      button('اعرف حجم أرشيفك', 'right')
    ]),
    row([block('divider', { color: '#DDE0E4', thickness: 1, width: 100 }, { padding: '20px 28px 0 28px' })]),
    row([
      block('text', en('Happy New Year', 14, RED, '700'), { padding: '22px 28px 0 28px', align: 'left' }),
      block('text', en('Make 2027 your last year of paper', 24, INK, '700'), { padding: '4px 28px 0 28px', align: 'left' }),
      block('text', en('{{first_name|Dear customer}}, we wish you and your team a successful 2027.<br>If paper files still fill your cabinets, this can be the year that changes. CaptureDoc digitizes your documents inside your own premises, and our AI reads every page, typed or handwritten, so your team can search it and ask it questions.', 16, INK, '400'), { padding: '10px 28px 0 28px', align: 'left' }),
      block('text', en('Answer five questions and see how many pages you hold. It takes two minutes, and your organization could be among the first 10 to receive our New Year gift.', 16, MUTED, '400'), { padding: '8px 28px 0 28px', align: 'left' }),
      button('Size your archive', 'left')
    ]),
    row([block('text', { html: '<div style="text-align:center;font-size:12.5px;line-height:1.7;color:#5A5F66"><span dir="rtl">هدية واحدة لكل مؤسسة، وفق سياسة الهدايا لدى مؤسستكم. ينتهي العرض في ٣١ يناير ٢٠٢٧.</span><br>One gift per organization, subject to your organization&#39;s gift policy. Offer ends 31 January 2027.</div>' }, { padding: '22px 28px 22px 28px', align: 'center' })]),
    row([block('footer', { html: '<div>{{organization.name}} &middot; {{organization.address}}<br><a href="{{unsubscribe_url}}" style="color:#ffffff">Unsubscribe</a> &middot; <a href="{{unsubscribe_url}}" style="color:#ffffff">إلغاء الاشتراك</a> &middot; <a href="{{webversion_url}}" style="color:#ffffff">View in browser</a></div>' },
      { padding: '20px 28px', align: 'center', color: '#D7D9DD', fontSize: 12 })], INK)
  ]
};
const campaignBody = { name: CAMPAIGN, subject: 'هدية العام الجديد لأول ١٠ مؤسسات | A New Year gift for the first 10 organizations',
  preview_text: 'خمسة أسئلة في دقيقتين. Five questions, two minutes, and 2027 can be your last year of paper.', editor: 'builder', design: emailDesign };
const found = (await api('GET', '/api/campaigns?q=' + encodeURIComponent(CAMPAIGN))).items.find(c => c.name === CAMPAIGN);
if (found && found.status !== 'draft') out.steps.push(`campaign: left alone (status ${found.status})`);
else if (found) { await api('PATCH', `/api/campaigns/${found.id}`, campaignBody); out.campaignId = found.id; out.steps.push('campaign: draft updated'); }
else { const c = await api('POST', '/api/campaigns', campaignBody); out.campaignId = c.id; out.steps.push(`campaign: draft created (status ${c.status})`); }
out.formId = form.id; out.pageId = page.id; out.formStatus = form.status; out.pageStatus = page.status;
return out;
