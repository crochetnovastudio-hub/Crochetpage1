/**
 * Supabase Database Adapter (Publishable Key Ready)
 * Tables: PRODUCTS & EVENTS
 */

const DB_CONFIG = {
  SUPABASE_URL: 'https://ebwngkxxfrfiibvwlatg.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_PdlHBaSZQqMJMB5eJmTE3A_LSDP2Nf_',

  PRODUCTS_TABLE: 'PRODUCTS',
  EVENTS_TABLE: 'EVENTS',

  CURRENCY_SYMBOL: '₹'
};

const getHeaders = () => {
  const key = DB_CONFIG.SUPABASE_PUBLISHABLE_KEY.trim();
  const headers = {
    apikey: key,
    Accept: 'application/json'
  };

  // Send Authorization: Bearer ONLY for legacy JWT (eyJ...) keys.
  // sb_publishable_ keys must ONLY be sent in the apikey header.
  if (key.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
};

const fetchSupabaseTable = async (tableName, orderCol, ascending = true) => {
  const baseUrl = DB_CONFIG.SUPABASE_URL.replace(/\/+$/, '');
  const dir = ascending ? 'asc' : 'desc';
  const headers = getHeaders();

  let res = await fetch(
    `${baseUrl}/rest/v1/${encodeURIComponent(tableName)}?select=*&order=${orderCol}.${dir}`,
    { headers }
  );

  // Automatic fallback if column casing differs (id vs ID) or table name is lowercase
  if (!res.ok && (res.status === 400 || res.status === 404)) {
    const fallbackTable = res.status === 404 ? tableName.toLowerCase() : tableName;
    res = await fetch(
      `${baseUrl}/rest/v1/${encodeURIComponent(fallbackTable)}?select=*`,
      { headers }
    );
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Supabase ${tableName} error (${res.status}): ${errText}`);
  }

  const rows = await res.json();

  // Guarantee exact ID ordering regardless of Postgres column casing
  return rows.sort((a, b) => {
    const idA = Number(a.ID ?? a.id ?? 0);
    const idB = Number(b.ID ?? b.id ?? 0);
    return ascending ? idA - idB : idB - idA;
  });
};

window.StoreDB = {
  currency: DB_CONFIG.CURRENCY_SYMBOL,

  fetchEvents() {
    // Load events in ID sequence (1st -> last)
    return fetchSupabaseTable(DB_CONFIG.EVENTS_TABLE, 'id', true);
  },

  fetchProducts() {
    // Load products from last ID to 1st ID (newest first)
    return fetchSupabaseTable(DB_CONFIG.PRODUCTS_TABLE, 'ID', false);
  }
};