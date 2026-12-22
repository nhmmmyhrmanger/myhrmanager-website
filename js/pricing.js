/*
 * MyHRManager — pricing section loader (preview-v3, local draft).
 *
 * What it does
 * ------------
 * 1. Fetches plan prices from a SAFE PUBLIC Supabase view over PostgREST:
 *      GET {supabaseUrl}/rest/v1/{pricingView}?select=...&order=sort_order.asc
 *      Header: apikey: <publishable key from js/config.js>
 *    ASSUMED CONTRACT: the view (default name "public_plans") exposes only
 *    name/prices/features/limits of ACTIVE plans. Full column contract and
 *    an example view definition live in README-PRICING.md. The browser must
 *    never query the underlying plans table directly.
 * 2. Renders prices into the existing [data-plan-price="<plan_key>"]
 *    placeholders, formatted per language (AR/EN), with a monthly/yearly
 *    toggle ([data-billing-period]) when present in the markup.
 * 3. Graceful fallback: placeholder/missing config, network error, timeout,
 *    non-2xx, or an empty/invalid payload all leave "—" in place and show
 *    a status line pointing at the contact section. Nothing throws, no
 *    broken layout, no fake prices.
 * 4. Checkout buttons ([data-checkout-button]) stay disabled with the copy
 *    "الدفع الإلكتروني قريبًا" / "Online payment coming soon" until
 *    config.paymobLive is true AND config.checkoutUrlTemplate is set.
 *
 * Language: the page's inline toggle flips <html lang>; this module watches
 * that attribute and re-renders from the cached payload (no refetch).
 * All database strings are inserted with textContent only (no innerHTML),
 * so plan data can never inject markup into the page.
 */
