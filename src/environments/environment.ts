// App configuration. One file for all builds: dev and production use the same Supabase project.
//
// Paste the values from Supabase: Project Settings -> API Keys.
// supabaseKey must be the PUBLISHABLE key (starts with "sb_publishable_"). It is meant to be in the
// browser and is safe to commit: Row Level Security decides what it can do.
// NEVER put the secret key ("sb_secret_...") here; it bypasses Row Level Security.
export const environment = {
  supabaseUrl: 'https://nttxhaalsalrlshroebh.supabase.co',
  supabaseKey: 'sb_publishable_VwRrmOSAQ_g1_wbr9LoCAQ_5s-u1uRx',
};
