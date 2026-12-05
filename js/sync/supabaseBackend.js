// Adaptador de Supabase: autenticación (Supabase Auth) y datos (tabla records,
// protegida con Row Level Security). En el navegador solo se usa la clave
// pública ("anon" / "publishable"), que está pensada para ser pública: lo que
// cada sesión puede hacer lo deciden las reglas del servidor (supabase/schema.sql).
// La clave service_role NUNCA debe aparecer en el navegador.

let libPromise = null;
function loadLibrary() {
  if (globalThis.supabase?.createClient) return Promise.resolve(globalThis.supabase);
  libPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = new URL('../vendor/supabase.js', import.meta.url).href;
    s.onload = () => resolve(globalThis.supabase);
    s.onerror = () => reject(new Error('No se pudo cargar la librería de Supabase'));
    document.head.append(s);
  });
  return libPromise;
}

const COLUMNS = 'collection,id,data,deleted,modified_at,server_updated_at';

const AUTH_MESSAGES = [
  [/invalid login credentials/i, 'Correo o contraseña incorrectos.'],
  [/email not confirmed/i, 'Confirma tu correo antes de iniciar sesión (revisa tu bandeja de entrada).'],
  [/already registered|already been registered/i, 'Ya existe una cuenta con ese correo. Inicia sesión o recupera el acceso.'],
  [/password should be at least|weak password/i, 'La contraseña es demasiado débil. Usa al menos 10 caracteres.'],
  [/rate limit|too many/i, 'Demasiados intentos. Espera unos minutos.'],
  [/same password|different from the old/i, 'La nueva contraseña debe ser distinta de la anterior.'],
  [/fetch|network/i, 'Sin conexión con el servidor. Inténtalo de nuevo.'],
];

function authError(error) {
  const msg = error?.message || String(error);
  const hit = AUTH_MESSAGES.find(([re]) => re.test(msg));
  const e = new Error(hit ? hit[1] : msg);
  e.status = error?.status;
  return e;
}

function dataError(error) {
  const e = new Error(error.message || 'Error del servidor');
  e.status = error.status;
  e.code = error.code;
  return e;
}

export async function createSupabaseBackend({ url, anonKey }) {
  const lib = await loadLibrary();
  const client = lib.createClient(url, anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce', storageKey: 'caudal-auth' },
  });
  let userId = null;
  const redirectTo = () => `${location.origin}${location.pathname}`;

  const auth = {
    /** cb(event, user) con event: INITIAL_SESSION · SIGNED_IN · SIGNED_OUT · PASSWORD_RECOVERY · USER_UPDATED · TOKEN_REFRESHED */
    onChange(cb) {
      const { data } = client.auth.onAuthStateChange((event, session) => {
        userId = session?.user?.id ?? null;
        // Se difiere para no llamar a Supabase dentro de su propio callback.
        setTimeout(() => cb(event, session?.user ?? null), 0);
      });
      return () => data.subscription.unsubscribe();
    },
    async signUp(email, password) {
      const { data, error } = await client.auth.signUp({ email, password, options: { emailRedirectTo: redirectTo() } });
      if (error) throw authError(error);
      // Si la confirmación de correo está activada no hay sesión hasta confirmar.
      return { needsConfirmation: !data.session };
    },
    async signIn(email, password) {
      const { error } = await client.auth.signInWithPassword({ email, password });
      if (error) throw authError(error);
    },
    async signOut() {
      // scope 'local': cierra la sesión de este dispositivo; las demás siguen abiertas.
      const { error } = await client.auth.signOut({ scope: 'local' });
      if (error && !/session/i.test(error.message)) throw authError(error);
    },
    async sendReset(email) {
      const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: redirectTo() });
      if (error) throw authError(error);
    },
    async updatePassword(password) {
      const { error } = await client.auth.updateUser({ password });
      if (error) throw authError(error);
    },
    async deleteAccount() {
      const { error } = await client.rpc('delete_my_account');
      if (error) throw dataError(error);
      await client.auth.signOut({ scope: 'local' }).catch(() => {});
    },
  };

  const KEYRING_COLS = 'version,key_id,kdf,wrapped_pass,wrapped_recovery';
  const needUser = () => { if (!userId) throw Object.assign(new Error('Sin sesión'), { status: 401 }); };

  const keyring = {
    async get() {
      needUser();
      const { data: row, error } = await client.from('keyrings').select(KEYRING_COLS).maybeSingle();
      if (error) throw dataError(error);
      return row;
    },
    async create(k) {
      needUser();
      const { error } = await client.from('keyrings').insert({ ...k, user_id: userId });
      if (error) throw dataError(error);
    },
    async update(patch) {
      needUser();
      const { error } = await client.from('keyrings').update(patch).eq('user_id', userId);
      if (error) throw dataError(error);
    },
    async remove() {
      needUser();
      const { error } = await client.from('keyrings').delete().eq('user_id', userId);
      if (error) throw dataError(error);
    },
  };

  const data = {
    async deleteAll() {
      needUser();
      const { error } = await client.from('records').delete().eq('user_id', userId);
      if (error) throw dataError(error);
    },
    async push(rows) {
      if (!userId) throw Object.assign(new Error('Sin sesión'), { status: 401 });
      const { error } = await client.from('records').upsert(rows.map((r) => ({ ...r, user_id: userId })), { onConflict: 'user_id,collection,id' });
      if (error) throw dataError(error);
    },
    async pull(since, limit) {
      let q = client.from('records').select(COLUMNS).order('server_updated_at', { ascending: true }).limit(limit);
      if (since) q = q.gt('server_updated_at', since);
      const { data: rows, error } = await q;
      if (error) throw dataError(error);
      return rows;
    },
    subscribe(onRow, onStatus) {
      if (!userId) return () => {};
      const channel = client
        .channel(`records:${userId}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'records', filter: `user_id=eq.${userId}` }, (payload) => {
          if (payload.new && payload.new.collection) onRow(payload.new);
        })
        .subscribe((status) => onStatus(status === 'SUBSCRIBED'));
      return () => { client.removeChannel(channel); };
    },
  };

  return { name: 'Supabase', url, auth, data, keyring };
}
