import { Injectable } from '@angular/core';
import { SupabaseClient, createClient } from '@supabase/supabase-js';
import { environment } from '../../environments/environment';

/**
 * The only place in the app that imports supabase-js (same rule as MusicBrainzService).
 * Creates one client for the whole app. Other services (AuthService, later ratings)
 * use `client`; components never talk to Supabase directly.
 */
@Injectable({ providedIn: 'root' })
export class SupabaseService {
  readonly client: SupabaseClient = createClient(environment.supabaseUrl, environment.supabaseKey, {
    auth: {
      // Keep the session in localStorage, so a page refresh keeps you logged in.
      persistSession: true,
      // Renew the access token before it expires.
      autoRefreshToken: true,
      // We don't use email links or OAuth redirects, so there's no session in the URL to read.
      detectSessionInUrl: false,
    },
  });
}
