/* Operational reads only. No SQL, write RPCs, or demo fallback. */
"use strict";

window.ElaraOperationalData = (() => {
  const unavailable = "Función no disponible todavía en operación real.";
  // Source: qa-4546-20261012-r01.sql, frozen legacy baseline (not rule IDs).
  const legacyIds = new Set([
    "90000000-0000-4000-8000-000000000101", "77000000-0000-4000-8000-000000000001",
    "98026310-1aae-4318-9a26-4921729c4005", "b0c6127a-7a4a-492a-9445-ac187fe25526",
    "60000000-0000-4000-8000-000000000001", "60000000-0000-4000-8000-000000000002",
    "60000000-0000-4000-8000-000000000100", "afaa227c-b9a7-4b64-9bfb-7d0267f0b790",
    "70000000-0000-4000-8000-000000000001", "37ad9040-9fc9-47d6-a34f-88533ff3a28d",
    "30000000-0000-4000-8000-000000000001", "4aff1a5a-1db5-4965-a13d-42c058c847f6",
    "71000000-0000-4000-8000-000000000001", "483b3bf5-b344-4843-bd00-4d89723d1bd6",
    "0e2bb293-a45a-4ed0-ba0d-e4a9ee9b4c3a", "3ee48ab5-bde1-41ac-bb02-c63c8266f34c",
    // Explicit baseline relations: QA driver/person, customer, vehicle and second QA cash driver.
    "11000000-0000-4000-8000-000000000001", "40000000-0000-4000-8000-000000000001",
    "50000000-0000-4000-8000-000000000001", "30000000-0000-4000-8000-000000000002",
  ]);
  const relationKeys = ["person_id", "company_id", "customer_id", "driver_id", "vehicle_id",
    "service_id", "service_financial_id", "service_payment_id", "payment_id", "receivable_id",
    "settlement_id", "expense_id", "cash_account_id", "actor_driver_id", "remittance_id",
    "source_cash_account_id", "destination_cash_account_id", "original_movement_id", "cash_count_id"];
  const idKeys = ["id", "receivable_id", "settlement_id", "expense_id", "discrepancy_id", "cash_movement_id", "remittance_id", "service_id"];
  let qaIds = new Set();
  let excludedIds = new Set(legacyIds);
  let collections = {};
  let generation = 0;
  let request = 0;
  const pendingReads = new Map();
  let readScope = null;
  let serverRealScope = false;
  let customerProfileProjection = null;
  function customerProfileProjectionAvailable() {
    const proof=customerProfileProjection;
    return Boolean(proof?.available&&proof.client===window.ElaraSupabase?.client&&proof.endpoint===(proof.client?.supabaseUrl||window.ElaraConfig?.supabase?.url||'')&&proof.scope===scopeIdentity()&&proof.generation===generation&&proof.request===request);
  }
  async function confirmOperationScope() {
    const scope = scopeIdentity(), token = generation;
    const load = window.ElaraSupabase?.getOperationScope;
    if (typeof load !== "function") return; // Older isolated clients use legacy exclusions.
    const result = await load();
    if (scope !== scopeIdentity() || token !== generation) throw new Error("Lectura obsoleta.");
    serverRealScope = result.contract === "0058" && result.enabled === true;
  }
  const identityTables = ["persons", "companies", "customers", "drivers", "vehicles", "cash_accounts",
    "services", "service_assignments", "cash_counts", "cash_discrepancies"];
  // QA exclusions propagate to children, never from a child back to its parent.
  // Cash/assignment QA cannot exclude a service/customer/driver/vehicle parent.
  const viewIdentityTables = {
    dashboard: ["persons", "companies", "customers", "drivers", "vehicles", "services"],
    servicios: ["persons", "companies", "customers", "drivers", "vehicles", "services"],
    clientes: ["persons", "companies", "customers"],
    colaboradores: ["persons", "drivers"],
    vehiculos: ["vehicles", "drivers", "persons"],
  };
  function scopeIdentity() {
    const user = window.ElaraAuth?.getCurrentUser?.();
    return JSON.stringify([user?.id, user?.supabaseUserId, user?.appSessionId,
      window.ElaraAuth?.getActiveContext?.(), window.ElaraConfig?.supabase?.url]);
  }
  function ensureScope() {
    const next = scopeIdentity();
    if (readScope !== null && readScope !== next) reset();
    readScope = next;
    return next;
  }
  function stable(value) {
    if (Array.isArray(value)) return value.map(stable);
    if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])]));
    return value;
  }
  // In-flight reuse only: never retain completed business/QA/financial reads.
  // Navigation, reset, actor, session and context separate pending operations.
  function shareRead(resource, args, load) {
    const scope = ensureScope(), token = generation, ticket = request;
    const key = JSON.stringify([scope, token, ticket, resource, stable(args)]);
    if (pendingReads.has(key)) return pendingReads.get(key);
    const pending = Promise.resolve().then(() => {
      if (scope !== scopeIdentity() || token !== generation || ticket !== request) throw new Error("Lectura obsoleta.");
      return load();
    }).then(value => {
      if (scope !== scopeIdentity() || token !== generation) throw new Error("La sesión cambió durante la lectura.");
      return value;
    }).finally(() => { if (pendingReads.get(key) === pending) pendingReads.delete(key); });
    pendingReads.set(key, pending);
    return pending;
  }
  const escape = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"}[c]));
  const identity = (r) => idKeys.map((k) => r?.[k]).find(Boolean);
  const has = (value) => value !== undefined && value !== null && value !== "" && value !== false;

  function isQaRecord(row = {}) {
    if (serverRealScope) return false; // Server classification/RLS supersedes legacy heuristics.
    const marked = (o) => o && (has(o.qa_run) || has(o.qa_case) || has(o.entity_alias) || o.qa_fixture === true || o.qa_fixture === "true");
    return Boolean(marked(row) || marked(row.metadata) || qaIds.has(identity(row)) ||
      [row.notes, row.internal_notes, row.observations].some((s) =>
        typeof s === "string" && /(?:^|;)\s*(?:qa_run|qa_case|entity_alias)\s*=\s*[^;\s]+|(?:^|;)\s*qa_fixture\s*=\s*true(?:;|$)/i.test(s)));
  }
  function isLegacyQaRecord(row = {}) {
    if (serverRealScope) return false;
    return legacyIds.has(identity(row)) || relationKeys.some((k) => legacyIds.has(row[k]));
  }
  function isOperationalRecord(row = {}) {
    if (serverRealScope) return true;
    return !isQaRecord(row) && !excludedIds.has(identity(row)) &&
      !relationKeys.some((k) => excludedIds.has(row[k])) &&
      !(row.source_type && excludedIds.has(row.source_id));
  }
  function indexRecords(groups) {
    const rows = Object.values(groups).flat();
    for (const row of rows) if (isQaRecord(row) && identity(row)) qaIds.add(identity(row));
    for (const id of qaIds) excludedIds.add(id);
    // Follow child -> parent foreign keys only. Never propagate through created_by,
    // shared settlement rules, or from an assignment back to a reusable vehicle.
    let changed = true;
    while (changed) {
      changed = false;
      for (const row of rows) {
        const id = identity(row);
        if (id && !excludedIds.has(id) && !isOperationalRecord(row)) {
          excludedIds.add(id);
          changed = true;
        }
      }
    }
    return groups;
  }
  function client() {
    if (!window.ElaraAuth?.getCurrentUser?.() || !window.ElaraSupabase?.client) {
      throw new Error("Sesión o cliente Supabase no disponible.");
    }
    return window.ElaraSupabase.client;
  }
  function reset() {
    generation++;
    request++;
    collections = {};
    qaIds = new Set();
    excludedIds = new Set(legacyIds);
    pendingReads.clear();
    readScope = null;
    serverRealScope = false;
    customerProfileProjection = null;
    document.querySelectorAll("[data-operational-panel]").forEach((panel) => panel.replaceChildren());
  }
  function readAll(table, key = "id", scope = null) {
    if(table==='customers')customerProfileProjection=null;
    const filter = scope ? {column: scope.column, values: [...new Set(scope.values)].sort()} : null;
    return shareRead("table", {table, key, filter, pageSize: 500}, () => readAllPages(table, key, filter));
  }
  async function readAllPages(table, key, scope) {
    await confirmOperationScope();
    if (scope && !scope.values.length) return [];
    const readGeneration = generation, readRequest = request, actor = scopeIdentity();
    const profileProof=table==='customers'?{available:false,client:client(),endpoint:client().supabaseUrl||window.ElaraConfig?.supabase?.url||'',scope:actor,generation:readGeneration,request:readRequest}:null;
    if(profileProof)customerProfileProjection=profileProof;
    let profileViewOnly=true;
    const rows = [], seen = new Set();
    let expected;
    for (let offset = 0; offset <= 10000;) {
      // Do not start another page after navigation/session invalidated the read.
      if (readGeneration !== generation || readRequest !== request || actor !== scopeIdentity()) throw new Error("Lectura obsoleta.");
      // 0075 masks only customer-internal observations; base-table column access
      // is denied even when a conductor can legitimately read the customer row.
      const source=table === 'customers' ? 'v_customer_profiles' : table;
      const pageFrom=resource=>{
        // A staged frontend-first rollout may precede 0075. The old-table
        // fallback explicitly omits observations and is ONLY for a missing view.
        const columns=table==='customers'&&resource==='customers'?'id,human_code,customer_type,person_id,company_id,status,billing_notes,preferences,created_at,updated_at,blocked_at,blocked_by,blocked_reason,inactive_at,created_by,updated_by,inactive_by':'*';
        let query=client().from(resource).select(columns,{count:'exact'});
        if(scope)query=query.in(scope.column,scope.values);
        return query.order(key).range(offset,offset+499);
      };
      let response=await pageFrom(source);
      if(table==='customers'&&['PGRST205','42P01'].includes(response.error?.code)){profileViewOnly=false;response=await pageFrom('customers');}
      const {data,error,count}=response;
      if (error) throw new Error(`No se pudo leer ${table}.`);
      if (!Array.isArray(data) || count === null || count === undefined) throw new Error(`Lectura incompleta: ${table}.`);
      if (expected !== undefined && expected !== count) throw new Error("Los datos cambiaron durante la lectura. Reintenta.");
      expected = count;
      for (const row of data) {
        if (!row[key] || seen.has(row[key])) throw new Error(`Paginación inconsistente: ${table}.`);
        seen.add(row[key]);
      }
      rows.push(...data);
      if (rows.length === expected) {
        if(profileProof&&customerProfileProjection===profileProof&&readGeneration===generation&&readRequest===request&&actor===scopeIdentity())profileProof.available=profileViewOnly;
        return rows;
      }
      if (!data.length || rows.length > expected) throw new Error(`Lectura incompleta: ${table}.`);
      offset += data.length;
    }
    throw new Error("No disponible: volumen superior al límite de lectura segura.");
  }
  const readRpcs = new Set(["get_admin_expenses", "get_admin_settlements", "get_admin_cash_movements",
    "get_admin_cash_remittances", "get_admin_cash_discrepancies"]);
  function readRpc(name, args = {}) {
    return shareRead("rpc-pages", {name, args, pageSize: 100}, () => readRpcPages(name, args));
  }
  async function readRpcPages(name, args) {
    if (!readRpcs.has(name)) throw new Error("Contrato de lectura no autorizado.");
    await confirmOperationScope();
    const rows = [], seen = new Set();
    const readGeneration = generation, readRequest = request, actor = scopeIdentity();
    let expected;
    for (let offset = 0; offset <= 10000;) {
      if (readGeneration !== generation || readRequest !== request || actor !== scopeIdentity()) throw new Error("Lectura obsoleta.");
      const {data, error} = await client().rpc(name, {...args, p_limit: 100, p_offset: offset});
      if (error || !Array.isArray(data)) throw new Error(`No se pudo leer ${name}.`);
      const total = data.length ? Number(data[0].total_count) : (expected ?? 0);
      if (!Number.isSafeInteger(total) || total < 0 || (expected !== undefined && total !== expected)) {
        throw new Error("Los datos cambiaron durante la lectura. Reintenta.");
      }
      expected = total;
      for (const row of data) {
        const id = identity(row);
        if (!id || seen.has(id)) throw new Error(`Paginación inconsistente: ${name}.`);
        seen.add(id);
      }
      rows.push(...data);
      if (rows.length === expected) return rows;
      if (!data.length || rows.length > expected) throw new Error(`Lectura incompleta: ${name}.`);
      offset += data.length;
    }
    throw new Error("No disponible: volumen superior al límite de lectura segura.");
  }
  function loadIdentity({tables = identityTables} = {}) {
    return shareRead("identity", {tables: [...tables].sort()}, () => fetchIdentity(tables));
  }
  async function fetchIdentity(tables) {
    const token = generation, ticket = request, actor = scopeIdentity();
    const values = await Promise.all(tables.map((t) => readAll(t)));
    if (token !== generation || ticket !== request || actor !== scopeIdentity()) throw new Error("La sesión o vista cambió durante la lectura.");
    qaIds = new Set();
    excludedIds = new Set(legacyIds);
    collections = indexRecords(Object.fromEntries(tables.map((t, i) => [t, values[i]])));
    return collections;
  }
  const getCollection = (name) => (collections[name] || []).filter(isOperationalRecord);
  function readFinancialCloseSummaries(serviceIds) {
    const ids=[...new Set(serviceIds)].sort();
    if(ids.some(id=>typeof id!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)))return Promise.reject(new Error('Referencia de servicio no válida.'));
    return shareRead('financial-close-summaries',{ids},async()=>{
      const result=new Map();
      if(!ids.length)return result;
      await confirmOperationScope();
      for(let offset=0;offset<ids.length;offset+=100){
        const batch=ids.slice(offset,offset+100);
        const {data,error}=await client().rpc('get_service_financial_close_summaries',{p_service_ids:batch});
        if(error||data?.contract!=='0098'||!Array.isArray(data.items)||data.items.length!==batch.length)throw new Error('Resumen financiero no disponible.');
        for(const row of data.items){
          if(!batch.includes(row.service_id)||result.has(row.service_id)||!['pending','resolved'].includes(row.financial_close)||!Object.hasOwn(row,'no_charge')||![true,false,null].includes(row.no_charge))throw new Error('Resumen financiero incoherente.');
          result.set(row.service_id,row);
        }
      }
      return result;
    });
  }
  async function vehicleOccupancy(ids) {
    return shareRead('vehicle-occupancy', {ids}, async () => {
      const result = new Map();
      for (let i=0;i<ids.length;i+=200) {
        const batch=[...new Set(ids.slice(i,i+200))];
        try {
          const {data,error}=await client().rpc('get_vehicle_occupancy',{p_vehicle_ids:batch});
          if(error || !Array.isArray(data)) continue; // Unknown is never presented as free.
          for(const row of data)if(batch.includes(row.vehicle_id)&&typeof row.occupied==='boolean')result.set(row.vehicle_id,row.occupied);
        } catch (_) { /* Older backend or unavailable read: leave status unknown. */ }
      }
      return result;
    });
  }
  function blocked() {
    window.ElaraNotifications?.showToast(unavailable, "info");
    return false;
  }
  const pageHeaders = Object.freeze({
    dashboard: ['Hola', 'Consulta la actividad y los servicios programados de hoy.'],
    servicios: ['Servicios', 'Gestiona los servicios operativos de ELARA.'],
    clientes: ['Clientes', 'Gestiona la cartera de clientes y sus datos operativos.'],
    colaboradores: ['Conductores', 'Gestiona el equipo conductor, sus datos y vehículos vinculados.'],
    vehiculos: ['Vehículos', 'Gestiona flota, documentación y vínculos con conductores.'],
    caja: ['Caja', 'Control de efectivo, rendiciones y movimientos registrados.'],
    'cuentas-por-cobrar': ['Cuentas por cobrar', 'Consulta deudas confirmadas y cobros registrados por cliente.'],
    gastos: ['Gastos', 'Gastos registrados, pagos y reembolsos. Resumen completo de los registros del filtro, separado por moneda.'],
    liquidaciones: ['Liquidaciones', 'Liquidaciones, participación de conductores y pagos. Importes confirmados por el servidor, separados por moneda.'],
    reportes: ['Reportes', 'Economía y actividad registradas. Análisis por conductor y cliente.'],
    usuarios: ['Usuarios', 'Consulta de usuarios, roles y accesos.'],
    configuracion: ['Configuración', 'Consulta de parámetros y catálogos de ELARA.'],
    'mis-servicios': ['Mis servicios', 'Consulta tus servicios asignados.'],
    historial: ['Historial', 'Servicios realizados por el chofer.'],
    'mis-finanzas': ['Mis finanzas', 'Consulta tus rendiciones y diferencias financieras.'],
    'mis-gastos': ['Mis gastos', 'Gastos adelantados por ti y estado de reembolso.'],
    'mis-liquidaciones': ['Mis liquidaciones', 'Consulta tus periodos, servicios incluidos e importes aprobados o pagados.'],
    'mi-perfil': ['Mi perfil', 'Consulta tu información de perfil.'],
    'mis-reservas': ['Mis reservas', 'Consulta tus reservas de ELARA.'],
  });
  function pageHeader(viewId) { return pageHeaders[viewId]; }
  function setPageHeader(viewId, title, summary) {
    const preset = pageHeaders[viewId];
    for (const [id, text] of [["page-title", title || preset?.[0] || 'ELARA'], ["page-summary", summary || preset?.[1] || 'Consulta tu información operativa de ELARA.']]) {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    }
    const eyebrow = document.getElementById('page-eyebrow');
    if (eyebrow) { eyebrow.hidden = true; eyebrow.textContent = ''; }
  }
  function header(title, viewId, summary) {
    setPageHeader(viewId, viewId === 'dashboard' ? 'Hola' : title, summary);
    const action = document.getElementById("primary-action");
    if (action) { action.hidden = true; action.removeAttribute("data-modal-target"); }
  }
  function panelFor(viewId) {
    const view = document.getElementById(viewId);
    if (!view) throw new Error("Vista no disponible.");
    for (const child of view.children) child.hidden = true;
    let panel = view.querySelector("[data-operational-panel]");
    if (!panel) {
      panel = document.createElement("div");
      panel.setAttribute("data-operational-panel", "");
      panel.className = "panel";
      view.appendChild(panel);
    }
    panel.hidden = false;
    return panel;
  }
  function unavailableView(viewId, title, message = unavailable) {
    header(title, viewId);
    const panel = panelFor(viewId);
    panel.textContent = message;
  }
  function tableHtml(rows, columns, details, rowActions) {
    return `<div style="overflow-x:auto"><table class="data-table"><thead><tr>${columns.map(([label]) => `<th scope="col">${escape(label)}</th>`).join("")}${details ? "<th>Detalle</th>" : ""}${rowActions ? '<th>Acciones</th>' : ''}</tr></thead><tbody>${rows.map((row, i) =>
      `<tr>${columns.map(([, get]) => `<td>${escape(display(typeof get === "function" ? get(row) : row[get]))}</td>`).join("")}${details ? `<td><button type="button" class="button button--secondary" data-operational-detail="${i}">Ver</button></td>` : ""}${rowActions ? `<td>${rowActions(row)}</td>` : ''}</tr>`).join("")}</tbody></table></div>`;
  }
  const display = (v) => v === null || v === undefined || v === "" ? "No disponible" : v;
  function money(rows, field) {
    const currencies = new Set(rows.map((r) => r.currency_code));
    if (rows.some((r) => r[field] === null || r[field] === undefined || !Number.isFinite(Number(r[field])))) return "No disponible";
    if (currencies.size > 1 || (rows.length && ![...currencies][0])) return "No disponible (monedas distintas o sin definir)";
    return new Intl.NumberFormat("es-ES", {style: "currency", currency: [...currencies][0] || "EUR"})
      .format(rows.reduce((sum, r) => sum + Number(r[field]), 0));
  }
  async function show(viewId, spec) {
    ensureScope();
    header(spec.title, viewId, spec.pageSummary);
    const panel = panelFor(viewId);
    const presentation = spec.presentation || {};
    panel.className = presentation.panelClassName || "panel";
    const ticket = ++request, token = generation, actor = scopeIdentity();
    const current = () => ticket === request && token === generation && actor === scopeIdentity();
    panel.innerHTML = '<p role="status">Cargando datos reales…</p>';
    try {
      if (!["superadmin", "administrativo"].includes(window.ElaraAuth?.getActiveContext?.())) {
        throw new Error("Se requiere un contexto administrativo válido.");
      }
      const identityReady = loadIdentity({tables: viewIdentityTables[viewId] || identityTables});
      const parallelLoad = viewId === "dashboard" || spec.parallelLoad;
      // Services waits for identityReady before QA filtering/enrichment. The
      // overview itself is independent and can overlap those fresh QA reads.
      const loading = parallelLoad ? Promise.all([identityReady, spec.load({isCurrent: current, identityReady})]) : null;
      if (!parallelLoad) await identityReady;
      if (!current()) return;
      const loaded = parallelLoad ? (await loading)[1] : await spec.load({isCurrent: current, identityReady});
      if (!current()) return;
      indexRecords({loaded});
      let rows = loaded.filter(isOperationalRecord);
      collections[spec.collection || viewId] = rows;
      let query = "", page = 1;
      const filters = [...(spec.filters || []), ...(spec.defaultFilters === false ? [] : [
        {label: "Estado", value: (r) => r.status || r.operational_status || r.administrative_status || ""},
        {label: "Conductor", value: (r) => r.driver_id || "", text: (r) => r.driver_name || r.driver_display_name ||
          personName(getCollection("drivers").find((d) => d.id === r.driver_id)?.person_id)},
        {label: "Cliente", value: (r) => r.customer_id || "", text: (r) => r.customer_display_name || r.customer_human_code || r.customer_id},
      ])].filter((f) => spec.keepEmptyFilters || rows.some((r) => f.value(r)));
      const selected = new Map();
      const filterControls = filters.map((f, i) => {
          const options = new Map(rows.filter((r) => f.value(r)).map((r) => [f.value(r), f.text ? f.text(r) : f.value(r)]));
          return `<label${presentation.layout || presentation.mount ? ' class="field"' : ''}>${escape(f.label)} <select data-operational-filter="${i}"><option value="">Todos</option>${[...options].map(([value, text]) => `<option value="${escape(value)}">${escape(text)}</option>`).join("")}</select></label>`;
        }).join("");
      const controls = `<p>${escape(spec.notice || unavailable)}</p><p data-operational-summary></p>
        <label>Buscar <input type="search" data-operational-search></label>
        ${filterControls}
        <button type="button" class="button button--secondary" data-operational-retry>Actualizar</button>
        <div data-operational-results></div><p data-operational-page></p>
        <button type="button" data-operational-prev>Anterior</button> <button type="button" data-operational-next>Siguiente</button>
        <div data-operational-detail-content></div>`;
      if (presentation.mount) presentation.mount(panel, {controls});
      else panel.innerHTML = presentation.layout ? presentation.layout({filters: filterControls, notice: escape(spec.notice || unavailable)}) : controls;
      const draw = (preserveDetail = false) => {
        if (!current()) return;
        const filtered = rows.filter((r) => (!spec.grouping || spec.grouping.includes(r)) && filters.every((f, i) => !selected.get(i) || f.value(r) === selected.get(i)) &&
          (spec.searchText ? String(spec.searchText(r)).toLocaleLowerCase("es").includes(query) :
            spec.columns.some(([, key]) => String(typeof key === "function" ? key(r) : r[key] ?? "").toLocaleLowerCase("es").includes(query))));
        if (spec.grouping) filtered.sort(spec.grouping.compare);
        page = Math.max(1, Math.min(page, Math.ceil(filtered.length / 25) || 1));
        const visible = filtered.slice((page - 1) * 25, page * 25);
        const summary = panel.querySelector("[data-operational-summary]");
        if (presentation.summary) summary.innerHTML = presentation.summary(filtered, spec.summary ? spec.summary(filtered) : '');
        else summary.textContent = `Resultados operativos del filtro: ${filtered.length}. ${spec.summary ? spec.summary(filtered) : ""}`;
        const results = panel.querySelector("[data-operational-results]");
        results.innerHTML = visible.length ? (presentation.rows ? presentation.rows(visible) : tableHtml(visible, spec.columns, Boolean(spec.detail), spec.rowActions)) : '<p role="status">No hay registros operativos para este filtro.</p>';
        panel.querySelector("[data-operational-page]").textContent = `Página ${page} de ${Math.ceil(filtered.length / 25) || 1}`;
        panel.querySelector("[data-operational-prev]").disabled = page === 1;
        panel.querySelector("[data-operational-next]").disabled = page * 25 >= filtered.length;
        const detail = panel.querySelector("[data-operational-detail-content]");
        if (!preserveDetail) {
          detail.dataset.request = String(Number(detail.dataset.request || 0) + 1);
          detail.replaceChildren();
        }
        results.onclick = async (event) => {
          const button = event.target.closest("[data-operational-detail]");
          if (!current() || !button || (!spec.detail && !spec.openDetail)) return;
          const detailTicket = (detail.dataset.request = String(Number(detail.dataset.request || 0) + 1));
          if (!spec.openDetail) detail.textContent = "Cargando detalle real…";
          try {
            if (spec.openDetail) {
              const row = visible[Number(button.dataset.operationalDetail)];
              await spec.openDetail(row, {isCurrent:()=>current() && detail.dataset.request === detailTicket});
              return;
            }
            // Details can refer to dependencies outside this module's list.
            await loadIdentity();
            if (!current() || detail.dataset.request !== detailTicket) return;
            const row = visible[Number(button.dataset.operationalDetail)];
            if (!isOperationalRecord(row)) throw new Error("Registro excluido.");
            const html = await spec.detail(row);
            if (current() && detail.dataset.request === detailTicket) detail.innerHTML = html;
          } catch (_) { if (current() && detail.dataset.request === detailTicket) detail.textContent = "No se pudo cargar el detalle. Reintenta."; }
        };
      };
      panel.querySelector("[data-operational-search]").oninput = (event) => { query = event.target.value.trim().toLocaleLowerCase("es"); page = 1; draw(); };
      panel.querySelectorAll('[data-service-group]').forEach(button => {
        button.onclick = () => {
          if (!current() || !spec.grouping) return;
          spec.grouping.select(button.dataset.serviceGroup);
          panel.querySelectorAll('[data-service-group]').forEach(node => node.setAttribute('aria-pressed', String(spec.grouping.value() === node.dataset.serviceGroup)));
          page = 1; draw();
        };
      });
      panel.querySelectorAll("[data-operational-filter]").forEach((select) => {
        select.onchange = () => { selected.set(Number(select.dataset.operationalFilter), select.value); page = 1; draw(); };
      });
      panel.querySelector("[data-operational-prev]").onclick = () => { page--; draw(); };
      panel.querySelector("[data-operational-next]").onclick = () => { page++; draw(); };
      panel.querySelector("[data-operational-retry]").onclick = () => show(viewId, spec);
      draw();
      if (presentation.ready && current()) presentation.ready(rows, {panel, isCurrent: current, redraw: () => { page=1; draw(true); },
        refreshRows: async (isCurrent = () => true) => {
          await loadIdentity({tables: viewIdentityTables[viewId] || identityTables});
          if (!current() || !isCurrent()) throw new Error('Lectura obsoleta.');
          const next = await spec.load({isCurrent: current});
          if (!current() || !isCurrent()) throw new Error('Lectura obsoleta.');
          rows = next.filter(isOperationalRecord);
          collections[spec.collection || viewId] = rows;
          for (const select of panel.querySelectorAll('[data-operational-filter]')) {
            const index=Number(select.dataset.operationalFilter), filter=filters[index], value=selected.get(index)||'';
            const options=new Map(rows.filter(r=>filter.value(r)).map(r=>[filter.value(r),filter.text?filter.text(r):filter.value(r)]));
            if(value&&!options.has(value))options.set(value,[...select.querySelectorAll('option')].find(o=>o.value===value)?.textContent||value);
            select.innerHTML='<option value="">Todos</option>'+[...options].map(([v,label])=>`<option value="${escape(v)}">${escape(label)}</option>`).join('');
            select.value=value;
          }
          draw(true);
        }});
      return true;
    } catch (error) {
      if (!current()) return;
      panel.innerHTML = `<p role="alert">${escape(error.message)} No se muestran datos de demostración.</p><button type="button">Reintentar</button>`;
      panel.querySelector("button").onclick = () => show(viewId, spec);
    }
  }
  function fields(row, labels) {
    return `<dl>${labels.map(([label, key]) => `<dt>${escape(label)}</dt><dd>${escape(display(row[key]))}</dd>`).join("")}</dl>`;
  }
  async function related(table, foreignKey, id) {
    // Full ordered scan, subject to RLS; no partial details silently presented as complete.
    return (await readAll(table)).filter((r) => r[foreignKey] === id && isOperationalRecord(r));
  }
  async function serviceDetail(row) {
    const id = row.service_id;
    if (!isOperationalRecord(row)) throw new Error("Registro excluido.");
    const groups = [
      ["Ubicaciones", "service_locations", [["Tipo", "location_type"], ["Lugar", "label"], ["Dirección", "address"]]],
      ["Asignaciones", "service_assignments", [["Conductor UUID", "driver_id"], ["Vehículo UUID", "vehicle_id"], ["Estado", "assignment_status"]]],
      ["Progreso", "service_driver_progress", [["Estado", "stage"], ["Actualización", "last_update_at"]]],
      ["Cierres", "service_closures", [["UUID", "id"], ["Fecha", "created_at"]]],
      ["Historial", "service_status_history", [["Estado anterior", "from_status"], ["Estado", "to_status"], ["Fecha", "changed_at"]]],
      ["Finanzas", "service_financials", [["Precio", "pricing_status"], ["Total", "total_amount"], ["Pagado", "paid_amount"], ["Pendiente", "pending_amount"], ["Moneda", "currency_code"]]],
    ];
    const values = await Promise.all(groups.map(([, table]) => related(table, "service_id", id)));
    return fields(row, [["UUID", "service_id"], ["Servicio", "human_code"], ["Cliente", "customer_display_name"], ["Estado", "operational_status"], ["Fecha", "scheduled_start_at"]]) + groups.map(([title, , cols], i) => `<h3>${title}</h3>${values[i].length ? tableHtml(values[i], cols) : "<p>Sin registros.</p>"}`).join("");
  }
  async function readDetail(name, arg, id) {
    if (!["get_admin_settlement_detail", "get_admin_expense_detail", "get_admin_cash_remittance_detail", "get_admin_cash_discrepancy_detail"].includes(name)) throw new Error("Detalle no autorizado.");
    const {data, error} = await client().rpc(name, {[arg]: id});
    if (error || !data) throw new Error("Detalle no disponible.");
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || identity(row) !== id || !isOperationalRecord(row)) throw new Error("Detalle no disponible.");
    return row;
  }
  async function checkDriverScope(viewId) {
    const user = window.ElaraAuth?.getCurrentUser?.();
    if (!user?.supabaseUserId || user.driverIdentityStatus !== "resolved" || !user.driverId) {
      unavailableView(viewId, "Portal conductor", "Identidad real del conductor no disponible.");
      return false;
    }
    const token = generation;
    try {
      const tables = ["drivers", "services", "cash_accounts", "cash_movements"];
      const values = await Promise.all(tables.map((table) => readAll(table)));
      if (token !== generation) return false;
      indexRecords(Object.fromEntries(tables.map((table, i) => [table, values[i]])));
      const driver = values[0].find((r) => r.id === user.driverId);
      const contaminatedCash = values[2].some((r) => !isOperationalRecord(r)) || values[3].some((r) => !isOperationalRecord(r));
      if (!driver || !isOperationalRecord(driver) || (viewId === "mis-finanzas" && contaminatedCash)) {
        unavailableView(viewId, "Portal conductor", "No disponible: datos QA/legacy excluidos de operación.");
        return false;
      }
      // Restore existing stable portal markup if this view was previously unavailable.
      const view = document.getElementById(viewId);
      const panel = view?.querySelector("[data-operational-panel]");
      if (panel) { for (const child of view.children) child.hidden = child === panel; }
      return true;
    } catch (_) {
      if (token === generation) unavailableView(viewId, "Portal conductor", "No se pudo comprobar el aislamiento operativo. Reintenta desde la navegación.");
      return false;
    }
  }
  function personName(id) {
    const p = getCollection("persons").find((r) => r.id === id);
    return p ? [p.first_name, p.last_name].filter(Boolean).join(" ") : "No disponible";
  }
  function customerName(row) {
    if (row.customer_type !== "company") return personName(row.person_id);
    const c = getCollection("companies").find((r) => r.id === row.company_id);
    return c?.trade_name || c?.legal_name || "No disponible";
  }
  function serviceLocationText(point = {}) {
    const seen=new Set();
    return [point.label,point.address,point.city].map(v=>String(v||'').trim()).filter(v=>{
      const key=v.toLocaleLowerCase().replace(/\s+/g,' ');if(!v||seen.has(key))return false;seen.add(key);return true;
    }).join(' · ');
  }
  function orderedServiceStops(locations) {
    const seen=new Set();
    return locations.filter(l=>l.location_type==='stop').map(l=>{
      if(!Number.isSafeInteger(l.sort_order)||l.sort_order<1||seen.has(l.sort_order)||!serviceLocationText(l))throw Error('Orden de paradas no válido.');
      seen.add(l.sort_order);return l;
    }).sort((a,b)=>a.sort_order-b.sort_order);
  }
  async function readServiceItineraries(serviceIds) {
    const scope=ensureScope(), token=generation, ticket=request;
    const current=()=>{if(scope!==scopeIdentity()||token!==generation||ticket!==request)throw Error('Lectura obsoleta.');};
    const ids=[...new Set(serviceIds)];
    if(ids.some(id=>!(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id))))throw Error('Identidad de servicio no válida.');
    const result=new Map(ids.map(id=>[id,[]]));
    for(let i=0;i<ids.length;i+=100){
      current();
      const batch=ids.slice(i,i+100),rows=await readAll('service_locations','id',{column:'service_id',values:batch});
      current();
      for(const row of rows){if(!batch.includes(row.service_id))throw Error('Ubicación fuera de la consulta autorizada.');if(isOperationalRecord(row))result.get(row.service_id).push(row);}
    }
    for(const [id,locations]of result)result.set(id,orderedServiceStops(locations));
    return result;
  }
  // Derived labels only: terminal/started operation always wins over assignment history.
  function servicePresentation(row) {
    const operation = {in_progress:['En curso','info'],completed:['Completado','success'],
      cancelled:['Cancelado','danger'],no_show:['No presentado','neutral'],not_performed:['No realizado','neutral']};
    const make=(key,label,tone,action='')=>({key,label,tone,action});
    if(operation[row.operational_status])return make(row.operational_status,...operation[row.operational_status]);
    if(!['pending','confirmed'].includes(row.operational_status))return make('review','Revisión necesaria','danger','Revisar el estado operativo');
    const status=row.presentation_assignment_status || row.assignment_status;
    if(row.presentation_assignment_conflict)return make('review','Revisión necesaria','danger','Actualizar y revisar las asignaciones');
    if(['rejected','expired','reassignment_required'].includes(status))return make(status,
      {rejected:'Asignación rechazada',expired:'Asignación caducada',reassignment_required:'Reasignación requerida'}[status],
      'warning','Revisar y reasignar el servicio');
    if(!row.current_assignment_id&&!row.driver_id)return make('unassigned','Por asignar','warning');
    if(!row.current_assignment_id||!row.driver_id)return make('review','Revisión necesaria','danger','Revisar la asignación incompleta');
    if(status==='pending_acceptance')return make('pending_acceptance','Por aceptar','warning');
    if(status==='accepted')return make('accepted','Confirmado','success');
    return make('review','Revisión necesaria','danger','Revisar el estado de la asignación');
  }
  async function servicePresentationRows(rows,isCurrent=()=>true) {
    const ids=[...new Set(rows.filter(isOperationalRecord).map(r=>r.service_id))], assignments=[];
    for(let i=0;i<ids.length;i+=100){
      assignments.push(...await readAll('service_assignments','id',{column:'service_id',values:ids.slice(i,i+100)}));
      if(!isCurrent())return [];
    }
    indexRecords({presentationAssignments:assignments});
    const byService=new Map();
    for(const a of assignments){if(!byService.has(a.service_id))byService.set(a.service_id,[]);byService.get(a.service_id).push(a);}
    return rows.map(row=>{
      const source=byService.get(row.service_id)||[],history=source.filter(isOperationalRecord);
      const active=history.filter(a=>!a.ended_at&&['pending_acceptance','accepted','reassignment_required'].includes(a.assignment_status));
      const current=active.find(a=>a.id===row.current_assignment_id);
      // If a concurrent read disagrees with the overview, never claim acceptance.
      const conflict=source.some(a=>a.id===row.current_assignment_id&&!isOperationalRecord(a)) || active.length>1 || (history.length>0 && (active.length>0
        ? !current || current.assignment_status!==row.assignment_status || current.driver_id!==row.driver_id
        : Boolean(row.current_assignment_id)));
      const latest=history.slice().sort((a,b)=>Date.parse(b.assigned_at||b.created_at||0)-Date.parse(a.assigned_at||a.created_at||0));
      const tied=latest.length>1&&String(latest[0].assigned_at||latest[0].created_at)===String(latest[1].assigned_at||latest[1].created_at);
      return {...row,presentation_assignment_conflict:conflict||(!row.current_assignment_id&&tied),
        presentation_assignment_status:!row.current_assignment_id&&!tied&&['rejected','expired'].includes(latest[0]?.assignment_status)?latest[0].assignment_status:row.assignment_status};
    });
  }
  // One grouped backend decision during existing loads. Device time never authorizes a start.
  async function attachServiceStartWindows(rows,isCurrent=()=>true) {
    const ids=[...new Set(rows.filter(r=>['pending','confirmed'].includes(r.operational_status)).map(r=>r.service_id||r.id))],windows=new Map();
    const actor=scopeIdentity();
    for(let i=0;i<ids.length;i+=500){
      const batch=ids.slice(i,i+500),{data,error}=await client().rpc('get_service_start_windows',{p_service_ids:batch});
      if(!isCurrent()||actor!==scopeIdentity())throw new Error('Lectura de inicio obsoleta.');
      if(error||data?.contract!=='0106'||typeof data.enabled!=='boolean'||!Number.isInteger(data.max_minutes)||!Number.isFinite(Date.parse(data.as_of))||!Array.isArray(data.services))throw new Error('No se pudo verificar el plazo de inicio.');
      for(const row of data.services){if(!batch.includes(row.service_id)||windows.has(row.service_id)||typeof row.start_blocked!=='boolean'||typeof row.requires_resolution!=='boolean')throw new Error('Plazo de inicio incoherente.');windows.set(row.service_id,{...row,enabled:data.enabled,as_of:data.as_of});}
    }
    return rows.map(row=>!['pending','confirmed'].includes(row.operational_status)?row:{...row,start_window:windows.get(row.service_id||row.id)||{unavailable:true,start_blocked:true,requires_resolution:false}});
  }
  // Auth remains owned by auth.js; discard data when its caller ends a session.
  return Object.freeze({isQaRecord, isLegacyQaRecord, isOperationalRecord, indexRecords, reset,
    readAll, readRpc, shareRead, loadIdentity, getCollection, readFinancialCloseSummaries, customerProfileProjectionAvailable, blocked, unavailableView, show, fields, pageHeader, setPageHeader,
    serviceLocationText, orderedServiceStops, readServiceItineraries, vehicleOccupancy, servicePresentation, servicePresentationRows, attachServiceStartWindows,
    related, serviceDetail, readDetail, checkDriverScope, personName, customerName, money, display, tableHtml});
})();
