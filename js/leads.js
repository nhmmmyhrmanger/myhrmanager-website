/*
 * MyHRManager — Excel lead-magnet form (resources.html, preview-v3 draft).
 *
 * Flow: validate name/phone/email + consent -> POST one row to Supabase
 * PostgREST table `website_leads` (anon INSERT-only RLS, see
 * ~/workspace/myhr-review/website-leads/01_website_leads.sql) ->
 * reveal download links (ZIP of the 3 templates + individual xlsx).
 *
 * Config: window.MYHR_CONFIG from js/config.js (same pattern as pricing.js):
 *   supabaseUrl, supabasePublishableKey (public by design), leadsTable.
 * If config is missing/placeholder, NO request is made and the visitor sees
 * a graceful "registration opens soon" message; downloads stay hidden so we
 * never collect a lead we cannot store, and never fake a registration.
 * Duplicate email/phone: the DB unique index returns 409; we treat that as
 * "already registered" and still reveal the downloads (no error shown).
 * Honeypot field `website`: if filled, silently pretend success without
 * posting (bot trap) — downloads are NOT revealed to bots.
 */
(function () {
  'use strict';

  var COPY = {
    ar: {
      invalid: 'من فضلك اكتب الاسم ورقم تليفون صحيح وبريدًا إلكترونيًا صحيحًا، ووافق على التواصل.',
      sending: 'جارٍ التسجيل…',
      soon: 'التسجيل هيفتح قريبًا. تابعنا أو راسلنا على البريد وهنبعتلك الملفات.',
      failed: 'حصلت مشكلة في التسجيل. حاول مرة تانية، أو راسلنا على البريد.'
    },
    en: {
      invalid: 'Please enter your name, a valid phone and email, and agree to be contacted.',
      sending: 'Registering…',
      soon: 'Registration opens soon. Email us and we will send you the files.',
      failed: 'Registration failed. Please try again, or email us.'
    }
  };

  function lang() {
    return document.documentElement.lang === 'en' ? 'en' : 'ar';
  }

  function config() {
    var c = window.MYHR_CONFIG || {};
    var url = (c.leadsSupabaseUrl || c.supabaseUrl || '').replace(/\/+$/, '');
    var key = c.leadsSupabasePublishableKey || c.supabasePublishableKey || '';
    if (!url || !key || url.indexOf('YOUR-') !== -1 || key.indexOf('YOUR-') !== -1) return null;
    return { url: url, key: key, table: c.leadsTable || 'website_leads', timeoutMs: c.requestTimeoutMs || 6000 };
  }

  function normalizePhone(raw) {
    var p = String(raw || '').replace(/[\s()-]/g, '');
    if (p.indexOf('00') === 0) p = '+' + p.slice(2);
    return p;
  }

  function validPhone(p) {
    return /^\+?\d{9,15}$/.test(p);
  }

  function validEmail(e) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
  }

  document.addEventListener('DOMContentLoaded', function () {
    var form = document.getElementById('leadForm');
    if (!form) return;
    var status = document.getElementById('leadStatus');
    var downloads = document.getElementById('leadDownloads');
    var submit = form.querySelector('[type="submit"]');

    function reveal() {
      form.hidden = true;
      if (downloads) downloads.hidden = false;
    }

    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var copy = COPY[lang()];
      var data = new FormData(form);

      if (String(data.get('website') || '').trim() !== '') {
        status.textContent = copy.sending; // bot: pretend, post nothing, reveal nothing
        return;
      }

      var name = String(data.get('name') || '').trim();
      var phone = normalizePhone(data.get('phone'));
      var email = String(data.get('email') || '').trim().toLowerCase();
      var consent = data.get('consent') === 'on';

      if (name.length < 2 || !validPhone(phone) || !validEmail(email) || !consent) {
        status.textContent = copy.invalid;
        return;
      }

      var cfg = config();
      if (!cfg) {
        status.textContent = copy.soon;
        return;
      }

      submit.disabled = true;
      status.textContent = copy.sending;

      var controller = ('AbortController' in window) ? new AbortController() : null;
      var timer = controller ? setTimeout(function () { controller.abort(); }, cfg.timeoutMs) : null;

      fetch(cfg.url + '/rest/v1/' + encodeURIComponent(cfg.table), {
        method: 'POST',
        headers: {
          'apikey': cfg.key,
          'Authorization': 'Bearer ' + cfg.key,
          'Content-Type': 'application/json',
          'Prefer': 'return=minimal'
        },
        body: JSON.stringify({
          name: name,
          phone: phone,
          email: email,
          source: 'excel-templates',
          consent: true
        }),
        signal: controller ? controller.signal : undefined
      }).then(function (res) {
        if (timer) clearTimeout(timer);
        if (res.ok || res.status === 409) { reveal(); return; } // 409 = already registered
        submit.disabled = false;
        status.textContent = copy.failed;
      }).catch(function () {
        if (timer) clearTimeout(timer);
        submit.disabled = false;
        status.textContent = copy.failed;
      });
    });
  });
})();