(function (global) {
  'use strict';

  var SELECT_COLUMNS = [
    'code', 'name', 'price_monthly_egp', 'price_yearly_egp', 'price_monthly_usd', 'price_yearly_usd',
    'included_seats', 'included_branches', 'public_features', 'sort_order'
  ].join(',');
  var CODE_TO_CARD = { basic: 'starter', professional: 'professional', agents_5: 'business', free: 'free' };

  var COPY = {
    ar: {
      loading: 'جارٍ تحميل الأسعار…',
      unavailable: 'الأسعار غير متاحة حاليًا.',
      contact: 'تواصل معنا للاشتراك',
      perMonth: '/ شهر',
      perYear: '/ سنة',
      noteMonthly: 'يُدفع شهريًا',
      noteYearly: 'يُدفع سنويًا',
      checkoutSoon: 'الدفع الإلكتروني قريبًا',
      checkoutSoonTitle: 'الدفع الإلكتروني قريبًا — تواصل معنا للاشتراك الآن',
      checkoutNow: 'اشترك الآن',
      upToEmployees: function (n) { return 'حتى ' + n + (n === 1 ? ' موظف' : ' موظفين'); },
      upToBranches: function (n) { return 'حتى ' + n + ' فرع'; }
    },
    en: {
      loading: 'Loading prices…',
      unavailable: 'Prices are not available right now.',
      contact: 'Contact us to subscribe',
      perMonth: '/ month',
      perYear: '/ year',
      noteMonthly: 'Billed monthly — price set from the Owner Console',
      noteYearly: 'Billed yearly — price set from the Owner Console',
      checkoutSoon: 'Online payment coming soon',
      checkoutSoonTitle: 'Online payment coming soon — contact us to subscribe now',
      checkoutNow: 'Subscribe now',
      upToEmployees: function (n) { return 'Up to ' + n + ' employees'; },
      upToBranches: function (n) { return 'Up to ' + n + (n === 1 ? ' branch' : ' branches'); }
    }
  };

  /* ---------- pure helpers (unit-testable without a DOM) ---------- */

  function isPlaceholderValue(value) {
    if (typeof value !== 'string') return true;
    var v = value.trim();
    if (!v) return true;
    return /YOUR_|REPLACE|PLACEHOLDER|<[^>]+>|example\.com|your-project/i.test(v);
  }

  // Config is usable only with a real https Supabase URL + publishable key.
  // A secret/service key must never reach the browser; refuse it outright
  // so a paste mistake fails safe (fallback) instead of shipping a secret.
  function isUsableConfig(config) {
    if (!config) return false;
    if (isPlaceholderValue(config.supabaseUrl)) return false;
    if (isPlaceholderValue(config.supabasePublishableKey)) return false;
    if (!/^https:\/\/[^\s/]+/i.test(config.supabaseUrl.trim())) return false;
    if (/sb_secret_|service_role/i.test(config.supabasePublishableKey)) return false;
    return true;
  }

  function toPrice(value) {
    if (value === null || value === undefined || value === '') return null;
    var n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }

  function toLimit(value) {
    var n = toPrice(value);
    return n === null ? null : Math.trunc(n);
  }

  function toStringArray(value) {
    if (!Array.isArray(value)) return null;
    var out = value.filter(function (v) { return typeof v === 'string' && v.trim(); })
                   .map(function (v) { return v.trim(); });
    return out.length ? out : null;
  }

  // Normalize raw view rows into a map keyed by plan_key.
  // Rows without a usable plan_key are dropped; unknown plans are kept in
  // the map but simply never match a card in the markup.
  function normalizeRows(rows) {
    var plans = {};
    if (!Array.isArray(rows)) return plans;
    rows.forEach(function (row) {
      if (!row || typeof row !== 'object') return;
      var code = typeof row.code === 'string' ? row.code.trim() : '';
      var key = CODE_TO_CARD[code] || code;
      if (!key) return;
      plans[key] = {
        planKey: key,
        nameAr: typeof row.name === 'string' ? row.name.trim() : '',
        nameEn: '',
        priceMonthly: toPrice(row.price_monthly_egp),
        priceYearly: toPrice(row.price_yearly_egp),
        priceMonthlyUsd: toPrice(row.price_monthly_usd),
        priceYearlyUsd: toPrice(row.price_yearly_usd),
currency: 'EGP',
        featuresAr: toStringArray(row.public_features),
        featuresEn: null,
        maxEmployees: toLimit(row.included_seats),
        maxBranches: toLimit(row.included_branches)
      };
    });
    return plans;
  }

  function formatPrice(amount, currency, lang) {
    if (amount === null || amount === undefined) return '—';
    var code = (currency || 'EGP').toUpperCase();
    // Latin digits in both languages, matching the rest of the site.
    var locale = lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US';
    try {
      return new Intl.NumberFormat(locale, {
        style: 'currency',
        currency: code,
        minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
        maximumFractionDigits: 2
      }).format(amount);
    } catch (e) {
      return amount.toLocaleString(locale) + ' ' + code;
    }
  }

  function checkoutEnabled(config) {
    return !!(config && config.paymobLive === true &&
      typeof config.checkoutUrlTemplate === 'string' &&
      config.checkoutUrlTemplate.trim());
  }

  function checkoutUrl(config, planKey, period) {
    return config.checkoutUrlTemplate
      .replace(/\{plan\}/g, encodeURIComponent(planKey || ''))
      .replace(/\{period\}/g, encodeURIComponent(period || 'monthly'));
  }

  /* ---------- DOM rendering ---------- */

  function currentLang(doc) {
    return doc.documentElement.lang === 'en' ? 'en' : 'ar';
  }

  function init(doc, config, fetchImpl) {
    doc = doc || global.document;
    config = config || global.MYHR_CONFIG || {};
    fetchImpl = fetchImpl || global.fetch;
    if (!doc) return Promise.resolve({ status: 'no-dom' });

    var section = doc.getElementById('pricing');
    var priceEls = Array.prototype.slice.call(doc.querySelectorAll('[data-plan-price]'));
    if (!priceEls.length) return Promise.resolve({ status: 'no-markup' });

    var statusEl = doc.querySelector('[data-pricing-status]');
    var toggleBtns = Array.prototype.slice.call(doc.querySelectorAll('[data-billing-period]'));
    var checkoutBtns = Array.prototype.slice.call(doc.querySelectorAll('[data-checkout-button]'));

    var period = config.defaultBillingPeriod === 'yearly' ? 'yearly' : 'monthly';
    var currency = 'EGP';
    var plans = null;        // normalized payload, null until loaded
    var loadFailed = false;  // true after any fallback path

    // Remember each card's original note copy so fallback can restore it.
    priceEls.forEach(function (el) {
      var card = el.closest ? el.closest('.price-card') : null;
      var note = card ? card.querySelector('.price-note') : null;
      if (note && note.dataset.ar && !note.dataset.originalAr) {
        note.dataset.originalAr = note.dataset.ar;
        note.dataset.originalEn = note.dataset.en || note.dataset.ar;
      }
    });

    // Currency toggle: EGP inside Egypt, USD outside Egypt.
    var currencyBtns = [];
    if (section && toggleBtns.length && toggleBtns[0].parentNode) {
      ['EGP', 'USD'].forEach(function (code) {
        var b = doc.createElement('button');
        b.type = 'button';
        b.textContent = code === 'EGP' ? (currentLang(doc) === 'ar' ? 'جنيه مصري' : 'EGP') : 'USD $'; b.className='currency-option';
        b.setAttribute('data-currency', code);
        b.addEventListener('click', function () { currency = code; renderAll(); });
        toggleBtns[0].parentNode.appendChild(b);
        currencyBtns.push(b);
      });
    }
    function renderCurrencyToggle() {
      currencyBtns.forEach(function (b) {
        var active = b.getAttribute('data-currency') === currency;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active)); if(b.getAttribute('data-currency')==='EGP') b.textContent = currentLang(doc)==='ar' ? 'جنيه مصري' : 'EGP';
      });
    }

    function renderStatus() {
      if (!statusEl) return;
      var copy = COPY[currentLang(doc)];
      statusEl.textContent = '';
      if (plans) { statusEl.hidden = true; return; }
      statusEl.hidden = false;
      if (!loadFailed) {
        statusEl.textContent = copy.loading;
        return;
      }
      statusEl.appendChild(doc.createTextNode(copy.unavailable + ' '));
      var link = doc.createElement('a');
      link.href = '#contact';
      link.textContent = copy.contact;
      statusEl.appendChild(link);
      statusEl.appendChild(doc.createTextNode('.'));
    }

    function renderCheckout() {
      var copy = COPY[currentLang(doc)];
      var enabled = checkoutEnabled(config);
      checkoutBtns.forEach(function (btn) {
        btn.disabled = !enabled;
        btn.classList.toggle('is-disabled', !enabled);
        btn.setAttribute('aria-disabled', String(!enabled));
        btn.textContent = enabled ? copy.checkoutNow : copy.checkoutSoon;
        if (enabled) btn.removeAttribute('title');
        else btn.title = copy.checkoutSoonTitle;
      });
    }

    function renderPrices() {
      var lang = currentLang(doc);
      var copy = COPY[lang];
      priceEls.forEach(function (el) {
        var key = el.getAttribute('data-plan-price');
        var plan = plans ? plans[key] : null;
        var card = el.closest ? el.closest('.price-card') : null;
        var amount = plan
          ? (currency === 'USD'
              ? (period === 'yearly' ? plan.priceYearlyUsd : plan.priceMonthlyUsd)
              : (period === 'yearly' ? plan.priceYearly : plan.priceMonthly))
          : null;

        el.textContent = amount === null
          ? '—'
          : formatPrice(amount, currency, lang);

        if (!card) return;

        var periodEl = card.querySelector('[data-plan-period]');
        if (periodEl) {
          periodEl.textContent = amount === null
            ? '' : (period === 'yearly' ? copy.perYear : copy.perMonth);
        }

        var note = card.querySelector('.price-note');
        if (note && note.dataset.originalAr) {
          if (amount === null) {
            note.dataset.ar = note.dataset.originalAr;
            note.dataset.en = note.dataset.originalEn;
          } else {
            note.dataset.ar = period === 'yearly' ? COPY.ar.noteYearly : COPY.ar.noteMonthly;
            note.dataset.en = period === 'yearly' ? COPY.en.noteYearly : COPY.en.noteMonthly;
          }
          note.textContent = note.dataset[lang];
        }

        var nameEl = card.querySelector('h3');
        if (nameEl && plan && (plan.nameAr || plan.nameEn)) {
          if (plan.nameAr) nameEl.dataset.ar = plan.nameAr;
          if (plan.nameEn) nameEl.dataset.en = plan.nameEn;
          nameEl.textContent = nameEl.dataset[lang] || nameEl.textContent;
        }

        var limitsEl = card.querySelector('[data-plan-limits]');
        if (limitsEl) {
          var parts = [];
          if (plan && plan.maxEmployees !== null) parts.push(copy.upToEmployees(plan.maxEmployees));
          if (plan && plan.maxBranches !== null) parts.push(copy.upToBranches(plan.maxBranches));
          limitsEl.textContent = parts.join(' · ');
          limitsEl.hidden = !parts.length;
        }

        var features = plan ? (lang === 'ar' ? plan.featuresAr : plan.featuresEn) : null;
        var listEl = card.querySelector('[data-plan-features]');
        if (listEl && features) {
          listEl.textContent = '';
          features.forEach(function (text) {
            var li = doc.createElement('li');
            li.textContent = text;
            listEl.appendChild(li);
          });
        }
      });
    }

    function renderToggle() {
      toggleBtns.forEach(function (btn) {
        var active = btn.getAttribute('data-billing-period') === period;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
    }

    function renderAll() {
      renderCurrencyToggle();
      renderToggle();
      renderPrices();
      renderCheckout();
      renderStatus();
    }

    toggleBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var next = btn.getAttribute('data-billing-period');
        if (next === 'monthly' || next === 'yearly') {
          period = next;
          renderAll();
        }
      });
    });

    checkoutBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!checkoutEnabled(config)) return; // disabled anyway; belt & braces
        global.location.href = checkoutUrl(
          config, btn.getAttribute('data-plan'), period);
      });
    });

    // Re-render (from cache) when the page language toggle flips <html lang>.
    if (typeof global.MutationObserver === 'function') {
      new global.MutationObserver(renderAll).observe(doc.documentElement, {
        attributes: true, attributeFilter: ['lang']
      });
    }

    renderAll();

    function fallback(reason) {
      plans = null;
      loadFailed = true;
      if (section) section.removeAttribute('aria-busy');
      renderAll();
      return { status: 'fallback', reason: reason };
    }

    if (!isUsableConfig(config) || typeof fetchImpl !== 'function') {
      return Promise.resolve(fallback('placeholder-config'));
    }

    var view = (typeof config.pricingView === 'string' && config.pricingView.trim())
      ? config.pricingView.trim() : 'public_plans';
    var url = config.supabaseUrl.trim().replace(/\/+$/, '') +
      '/rest/v1/' + encodeURIComponent(view) +
      '?select=' + encodeURIComponent(SELECT_COLUMNS) +
      '&order=' + encodeURIComponent('sort_order.asc');

    var timeoutMs = Number(config.requestTimeoutMs) > 0
      ? Number(config.requestTimeoutMs) : 6000;
    var controller = typeof global.AbortController === 'function'
      ? new global.AbortController() : null;
    var timer = controller
      ? global.setTimeout(function () { controller.abort(); }, timeoutMs)
      : null;

    if (section) section.setAttribute('aria-busy', 'true');

    return fetchImpl(url, {
      method: 'GET',
      headers: {
        apikey: config.supabasePublishableKey.trim(),
        Accept: 'application/json'
      },
      signal: controller ? controller.signal : undefined
    }).then(function (res) {
      if (!res || !res.ok) throw new Error('pricing http ' + (res && res.status));
      return res.json();
    }).then(function (rows) {
      var normalized = normalizeRows(rows);
      var anyPriced = Object.keys(normalized).some(function (k) {
        return normalized[k].priceMonthly !== null ||
               normalized[k].priceYearly !== null;
      });
      if (!anyPriced) return fallback('empty-payload');
      plans = normalized;
      loadFailed = false;
      if (section) section.removeAttribute('aria-busy');
      renderAll();
      return { status: 'ok', plans: Object.keys(normalized).length };
    }).catch(function (err) {
      return fallback(err && err.name === 'AbortError' ? 'timeout' : 'fetch-error');
    }).then(function (result) {
      if (timer) global.clearTimeout(timer);
      return result;
    });
  }

  var api = {
    init: init,
    _test: {
      isPlaceholderValue: isPlaceholderValue,
      isUsableConfig: isUsableConfig,
      normalizeRows: normalizeRows,
      formatPrice: formatPrice,
      checkoutEnabled: checkoutEnabled,
      checkoutUrl: checkoutUrl,
      SELECT_COLUMNS: SELECT_COLUMNS
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.MyHRPricing = api;

  if (global.document) {
    if (global.document.readyState === 'loading') {
      global.document.addEventListener('DOMContentLoaded', function () { init(); });
    } else {
      init();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
