// Short-Pay Ledger — runtime config.
// Supabase account saving is ON. The publishable key is public by design:
// it only identifies the project. Row Level Security (backend/schema.sql)
// is what protects shop data — anon gets no table access, signed-in users
// only their own shop's rows. Never put the service_role/secret key or the
// database password here.
window.SPL_CONFIG = {
  SUPABASE_URL: "https://spyhooygmarvlgkfchzk.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_2Y74Exo4d3xa6gQ-6QNY_Q_z_Dr95I6",
  WHOP_CHECKOUT: "https://whop.com/checkout/plan_Jfq5uCfizpfvP",
  WHOP_PRODUCT: "https://whop.com/scopework/short-pay-ledger-founding-shop/",
  CONTACT_EMAIL: "fabulousgreg575@gmail.com"
};
