/*
  Proyecto Atlas / ELARA Transport
  Archivo: supabase.js
  Responsabilidad: cliente unico Supabase para el frontend.
*/

"use strict";

(function initElaraSupabaseClient() {
  const config = window.ElaraConfig?.supabase || {};
  const supabaseGlobal = window.supabase;
  const hasCreateClient = typeof supabaseGlobal?.createClient === "function";
  const isConfigured = Boolean(config.url && config.anonKey && hasCreateClient);
  const client = isConfigured ? supabaseGlobal.createClient(config.url, config.anonKey, config.options || {}) : null;
  let pendingScope = null;
  function identity() {
    const user = window.ElaraAuth?.getCurrentUser?.();
    return JSON.stringify([user?.id, user?.supabaseUserId, user?.appSessionId, window.ElaraAuth?.getActiveContext?.()]);
  }
  function getOperationScope() {
    if (!client) return Promise.reject(new Error("Conexión no disponible."));
    const owner = identity();
    if (pendingScope?.owner === owner) return pendingScope.promise;
    const promise = Promise.resolve().then(() => client.rpc("get_operation_scope_context")).then(({data, error}) => {
      if (owner !== identity()) throw new Error("La sesión cambió durante la consulta.");
      // Compatibility before 0058 is installed, never fallback on network/authorization failures.
      if (error?.code === "PGRST202" || error?.code === "42883") return {contract: "legacy", enabled: false};
      if (error || data?.contract !== "0058" || typeof data.enabled !== "boolean") throw new Error("No se pudo verificar el ámbito operativo.");
      if (!data.enabled) throw new Error("La separación de datos está en preparación. Las operaciones reales aún no están disponibles.");
      return data;
    }).finally(() => { if (pendingScope?.promise === promise) pendingScope = null; });
    pendingScope = {owner, promise};
    return promise;
  }

  if (!isConfigured) {
    console.error("[ELARA Supabase] Cliente no configurado. Revisa config.js y la carga del CDN.");
  }

  window.ElaraSupabase = Object.freeze({
    client,
    getOperationScope,
    getPublicConfig() {
      return {
        url: config.url || "",
        hasAnonKey: Boolean(config.anonKey),
        isConfigured,
      };
    },
    isConfigured() {
      return isConfigured;
    },
  });
})();
