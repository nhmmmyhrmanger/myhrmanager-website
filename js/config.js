/*
 * MyHRManager website — public runtime configuration (PLACEHOLDER).
 *
 * This copy intentionally contains NO real values: no Supabase URL, no
 * publishable key, Paymob not live. The pricing section therefore shows
 * its fallback ("—" + contact CTA) and checkout buttons stay disabled
 * with "الدفع الإلكتروني قريبًا".
 *
 * To go live, follow js/config.example.js and README-PRICING.md.
 * Never put a service_role/secret key or any Paymob secret in this file:
 * browser code is visible to every visitor. The Supabase publishable key
 * is the only key that belongs here, and only because reads go through
 * the restricted public_plans view.
 */
window.MYHR_CONFIG = {
  supabaseUrl: 'https://fjuomirvicsgiixttnun.supabase.co',
  supabasePublishableKey: 'sb_publishable_76j1Cx8ZMY1qcIfacb6xlA_uupKneYe',
  pricingView: 'public_pricing',

  // Lead-magnet table (resources.html form POSTs here; anon INSERT-only RLS).
  leadsTable: 'website_leads',
  // Separate leads database (never the production app database).
  leadsSupabaseUrl: 'https://fjuomirvicsgiixttnun.supabase.co',
  leadsSupabasePublishableKey: 'sb_publishable_76j1Cx8ZMY1qcIfacb6xlA_uupKneYe',
  paymobLive: false,
  checkoutUrlTemplate: '',
  requestTimeoutMs: 6000,
  defaultBillingPeriod: 'monthly',
  currencyFallback: 'EGP'
};
