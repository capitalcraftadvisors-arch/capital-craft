// The free period (the user, 09–10/12/2026): every EPC has the whole Partner Portal
// — Ultra, free — so they get used to it before plans are charged. The database
// has the same switch (epc_all_free, 0154). To start charging, set both to false:
// each EPC's own plan and WhatsApp / Invoices switches (epc_subscriptions) apply again.
export const ALL_FREE = true;
