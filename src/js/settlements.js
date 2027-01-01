/*
  Proyecto Atlas / ELARA Transport
  Archivo: settlements.js
  Responsabilidad: lectura administrativa real de Liquidaciones y UI legacy fuera del modo real.
*/

"use strict";

const SETTLEMENTS_PAGE_SIZE = 20;
const SETTLEMENTS_STATUSES = ["Borrador", "Para revisión", "Pendiente de aprobación", "Aprobada", "Pagada", "Anulada"];

let isSettlementsInitialized = false;
let settlementsPage = 1;
let settlementsFilters = getDefaultSettlementsFilters();
let selectedSettlementId = "";
let pendingSettlementAction = null;
let currentSettlementPreview = null;

function initSettlements() {
  // Operational view owns its read-only controls; do not initialize demo handlers.
  return;

  if (isSettlementsInitialized) {
    return;
  }

  renderSettlementsStaticFilters();
  ensureSettlementsModals();
  bindSettlementsEvents();
  isSettlementsInitialized = true;
}

function showSettlements() {
  return showOperationalSettlements();

  if (isRealSettlementMode()) {
    configureRealSettlementFilters();
    setSettlementsText("page-summary", "Consulta de liquidaciones en modo solo lectura.");
  }
  if (!canSettlementAction("settlements:view")) {
    showSettlementsUnavailable("No tienes acceso a Liquidaciones.");
    return;
  }

  setSettlementsText("page-eyebrow", "FINANZAS");
  setSettlementsText("page-title", "Liquidaciones");
  setSettlementsText("page-summary", isRealSettlementMode() ? "Consulta de liquidaciones en modo solo lectura." : "Calcula, revisa y aprueba los importes correspondientes a choferes y colaboradores.");
  configureSettlementsPrimaryAction();
  renderSettlementsView();
}

function renderSettlementsView() {
  if (isRealSettlementMode()) { void loadRealSettlements(); return; }
  populateSettlementDriverFilters();
  updateSettlementsFilterSummary();
  renderSettlementsSummary();
  renderSettlementsList();
}

function renderSettlementsSummary() {
  const container = getSettlementsElement("settlements-summary");

  if (!container) {
    return;
  }

  const summary = window.ElaraSettlementsCore.getSettlementSummary(getSettlementCoreFilters());
  const metrics = [
    ["Borradores", String(summary.drafts), "neutral"],
    ["Para revisión", String(summary.review), "warning"],
    ["Pendientes de aprobación", String(summary.pendingApproval), "warning"],
    ["Aprobadas", String(summary.approved), "success"],
    ["Pagadas", String(summary.paid), "success"],
    ["Importe pendiente", formatSettlementUiMoney(summary.pendingSettlementAmount), "info"],
    ["Servicios incluidos", String(summary.includedServices), "neutral"],
  ];

  container.innerHTML = metrics
    .map(
      ([label, value, tone]) => `
        <article class="summary-card summary-card--${escapeSettlementHtml(tone)}">
          <span>${escapeSettlementHtml(label)}</span>
          <strong>${escapeSettlementHtml(value)}</strong>
        </article>
      `,
    )
    .join("");
}

function renderSettlementsList() {
  const container = getSettlementsElement("settlements-list");
  const pagination = getSettlementsElement("settlements-pagination");

  if (!container || !pagination) {
    return;
  }

  const settlements = getFilteredSettlementsForView();
  const totalPages = Math.max(1, Math.ceil(settlements.length / SETTLEMENTS_PAGE_SIZE));

  if (settlementsPage > totalPages) {
    settlementsPage = totalPages;
  }

  if (!settlements.length) {
    container.innerHTML = '<p class="settlements-empty">No hay liquidaciones que coincidan con los filtros.</p>';
    pagination.innerHTML = "";
    pagination.hidden = true;
    return;
  }

  const start = (settlementsPage - 1) * SETTLEMENTS_PAGE_SIZE;
  const visibleSettlements = settlements.slice(start, start + SETTLEMENTS_PAGE_SIZE);

  container.innerHTML = visibleSettlements.map(renderSettlementRow).join("");
  renderSettlementsPagination(pagination, settlements.length, totalPages);
}

function renderSettlementRow(settlement) {
  const collaborator = getSettlementUiCollaboratorById(settlement.driverId);
  const badge = getSettlementStatusBadge(settlement.status);
  const pendingText = settlement.totals.pendingCollectionAmount
    ? `<small>Pendiente de cobro: ${escapeSettlementHtml(formatSettlementUiMoney(settlement.totals.pendingCollectionAmount))}</small>`
    : "<small>Sin cobros pendientes</small>";
  const paymentDate = settlement.payment?.status === "Pagado" && settlement.payment.paidAt ? `<small>Pagada ${escapeSettlementHtml(formatSettlementUiDate(settlement.payment.paidAt))}</small>` : "";

  return `
    <article class="settlements-row settlements-list-grid">
      <div class="settlements-row__main">
        <strong>${escapeSettlementHtml(settlement.settlementId)}</strong>
        <small>${escapeSettlementHtml(formatSettlementUiDate(settlement.periodStart))} - ${escapeSettlementHtml(formatSettlementUiDate(settlement.periodEnd))}</small>
      </div>
      <div class="settlements-row__stack">
        <strong>${escapeSettlementHtml(collaborator?.name || settlement.driverNameSnapshot || "Conductor")}</strong>
        <small>${escapeSettlementHtml(settlement.driverType)}</small>
      </div>
      <div class="settlements-row__stack">
        <strong>${escapeSettlementHtml(settlement.totals.servicesCount)} servicios</strong>
        ${pendingText}
      </div>
      <strong>${escapeSettlementHtml(formatSettlementUiMoney(settlement.totals.liquidableMargin))}</strong>
      <span>${escapeSettlementHtml(getSettlementPercentageLabel(settlement))}</span>
      <div class="settlements-row__stack">
        <strong>${escapeSettlementHtml(formatSettlementUiMoney(settlement.totals.driverAmount))}</strong>
        ${paymentDate}
      </div>
      <span class="expense-status-badge expense-status-badge--${escapeSettlementHtml(badge)}">${escapeSettlementHtml(settlement.status)}</span>
      <div class="settlements-row__actions">
        <button class="button button--compact button--muted" type="button" data-settlement-detail="${escapeSettlementHtml(settlement.settlementId)}">Detalle</button>
      </div>
    </article>
  `;
}

function renderSettlementsPagination(container, total, totalPages) {
  if (totalPages <= 1) {
    container.innerHTML = "";
    container.hidden = true;
    return;
  }

  container.hidden = false;
  container.innerHTML = `
    <button class="button button--compact button--muted" type="button" data-settlements-page="prev"${settlementsPage <= 1 ? " disabled" : ""}>Anterior</button>
    <span>${escapeSettlementHtml(total)} resultados &middot; Página ${escapeSettlementHtml(settlementsPage)} de ${escapeSettlementHtml(totalPages)}</span>
    <button class="button button--compact button--muted" type="button" data-settlements-page="next"${settlementsPage >= totalPages ? " disabled" : ""}>Siguiente</button>
  `;
}

function renderSettlementsStaticFilters() {
  const statusContainer = getSettlementsElement("settlements-status-filters");

  if (statusContainer) {
    statusContainer.innerHTML = SETTLEMENTS_STATUSES.map(
      (status) => `
        <label class="filter-chip"><input type="checkbox" data-settlement-filter="status" value="${escapeSettlementHtml(status)}" /><span>${escapeSettlementHtml(status)}</span></label>
      `,
    ).join("");
  }
}

function bindSettlementsEvents() {
  getSettlementsElement("settlements-search")?.addEventListener("input", (event) => {
    settlementsFilters.query = event.target.value.trim();
    settlementsPage = 1;
    if (isRealSettlementMode()) {
      clearTimeout(realSettlementSearchTimer);
      realSettlementsState.listRequest += 1;
      realSettlementSearchTimer = setTimeout(() => void loadRealSettlements(), 250);
      return;
    }
    renderSettlementsView();
  });

  ["settlements-filter-from", "settlements-filter-to", "settlements-filter-driver"].forEach((id) => {
    getSettlementsElement(id)?.addEventListener("change", () => {
      settlementsFilters.from = getSettlementInputValue("settlements-filter-from");
      settlementsFilters.to = getSettlementInputValue("settlements-filter-to");
      settlementsFilters.driverId = getSettlementInputValue("settlements-filter-driver");
      settlementsPage = 1;
      renderSettlementsView();
    });
  });

  document.addEventListener("change", handleSettlementsDocumentChange);
  document.addEventListener("click", handleSettlementsDocumentClick);
  document.addEventListener("keydown", handleSettlementsDocumentKeydown);
  window.addEventListener("elara:settlements-updated", handleSettlementsDataUpdated);
  window.addEventListener("elara:auth-session-updated", () => {
    if (realSettlementsState.scope !== realSettlementScope()) {
      invalidateRealSettlements();
      realSettlementsState.scope = "";
      if (isRealSettlementMode() && isSettlementsViewActive()) showSettlements();
    }
  });
}

function handleSettlementsDocumentChange(event) {
  const filterInput = event.target.closest("[data-settlement-filter]");
  const collectionInput = event.target.closest("[data-settlement-collection]");

  if (filterInput) {
    syncSettlementChipFilters();
    settlementsPage = 1;
    renderSettlementsView();
    return;
  }

  if (collectionInput) {
    settlementsFilters.collection = collectionInput.value || "";
    settlementsPage = 1;
    renderSettlementsView();
    return;
  }

  if (event.target.id === "settlement-new-type") {
    populateSettlementPersonSelect();
    updateSettlementSuggestedPeriod();
    renderSettlementPreview();
    return;
  }

  if (["settlement-new-driver", "settlement-new-from", "settlement-new-to"].includes(event.target.id)) {
    if (event.target.id === "settlement-new-driver") {
      updateSettlementSuggestedPeriod();
    }

    renderSettlementPreview();
    return;
  }

  if (event.target.matches("[data-settlement-config-mode]")) {
    updateSettlementConfigRows();
  }
}

function handleSettlementsDocumentClick(event) {
  if (isRealSettlementMode()) {
    const retry = event.target.closest("[data-settlements-retry]");
    if (retry) { void loadRealSettlements(); return; }
    const retryDetail = event.target.closest("[data-settlement-detail-retry]");
    if (retryDetail) { void openRealSettlementDetail(retryDetail.dataset.settlementDetailRetry); return; }
    if (event.target.closest("#primary-action, [data-settlement-config-open], [data-settlement-action]")) {
      event.preventDefault(); return;
    }
  }
  const primaryAction = event.target.closest("#primary-action");

  if (primaryAction && isSettlementsViewActive() && canSettlementAction("settlements:create")) {
    event.preventDefault();
    openSettlementNewModal();
    return;
  }

  const configButton = event.target.closest("[data-settlement-config-open]");

  if (configButton) {
    openSettlementConfigModal();
    return;
  }

  const clearButton = event.target.closest("[data-settlements-clear]");

  if (clearButton) {
    clearSettlementsFilters();
    return;
  }

  const pageButton = event.target.closest("[data-settlements-page]");

  if (pageButton) {
    changeSettlementsPage(pageButton.dataset.settlementsPage);
    return;
  }

  const detailButton = event.target.closest("[data-settlement-detail]");

  if (detailButton) {
    openSettlementDetailModal(detailButton.dataset.settlementDetail);
    return;
  }

  const actionButton = event.target.closest("[data-settlement-action]");

  if (actionButton) {
    handleSettlementAction(actionButton.dataset.settlementAction);
    return;
  }

  const modalClose = event.target.closest("[data-settlement-modal-close]");

  if (modalClose) {
    closeSettlementModal(modalClose.closest(".modal-backdrop"));
    return;
  }

  if (event.target.classList.contains("modal-backdrop") && event.target.dataset.settlementModal === "true") {
    closeSettlementModal(event.target);
  }
}

function handleSettlementsDocumentKeydown(event) {
  if (event.key !== "Escape") {
    return;
  }

  const openModals = Array.from(document.querySelectorAll('[data-settlement-modal="true"]:not([hidden])'));
  const modal = openModals.at(-1);

  if (modal) {
    event.preventDefault();
    event.stopPropagation();
    closeSettlementModal(modal);
  }
}

function handleSettlementsDataUpdated() {
  if (isRealSettlementMode()) { if (isSettlementsViewActive()) void loadRealSettlements(); return; }
  if (!isSettlementsViewActive()) {
    return;
  }

  renderSettlementsView();

  if (selectedSettlementId && !getSettlementUiById(selectedSettlementId)) {
    selectedSettlementId = "";
    closeSettlementModal(getSettlementsElement("settlement-detail-modal"));
  } else if (selectedSettlementId && !getSettlementsElement("settlement-detail-modal")?.hidden) {
    renderSettlementDetail(selectedSettlementId);
  }
}

function configureSettlementsPrimaryAction() {
  if (isRealSettlementMode()) {
    const primary = getSettlementsElement("primary-action");
    if (primary) primary.hidden = true;
    document.querySelectorAll("[data-settlement-config-open]").forEach((button) => { button.hidden = true; });
    return;
  }
  const primaryAction = getSettlementsElement("primary-action");
  const configAction = document.querySelector("[data-settlement-config-open]");

  if (!primaryAction) {
    return;
  }

  primaryAction.textContent = "Generar liquidación";
  primaryAction.hidden = !canSettlementAction("settlements:create");
  primaryAction.removeAttribute("data-modal-open");
  primaryAction.removeAttribute("data-modal-target");

  if (configAction) {
    configAction.hidden = !canSettlementAction("settlements:configureGlobalPercentage");
  }
}

function showSettlementsUnavailable(message) {
  invalidateRealSettlements();
  setSettlementsText("page-eyebrow", "FINANZAS");
  setSettlementsText("page-title", "Liquidaciones");
  setSettlementsText("page-summary", message);

  const primaryAction = getSettlementsElement("primary-action");
  const summary = getSettlementsElement("settlements-summary");
  const list = getSettlementsElement("settlements-list");
  const pagination = getSettlementsElement("settlements-pagination");

  if (primaryAction) primaryAction.hidden = true;
  if (summary) summary.innerHTML = "";
  if (list) list.innerHTML = `<p class="settlements-empty">${escapeSettlementHtml(message)}</p>`;
  if (pagination) pagination.hidden = true;
}

function openSettlementNewModal() {
  if (getSettlementCurrentUser()?.supabaseUserId) return;
  if (!canSettlementAction("settlements:create")) {
    notifySettlement("No tienes permiso para generar liquidaciones.", "error");
    return;
  }

  getSettlementsElement("settlement-new-form")?.reset();
  setSettlementInputValue("settlement-new-notes", "");
  setSettlementFormError("settlement-new-error", "");
  populateSettlementPersonSelect();
  updateSettlementSuggestedPeriod();
  renderSettlementPreview();
  openSettlementModal("settlement-new-modal");
  getSettlementsElement("settlement-new-type")?.focus();
}

function submitSettlementNew(event) {
  if (getSettlementCurrentUser()?.supabaseUserId) { event.preventDefault(); return; }
  event.preventDefault();

  if (!currentSettlementPreview?.driverId) {
    setSettlementFormError("settlement-new-error", "Selecciona una persona válida.");
    notifySettlement("Selecciona una persona válida.", "warning");
    return;
  }

  const result = window.ElaraSettlementsCore.generateSettlementDraft(
    {
      driverId: currentSettlementPreview.driverId,
      periodStart: currentSettlementPreview.periodStart,
      periodEnd: currentSettlementPreview.periodEnd,
      observations: getSettlementInputValue("settlement-new-notes"),
    },
    getSettlementCurrentUser(),
  );

  if (!result.ok) {
    setSettlementFormError("settlement-new-error", result.error || "No se pudo generar la liquidación.");
    notifySettlement(result.error || "No se pudo generar la liquidación.", "error");
    return;
  }

  closeSettlementModal(getSettlementsElement("settlement-new-modal"));
  currentSettlementPreview = null;
  renderSettlementsView();
  notifySettlement("Liquidación generada correctamente.", "success");
}

function renderSettlementPreview() {
  const container = getSettlementsElement("settlement-new-preview");

  if (!container) {
    return;
  }

  const driverId = getSettlementInputValue("settlement-new-driver");
  const periodStart = getSettlementInputValue("settlement-new-from");
  const periodEnd = getSettlementInputValue("settlement-new-to");
  const collaborator = getSettlementUiCollaboratorById(driverId);

  if (!driverId || !periodStart || !periodEnd || !collaborator) {
    currentSettlementPreview = null;
    container.innerHTML = '<p class="modal__hint">Selecciona persona y periodo para calcular la vista previa.</p>';
    return;
  }

  if (periodStart > periodEnd) {
    currentSettlementPreview = null;
    container.innerHTML = '<p class="form-error">La fecha desde no puede ser posterior a la fecha hasta.</p>';
    return;
  }

  const included = getSettlementPreviewItems(driverId, periodStart, periodEnd, true);
  const excluded = getSettlementPreviewExcluded(driverId, periodStart, periodEnd);
  const totals = window.ElaraSettlementsCore.calculateSettlementTotals(included.map((entry) => entry.item));
  const period = window.ElaraSettlementsCore.getSettlementPeriodForDate(collaborator.driverType, periodStart);
  const percentage = getSettlementPreviewPercentage(collaborator, included[0]?.item);
  const pendingCount = included.filter((entry) => entry.item.hasPendingCollection).length;

  currentSettlementPreview = {
    driverId,
    periodStart,
    periodEnd,
    serviceItems: included.map((entry) => entry.item),
  };

  container.innerHTML = `
    <section class="settlement-preview-summary">
      <div><span>Persona</span><strong>${escapeSettlementHtml(collaborator.name)}</strong></div>
      <div><span>Tipo</span><strong>${escapeSettlementHtml(collaborator.driverType)}</strong></div>
      <div><span>Frecuencia</span><strong>${escapeSettlementHtml(period.periodType)}</strong></div>
      <div><span>Servicios elegibles</span><strong>${escapeSettlementHtml(included.length)}</strong></div>
      <div><span>Margen liquidable</span><strong>${escapeSettlementHtml(formatSettlementUiMoney(totals.liquidableMargin))}</strong></div>
      <div><span>Importe persona</span><strong>${escapeSettlementHtml(formatSettlementUiMoney(totals.driverAmount))}</strong></div>
      <div><span>Porcentaje</span><strong>${escapeSettlementHtml(percentage)}</strong></div>
      <div><span>Cobros pendientes</span><strong>${escapeSettlementHtml(pendingCount ? `${pendingCount} servicios` : "Sin pendientes")}</strong></div>
    </section>
    ${renderSettlementPendingNotice(totals)}
    <section class="settlement-preview-section">
      <h3 class="modal__section-title">Servicios elegibles</h3>
      ${included.length ? included.map((entry) => renderSettlementServiceItem(entry.item)).join("") : '<p class="modal__hint">No hay servicios elegibles en este periodo.</p>'}
    </section>
    <section class="settlement-preview-section">
      <h3 class="modal__section-title">Servicios excluidos o en revisión</h3>
      ${excluded.length ? excluded.map(renderSettlementExcludedItem).join("") : '<p class="modal__hint">No hay servicios excluidos detectados.</p>'}
    </section>
  `;
}

function openSettlementDetailModal(settlementId) {
  if (isRealSettlementMode()) { void openRealSettlementDetail(settlementId); return; }
  const settlement = getSettlementUiById(settlementId);

  if (!settlement) {
    notifySettlement("No se encontró la liquidación seleccionada.", "warning");
    return;
  }

  selectedSettlementId = settlement.settlementId;
  renderSettlementDetail(settlement.settlementId);
  openSettlementModal("settlement-detail-modal");
}

function renderSettlementDetail(settlementId) {
  if (isRealSettlementMode()) return;
  const settlement = getSettlementUiById(settlementId);
  const container = getSettlementsElement("settlement-detail-content");
  const actions = getSettlementsElement("settlement-detail-actions");

  if (!settlement || !container || !actions) {
    return;
  }

  const collaborator = getSettlementUiCollaboratorById(settlement.driverId);
  setSettlementsText("settlement-detail-id", settlement.settlementId);
  setSettlementsText("settlement-detail-status", settlement.status);
  container.innerHTML = `
    ${renderSettlementDetailSection("Resumen", [
      ["Persona", collaborator?.name || settlement.driverNameSnapshot || "Conductor"],
      ["Tipo", settlement.driverType],
      ["Periodo", `${formatSettlementUiDate(settlement.periodStart)} - ${formatSettlementUiDate(settlement.periodEnd)}`],
      ["Frecuencia", settlement.periodType],
      ["Creada", formatSettlementUiDateTime(settlement.createdAt)],
      ["Creador", settlement.createdByName || settlement.createdByUserId || "Sistema"],
    ])}
    ${renderSettlementTotalsSection(settlement)}
    ${renderSettlementPaymentSection(settlement)}
    ${renderSettlementPercentageSection(settlement)}
    ${renderSettlementPendingNotice(settlement.totals)}
    ${renderSettlementServicesSection(settlement)}
    ${renderSettlementIncidentsSection(settlement)}
  `;
  actions.innerHTML = renderSettlementDetailActions(settlement);
}

function renderSettlementDetailSection(title, fields) {
  return `
    <section class="settlement-detail-section">
      <h3 class="modal__section-title">${escapeSettlementHtml(title)}</h3>
      <dl class="modal__fields-grid">
        ${fields
          .filter(([, value]) => value !== null && value !== undefined && String(value).trim())
          .map(
            ([label, value]) => `
              <div class="modal__field">
                <dt class="modal__field-label">${escapeSettlementHtml(label)}</dt>
                <dd class="modal__field-value">${escapeSettlementHtml(value)}</dd>
              </div>
            `,
          )
          .join("")}
      </dl>
    </section>
  `;
}

function renderSettlementTotalsSection(settlement) {
  const totals = settlement.totals;
  const items = [
    ["Ingreso bruto", totals.grossIncome],
    ["Descuentos", totals.discounts],
    ["Ingreso neto", totals.netIncome],
    ["Gastos computables", totals.computableExpenses],
    ["Margen liquidable", totals.liquidableMargin],
    ["Importe ELARA", totals.elaraAmount],
    ["Importe persona", totals.driverAmount],
  ];

  return `
    <section class="settlement-detail-section">
      <h3 class="modal__section-title">Totales</h3>
      <div class="settlement-detail-amount-grid">
        ${items.map(([label, value]) => `<div><span>${escapeSettlementHtml(label)}</span><strong>${escapeSettlementHtml(formatSettlementUiMoney(value))}</strong></div>`).join("")}
      </div>
    </section>
  `;
}

function renderSettlementPaymentSection(settlement) {
  const payment = settlement.payment || {};

  if (payment.status === "Pendiente" && settlement.status !== "Pagada") {
    return "";
  }

  const fields = [
    ["Estado", payment.status || "Pendiente"],
    ["Importe", formatSettlementUiMoney(payment.amount || settlement.totals.driverAmount)],
    ["Método", payment.method],
    ["Fecha de pago", formatSettlementUiDateTime(payment.paidAt)],
    ["Registrado por", payment.paidByUserName || payment.paidByName],
    ["Rol", payment.paidByUserRole],
    ["Movimiento Caja", payment.cashMovementId],
    ["Observaciones", payment.observations],
  ];

  if (payment.status === "Anulado") {
    fields.push(
      ["Anulado", formatSettlementUiDateTime(payment.annulledAt)],
      ["Anulado por", payment.annulledByUserName],
      ["Motivo", payment.annulmentReason],
      ["Reversión Caja", payment.reversalCashMovementId],
    );
  }

  return renderSettlementDetailSection("Pago", fields);
}

function renderSettlementPercentageSection(settlement) {
  const snapshot = settlement.percentageSnapshot;
  const label = getSettlementPercentageLabel(settlement);
  const mode = snapshot.mode === "custom" ? "% personalizado" : snapshot.mode === "global" ? "% global" : "configuración global";

  return renderSettlementDetailSection("Porcentaje aplicado", [
    ["Aplicado", label],
    ["Modo", mode],
    ["Snapshot", settlement.snapshotLocked ? "Histórico congelado" : "Borrador recalculable"],
  ]);
}

function renderSettlementServicesSection(settlement) {
  return `
    <section class="settlement-detail-section">
      <h3 class="modal__section-title">Servicios incluidos</h3>
      <div class="settlement-service-list">
        ${settlement.serviceItems.length ? settlement.serviceItems.map(renderSettlementServiceItem).join("") : '<p class="modal__hint">Sin servicios incluidos.</p>'}
      </div>
    </section>
  `;
}

function renderSettlementIncidentsSection(settlement) {
  const blockers = getSettlementApprovalBlockers(settlement);
  const flags = [...settlement.reviewFlags, ...blockers].filter(Boolean);

  if (!flags.length) {
    return "";
  }

  return `
    <section class="settlement-detail-section">
      <h3 class="modal__section-title">Incidencias</h3>
      <div class="settlement-incident-list">
        ${Array.from(new Set(flags))
          .map((flag) => `<article class="settlement-incident"><strong>Revisión</strong><span>${escapeSettlementHtml(flag)}</span><small>${flag.includes("pendiente de cobro") ? "Informativa" : "Bloqueante"}</small></article>`)
          .join("")}
      </div>
    </section>
  `;
}

function renderSettlementDetailActions(settlement) {
  const leftActions = [];
  const rightActions = [];

  if (window.ElaraSettlementsCore.canCancelSettlement(getSettlementCurrentUser(), settlement)) {
    leftActions.push('<button class="button button--compact button--danger" type="button" data-settlement-action="cancel">Anular</button>');
  }

  if (settlement.status === "Borrador") {
    rightActions.push('<button class="button button--compact button--muted" type="button" data-settlement-action="recalculate">Recalcular</button>');
    rightActions.push('<button class="button button--compact" type="button" data-settlement-action="submit">Enviar a aprobación</button>');
  } else if (settlement.status === "Para revisión") {
    rightActions.push('<button class="button button--compact button--muted" type="button" data-settlement-action="recalculate">Recalcular</button>');
    rightActions.push('<button class="button button--compact" type="button" data-settlement-action="resolve">Resolver revisión</button>');
  } else if (settlement.status === "Pendiente de aprobación") {
    rightActions.push('<button class="button button--compact" type="button" data-settlement-action="approve">Aprobar</button>');
    rightActions.push('<button class="button button--compact button--muted" type="button" data-settlement-action="return">Devolver a revisión</button>');
  } else if (settlement.status === "Aprobada") {
    if (window.ElaraSettlementsCore.canPaySettlement(getSettlementCurrentUser(), settlement)) {
      rightActions.push('<button class="button button--compact" type="button" data-settlement-action="pay">Registrar pago</button>');
    }
  } else if (settlement.status === "Pagada") {
    if (window.ElaraSettlementsCore.canAnnulSettlementPayment(getSettlementCurrentUser(), settlement)) {
      leftActions.push('<button class="button button--compact button--danger" type="button" data-settlement-action="annul-payment">Anular pago</button>');
    }
  }

  rightActions.push('<button class="button button--compact button--muted" type="button" data-settlement-modal-close>Cerrar</button>');

  return `
    <div class="expense-detail-actions__group expense-detail-actions__group--left">${leftActions.join("")}</div>
    <div class="expense-detail-actions__group expense-detail-actions__group--right">${rightActions.join("")}</div>
  `;
}

function handleSettlementAction(action) {
  if (getSettlementCurrentUser()?.supabaseUserId) return;
  const settlement = getSettlementUiById(selectedSettlementId);

  if (!settlement) {
    notifySettlement("No se encontró la liquidación seleccionada.", "warning");
    return;
  }

  if (action === "recalculate") {
    const result = window.ElaraSettlementsCore.recalculateSettlementDraft(settlement.settlementId, getSettlementCurrentUser());
    handleSettlementMutationResult(result, "Liquidación recalculada.");
    return;
  }

  if (action === "submit") {
    const result = window.ElaraSettlementsCore.submitSettlementForApproval(settlement.settlementId, getSettlementCurrentUser());
    handleSettlementMutationResult(result, "Liquidación enviada a aprobación.");
    return;
  }

  if (action === "resolve") {
    const result = window.ElaraSettlementsCore.submitSettlementForApproval(settlement.settlementId, getSettlementCurrentUser());
    handleSettlementMutationResult(result, "Liquidación enviada a aprobación.");
    return;
  }

  if (action === "approve") {
    openSettlementActionModal("approve", settlement);
    return;
  }

  if (action === "return") {
    openSettlementActionModal("return", settlement);
    return;
  }

  if (action === "cancel") {
    openSettlementActionModal("cancel", settlement);
    return;
  }

  if (action === "pay") {
    openSettlementPaymentModal(settlement);
    return;
  }

  if (action === "annul-payment") {
    openSettlementPaymentAnnulModal(settlement);
  }
}

function openSettlementActionModal(action, settlement) {
  if (getSettlementCurrentUser()?.supabaseUserId) return;
  pendingSettlementAction = { type: action, settlementId: settlement.settlementId };
  const isApproval = action === "approve";
  const title = { approve: "Aprobar liquidación", return: "Devolver a revisión", cancel: "Anular liquidación" }[action];
  const submitLabel = { approve: "Confirmar aprobación", return: "Devolver a revisión", cancel: "Confirmar anulación" }[action];
  const reasonLabel = action === "approve" ? "Observaciones" : "Motivo *";

  setSettlementsText("settlement-action-title", title);
  setSettlementsText("settlement-action-submit", submitLabel);
  setSettlementsText("settlement-action-reason-label", reasonLabel);
  setSettlementsText("settlement-action-summary-id", settlement.settlementId);
  setSettlementsText("settlement-action-summary-person", getSettlementUiCollaboratorById(settlement.driverId)?.name || settlement.driverNameSnapshot || "Conductor");
  setSettlementsText("settlement-action-summary-amount", formatSettlementUiMoney(settlement.totals.driverAmount));
  setSettlementInputValue("settlement-action-reason", "");
  setSettlementFormError("settlement-action-error", "");
  getSettlementsElement("settlement-action-submit")?.classList.toggle("button--danger", action === "cancel");
  getSettlementsElement("settlement-action-pending")?.toggleAttribute("hidden", !isApproval || !settlement.totals.pendingCollectionAmount);
  setSettlementsText(
    "settlement-action-pending",
    settlement.totals.pendingCollectionAmount
      ? `Incluye ${settlement.serviceItems.filter((item) => item.hasPendingCollection).length} servicios pendientes de cobro por un total de ${formatSettlementUiMoney(settlement.totals.pendingCollectionAmount)}.`
      : "",
  );
  openSettlementModal("settlement-action-modal");
  getSettlementsElement("settlement-action-reason")?.focus();
}

function submitSettlementAction(event) {
  if (getSettlementCurrentUser()?.supabaseUserId) { event.preventDefault(); return; }
  event.preventDefault();

  const settlement = getSettlementUiById(pendingSettlementAction?.settlementId);
  const action = pendingSettlementAction?.type;
  const reason = getSettlementInputValue("settlement-action-reason");
  let result = null;
  let toast = "";

  if (!settlement || !["approve", "return", "cancel"].includes(action)) {
    notifySettlement("No se encontró la liquidación seleccionada.", "warning");
    return;
  }

  if (["return", "cancel"].includes(action) && !reason) {
    setSettlementFormError("settlement-action-error", "El motivo es obligatorio.");
    notifySettlement("El motivo es obligatorio.", "warning");
    return;
  }

  if (action === "approve") {
    result = window.ElaraSettlementsCore.approveSettlement(settlement.settlementId, { notes: reason }, getSettlementCurrentUser());
    toast = "Liquidación aprobada.";
  } else if (action === "return") {
    result = window.ElaraSettlementsCore.returnSettlementToReview(settlement.settlementId, reason, getSettlementCurrentUser());
    toast = "Liquidación devuelta a revisión.";
  } else {
    result = window.ElaraSettlementsCore.cancelSettlement(settlement.settlementId, reason, getSettlementCurrentUser());
    toast = "Liquidación anulada.";
  }

  handleSettlementMutationResult(result, toast);
}

function openSettlementPaymentModal(settlement) {
  if (getSettlementCurrentUser()?.supabaseUserId) return;
  pendingSettlementAction = { type: "pay", settlementId: settlement.settlementId };
  const user = getSettlementCurrentUser() || {};
  const collaborator = getSettlementUiCollaboratorById(settlement.driverId);

  setSettlementsText("settlement-payment-summary-id", settlement.settlementId);
  setSettlementsText("settlement-payment-summary-person", collaborator?.name || settlement.driverNameSnapshot || "Conductor");
  setSettlementsText("settlement-payment-summary-amount", formatSettlementUiMoney(settlement.totals.driverAmount));
  setSettlementsText("settlement-payment-registered-by", `${user.name || "Usuario"} · ${getSettlementActiveContext() || user.role || "-"}`);
  setSettlementInputValue("settlement-payment-method", "");
  setSettlementInputValue("settlement-payment-date", getSettlementTodayValue());
  setSettlementInputValue("settlement-payment-observations", "");
  setSettlementFormError("settlement-payment-error", "");
  openSettlementModal("settlement-payment-modal");
  getSettlementsElement("settlement-payment-method")?.focus();
}

function submitSettlementPayment(event) {
  if (getSettlementCurrentUser()?.supabaseUserId) { event.preventDefault(); return; }
  event.preventDefault();

  const settlement = getSettlementUiById(pendingSettlementAction?.settlementId);
  const method = getSettlementInputValue("settlement-payment-method");
  const paidAt = getSettlementInputValue("settlement-payment-date");

  if (!settlement || pendingSettlementAction?.type !== "pay") {
    notifySettlement("No se encontró la liquidación seleccionada.", "warning");
    return;
  }

  if (!method) {
    setSettlementFormError("settlement-payment-error", "Selecciona un método de pago.");
    notifySettlement("Selecciona un método de pago.", "warning");
    return;
  }

  if (!paidAt) {
    setSettlementFormError("settlement-payment-error", "Indica la fecha de pago.");
    notifySettlement("Indica la fecha de pago.", "warning");
    return;
  }

  const result = window.ElaraSettlementsCore.registerSettlementPayment(
    settlement.settlementId,
    {
      method,
      paidAt,
      observations: getSettlementInputValue("settlement-payment-observations"),
    },
    getSettlementCurrentUser(),
  );

  handleSettlementMutationResult(result, "Pago registrado correctamente.", {
    actionModalId: "settlement-payment-modal",
  });
}

function openSettlementPaymentAnnulModal(settlement) {
  if (getSettlementCurrentUser()?.supabaseUserId) return;
  pendingSettlementAction = { type: "annul-payment", settlementId: settlement.settlementId };
  const collaborator = getSettlementUiCollaboratorById(settlement.driverId);

  setSettlementsText("settlement-payment-annul-summary-id", settlement.settlementId);
  setSettlementsText("settlement-payment-annul-summary-person", collaborator?.name || settlement.driverNameSnapshot || "Conductor");
  setSettlementsText("settlement-payment-annul-summary-amount", formatSettlementUiMoney(settlement.payment?.amount || settlement.totals.driverAmount));
  setSettlementInputValue("settlement-payment-annul-reason", "");
  setSettlementFormError("settlement-payment-annul-error", "");
  openSettlementModal("settlement-payment-annul-modal");
  getSettlementsElement("settlement-payment-annul-reason")?.focus();
}

function submitSettlementPaymentAnnul(event) {
  if (getSettlementCurrentUser()?.supabaseUserId) { event.preventDefault(); return; }
  event.preventDefault();

  const settlement = getSettlementUiById(pendingSettlementAction?.settlementId);
  const reason = getSettlementInputValue("settlement-payment-annul-reason");

  if (!settlement || pendingSettlementAction?.type !== "annul-payment") {
    notifySettlement("No se encontró la liquidación seleccionada.", "warning");
    return;
  }

  if (!reason) {
    setSettlementFormError("settlement-payment-annul-error", "El motivo de anulación es obligatorio.");
    notifySettlement("El motivo de anulación es obligatorio.", "warning");
    return;
  }

  const result = window.ElaraSettlementsCore.annulSettlementPayment(settlement.settlementId, reason, getSettlementCurrentUser());

  handleSettlementMutationResult(result, "Pago anulado correctamente.", {
    actionModalId: "settlement-payment-annul-modal",
  });
}

function handleSettlementMutationResult(result, successToast, options = {}) {
  if (!result?.ok) {
    const errorTarget = options.errorTarget || getSettlementPendingActionErrorTarget();
    setSettlementFormError(errorTarget, [result?.error, ...(result?.warnings || [])].filter(Boolean).join(" "));
    notifySettlement(result?.error || "No se pudo completar la operación.", "error");
    return;
  }

  renderSettlementsView();
  closeSettlementModal(getSettlementsElement(options.actionModalId || "settlement-action-modal"));
  closeSettlementModal(getSettlementsElement("settlement-detail-modal"));
  selectedSettlementId = "";
  pendingSettlementAction = null;
  notifySettlement(successToast, "success");
}

function getSettlementPendingActionErrorTarget() {
  if (pendingSettlementAction?.type === "pay") return "settlement-payment-error";
  if (pendingSettlementAction?.type === "annul-payment") return "settlement-payment-annul-error";
  if (pendingSettlementAction) return "settlement-action-error";
  return "settlement-new-error";
}

function openSettlementConfigModal() {
  if (getSettlementCurrentUser()?.supabaseUserId) return;
  if (!canSettlementAction("settlements:configureGlobalPercentage")) {
    notifySettlement("No tienes permiso para configurar liquidaciones.", "error");
    return;
  }

  const settings = window.ElaraSettlementsCore.getSettlementSettings();
  setSettlementInputValue("settlement-config-internal", settings.internalDriverPercentage);
  setSettlementInputValue("settlement-config-collaborator", settings.collaboratorGlobalElaraPercentage);
  setSettlementsText("settlement-config-internal-frequency", settings.internalDriverFrequency);
  setSettlementsText("settlement-config-collaborator-frequency", settings.collaboratorFrequency);
  renderSettlementConfigCollaborators();
  setSettlementFormError("settlement-config-error", "");
  openSettlementModal("settlement-config-modal");
}

function renderSettlementConfigCollaborators() {
  const container = getSettlementsElement("settlement-config-collaborators");

  if (!container) {
    return;
  }

  container.innerHTML = getSettlementCollaborators()
    .filter((collaborator) => collaborator.driverType === "Colaborador")
    .map((collaborator) => {
      const config = collaborator.settlementConfig || {};
      const mode = config.percentageMode === "custom" ? "custom" : "global";
      const effective = window.ElaraSettlementsCore.getCollaboratorAppliedElaraPercentage(collaborator.id);

      return `
        <article class="settlement-config-row" data-settlement-config-driver="${escapeSettlementHtml(collaborator.id)}">
          <div>
            <strong>${escapeSettlementHtml(collaborator.name)}</strong>
            <small>${escapeSettlementHtml(collaborator.id)}</small>
          </div>
          <label class="field">
            <span>Modo</span>
            <select data-settlement-config-mode>
              <option value="global"${mode === "global" ? " selected" : ""}>% global</option>
              <option value="custom"${mode === "custom" ? " selected" : ""}>% personalizado</option>
            </select>
          </label>
          <label class="field">
            <span>% personalizado ELARA</span>
            <input type="number" min="0" max="100" step="0.01" data-settlement-config-custom value="${escapeSettlementHtml(config.customElaraPercentage ?? "")}"${mode === "global" ? " disabled" : ""} />
          </label>
          <span>${escapeSettlementHtml(effective)} % efectivo</span>
        </article>
      `;
    })
    .join("");
}

function updateSettlementConfigRows() {
  document.querySelectorAll("[data-settlement-config-driver]").forEach((row) => {
    const mode = row.querySelector("[data-settlement-config-mode]")?.value || "global";
    const input = row.querySelector("[data-settlement-config-custom]");

    if (input) {
      input.disabled = mode === "global";
      if (mode === "global") {
        input.value = "";
      }
    }
  });
}

function submitSettlementConfig(event) {
  if (getSettlementCurrentUser()?.supabaseUserId) { event.preventDefault(); return; }
  event.preventDefault();

  const currentUser = getSettlementCurrentUser();
  const collaboratorDrafts = [];

  for (const row of document.querySelectorAll("[data-settlement-config-driver]")) {
    const driverId = row.dataset.settlementConfigDriver;
    const mode = row.querySelector("[data-settlement-config-mode]")?.value || "global";
    const custom = row.querySelector("[data-settlement-config-custom]")?.value || "";

    if (mode === "custom") {
      const percentage = Number(custom);

      if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) {
        setSettlementFormError("settlement-config-error", "Los porcentajes personalizados deben estar entre 0 y 100.");
        notifySettlement("Los porcentajes personalizados deben estar entre 0 y 100.", "warning");
        return;
      }
    }

    collaboratorDrafts.push({ driverId, mode, custom });
  }

  const settingsResult = window.ElaraSettlementsCore.updateSettlementSettings(
    {
      internalDriverPercentage: getSettlementInputValue("settlement-config-internal"),
      collaboratorGlobalElaraPercentage: getSettlementInputValue("settlement-config-collaborator"),
    },
    currentUser,
  );

  if (!settingsResult.ok) {
    setSettlementFormError("settlement-config-error", settingsResult.error);
    notifySettlement(settingsResult.error, "error");
    return;
  }

  for (const draft of collaboratorDrafts) {
    const result = window.ElaraSettlementsCore.updateCollaboratorSettlementConfig(draft.driverId, { percentageMode: draft.mode, customElaraPercentage: draft.custom }, currentUser);

    if (!result.ok) {
      setSettlementFormError("settlement-config-error", result.error);
      notifySettlement(result.error, "error");
      return;
    }
  }

  closeSettlementModal(getSettlementsElement("settlement-config-modal"));
  renderSettlementsView();
  notifySettlement("Configuración de liquidaciones actualizada.", "success");
}

function getSettlementPreviewItems(driverId, periodStart, periodEnd) {
  return getSettlementServices()
    .filter((service) => getSettlementUiServiceDriverId(service) === driverId)
    .filter((service) => {
      const date = normalizeSettlementUiDate(service.date);

      return date >= periodStart && date <= periodEnd;
    })
    .filter((service) => !isServiceAlreadyInSettlement(getSettlementServiceId(service)))
    .map((service) => window.ElaraSettlementsCore.calculateServiceSettlementItem(getSettlementServiceId(service)))
    .filter((result) => result.item && result.ok && result.item.calculationStatus === "Calculable");
}

function getSettlementPreviewExcluded(driverId, periodStart, periodEnd) {
  return getSettlementServices()
    .filter((service) => getSettlementUiServiceDriverId(service) === driverId)
    .map((service) => {
      const serviceId = getSettlementServiceId(service);
      const date = normalizeSettlementUiDate(service.date);
      const reasons = [];

      if (date < periodStart || date > periodEnd) reasons.push("Fuera del periodo");
      if (normalizeSettlementUiText(service.status) !== "finalizado") reasons.push("No Finalizado");
      if (isServiceAlreadyInSettlement(serviceId)) reasons.push("Incluido en otra liquidación");

      const calculation = window.ElaraSettlementsCore.calculateServiceSettlementItem(serviceId);

      if (calculation.errors.length) reasons.push(...calculation.errors);
      if (calculation.warnings.length) reasons.push(...calculation.warnings);

      return {
        serviceId,
        date,
        reasons: Array.from(new Set(reasons)),
      };
    })
    .filter((item) => item.reasons.length);
}

function renderSettlementServiceItem(item) {
  return `
    <article class="settlement-service-item">
      <div>
        <strong>${escapeSettlementHtml(item.serviceId)}</strong>
        <small>${escapeSettlementHtml(formatSettlementUiDate(item.serviceDate))} &middot; Cobro: ${escapeSettlementHtml(item.paymentStatusSnapshot)}</small>
      </div>
      <span>${escapeSettlementHtml(formatSettlementUiMoney(item.basePrice))}</span>
      <span>Gastos ${escapeSettlementHtml(formatSettlementUiMoney(item.approvedComputableExpenses))}</span>
      <span>Margen ${escapeSettlementHtml(formatSettlementUiMoney(item.liquidableMargin))}</span>
      <span>${escapeSettlementHtml(item.appliedPercentage)} %</span>
      <strong>${escapeSettlementHtml(formatSettlementUiMoney(item.driverAmount))}</strong>
      <span class="expense-status-badge expense-status-badge--${item.calculationStatus === "Para revisión" ? "warning" : "success"}">${escapeSettlementHtml(item.calculationStatus)}</span>
    </article>
  `;
}

function renderSettlementExcludedItem(item) {
  return `
    <article class="settlement-excluded-item">
      <strong>${escapeSettlementHtml(item.serviceId)}</strong>
      <span>${escapeSettlementHtml(item.reasons.join(" · "))}</span>
    </article>
  `;
}

function renderSettlementPendingNotice(totals) {
  if (!totals.pendingCollectionAmount) {
    return "";
  }

  return `<p class="settlement-pending-note">Incluye servicios pendientes de cobro por un total de ${escapeSettlementHtml(formatSettlementUiMoney(totals.pendingCollectionAmount))}. Es información, no bloqueo.</p>`;
}

function getSettlementApprovalBlockers(settlement) {
  const blockers = [];

  if (!settlement.serviceItems.length) blockers.push("No hay servicios incluidos.");
  settlement.serviceItems.forEach((item) => {
    if (item.liquidableMargin < 0) blockers.push(`${item.serviceId}: margen liquidable negativo.`);
    if (item.calculationStatus === "Para revisión") blockers.push(`${item.serviceId}: cálculo en revisión.`);
    if (isServiceAlreadyInSettlement(item.serviceId, settlement.settlementId)) blockers.push(`${item.serviceId}: incluido en otra liquidación activa.`);
  });

  return blockers;
}

function getFilteredSettlementsForView() {
  if (!window.ElaraSettlementsCore?.getSettlementById) {
    return [];
  }

  return getSettlementsUiCollection()
    .map((settlement) => window.ElaraSettlementsCore.getSettlementById(settlement.settlementId || settlement.id))
    .filter(Boolean)
    .filter(settlementMatchesFilters)
    .sort((first, second) => second.periodEnd.localeCompare(first.periodEnd) || getSettlementUiTimestamp(second.createdAt) - getSettlementUiTimestamp(first.createdAt));
}

function settlementMatchesFilters(settlement) {
  const collaborator = getSettlementUiCollaboratorById(settlement.driverId);
  const haystack = normalizeSettlementUiText([settlement.settlementId, settlement.driverId, collaborator?.name, settlement.driverNameSnapshot].join(" "));

  if (settlementsFilters.statuses.length && !settlementsFilters.statuses.includes(settlement.status)) return false;
  if (settlementsFilters.driverTypes.length && !settlementsFilters.driverTypes.includes(settlement.driverType)) return false;
  if (settlementsFilters.driverId && settlement.driverId !== settlementsFilters.driverId) return false;
  if (settlementsFilters.from && settlement.periodEnd < settlementsFilters.from) return false;
  if (settlementsFilters.to && settlement.periodStart > settlementsFilters.to) return false;
  if (settlementsFilters.collection === "pending" && !settlement.totals.pendingCollectionAmount) return false;
  if (settlementsFilters.collection === "settled" && settlement.totals.pendingCollectionAmount) return false;
  if (settlementsFilters.query && !haystack.includes(normalizeSettlementUiText(settlementsFilters.query))) return false;

  return true;
}

function syncSettlementChipFilters() {
  settlementsFilters.statuses = getCheckedSettlementValues("status");
  settlementsFilters.driverTypes = getCheckedSettlementValues("driverType");
}

function getCheckedSettlementValues(filterName) {
  return Array.from(document.querySelectorAll(`[data-settlement-filter="${filterName}"]:checked`)).map((input) => input.value).filter(Boolean);
}

function clearSettlementsFilters() {
  settlementsFilters = getDefaultSettlementsFilters();
  settlementsPage = 1;
  setSettlementInputValue("settlements-search", "");
  setSettlementInputValue("settlements-filter-from", "");
  setSettlementInputValue("settlements-filter-to", "");
  setSettlementInputValue("settlements-filter-driver", "");
  document.querySelectorAll("[data-settlement-filter]").forEach((input) => {
    input.checked = false;
  });
  if (isRealSettlementMode()) document.querySelectorAll('[data-settlement-filter][value=""]').forEach((input) => { input.checked = true; });
  const allCollection = document.querySelector('[data-settlement-collection][value=""]');
  if (allCollection) allCollection.checked = true;
  renderSettlementsView();
}

function updateSettlementsFilterSummary() {
  const label = getSettlementsElement("settlements-filter-label");

  if (!label) {
    return;
  }

  const count = settlementsFilters.statuses.length + settlementsFilters.driverTypes.length + (settlementsFilters.from ? 1 : 0) + (settlementsFilters.to ? 1 : 0) + (settlementsFilters.driverId ? 1 : 0) + (settlementsFilters.collection ? 1 : 0) + (settlementsFilters.query ? 1 : 0);
  label.textContent = count ? `Filtro · ${count}` : "Filtro";
}

function changeSettlementsPage(direction) {
  if (isRealSettlementMode()) {
    if (realSettlementsState.loading) return;
    const pages = Math.max(1, Math.ceil(realSettlementsState.total / SETTLEMENTS_PAGE_SIZE));
    settlementsPage = direction === "prev" ? Math.max(1, settlementsPage - 1) : Math.min(pages, settlementsPage + 1);
    void loadRealSettlements(); return;
  }
  const total = getFilteredSettlementsForView().length;
  const totalPages = Math.max(1, Math.ceil(total / SETTLEMENTS_PAGE_SIZE));

  if (direction === "prev") settlementsPage = Math.max(1, settlementsPage - 1);
  if (direction === "next") settlementsPage = Math.min(totalPages, settlementsPage + 1);
  renderSettlementsList();
}

function getSettlementCoreFilters() {
  return {
    statuses: settlementsFilters.statuses,
    driverTypes: settlementsFilters.driverTypes,
    driverId: settlementsFilters.driverId,
    from: settlementsFilters.from,
    to: settlementsFilters.to,
    collection: settlementsFilters.collection,
    query: settlementsFilters.query,
  };
}

function getDefaultSettlementsFilters() {
  return {
    query: "",
    statuses: [],
    driverTypes: [],
    driverId: "",
    from: "",
    to: "",
    collection: "",
  };
}

function populateSettlementDriverFilters() {
  const select = getSettlementsElement("settlements-filter-driver");
  if (!select) return;
  const currentValue = select.value || settlementsFilters.driverId;
  setSettlementSelectOptions("settlements-filter-driver", [["", "Todas las personas"], ...getSettlementCollaborators().map((item) => [item.id, `${item.name} · ${item.driverType}`])], currentValue);
}

function populateSettlementPersonSelect() {
  const type = getSettlementInputValue("settlement-new-type") || "Chofer";
  setSettlementSelectOptions(
    "settlement-new-driver",
    [["", "Seleccionar"], ...getSettlementCollaborators().filter((item) => item.driverType === type).map((item) => [item.id, `${item.name} · ${item.driverType}`])],
    "",
  );
}

function updateSettlementSuggestedPeriod() {
  const driverId = getSettlementInputValue("settlement-new-driver");
  const type = getSettlementInputValue("settlement-new-type") || "Chofer";
  const today = getSettlementTodayValue();
  const period = window.ElaraSettlementsCore.getSettlementPeriodForDate(type, today);

  if (!driverId) {
    setSettlementInputValue("settlement-new-from", period.periodStart);
    setSettlementInputValue("settlement-new-to", period.periodEnd);
    return;
  }

  const collaborator = getSettlementUiCollaboratorById(driverId);
  const suggested = window.ElaraSettlementsCore.getSettlementPeriodForDate(collaborator?.driverType || type, today);
  setSettlementInputValue("settlement-new-from", suggested.periodStart);
  setSettlementInputValue("settlement-new-to", suggested.periodEnd);
}

function getSettlementPreviewPercentage(collaborator, firstItem) {
  if (collaborator.driverType === "Chofer") {
    return `${firstItem?.appliedPercentage ?? window.ElaraSettlementsCore.getSettlementSettings().internalDriverPercentage} % para el chofer`;
  }

  return `${window.ElaraSettlementsCore.getCollaboratorAppliedElaraPercentage(collaborator.id)} % para ELARA`;
}

function getSettlementPercentageLabel(settlement) {
  if (settlement.driverType === "Chofer") {
    return `${settlement.percentageSnapshot.appliedPercentage} % conductor`;
  }

  return `${settlement.percentageSnapshot.appliedPercentage} % ELARA`;
}

function getSettlementStatusBadge(status) {
  return {
    Borrador: "neutral",
    "Para revisión": "warning",
    "Pendiente de aprobación": "warning",
    Aprobada: "success",
    Pagada: "success",
    Anulada: "danger",
  }[status] || "neutral";
}

function getSettlementUiById(settlementId) {
  return window.ElaraSettlementsCore.getSettlementById(settlementId);
}

function getSettlementsUiCollection() {
  return window.ElaraFinanceMock?.settlements || [];
}

function getSettlementCollaborators() {
  return window.ElaraCollaboratorsMock?.collaborators || [];
}

function getSettlementServices() {
  return window.ElaraServicesMock?.services || [];
}

function getSettlementUiCollaboratorById(driverId) {
  return getSettlementCollaborators().find((item) => item.id === driverId) || null;
}

function getSettlementUiServiceDriverId(service) {
  return String(service?.collaboratorId || service?.driverId || service?.assignedCollaboratorId || "").trim();
}

function getSettlementServiceId(service) {
  return String(service?.serviceId || service?.id || "").trim();
}

function isServiceAlreadyInSettlement(serviceId, currentSettlementId = "") {
  return getSettlementsUiCollection().some((settlement) => {
    const normalized = window.ElaraSettlementsCore.getSettlementById(settlement.settlementId || settlement.id);
    if (!normalized || normalized.settlementId === currentSettlementId || normalized.status === "Anulada") return false;
    return ["Borrador", "Para revisión", "Pendiente de aprobación", "Aprobada", "Pagada"].includes(normalized.status) && normalized.serviceItems.some((item) => item.serviceId === serviceId);
  });
}

function setSettlementSelectOptions(id, options, selectedValue = "") {
  const select = getSettlementsElement(id);
  if (!select) return;
  select.innerHTML = options.map(([value, label]) => `<option value="${escapeSettlementHtml(value)}"${value === selectedValue ? " selected" : ""}>${escapeSettlementHtml(label)}</option>`).join("");
}

function ensureSettlementsModals() {
  if (getSettlementsElement("settlement-detail-modal")) {
    return;
  }

  document.body.insertAdjacentHTML(
    "beforeend",
    `
      <div class="modal-backdrop" id="settlement-detail-modal" data-settlement-modal="true" role="dialog" aria-modal="true" aria-labelledby="settlement-detail-title" hidden>
        <section class="modal modal--settlement-detail">
          <header class="modal__header">
            <div>
              <p class="panel__eyebrow">LIQUIDACIÓN</p>
              <h2 id="settlement-detail-title"><span id="settlement-detail-id">-</span></h2>
              <span class="expense-status-badge expense-status-badge--info" id="settlement-detail-status">-</span>
            </div>
            <button class="button button--compact button--muted" type="button" data-settlement-modal-close>Cerrar</button>
          </header>
          <div class="modal__body modal__body--summary settlement-detail-content settlement-detail-modal__body" id="settlement-detail-content"></div>
          <footer class="modal__actions expense-detail-actions settlement-detail-modal__footer" id="settlement-detail-actions"></footer>
        </section>
      </div>

      <div class="modal-backdrop" id="settlement-new-modal" data-settlement-modal="true" role="dialog" aria-modal="true" aria-labelledby="settlement-new-title" hidden>
        <section class="modal modal--settlement-form">
          <header class="modal__header">
            <div>
              <p class="panel__eyebrow">LIQUIDACIONES</p>
              <h2 id="settlement-new-title">Generar liquidación</h2>
            </div>
            <button class="button button--compact button--muted" type="button" data-settlement-modal-close>Cerrar</button>
          </header>
          <form class="settlement-form" id="settlement-new-form" novalidate>
            <div class="modal__body modal__body--summary settlement-form__body">
              <div class="settlement-form-grid">
                <label class="field"><span>Tipo de persona *</span><select id="settlement-new-type"><option value="Chofer">Chofer</option><option value="Colaborador">Colaborador</option></select></label>
                <label class="field"><span>Persona *</span><select id="settlement-new-driver" required></select></label>
                <label class="field"><span>Fecha desde *</span><input id="settlement-new-from" type="date" required /></label>
                <label class="field"><span>Fecha hasta *</span><input id="settlement-new-to" type="date" required /></label>
                <label class="field field--compact-textarea settlement-form-grid__full"><span>Observaciones</span><textarea id="settlement-new-notes" rows="2"></textarea></label>
              </div>
              <div class="settlement-preview" id="settlement-new-preview"></div>
              <p class="form-error" id="settlement-new-error" hidden></p>
            </div>
            <div class="modal__actions settlement-form__actions">
              <button class="button button--compact button--muted" type="button" data-settlement-modal-close>Cancelar</button>
              <button class="button button--compact" type="submit">Crear borrador</button>
            </div>
          </form>
        </section>
      </div>

      <div class="modal-backdrop" id="settlement-action-modal" data-settlement-modal="true" role="dialog" aria-modal="true" aria-labelledby="settlement-action-title" hidden>
        <section class="modal modal--settlement-action">
          <header class="modal__header">
            <div>
              <p class="panel__eyebrow">LIQUIDACIONES</p>
              <h2 id="settlement-action-title">Acción de liquidación</h2>
            </div>
            <button class="button button--compact button--muted" type="button" data-settlement-modal-close>Cerrar</button>
          </header>
          <form class="settlement-form" id="settlement-action-form" novalidate>
            <div class="modal__body modal__body--summary settlement-form__body">
              <div class="expense-review-summary" aria-label="Resumen de liquidación">
                <div><span>ID</span><strong id="settlement-action-summary-id">-</strong></div>
                <div><span>Persona</span><strong id="settlement-action-summary-person">-</strong></div>
                <div><span>Importe persona</span><strong id="settlement-action-summary-amount">-</strong></div>
              </div>
              <p class="settlement-pending-note" id="settlement-action-pending" hidden></p>
              <label class="field field--compact-textarea"><span id="settlement-action-reason-label">Motivo</span><textarea id="settlement-action-reason" rows="3"></textarea></label>
              <p class="form-error" id="settlement-action-error" hidden></p>
            </div>
            <div class="modal__actions settlement-form__actions">
              <button class="button button--compact button--muted" type="button" data-settlement-modal-close>Cancelar</button>
              <button class="button button--compact" type="submit" id="settlement-action-submit">Confirmar</button>
            </div>
          </form>
        </section>
      </div>

      <div class="modal-backdrop" id="settlement-payment-modal" data-settlement-modal="true" role="dialog" aria-modal="true" aria-labelledby="settlement-payment-title" hidden>
        <section class="modal modal--settlement-action">
          <header class="modal__header">
            <div>
              <p class="panel__eyebrow">LIQUIDACIONES</p>
              <h2 id="settlement-payment-title">Registrar pago</h2>
            </div>
            <button class="button button--compact button--muted" type="button" data-settlement-modal-close>Cerrar</button>
          </header>
          <form class="settlement-form" id="settlement-payment-form" novalidate>
            <div class="modal__body modal__body--summary settlement-form__body">
              <div class="expense-review-summary" aria-label="Resumen de liquidación">
                <div><span>ID</span><strong id="settlement-payment-summary-id">-</strong></div>
                <div><span>Persona</span><strong id="settlement-payment-summary-person">-</strong></div>
                <div><span>Importe a pagar</span><strong id="settlement-payment-summary-amount">-</strong></div>
              </div>
              <label class="field">
                <span>Método de pago *</span>
                <select id="settlement-payment-method" required>
                  <option value="">Seleccionar</option>
                  <option value="Transferencia">Transferencia</option>
                  <option value="Efectivo">Efectivo</option>
                </select>
              </label>
              <label class="field">
                <span>Fecha de pago *</span>
                <input id="settlement-payment-date" type="date" required />
              </label>
              <label class="field field--compact-textarea">
                <span>Observaciones</span>
                <textarea id="settlement-payment-observations" rows="3"></textarea>
              </label>
              <p class="settlement-pending-note">Registrado por: <strong id="settlement-payment-registered-by">-</strong></p>
              <p class="form-error" id="settlement-payment-error" hidden></p>
            </div>
            <div class="modal__actions settlement-form__actions">
              <button class="button button--compact button--muted" type="button" data-settlement-modal-close>Cancelar</button>
              <button class="button button--compact" type="submit">Registrar pago</button>
            </div>
          </form>
        </section>
      </div>

      <div class="modal-backdrop" id="settlement-payment-annul-modal" data-settlement-modal="true" role="dialog" aria-modal="true" aria-labelledby="settlement-payment-annul-title" hidden>
        <section class="modal modal--settlement-action">
          <header class="modal__header">
            <div>
              <p class="panel__eyebrow">LIQUIDACIONES</p>
              <h2 id="settlement-payment-annul-title">Anular pago</h2>
            </div>
            <button class="button button--compact button--muted" type="button" data-settlement-modal-close>Cerrar</button>
          </header>
          <form class="settlement-form" id="settlement-payment-annul-form" novalidate>
            <div class="modal__body modal__body--summary settlement-form__body">
              <div class="expense-review-summary" aria-label="Resumen de liquidación">
                <div><span>ID</span><strong id="settlement-payment-annul-summary-id">-</strong></div>
                <div><span>Persona</span><strong id="settlement-payment-annul-summary-person">-</strong></div>
                <div><span>Importe pagado</span><strong id="settlement-payment-annul-summary-amount">-</strong></div>
              </div>
              <p class="modal__hint">Se registrará una entrada de reversión en Caja y la liquidación volverá a Aprobada.</p>
              <label class="field field--compact-textarea">
                <span>Motivo de anulación *</span>
                <textarea id="settlement-payment-annul-reason" rows="3" required></textarea>
              </label>
              <p class="form-error" id="settlement-payment-annul-error" hidden></p>
            </div>
            <div class="modal__actions settlement-form__actions">
              <button class="button button--compact button--muted" type="button" data-settlement-modal-close>Cancelar</button>
              <button class="button button--compact button--danger" type="submit">Confirmar anulación</button>
            </div>
          </form>
        </section>
      </div>

      <div class="modal-backdrop" id="settlement-config-modal" data-settlement-modal="true" role="dialog" aria-modal="true" aria-labelledby="settlement-config-title" hidden>
        <section class="modal modal--settlement-config">
          <header class="modal__header">
            <div>
              <p class="panel__eyebrow">LIQUIDACIONES</p>
              <h2 id="settlement-config-title">Configuración de liquidaciones</h2>
            </div>
            <button class="button button--compact button--muted" type="button" data-settlement-modal-close>Cerrar</button>
          </header>
          <form class="settlement-form" id="settlement-config-form" novalidate>
            <div class="modal__body modal__body--summary settlement-form__body settlement-settings-modal__body">
              <section class="settlement-detail-section">
                <h3 class="modal__section-title">Configuración global</h3>
                <div class="settlement-form-grid">
                  <label class="field"><span>% para chofer interno *</span><input id="settlement-config-internal" type="number" min="0" max="100" step="0.01" required /></label>
                  <label class="field"><span>% ELARA global colaboradores *</span><input id="settlement-config-collaborator" type="number" min="0" max="100" step="0.01" required /></label>
                  <div class="settlement-readonly-box"><span>Frecuencia chofer</span><strong id="settlement-config-internal-frequency">Mensual</strong></div>
                  <div class="settlement-readonly-box"><span>Frecuencia colaborador</span><strong id="settlement-config-collaborator-frequency">Semanal</strong></div>
                </div>
              </section>
              <section class="settlement-detail-section">
                <h3 class="modal__section-title">Configuración individual de colaboradores</h3>
                <div class="settlement-config-list" id="settlement-config-collaborators"></div>
              </section>
              <p class="modal__hint">Los cambios solo afectan liquidaciones futuras. Los snapshots aprobados no se recalculan.</p>
              <p class="form-error" id="settlement-config-error" hidden></p>
            </div>
            <footer class="modal__actions settlement-form__actions settlement-settings-modal__footer">
              <button class="button button--compact button--muted" type="button" data-settlement-modal-close>Cancelar</button>
              <button class="button button--compact" type="submit">Guardar configuración</button>
            </footer>
          </form>
        </section>
      </div>
    `,
  );

  getSettlementsElement("settlement-new-form")?.addEventListener("submit", submitSettlementNew);
  getSettlementsElement("settlement-action-form")?.addEventListener("submit", submitSettlementAction);
  getSettlementsElement("settlement-payment-form")?.addEventListener("submit", submitSettlementPayment);
  getSettlementsElement("settlement-payment-annul-form")?.addEventListener("submit", submitSettlementPaymentAnnul);
  getSettlementsElement("settlement-config-form")?.addEventListener("submit", submitSettlementConfig);
}

function openSettlementModal(id) {
  const modal = getSettlementsElement(id);
  if (modal) modal.hidden = false;
}

function closeSettlementModal(modal) {
  if (modal?.id === "settlement-detail-modal" && isRealSettlementMode()) {
    realSettlementsState.detailRequest += 1;
    selectedSettlementId = "";
  }
  if (!modal) return;
  modal.hidden = true;
  if (modal.id !== "settlement-detail-modal") {
    pendingSettlementAction = null;
  }
}

function canSettlementAction(action) {
  return Boolean(window.ElaraPermissions?.canPerformAction?.(getSettlementActiveContext(), action));
}

function getSettlementActiveContext() {
  return window.ElaraAuth?.getActiveContext?.() || "";
}

function getSettlementCurrentUser() {
  return window.ElaraAuth?.getCurrentUser?.() || null;
}

function isSettlementsViewActive() {
  const view = getSettlementsElement("liquidaciones");

  return Boolean(view && !view.hidden && window.location.hash.replace(/^#\/?/, "") === "liquidaciones");
}

function getSettlementInputValue(id) {
  return getSettlementsElement(id)?.value.trim() || "";
}

function setSettlementInputValue(id, value) {
  const element = getSettlementsElement(id);
  if (element) element.value = value ?? "";
}

function setSettlementFormError(id, message) {
  const element = getSettlementsElement(id);
  if (!element) return;
  element.textContent = message || "";
  element.hidden = !message;
}

function setSettlementsText(id, value) {
  const element = getSettlementsElement(id);
  if (element) element.textContent = value ?? "";
}

function getSettlementsElement(id) {
  return document.getElementById(id);
}

function notifySettlement(message, type = "info") {
  if (window.ElaraNotifications?.showToast) {
    window.ElaraNotifications.showToast(message, type);
  } else if (typeof window.showToast === "function") {
    window.showToast(message, type);
  }
}

function formatSettlementUiMoney(value, currencyCode = "EUR") {
  if (currencyCode === "EUR" && window.ElaraCash?.formatCashMoney) {
    return window.ElaraCash.formatCashMoney(value);
  }

  return new Intl.NumberFormat("es-ES", { style: "currency", currency: currencyCode }).format(Number(value) || 0);
}

function formatSettlementUiDate(value) {
  const normalized = normalizeSettlementUiDate(value);
  if (!normalized) return "Sin fecha";
  const [year, month, day] = normalized.split("-");
  return `${day}/${month}/${year}`;
}

function formatSettlementUiDateTime(value) {
  if (!value) return "Sin fecha";
  if (window.ElaraCash?.formatCashDateTime) return window.ElaraCash.formatCashDateTime(value);
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Sin fecha" : date.toLocaleString("es-ES");
}

function getSettlementUiTimestamp(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

function getSettlementTodayValue() {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
}

function normalizeSettlementUiDate(value) {
  const text = String(value || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return match ? `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}` : "";
}

function normalizeSettlementUiText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

function escapeSettlementHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

window.ElaraSettlements = {
  initSettlements,
  showSettlements,
};


// Administrative read-only branch. No legacy dataset or mutation is used here.
const REAL_SETTLEMENT_STATUS = { draft: "Borrador", generated: "Generada", submitted: "Pendiente de aprobaci\u00f3n", approved: "Aprobada", rejected: "Rechazada", cancelled: "Anulada" };
const REAL_SETTLEMENT_PAYMENT = { unpaid: "Pendiente de pago", partial: "Pago parcial", paid: "Pagada", cancelled: "Pago cancelado" };
const REAL_SETTLEMENT_TYPE = { internal_driver: "Conductor interno", external_collaborator: "Colaborador externo" };
const REAL_SETTLEMENT_FREQUENCY = { monthly: "Mensual", weekly: "Semanal" };
let realSettlementSearchTimer;
const realSettlementsState = { scope: "", listRequest: 0, detailRequest: 0, rows: [], total: 0, loading: false, drivers: [], driverScope: "" };

function isRealSettlementMode() {
  return Boolean(getSettlementCurrentUser()?.supabaseUserId && ["administrativo", "superadmin"].includes(getSettlementActiveContext()));
}
function realSettlementScope() {
  return isRealSettlementMode() ? getSettlementCurrentUser().supabaseUserId + ":" + getSettlementActiveContext() : "";
}
function invalidateRealSettlements() {
  clearTimeout(realSettlementSearchTimer);
  realSettlementsState.listRequest += 1;
  realSettlementsState.detailRequest += 1;
  realSettlementsState.rows = [];
  realSettlementsState.drivers = [];
  realSettlementsState.driverScope = "";
  setSettlementSelectOptions("settlements-filter-driver", [["", "Todos los conductores"]], "");
  realSettlementsState.total = 0;
  realSettlementsState.loading = false;
  selectedSettlementId = "";
  ["settlements-list", "settlements-summary", "settlement-detail-content", "settlement-detail-actions"].forEach((id) => {
    const element = getSettlementsElement(id);
    if (element) element.innerHTML = "";
  });
  const pagination = getSettlementsElement("settlements-pagination");
  if (pagination) { pagination.innerHTML = ""; pagination.hidden = true; }
  document.querySelectorAll('[data-settlement-config-open]').forEach((button) => { button.hidden = true; });
  document.querySelectorAll('[data-settlement-modal="true"]').forEach((modal) => { modal.hidden = true; });
}
function configureRealSettlementFilters() {
  const scope = realSettlementScope();
  if (realSettlementsState.scope === scope) return;
  invalidateRealSettlements();
  realSettlementsState.scope = scope;
  settlementsFilters = getDefaultSettlementsFilters();
  settlementsPage = 1;
  ["settlements-search", "settlements-filter-from", "settlements-filter-to"].forEach((id) => setSettlementInputValue(id, ""));
  const chips = (entries, attribute, name) => entries.map(([value, label]) => '<label class="filter-chip"><input type="radio" name="' + name + '" ' + attribute + ' value="' + escapeSettlementHtml(value) + '"' + (!value ? ' checked' : '') + ' /><span>' + escapeSettlementHtml(label) + '</span></label>').join("");
  const status = getSettlementsElement("settlements-status-filters");
  if (status) status.innerHTML = chips([["", "Todos"], ...Object.entries(REAL_SETTLEMENT_STATUS)], 'data-settlement-filter="status"', "settlements-real-status");
  const typeGroup = document.querySelector('[data-settlement-filter="driverType"]')?.closest(".customer-filter__group");
  if (typeGroup) typeGroup.innerHTML = '<strong>Tipo</strong>' + chips([["", "Todos"], ...Object.entries(REAL_SETTLEMENT_TYPE)], 'data-settlement-filter="driverType"', "settlements-real-type");
  const paymentGroup = document.querySelector("[data-settlement-collection]")?.closest(".customer-filter__group");
  if (paymentGroup) paymentGroup.innerHTML = '<strong>Estado de pago</strong>' + chips([["", "Todos"], ...Object.entries(REAL_SETTLEMENT_PAYMENT)], "data-settlement-collection", "settlements-real-payment");
  const header = document.querySelector("#liquidaciones .settlements-list-header");
  if (header) header.innerHTML = ["Liquidaci\u00f3n", "Persona", "Bruto y deducciones", "Base de c\u00e1lculo", "Porcentaje", "Importes", "Estado / Pago", "Detalle"].map((label) => "<span>" + label + "</span>").join("");
}
async function loadRealSettlementDrivers(client, scope) {
  if (realSettlementsState.driverScope === scope) return;
  const rows = [];
  for (let offset = 0; ; offset += 200) {
    const { data, error } = await client.from("drivers").select("id,human_code,driver_type,person:persons!drivers_person_id_fkey(first_name,last_name)").order("human_code").range(offset, offset + 199);
    if (error) throw error;
    if (realSettlementScope() !== scope) return;
    rows.push(...(Array.isArray(data) ? data : []));
    if (!data || data.length < 200) break;
  }
  realSettlementsState.drivers = rows;
  realSettlementsState.driverScope = scope;
  setSettlementSelectOptions("settlements-filter-driver", [["", "Todos los conductores"], ...rows.map((row) => [row.id, [row.human_code, [row.person?.first_name, row.person?.last_name].filter(Boolean).join(" ")].filter(Boolean).join(" - ")])], settlementsFilters.driverId);
}
function realSettlementMessage(message, retry = false) {
  const list = getSettlementsElement("settlements-list");
  if (list) list.innerHTML = '<p class="settlements-empty" role="status">' + escapeSettlementHtml(message) + '</p>' + (retry ? '<button class="button button--compact button--muted" type="button" data-settlements-retry>Reintentar</button>' : "");
  const pagination = getSettlementsElement("settlements-pagination");
  if (pagination) { pagination.hidden = true; pagination.innerHTML = ""; }
}
async function loadRealSettlements() {
  if (!isRealSettlementMode()) return;
  clearTimeout(realSettlementSearchTimer);
  configureRealSettlementFilters();
  configureSettlementsPrimaryAction();
  updateSettlementsFilterSummary();
  const scope = realSettlementScope();
  const request = ++realSettlementsState.listRequest;
  const client = window.ElaraSupabase?.client;
  realSettlementsState.loading = true;
  realSettlementsState.rows = [];
  realSettlementsState.total = 0;
  const summary = getSettlementsElement("settlements-summary");
  if (summary) summary.innerHTML = "";
  realSettlementMessage("Cargando liquidaciones...");
  try {
    if (!client) throw new Error("El cliente Supabase no est\u00e1 disponible.");
    await loadRealSettlementDrivers(client, scope);
    if (request !== realSettlementsState.listRequest || scope !== realSettlementScope()) return;
    const { data, error } = await client.rpc("get_admin_settlements", {
      p_status: settlementsFilters.statuses[0] || null,
      p_payment_status: settlementsFilters.collection || null,
      p_driver_id: settlementsFilters.driverId || null,
      p_driver_type: settlementsFilters.driverTypes[0] || null,
      p_period_from: settlementsFilters.from || null,
      p_period_to: settlementsFilters.to || null,
      p_search: settlementsFilters.query || null,
      p_limit: SETTLEMENTS_PAGE_SIZE,
      p_offset: (settlementsPage - 1) * SETTLEMENTS_PAGE_SIZE,
    });
    if (request !== realSettlementsState.listRequest || scope !== realSettlementScope()) return;
    if (error) throw error;
    const rows = Array.isArray(data) ? data : [];
    // An empty page has no window count; retry page one after concurrent removals.
    if (!rows.length && settlementsPage > 1) { settlementsPage = 1; void loadRealSettlements(); return; }
    realSettlementsState.rows = rows;
    realSettlementsState.total = Number(rows[0]?.total_count) || 0;
    realSettlementsState.loading = false;
    renderRealSettlementSummary();
    if (!rows.length) { realSettlementMessage("No hay liquidaciones que coincidan con los filtros."); return; }
    const list = getSettlementsElement("settlements-list");
    if (list) list.innerHTML = rows.map(renderRealSettlementRow).join("");
    const pagination = getSettlementsElement("settlements-pagination");
    if (pagination) renderSettlementsPagination(pagination, realSettlementsState.total, Math.ceil(realSettlementsState.total / SETTLEMENTS_PAGE_SIZE));
  } catch (error) {
    if (request !== realSettlementsState.listRequest || scope !== realSettlementScope()) return;
    realSettlementsState.loading = false;
    console.error("[ELARA Settlements] No se pudo cargar el listado real.", { error });
    realSettlementMessage("No se pudieron cargar las liquidaciones.", true);
    notifySettlement("No se pudieron cargar las liquidaciones.", "error");
  }
}
function realSettlementMoney(value, row) { return formatSettlementUiMoney(value, row.currency_code || "EUR"); }
function realSettlementBadge(raw, payment = false) {
  const label = (payment ? REAL_SETTLEMENT_PAYMENT : REAL_SETTLEMENT_STATUS)[raw] || raw || "-";
  const tone = ["paid", "approved"].includes(raw) ? "success" : ["cancelled", "rejected"].includes(raw) ? "danger" : "info";
  return '<span class="expense-status-badge expense-status-badge--' + tone + '">' + escapeSettlementHtml(label) + '</span>';
}
function renderRealSettlementSummary() {
  const container = getSettlementsElement("settlements-summary");
  if (!container) return;
  const rows = realSettlementsState.rows;
  const metrics = [["Resultados del filtro", realSettlementsState.total], ["En esta p\u00e1gina", rows.length], ["Generadas - p\u00e1gina", rows.filter((r) => r.status === "generated").length], ["Aprobadas - p\u00e1gina", rows.filter((r) => r.status === "approved").length], ["Pagadas - p\u00e1gina", rows.filter((r) => r.payment_status === "paid").length], ["Servicios - p\u00e1gina", rows.reduce((n, r) => n + (Number(r.service_item_count) || 0), 0)]];
  const currencies = [...new Set(rows.map((r) => r.currency_code))];
  metrics.push(["Pendiente - p\u00e1gina", currencies.map((currency) => formatSettlementUiMoney(rows.filter((r) => r.currency_code === currency).reduce((n, r) => n + (Number(r.pending_amount) || 0), 0), currency)).join(" - ") || "-"]);
  container.innerHTML = metrics.map(([label, value]) => '<article class="summary-card summary-card--neutral"><span>' + escapeSettlementHtml(label) + '</span><strong>' + escapeSettlementHtml(value) + '</strong></article>').join("");
}
function renderRealSettlementRow(row) {
  const text = escapeSettlementHtml;
  const money = (value) => text(realSettlementMoney(value, row));
  return '<article class="settlements-row settlements-list-grid">' +
    '<div class="settlements-row__main"><strong>' + text(row.human_code) + '</strong><small>' + text(formatSettlementUiDate(row.period_start)) + ' - ' + text(formatSettlementUiDate(row.period_end)) + '</small><small>' + text(REAL_SETTLEMENT_FREQUENCY[row.frequency_snapshot] || row.frequency_snapshot) + ' - ' + text(row.currency_code) + '</small></div>' +
    '<div class="settlements-row__stack"><strong>' + text(row.driver_name) + '</strong><small>' + text(row.driver_human_code) + '</small><small>' + text(REAL_SETTLEMENT_TYPE[row.driver_type_snapshot] || row.driver_type_snapshot) + '</small></div>' +
    '<div class="settlements-row__stack"><strong>Bruto ' + money(row.gross_eligible_amount) + '</strong><small>Deducciones ' + money(row.expense_deduction_amount) + '</small><small>Ajustes ' + money(row.adjustment_amount) + '</small></div>' +
    '<strong>' + money(row.calculation_base_amount) + '</strong><span>' + text(row.driver_percentage) + ' % conductor</span>' +
    '<div class="settlements-row__stack"><strong>Conductor ' + money(row.driver_amount) + '</strong><small>Pagado ' + money(row.paid_amount) + '</small><small>Pendiente ' + money(row.pending_amount) + '</small></div>' +
    '<div class="settlements-row__stack"><small>Estado</small>' + realSettlementBadge(row.status) + '<small>Pago</small>' + realSettlementBadge(row.payment_status, true) + '</div>' +
    '<div class="settlements-row__actions"><button class="button button--compact button--muted" type="button" data-settlement-detail="' + text(row.settlement_id) + '">Detalle</button></div></article>';
}
async function openRealSettlementDetail(id) {
  if (!isRealSettlementMode()) return;
  const scope = realSettlementScope();
  const request = ++realSettlementsState.detailRequest;
  selectedSettlementId = id;
  setSettlementsText("settlement-detail-id", "Liquidaci\u00f3n");
  setSettlementsText("settlement-detail-status", "Cargando...");
  const content = getSettlementsElement("settlement-detail-content");
  const actions = getSettlementsElement("settlement-detail-actions");
  if (actions) { actions.innerHTML = ""; actions.hidden = true; }
  if (content) content.innerHTML = '<p role="status">Cargando detalle...</p>';
  openSettlementModal("settlement-detail-modal");
  try {
    const client = window.ElaraSupabase?.client;
    if (!client) throw new Error("El cliente Supabase no est\u00e1 disponible.");
    const { data, error } = await client.rpc("get_admin_settlement_detail", { p_settlement_id: id });
    if (request !== realSettlementsState.detailRequest || scope !== realSettlementScope() || selectedSettlementId !== id) return;
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : null;
    if (!row) throw new Error("No se encontr\u00f3 la liquidaci\u00f3n.");
    setSettlementsText("settlement-detail-id", row.human_code);
    setSettlementsText("settlement-detail-status", REAL_SETTLEMENT_STATUS[row.status] || row.status);
    if (content) content.innerHTML = renderRealSettlementDetail(row);
  } catch (error) {
    if (request !== realSettlementsState.detailRequest || scope !== realSettlementScope() || selectedSettlementId !== id) return;
    console.error("[ELARA Settlements] No se pudo cargar el detalle real.", { error });
    setSettlementsText("settlement-detail-status", "Error de carga");
    if (content) content.innerHTML = '<p role="status">No se pudo cargar el detalle.</p><button class="button button--compact button--muted" type="button" data-settlement-detail-retry="' + escapeSettlementHtml(id) + '">Reintentar</button>';
    notifySettlement("No se pudo cargar el detalle.", "error");
  }
}
function renderRealSettlementDetail(row) {
  const money = (value) => realSettlementMoney(value, row);
  const section = renderSettlementDetailSection;
  const actor = (value) => value?.name || value?.human_code || value?.id || "-";
  const itemTypes = { service_income: "Ingreso de servicio", expense_deduction: "Deducci\u00f3n de gasto", positive_adjustment: "Ajuste positivo", negative_adjustment: "Ajuste negativo", other: "Otro" };
  const items = (Array.isArray(row.items) ? row.items : []).map((item) => section(itemTypes[item.item_type] || item.item_type, [
    ["Referencia", item.service_human_code || item.expense_human_code || item.source_reference], ["Descripci\u00f3n", item.description],
    ["Bruto", money(item.gross_amount)], ["Elegible", money(item.eligible_amount)], ["Deducci\u00f3n", money(item.deduction_amount)], ["Ajuste", money(item.adjustment_amount)],
    ["Porcentaje conductor", item.driver_percentage_snapshot + " %"], ["Porcentaje ELARA", item.elara_percentage_snapshot + " %"],
    ["Importe conductor", money(item.driver_amount_snapshot)], ["Importe ELARA", money(item.elara_amount_snapshot)],
  ])).join("");
  const methods = { cash: "Efectivo", bank_transfer: "Transferencia", card: "Tarjeta", other: "Otro" };
  const paymentStatuses = { pending: "Pendiente", completed: "Completado", failed: "Fallido", cancelled: "Cancelado", reversed: "Revertido" };
  const payments = (Array.isArray(row.payments) ? row.payments : []).map((payment) => section(payment.human_code || "Pago", [
    ["Importe", formatSettlementUiMoney(payment.amount, payment.currency_code || row.currency_code)], ["Estado", paymentStatuses[payment.payment_status] || payment.payment_status],
    ["M\u00e9todo", methods[payment.payment_method] || payment.payment_method], ["Cuenta", payment.cash_account_name || payment.cash_account_id],
    ["Fecha", payment.paid_at ? formatSettlementUiDateTime(payment.paid_at) : "-"], ["Notas", payment.notes], ["Actor", actor(payment.created_by_actor)],
  ])).join("");
  const history = (Array.isArray(row.history) ? row.history : []).map((entry) => section("Transici\u00f3n", [
    ["Desde", REAL_SETTLEMENT_STATUS[entry.from_status] || entry.from_status || "Inicio"], ["Hasta", REAL_SETTLEMENT_STATUS[entry.to_status] || entry.to_status],
    ["Fecha", formatSettlementUiDateTime(entry.changed_at)], ["Actor", actor(entry.changed_by_actor)], ["Motivo", entry.reason],
  ])).join("");
  return section("Resumen", [["C\u00f3digo", row.human_code], ["Conductor", [row.driver_human_code, row.driver_name].filter(Boolean).join(" - ")],
    ["Tipo", REAL_SETTLEMENT_TYPE[row.driver_type_snapshot] || row.driver_type_snapshot], ["Periodo", formatSettlementUiDate(row.period_start) + " - " + formatSettlementUiDate(row.period_end)],
    ["Frecuencia", REAL_SETTLEMENT_FREQUENCY[row.frequency_snapshot] || row.frequency_snapshot], ["M\u00e9todo de c\u00e1lculo", row.calculation_method_snapshot === "driver_share" ? "Participaci\u00f3n del conductor" : row.calculation_method_snapshot === "elara_commission" ? "Comisi\u00f3n ELARA" : row.calculation_method_snapshot],
    ["Estado", REAL_SETTLEMENT_STATUS[row.status] || row.status], ["Pago", REAL_SETTLEMENT_PAYMENT[row.payment_status] || row.payment_status], ["Moneda", row.currency_code]]) +
    section("C\u00e1lculo", [["Bruto elegible", money(row.gross_eligible_amount)], ["Deducciones", money(row.expense_deduction_amount)], ["Ajustes", money(row.adjustment_amount)], ["Base de c\u00e1lculo", money(row.calculation_base_amount)],
      ["Porcentaje conductor", row.driver_percentage + " %"], ["Porcentaje ELARA", row.elara_percentage + " %"], ["Importe conductor", money(row.driver_amount)], ["Importe ELARA", money(row.elara_amount)], ["Pagado", money(row.paid_amount)], ["Pendiente", money(row.pending_amount)]]) +
    '<section class="settlement-detail-section"><h3 class="modal__section-title">Items</h3>' + (items || '<p>No hay items registrados.</p>') + '</section>' +
    '<section class="settlement-detail-section"><h3 class="modal__section-title">Pagos</h3>' + (payments || '<p>No hay pagos registrados.</p>') + '</section>' +
    '<section class="settlement-detail-section"><h3 class="modal__section-title">Historial</h3>' + (history || '<p>No hay historial registrado.</p>') + '</section>' +
    section("Notas", [["Notas", row.notes], ["Notas internas", row.internal_notes]]);
}

// Read-only operational route. Legacy renderer below/above is retained for demo dependencies.
function showOperationalSettlements() {
  if(window.ElaraMonthlySettlements)return window.ElaraMonthlySettlements.showAdmin();
  return window.ElaraSettlementAdmin.show();

  const op = window.ElaraOperationalData;
  if (!op) throw new Error('Lectura operativa no disponible.');
  return op.show('liquidaciones', {title: 'Liquidaciones', load: () => op.readRpc('get_admin_settlements'),
columns: [['Liquidación','human_code'],['Conductor','driver_name'],['Tipo','driver_type_snapshot'],['Desde','period_start'],['Hasta','period_end'],['Estado','status'],['Pago','payment_status'],['Pendiente','pending_amount'],['Moneda','currency_code']],
summary: rows=>'Pendiente global del filtro: '+op.money(rows,'pending_amount'),
detail: async r=> { const d=await op.readDetail('get_admin_settlement_detail','p_settlement_id',r.settlement_id); return op.fields(d.settlement||d,[['UUID','settlement_id'],['Estado','status'],['Notas','notes'],['Pagado','paid_amount'],['Pendiente','pending_amount'],['Moneda','currency_code']]); }});
}

// Current contracts own economics and workflow. Historical handlers remain uninitialized.
window.ElaraSettlementAdmin=(()=>{
  const op=()=>window.ElaraOperationalData,esc=escapeSettlementHtml,section=renderSettlementDetailSection;
  const labels={draft:'Borrador',generated:'Generada',submitted:'En revisión',approved:'Aprobada',rejected:'Rechazada',cancelled:'Anulada',unpaid:'Sin pagar',partial:'Pago parcial',paid:'Sin saldo pendiente',completed:'Registrado',pending:'Pendiente',failed:'Fallido',reversed:'Revertido',internal_driver:'Conductor interno',external_collaborator:'Colaborador externo',monthly:'Mensual',weekly:'Semanal',cash:'Efectivo',bank_transfer:'Transferencia',card:'Tarjeta',other:'Otro',driver_share:'Participación del conductor',elara_commission:'Comisión ELARA',service_income:'Servicio incluido',expense_deduction:'Deducción de gasto',positive_adjustment:'Ajuste positivo',negative_adjustment:'Ajuste negativo'};
  const titles={generate:'Generar liquidación',submit:'Enviar a revisión',approve:'Aprobar liquidación',reject:'Rechazar liquidación',pay:'Pagar saldo en efectivo',cancel:'Anular liquidación',cancelApproved:'Anular liquidación aprobada'};
  const uuid=v=>/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v||'');
  const minor=v=>{const m=/^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(v??''));return m?(m[1]?-1n:1n)*(BigInt(m[2])*100n+BigInt((m[3]||'').padEnd(2,'0'))):null;};
  const money=(v,c)=>{let n=typeof v==='bigint'?v:minor(v);if(n===null||!/^[A-Z]{3}$/.test(c||''))return 'Sin información disponible';const sign=n<0n?'-':'';if(n<0n)n=-n;return sign+new Intl.NumberFormat('es-ES',{useGrouping:'always'}).format(n/100n)+','+String(n%100n).padStart(2,'0')+' '+(c==='EUR'?'\u20ac':c);};
  const label=v=>labels[v]||v||'Sin información disponible';
  const percent=v=>v!=null&&/^\d+(?:\.\d+)?$/.test(String(v))?String(v).replace('.',',')+' %':'Sin porcentaje confirmado';
  function date(v){if(!v)return 'Sin fecha';if(/^\d{4}-\d{2}-\d{2}$/.test(v))return v.slice(8)+'/'+v.slice(5,7)+'/'+v.slice(0,4);const d=new Date(v);return Number.isNaN(d.getTime())?'Sin fecha':new Intl.DateTimeFormat('es-ES',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Madrid'}).format(d);}
  function day(v){return /^\d{4}-\d{2}-\d{2}$/.test(v||'')&&!Number.isNaN(new Date(v+'T12:00:00Z').getTime())&&new Date(v+'T12:00:00Z').toISOString().slice(0,10)===v;}
  let elements=null,view=null,ticket=0,bound=false,busy=false;
  const scope=()=>{const a=window.ElaraAuth,u=a?.getCurrentUser?.();return (u?.supabaseUserId||u?.id||'')+'/'+a?.getActiveContext?.();};
  const admin=()=>['administrativo','superadmin'].includes(window.ElaraAuth?.getActiveContext?.());
  const visible=()=>!document.getElementById('liquidaciones').hidden;
  const current=()=>Boolean(view?.isCurrent()&&view.scope===scope()&&admin()&&visible());
  const economicAmounts=['gross','taxable_base','output_vat','collaborator_base','input_vat','collaborator_payable','net_margin','gross_retained'];
  function economicSource(value){
    if(value.net_model_version===undefined)return uuid(value.agreement_id);
    const original=minor(value.original_economic_amount),adjustment=minor(value.economic_adjustment_amount),payable=minor(value.version===4?value.driver_payable:value.collaborator_payable);
    return value.net_model_version===1&&value.agreement_id===null&&value.economic_basis==='final_price_inclusive'&&
      [1,2,3,4].includes(value.original_calculation_version)&&original!==null&&original>=0n&&adjustment!==null&&payable!==null&&payable-original===adjustment&&
      uuid(value.policy_rule_id)&&value.agreement_selection_version===2&&
      ((value.percentage_source==='settlement_rule'&&value.rule_id===value.policy_rule_id&&value.override_id===null)||
       (value.percentage_source==='driver_override'&&uuid(value.override_id)&&value.rule_id===null));
  }
  function economicSnapshot(value,item=false){
    const invalid=()=>{throw Error('No se pudo confirmar el desglose económico v3. Actualiza la liquidación.');};
    if(!value||Array.isArray(value)||Number(value.version)!==3||economicAmounts.some(k=>minor(value[k])===null||minor(value[k])<0n))invalid();
    const n=k=>minor(value[k]);
    if(n('gross')!==n('taxable_base')+n('output_vat')||n('collaborator_payable')!==n('collaborator_base')+n('input_vat')||
      n('net_margin')!==n('taxable_base')-n('collaborator_base')||n('gross_retained')!==n('gross')-n('collaborator_payable'))invalid();
    if(item){
      const percentages=['output_vat_percentage','input_vat_percentage','collaborator_percentage','minimum_margin_percentage'];
      if(!economicSource(value)||value.input_vat_deductible!==true||percentages.some(k=>!/^\d+(?:\.\d{1,4})?$/.test(String(value[k]??''))||Number(value[k])>100)||
        Number(value.minimum_margin_percentage)<10||minor(value.minimum_margin_amount)===null||minor(value.minimum_margin_amount)<0n||n('net_margin')<minor(value.minimum_margin_amount))invalid();
    }else if(!Number.isSafeInteger(Number(value.v3_service_count))||value.v3_service_count===null||value.v3_service_count===''||Number(value.v3_service_count)<0)invalid();
    return value;
  }
  function economicFields(value,currency,item=false){
    return [['Bruto facturado al cliente',money(value.gross,currency)],['Base imponible del cliente',money(value.taxable_base,currency)],
      ['IVA repercutido por ELARA',money(value.output_vat,currency)],['Base de la factura del colaborador',money(value.collaborator_base,currency)],
      ['IVA del colaborador · deducible en este modelo',money(value.input_vat,currency)],['Total bruto del colaborador',money(value.collaborator_payable,currency)],
      ['Margen bruto ELARA sin IVA',money(value.net_margin,currency)],['Bruto retenido por ELARA · no es margen neto',money(value.gross_retained,currency)],
      ...(item?[['Porcentaje del colaborador sobre base',percent(value.collaborator_percentage)],['Margen mínimo sobre base',percent(value.minimum_margin_percentage)],
        ['IVA ELARA',percent(value.output_vat_percentage)],['IVA colaborador',percent(value.input_vat_percentage)]]:[])];
  }
  const internalAmounts=['gross','taxable_base','output_vat','driver_commission','driver_remuneration_vat','driver_payable','elara_economic_difference','gross_retained'];
  function internalSnapshot(value,item=false){
    const invalid=()=>{throw Error('El desglose interno v4 requiere una nueva consulta.');};
    if(!value||Array.isArray(value)||Number(value.version)!==4||internalAmounts.some(k=>minor(value[k])===null||minor(value[k])<0n))invalid();
    const n=k=>minor(value[k]);
    if(n('gross')!==n('taxable_base')+n('output_vat')||n('driver_remuneration_vat')!==0n||n('driver_payable')!==n('driver_commission')||n('elara_economic_difference')!==n('taxable_base')-n('driver_commission')||n('gross_retained')!==n('gross')-n('driver_payable'))invalid();
    if(item){
      if(!economicSource(value)||['output_vat_percentage','driver_percentage'].some(k=>!/^\d+(?:\.\d{1,4})?$/.test(String(value[k]??''))||Number(value[k])>100))invalid();
      const [whole,fraction='']=String(value.driver_percentage).split('.'),rate=BigInt(whole+fraction.padEnd(4,'0'));
      if(n('driver_commission')!==(n('taxable_base')*rate+500000n)/1000000n)invalid();
      const [taxWhole,taxFraction='']=String(value.output_vat_percentage).split('.'),taxRate=BigInt(taxWhole+taxFraction.padEnd(4,'0'));
      if(n('output_vat')!==(n('taxable_base')*taxRate+500000n)/1000000n&&n('taxable_base')!==(n('gross')*1000000n+(1000000n+taxRate)/2n)/(1000000n+taxRate))invalid();
    }else if(!Number.isSafeInteger(Number(value.v4_service_count))||value.v4_service_count===null||value.v4_service_count===''||Number(value.v4_service_count)<0)invalid();
    return value;
  }
  function internalFields(value,currency,item=false){
    return [['Bruto facturado al cliente',money(value.gross,currency)],['Base imponible del servicio',money(value.taxable_base,currency)],['IVA repercutido por ELARA',money(value.output_vat,currency)],['Comisión del chófer',money(value.driver_commission,currency)],['IVA de la remuneración del conductor',money(value.driver_remuneration_vat,currency)],['Ingresos de ELARA',money(value.elara_economic_difference,currency)],['Bruto retenido por ELARA',money(value.gross_retained,currency)],...(item?[['Porcentaje del conductor sobre base',percent(value.driver_percentage)],['IVA del servicio',percent(value.output_vat_percentage)]]:[])];
  }
  function enrich(row,raw){
    if(!raw||raw.id!==row.settlement_id||!op().isOperationalRecord(raw))throw Error('No se pudo confirmar el desglose.');
    for(const k of ['driver_id','driver_type_snapshot','period_start','period_end','currency_code','status','payment_status','updated_at'])if(String(raw[k]??'')!==String(row[k]??''))throw Error('La liquidación cambió. Actualiza el listado.');
    for(const k of ['gross_eligible_amount','expense_deduction_amount','adjustment_amount','calculation_base_amount','driver_amount','elara_amount','paid_amount','pending_amount'])if(minor(row[k])===null||minor(row[k])!==minor(raw[k]))throw Error('Los importes cambiaron. Actualiza el listado.');
    if(![1,2,3,4].includes(Number(raw.calculation_version))||minor(raw.cash_offset_amount)===null||minor(raw.payable_amount)===null||minor(raw.payable_amount)!==minor(row.paid_amount)+minor(row.pending_amount)||minor(raw.payable_amount)!==minor(row.driver_amount)-minor(raw.cash_offset_amount))throw Error('Los importes requieren una nueva consulta.');
    if([3,4].includes(Number(raw.calculation_version))){
      const internal=Number(raw.calculation_version)===4,validate=internal?internalSnapshot:economicSnapshot,amounts=internal?internalAmounts:economicAmounts,payable=internal?'driver_payable':'collaborator_payable';
      const e=validate(raw.economic_snapshot),count=Number(e[internal?'v4_service_count':'v3_service_count']);
      if(raw.driver_type_snapshot!==(internal?'internal_driver':'external_collaborator')||!Number.isSafeInteger(Number(row.service_item_count))||count>Number(row.service_item_count)||
        (raw.status!=='draft'&&count===0)||minor(e.gross)>minor(row.gross_eligible_amount)||minor(e[payable])>minor(row.driver_amount)||minor(e.gross_retained)>minor(row.elara_amount))throw Error('El desglose económico v3 requiere una nueva consulta.');
      if(row.items!==undefined){
        if(!Array.isArray(row.items))throw Error('No se pudo confirmar el detalle v3.');
        const totals=Object.fromEntries(amounts.map(k=>[k,0n])),ids=new Set();let found=0,gross=0n,driver=0n,retained=0n;
        for(const item of row.items){
          if(!uuid(item.id)||ids.has(item.id)||item.settlement_id!==row.settlement_id||item.item_type!=='service_income'||
            !Object.prototype.hasOwnProperty.call(item,'economic_snapshot')||['gross_amount','driver_amount_snapshot','elara_amount_snapshot'].some(k=>minor(item[k])===null||minor(item[k])<0n))throw Error('No se pudo confirmar el detalle v3.');
          ids.add(item.id);gross+=minor(item.gross_amount);driver+=minor(item.driver_amount_snapshot);retained+=minor(item.elara_amount_snapshot);
          if(item.economic_snapshot!==null){
            const s=validate(item.economic_snapshot,true);found++;
            if(minor(s.gross)!==minor(item.gross_amount)||minor(s[payable])!==minor(item.driver_amount_snapshot)||minor(s.gross_retained)!==minor(item.elara_amount_snapshot))throw Error('El servicio no coincide con su desglose v3.');
            for(const k of amounts)totals[k]+=minor(s[k]);
          }
        }
        if(found!==count||row.items.length!==Number(row.service_item_count)||amounts.some(k=>totals[k]!==minor(e[k]))||
          gross!==minor(row.gross_eligible_amount)||driver!==minor(row.driver_amount)||retained!==minor(row.elara_amount))throw Error('Los servicios no coinciden con los totales v3.');
      }
    }
    return {...row,calculation_version:raw.calculation_version,cash_offset_amount:raw.cash_offset_amount,payable_amount:raw.payable_amount,percentage_source:raw.percentage_source,
      ...([3,4].includes(Number(raw.calculation_version))?{economic_snapshot:raw.economic_snapshot}:{})};
  }
  async function load(){const [rows,raw]=await Promise.all([op().readRpc('get_admin_settlements'),op().readAll('settlements')]);op().indexRecords({settlements:raw});const byId=new Map(raw.map(r=>[r.id,r]));return rows.filter(r=>op().isOperationalRecord(r)).map(r=>enrich(r,byId.get(r.settlement_id)));}
  async function detail(id){const [d,rows]=await Promise.all([op().readDetail('get_admin_settlement_detail','p_settlement_id',id),op().readAll('settlements')]);return enrich(d,rows.find(r=>r.id===id));}
  function allowed(kind,d){if(!admin())return false;if(kind==='generate')return true;if(!d||!uuid(d.settlement_id))return false;
    if(kind==='submit')return d.status==='generated';
    if(kind==='approve'||kind==='reject')return d.status==='submitted';
    if(kind==='pay')return d.status==='approved'&&minor(d.pending_amount)>0n;
    if(kind==='cancel')return ['draft','generated','submitted'].includes(d.status);
    if(kind==='cancelApproved')return window.ElaraAuth.getActiveContext()==='superadmin'&&d.status==='approved'&&minor(d.paid_amount)===0n&&!(d.payments||[]).some(p=>p.payment_status==='completed');return false;
  }
  function summary(rows){const groups=new Map();for(const r of rows){if(!groups.has(r.currency_code))groups.set(r.currency_code,{sum:0n,valid:true});const g=groups.get(r.currency_code);if(minor(r.pending_amount)===null)g.valid=false;else if(r.status==='approved')g.sum+=minor(r.pending_amount);}
    const total=groups.size?[...groups].map(([c,g])=>g.valid?money(g.sum,c):'Importes sin confirmar').join(' · '):'0',count=s=>String(rows.filter(r=>r.status===s).length);
    return [['Borradores',count('draft'),'neutral'],['Generadas',count('generated'),'warning'],['En revisión',count('submitted'),'warning'],['Aprobadas',count('approved'),'success'],['Con pago completo',String(rows.filter(r=>r.status==='approved'&&minor(r.paid_amount)>0n&&minor(r.pending_amount)===0n).length),'success'],['Aprobado pendiente',total,'info'],['Servicios incluidos',rows.every(r=>r.service_item_count!=null&&Number.isSafeInteger(Number(r.service_item_count)))?String(rows.reduce((n,r)=>n+Number(r.service_item_count),0)):'Sin información disponible','neutral']].map(([l,v,t])=>`<article class="summary-card summary-card--${t}"><span>${esc(l)}</span><strong>${esc(v)}</strong></article>`).join('');
  }
  function close(){ticket++;for(const id of ['settlement-detail-modal','settlement-new-modal','settlement-action-modal']){const m=document.getElementById(id);if(m)m.hidden=true;}}
  async function openDetail(row,{isCurrent=()=>current()}={}){
    close();const n=++ticket,actor=scope(),valid=()=>n===ticket&&actor===scope()&&current()&&isCurrent();if(!valid())return;
    const modal=document.getElementById('settlement-detail-modal'),body=document.getElementById('settlement-detail-content'),actions=document.getElementById('settlement-detail-actions');modal.hidden=false;body.textContent='Consultando liquidación…';actions.replaceChildren();actions.hidden=false;document.getElementById('settlement-detail-id').textContent=row.human_code;document.getElementById('settlement-detail-status').textContent='Consultando…';
    try{const d=await detail(row.settlement_id);if(!valid())return;document.getElementById('settlement-detail-status').textContent=label(d.status);
      body.innerHTML=section('Liquidación',[
        ['Conductor o colaborador',d.driver_name],['Tipo',label(d.driver_type_snapshot)],['Desde',date(d.period_start)],['Hasta',date(d.period_end)],['Frecuencia',label(d.frequency_snapshot)],[[3,4].includes(Number(d.calculation_version))?'Modelo de cálculo':'Método de referencia',[3,4].includes(Number(d.calculation_version))?'Base imponible · versión '+d.calculation_version:label(d.calculation_method_snapshot)],['Estado',label(d.status)],['Pago',label(d.payment_status)]
      ])+section('Importes confirmados',[
        ['Bruto de servicios elegibles',money(d.gross_eligible_amount,d.currency_code)],[[3,4].includes(Number(d.calculation_version))?'Base de cálculo heredada · importe bruto':'Base de cálculo',money(d.calculation_base_amount,d.currency_code)],['Deducciones',money(d.expense_deduction_amount,d.currency_code)],['Ajustes',money(d.adjustment_amount,d.currency_code)],[Number(d.calculation_version)===3?'Total bruto del colaborador':'Participación del conductor',money(d.driver_amount,d.currency_code)],[[3,4].includes(Number(d.calculation_version))?'Importe bruto retenido por ELARA':'Importe ELARA',money(d.elara_amount,d.currency_code)],['Compensación de efectivo reservada',money(d.cash_offset_amount,d.currency_code)],['Importe pagable',money(d.payable_amount,d.currency_code)],['Efectivamente pagado',money(d.paid_amount,d.currency_code)],['Saldo pendiente',money(d.pending_amount,d.currency_code)]
      ])+'<p>La compensación de efectivo es una reserva: no es un pago ni una salida de Caja. La aprobación no confirma un pago.</p>';
      if([2,3,4].includes(Number(d.calculation_version)))body.insertAdjacentHTML('beforeend','<p>Los porcentajes y redondeos se aplican por servicio en el servidor. La regla de cabecera es una referencia, no un porcentaje global aplicado al total.</p>');
      else body.insertAdjacentHTML('beforeend',section('Porcentajes de esta liquidación',[['Conductor',percent(d.driver_percentage)],['ELARA',percent(d.elara_percentage)]]));
      if(Number(d.calculation_version)===3)body.insertAdjacentHTML('beforeend',section('Desglose económico · solo servicios v3',[
        ['Servicios con cálculo v3',String(d.economic_snapshot.v3_service_count)],...economicFields(d.economic_snapshot,d.currency_code)
      ])+'<p>Este desglose incluye únicamente los servicios v3. Los demás conservan su cálculo anterior. El margen se muestra separado de los importes brutos y de las reservas de efectivo.</p>');
      if(Number(d.calculation_version)===4)body.insertAdjacentHTML('beforeend',section('Desglose económico · solo servicios v4',[['Servicios con cálculo v4',String(d.economic_snapshot.v4_service_count)],...internalFields(d.economic_snapshot,d.currency_code)])+'<p>Solo servicios v4; los demás conservan su cálculo anterior. Los ingresos atribuidos a ELARA son anteriores a costes laborales y operativos; no son beneficio neto ni efectivo disponible.</p>');
      for(const item of d.items||[])body.insertAdjacentHTML('beforeend',[3,4].includes(Number(d.calculation_version))&&item.economic_snapshot?section('Servicio incluido · cálculo v'+d.calculation_version,[
        ['Servicio',item.service_human_code||item.source_reference],['Concepto',item.description],['Fecha económica',date(item.occurred_on)],...(Number(d.calculation_version)===4?internalFields:economicFields)(item.economic_snapshot,d.currency_code,true)
      ]):section([3,4].includes(Number(d.calculation_version))?'Servicio incluido · cálculo anterior':label(item.item_type),[
        ['Servicio o gasto',item.service_human_code||item.expense_human_code||item.source_reference],['Concepto',item.description],['Fecha económica',date(item.occurred_on)],['Precio bruto del servicio',money(item.gross_amount,d.currency_code)],['Base elegible',money(item.eligible_amount,d.currency_code)],['Deducción',money(item.deduction_amount,d.currency_code)],['Ajuste',money(item.adjustment_amount,d.currency_code)],['Porcentaje conductor',percent(item.driver_percentage_snapshot)],['Porcentaje ELARA',percent(item.elara_percentage_snapshot)],['Participación conductor',money(item.driver_amount_snapshot,d.currency_code)],['Importe ELARA',money(item.elara_amount_snapshot,d.currency_code)],['Origen del porcentaje',item.percentage_source==='driver_override'?'Condición específica del conductor':item.percentage_source==='settlement_rule'?'Regla de liquidación':'Referencia histórica']
      ]));
      body.insertAdjacentHTML('beforeend','<h3 class="modal__section-title">Historial de pagos</h3>'+((d.payments||[]).map(p=>section(p.human_code||'Pago',[
        ['Importe',money(p.amount,p.currency_code||d.currency_code)],['Estado',label(p.payment_status)],['Método',label(p.payment_method)],['Fecha',date(p.paid_at)],['Cuenta de Caja',p.cash_account_name||p.cash_account_id],['Referencia',p.external_reference],['Observaciones',p.notes]
      ])).join('')||'<p>No hay pagos registrados.</p>'));
      body.insertAdjacentHTML('beforeend','<h3 class="modal__section-title">Historial de operaciones</h3>'+((d.history||[]).map(h=>section(label(h.to_status),[['Estado anterior',h.from_status?label(h.from_status):'Inicio'],['Fecha',date(h.changed_at)],['Responsable',h.changed_by_actor?.name||h.changed_by_actor?.human_code],['Motivo',h.reason]])).join('')||'<p>No hay operaciones registradas.</p>')+section('Observaciones',[['Notas',d.notes],['Notas internas',d.internal_notes],['Motivo de rechazo',d.rejection_reason],['Motivo de anulación',d.cancellation_reason]])+'<p>La anulación o el rechazo no libera los servicios incluidos ni las reservas de compensación. Su revisión requiere un procedimiento específico. Los pagos parciales y la reversión de pagos no están disponibles.</p>');
      actions.innerHTML=['submit','approve','reject','pay','cancel','cancelApproved'].filter(k=>allowed(k,d)).map(k=>`<button class="button button--compact ${['reject','cancel','cancelApproved'].includes(k)?'button--danger':'button--primary'}" type="button" data-settlement-admin-action="${k}">${titles[k]}</button>`).join('');actions.onclick=e=>{const b=e.target.closest('[data-settlement-admin-action]');if(b&&valid())void openAction(b.dataset.settlementAdminAction,d);};
    }catch(_){if(valid())body.textContent='No se pudo confirmar el detalle. Cierra y vuelve a consultar.';}
  }
  const journal=(kind,id,owner=scope())=>'elara.settlement.admin/'+owner+'/'+kind+'/'+(id||'new');
  function restore(kind,id){let a;try{a=JSON.parse(window.sessionStorage.getItem(journal(kind,id))||'null');}catch(_){throw Error('No se puede leer el intento guardado. No se permite reenviarlo.');}if(a&&(a.kind!==kind||a.id!==(id||null)||a.scope!==scope()||!['pending','confirmed','rejected'].includes(a.state)))throw Error('El intento requiere revisión antes de continuar.');return a;}
  const save=a=>window.sessionStorage.setItem(journal(a.kind,a.id,a.scope),JSON.stringify(a));
  async function rpc(name,args){const r=await window.ElaraSupabase.client.rpc(name,args);if(r?.error)throw Object.assign(new Error('Operación rechazada. Revisa el estado, las relaciones y los permisos.'),{code:r.error.code});if(r?.data==null)throw Error('Respuesta remota sin confirmar.');return r.data;}
  function generationArgs(v){if(!uuid(v.driver)||!day(v.from)||!day(v.to)||v.to<v.from)throw Error('Selecciona conductor y fechas válidas.');return {p_driver_id:v.driver,p_period_start:v.from,p_period_end:v.to};}
  const generationRoutes={2:['preview_settlement_generation','generate_settlement'],3:['preview_external_settlement_v3','generate_external_settlement_v3'],4:['preview_internal_settlement_v4','generate_internal_settlement_v4']};
  const planVersion=p=>Number(p?.calculation_version??2);
  const blockerCode=r=>typeof r==='string'?r:r?.reason;
  function planIdentity(p,v){
    if(p?.driver?.id!==v.driver||p.period_start!==v.from||p.period_end!==v.to||!['eligible_services','excluded_services','blockers','warnings'].every(k=>Array.isArray(p[k])))throw Error('No se pudo confirmar la previsualización.');
    const ids=p.eligible_services.map(s=>s.service_id);if(ids.some(id=>!uuid(id))||new Set(ids).size!==ids.length)throw Error('La relación de servicios requiere revisión.');
  }
  async function preview(v){
    const owner=scope(),args=generationArgs(v),check=()=>{if(owner!==scope()||!admin())throw Error('La sesión cambió. Consulta de nuevo.');};check();
    let p=await rpc(generationRoutes[2][0],args);check();planIdentity(p,v);
    if(planVersion(p)!==2)throw Error('Versión heredada no confirmada.');
    const external=p.blockers.some(r=>blockerCode(r)==='explicit_v3_generation_required'),internal=p.blockers.some(r=>blockerCode(r)==='explicit_v4_generation_required');
    if(external&&internal)throw Error('La versión económica requiere revisión.');
    if(external||internal){
      const version=external?3:4,type=external?'external_collaborator':'internal_driver';
      if(p.driver.type!==type)throw Error('Tipo y versión económica incompatibles.');
      p=await rpc(generationRoutes[version][0],args);check();planIdentity(p,v);
      if(planVersion(p)!==version||p.driver.type!==type)throw Error('La versión económica no coincide con la ruta consultada.');
    }
    return p;
  }
  function selectionSnapshot(e,s){
    if(e.agreement_selection_version===undefined)return;
    if(Number(e.agreement_selection_version)!==2||!['settlement_rule','driver_override'].includes(e.percentage_source)||e.percentage_source!==s.percentage.source||
      (e.rule_id??null)!==(s.percentage.rule_id??null)||(e.percentage_source==='settlement_rule'&&!uuid(e.rule_id))||(e.override_id??null)!==(s.percentage.override_id??null)||
      (e.percentage_source==='driver_override'&&!uuid(e.override_id))||!day(e.percentage_effective_date)||
      !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(e.percentage_effective_at||''))throw Error('La vigencia aplicada requiere revisión.');
    const instant=new Date(e.percentage_effective_at);if(Number.isNaN(instant.getTime()))throw Error('Devengo no confirmado.');
    const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Madrid',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(instant).map(x=>[x.type,x.value]));
    if(e.percentage_effective_date!==parts.year+'-'+parts.month+'-'+parts.day)throw Error('Fecha de devengo incompatible.');
  }
  function planReady(p){try{
    const version=planVersion(p);
    if(!p||!generationRoutes[version]||!['eligible_services','excluded_services','blockers','warnings'].every(k=>Array.isArray(p[k]))||p.blockers.length||!p.eligible_services.length||!/^[A-Z]{3}$/.test(p.currency_code||'')||
      !['gross_service_amount','driver_earnings_amount','elara_amount','cash_offset_proposed','payable_amount'].every(k=>minor(p[k])!==null&&minor(p[k])>=0n))return false;
    if(version>2&&p.driver?.type!==(version===3?'external_collaborator':'internal_driver'))return false;
    let gross=0n,driver=0n,retained=0n,versioned=0;const ids=new Set();
    for(const s of p.eligible_services){
      if(!uuid(s.service_id)||ids.has(s.service_id)||s.currency_code&&s.currency_code!==p.currency_code||!['service_price','driver_amount','elara_amount'].every(k=>minor(s[k])!==null&&minor(s[k])>=0n)||
        !['driver_percentage','elara_percentage'].every(k=>/^\d+(?:\.\d{1,4})?$/.test(String(s.percentage?.[k]??''))&&Number(s.percentage[k])<=100))return false;
      const units=value=>{const [whole,fraction='']=String(value).split('.');return BigInt(whole+fraction.padEnd(4,'0'));};
      if(units(s.percentage.driver_percentage)+units(s.percentage.elara_percentage)!==1000000n)return false;
      ids.add(s.service_id);gross+=minor(s.service_price);driver+=minor(s.driver_amount);retained+=minor(s.elara_amount);
      if(minor(s.service_price)!==minor(s.driver_amount)+minor(s.elara_amount))return false;
      if(s.economic_snapshot!=null){
        if(version===2||!uuid(s.assignment_id)||!uuid(s.financial_id)||!day(s.economic_date))return false;
        const e=(version===3?economicSnapshot:internalSnapshot)(s.economic_snapshot,true);
        selectionSnapshot(e,s);
        if(minor(e.gross)!==minor(s.service_price)||minor(e[version===3?'collaborator_payable':'driver_payable'])!==minor(s.driver_amount)||minor(e.gross_retained)!==minor(s.elara_amount)||Number(e[version===3?'collaborator_percentage':'driver_percentage'])!==Number(s.percentage.driver_percentage))return false;
        versioned++;
      }
    }
    return (version===2||versioned>0)&&gross===minor(p.gross_service_amount)&&driver===minor(p.driver_earnings_amount)&&retained===minor(p.elara_amount)&&minor(p.cash_offset_proposed)<=driver&&minor(p.payable_amount)===driver-minor(p.cash_offset_proposed);
  }catch(_){return false;}}
  const reasons={active_driver_required:'Se requiere un conductor activo.',invalid_period:'Revisa las fechas del periodo.',invalid_natural_period:'Se requiere un mes natural para internos o de lunes a domingo para externos.',missing_or_ambiguous_currency:'No se puede confirmar la moneda.',missing_rule_metadata:'Falta una regla vigente.',overlapping_active_settlement:'Existe otra liquidación activa en el periodo.',outside_period:'Servicio fuera del periodo.',service_not_completed:'Servicio sin completar.',missing_inequivalent_closure_assignment:'El cierre requiere revisión.',ambiguous_or_invalid_economic_assignment:'La asignación económica requiere revisión.',other_economic_driver:'El servicio corresponde a otro conductor.',finalized_positive_price_required:'Falta un precio definitivo positivo.',currency_mismatch:'Moneda incompatible.',service_entitlement_already_consumed:'Servicio ya incluido en una liquidación.',missing_or_ambiguous_percentage_rule:'El porcentaje vigente requiere revisión.',cash_sources_require_reconciliation_with_account_movements:'El efectivo requiere conciliación antes de generar.',legacy_remittance_sources_excluded_without_reconstructing_differences:'Las rendiciones históricas no se utilizan para reconstruir efectivo compensable.'};
  function planHtml(p){const reason=r=>reasons[typeof r==='string'?r:r?.reason]||'Hay una condición que requiere revisión administrativa.';const version=planVersion(p);if(version>2&&!planReady(p))return '<p role="alert">El desglose económico no está confirmado o tiene condiciones pendientes. No se permite generar.</p>'+p.blockers.map(r=>'<p role="alert">'+esc(reason(r))+'</p>').join('');return (version>2?'<p><strong>Cálculo sobre base imponible · versión '+version+'</strong>. El servidor aplica el acuerdo vigente por servicio; los anteriores conservan su cálculo.</p>':'')+section('Previsualización del servidor',[
    ['Bruto de servicios',money(p.gross_service_amount,p.currency_code)],[version===3?'Total bruto del colaborador':version===4?'Remuneración del chófer':'Participación del conductor',money(p.driver_earnings_amount,p.currency_code)],[version>2?'Bruto retenido por ELARA · no es ingreso neto':'Importe ELARA',money(p.elara_amount,p.currency_code)],[version>2?'Reserva de compensación · no es un pago':'Compensación propuesta',money(p.cash_offset_proposed,p.currency_code)],['Pagable previsto',money(p.payable_amount,p.currency_code)]
  ])+'<p>Estos importes son una previsualización. El servidor vuelve a validar los datos al generar. No se genera ningún movimiento de Caja por la compensación.</p>'+p.blockers.map(r=>'<p role="alert">'+esc(reason(r))+'</p>').join('')+p.warnings.map(r=>'<p>'+esc(reason(r))+'</p>').join('')+'<h3 class="modal__section-title">Servicios liquidables</h3>'+ (p.eligible_services.length?p.eligible_services.map(s=>section(s.human_code||'Servicio',[
    ['Fecha económica',date(s.economic_date)],['Precio definitivo',money(s.service_price,s.currency_code||p.currency_code)],['Porcentaje conductor',percent(s.percentage?.driver_percentage)],['Porcentaje ELARA',percent(s.percentage?.elara_percentage)],[s.economic_snapshot?(version===3?'Total bruto del colaborador':'Remuneración del chófer'):version>2?'Participación conductor · cálculo anterior':'Participación conductor',money(s.driver_amount,s.currency_code||p.currency_code)],[s.economic_snapshot?'Bruto retenido por ELARA':'Importe ELARA',money(s.elara_amount,s.currency_code||p.currency_code)],...(s.economic_snapshot?[...(version===3?economicFields:internalFields)(s.economic_snapshot,p.currency_code,true),...(Number(s.economic_snapshot.agreement_selection_version)===2?[['Origen del porcentaje',s.economic_snapshot.percentage_source==='driver_override'?'Excepción individual vigente':'Regla general vigente'],['Devengo · Europe/Madrid',date(s.economic_snapshot.percentage_effective_at)]]:[])]:[])
  ])).join(''):'<p>No hay servicios liquidables para este periodo.</p>')+'<h3 class="modal__section-title">Servicios excluidos</h3>'+ (p.excluded_services.map(s=>'<p>'+esc(s.human_code||'Servicio')+' · '+esc(reason(s.reason))+'</p>').join('')||'<p>No se informan exclusiones.</p>')+'<h3 class="modal__section-title">Reembolsos informativos</h3><p>No se incorporan ni se descuentan automáticamente.</p>'+ (p.reimbursements_informational||[]).map(r=>section(r.human_code,[['Importe',money(r.amount,r.currency_code)],['Estado',label(r.reimbursement_status)]])).join('');}
  async function execute(a,v,catalog={},isCurrent=()=>current()){
    if(busy)throw Error('Ya hay una operación en curso.');busy=true;const check=()=>{if(a.scope!==scope()||!admin()||!isCurrent())throw Error('La sesión o la vista cambió. Vuelve a consultar.');};
    try{check();if(a.state==='pending')throw Error('Resultado incierto. Revisa el estado remoto; no se reenviará el intento.');if(a.state==='confirmed')return a;
      let p,generationRpc;if(a.kind==='generate'){p=generationArgs(v);if(!op().getCollection('drivers').some(d=>d.id===v.driver&&d.administrative_status==='active'))throw Error('El conductor no está disponible para generar.');const latest=await preview(v);check();if(!planReady(latest))throw Error('La previsualización contiene condiciones pendientes.');if(!catalog.plan||JSON.stringify(latest)!==JSON.stringify(catalog.plan))throw Error('La previsualización ha cambiado. Consulta de nuevo antes de generar.');generationRpc=generationRoutes[planVersion(latest)][1];a.generationVersion=planVersion(latest);a.generationRpc=generationRpc;p.p_notes=String(v.notes||'').trim()||null;}
      else{const d=await detail(a.id);check();if(!allowed(a.kind,d))throw Error('La operación ya no está permitida para esta liquidación.');if(a.snapshot&&['status','payment_status','paid_amount','pending_amount','cash_offset_amount','payable_amount','updated_at'].some(k=>String(a.snapshot[k]??'')!==String(d[k]??'')))throw Error('La liquidación ha cambiado. Cierra y vuelve a consultar.');p={p_settlement_id:a.id};
        if(['reject','cancel','cancelApproved'].includes(a.kind)){if(!String(v.notes||'').trim())throw Error('El motivo es obligatorio.');p.p_reason=String(v.notes).trim();}
        if(a.kind==='pay'){if(!catalog.accounts?.some(c=>c.id===v.account&&c.status==='active'&&['central','administrative'].includes(c.account_type)&&c.currency_code===d.currency_code))throw Error('Selecciona una cuenta central o administrativa de la misma moneda.');p.p_cash_account_id=v.account;p.p_notes=String(v.notes||'').trim()||null;}}
      if(String(v.notes||'').length>1000)throw Error('El texto admite hasta 1000 caracteres.');check();const previous=restore(a.kind,a.id);if(previous?.state==='pending')throw Error('Hay un intento incierto guardado. No se reenviará.');if(previous?.state==='confirmed'){a.state='confirmed';a.result=previous.result;return a;}
      a.payload=p;a.state='pending';save(a);let r;try{r=await rpc(a.kind==='generate'?generationRpc:({submit:'submit_settlement',approve:'approve_settlement',reject:'reject_settlement',pay:'pay_settlement',cancel:'cancel_settlement',cancelApproved:'cancel_approved_settlement'})[a.kind],p);}catch(error){if(['23514','23502','23503','22023','42501','28000','0A000','P0002','40001','23P01','23505'].includes(error.code)){a.state='rejected';save(a);}throw Error(a.state==='rejected'?error.message:'No se recibió confirmación inequívoca. No repitas el envío; revisa el estado remoto.');}
      const row=Array.isArray(r)?r[0]:r;if(a.kind==='pay'?!uuid(row?.settlement_payment_id)||!uuid(row?.cash_movement_id):a.kind==='generate'?!uuid(row):row!==a.id)throw Error('Respuesta sin confirmar. Conserva el intento y revisa el estado remoto.');a.result=row;a.state='confirmed';save(a);return a;
    }finally{busy=false;}
  }
  const field=(name,title,type='text')=>`<label class="field"><span>${esc(title)}</span><input name="${name}" type="${type}"></label>`;
  const select=(name,title,rows,text)=>`<label class="field"><span>${esc(title)}</span><select name="${name}"><option value="">Selecciona…</option>${rows.map(r=>`<option value="${esc(r.id)}">${esc(text(r))}</option>`).join('')}</select></label>`;
  async function openAction(kind,d=null){
    if(busy||!current()||!allowed(kind,d))return;close();const n=++ticket,actor=scope(),valid=()=>n===ticket&&actor===scope()&&current(),modal=document.getElementById(kind==='generate'?'settlement-new-modal':'settlement-action-modal'),form=modal.querySelector('form');modal.hidden=false;form.textContent='Consultando datos autorizados…';
    try{let a=restore(kind,d?.settlement_id);if(kind==='generate'&&a?.state==='confirmed'){window.sessionStorage.removeItem(journal(kind,null));a=null;}if(a?.state==='rejected')a=null;a||={kind,id:d?.settlement_id||null,scope:actor,state:'rejected',snapshot:d?Object.fromEntries(['status','payment_status','paid_amount','pending_amount','cash_offset_amount','payable_amount','updated_at'].map(k=>[k,d[k]])):null};const catalog={},values=()=>Object.fromEntries([...form.querySelectorAll('[name]')].map(e=>[e.name,e.value]));let fields='';
      if(kind==='generate'){const drivers=op().getCollection('drivers').filter(r=>r.administrative_status==='active');fields=select('driver','Conductor o colaborador *',drivers,r=>(op().personName(r.person_id)||r.human_code||r.id)+' · '+label(r.driver_type))+field('from','Periodo desde *','date')+field('to','Periodo hasta *','date')+'<p>Internos: mes natural completo. Externos: de lunes a domingo. Los servicios elegibles y sus porcentajes se consultan en el servidor.</p>';}
      else{fields='<p>'+esc(d.human_code)+' · '+esc(d.driver_name)+' · Pendiente: '+esc(money(d.pending_amount,d.currency_code))+'</p>';if(kind==='pay'){catalog.accounts=(await op().readAll('cash_accounts')).filter(c=>op().isOperationalRecord(c)&&c.status==='active'&&['central','administrative'].includes(c.account_type)&&c.currency_code===d.currency_code);fields+=select('account','Cuenta de Caja *',catalog.accounts,r=>r.name)+'<p>Se pagará todo el saldo pendiente en efectivo. El contrato crea el pago y su movimiento de Caja. No admite elegir un importe parcial.</p>';}
        if(['reject','cancel','cancelApproved'].includes(kind))fields+='<p>Esta operación no libera servicios ni reservas de compensación. Su revisión requiere un procedimiento específico.</p>';}
      if(!valid())return;modal.querySelector('h2').textContent=titles[kind];form.innerHTML=`<div class="modal__body settlement-form__body"><div class="settlement-form-grid">${fields}<label class="field settlement-form-grid__full"><span>${['reject','cancel','cancelApproved'].includes(kind)?'Motivo obligatorio *':'Observaciones'}</span><textarea name="notes" maxlength="1000"></textarea></label></div>${kind==='generate'?'<button class="button button--secondary" type="button" data-settlement-preview>Consultar servicios liquidables</button><div data-settlement-preview-content></div>':''}<p role="status" aria-live="polite"></p></div><div class="modal__actions settlement-form__actions"><button class="button button--muted" type="button" data-settlement-modal-close>Cerrar</button><button class="button button--primary" type="submit">${titles[kind]}</button><button class="button button--secondary" type="button" data-settlement-review-state>Revisar estado remoto</button></div>`;
      const status=form.querySelector('[role="status"]'),submit=form.querySelector('[type="submit"]'),frozen=()=>a.state==='pending'||a.state==='confirmed',freeze=()=>{if(frozen()){form.querySelectorAll('input,select,textarea,[data-settlement-preview]').forEach(e=>e.disabled=true);submit.disabled=true;}};
      if(a.payload&&kind==='generate')for(const [name,key] of [['driver','p_driver_id'],['from','p_period_start'],['to','p_period_end'],['notes','p_notes']])form.querySelector('[name="'+name+'"]').value=a.payload[key]||'';
      if(kind==='generate'){submit.disabled=true;let revision=0;form.querySelector('[data-settlement-preview]').onclick=async()=>{if(!valid()||frozen())return;const seq=++revision,v=values();submit.disabled=true;catalog.plan=null;status.textContent='Consultando servicios…';try{const p=await preview(v);if(!valid()||seq!==revision||JSON.stringify(generationArgs(values()))!==JSON.stringify(generationArgs(v)))return;catalog.plan=p;form.querySelector('[data-settlement-preview-content]').innerHTML=planHtml(p);status.textContent=planReady(p)?'Previsualización disponible. Revisa el desglose antes de generar.':'No se puede generar con estas condiciones.';submit.disabled=!planReady(p);}catch(error){if(valid()&&seq===revision)status.textContent=error.message;}};form.oninput=e=>{if(['driver','from','to'].includes(e.target.name)){revision++;catalog.plan=null;submit.disabled=true;form.querySelector('[data-settlement-preview-content]').replaceChildren();}};}
      if(a.state==='pending')status.textContent='Resultado incierto. El intento no se reenviará. Revisa el estado remoto; una generación sin identificador confirmado requiere revisión administrativa.';if(a.state==='confirmed')status.textContent='Operación confirmada. Solo se actualizarán lecturas.';freeze();
      form.querySelector('[data-settlement-review-state]').onclick=async()=>{try{if(!valid())return;await view.refreshRows(valid);const id=a.id||a.result,remote=uuid(id)?await detail(id):null;if(valid())status.textContent=remote?'Estado remoto: '+label(remote.status)+' · '+label(remote.payment_status)+'. Pendiente: '+money(remote.pending_amount,remote.currency_code)+'. No se reenviará el intento.':'Listado actualizado. El contrato no permite identificar con certeza una generación sin respuesta; requiere revisión administrativa antes de otro envío.';}catch(_){if(valid())status.textContent='No se pudo comprobar el estado. Conserva el intento.';}};
      form.onsubmit=async e=>{e.preventDefault();if(busy||!valid())return;submit.disabled=true;status.textContent='Esperando confirmación remota…';try{await execute(a,values(),catalog,valid);if(!valid())return;status.textContent='Operación confirmada. Actualizando lecturas…';await view.refreshRows(valid);if(valid())status.textContent='Operación confirmada y listado actualizado.';}catch(error){if(valid())status.textContent=error.message;}finally{if(valid()){submit.disabled=frozen()||kind==='generate'&&!planReady(catalog.plan);freeze();}}};
    }catch(error){if(valid())form.textContent=error.message;}
  }
  function show(){close();ensureSettlementsModals();elements||={summary:document.getElementById('settlements-summary'),panel:document.querySelector('.settlements-panel'),search:document.getElementById('settlements-search')};
    if(!bound){bound=true;document.addEventListener('click',e=>{if(e.target.closest('[data-settlement-modal-close]')||e.target.classList.contains('modal-backdrop')&&e.target.dataset.settlementModal==='true')close();});document.addEventListener('keydown',e=>{if(e.key==='Escape')close();});window.addEventListener('elara:auth-session-updated',()=>{if(!current()){close();if(visible())document.getElementById('primary-action').hidden=true;}});if(window.MutationObserver){const observer=new window.MutationObserver(()=>{if(!visible())close();});observer.observe(document.getElementById('liquidaciones'),{attributes:true,attributeFilter:['hidden']});}}
    return op().show('liquidaciones',{title:'Liquidaciones',load,defaultFilters:false,keepEmptyFilters:true,columns:[],searchText:r=>[r.human_code,r.driver_name,r.driver_human_code,r.period_start,r.period_end].join(' '),filters:[{label:'Estado',value:r=>r.status,text:r=>label(r.status)},{label:'Pago',value:r=>r.payment_status,text:r=>label(r.payment_status)},{label:'Tipo',value:r=>r.driver_type_snapshot,text:r=>label(r.driver_type_snapshot)},{label:'Conductor',value:r=>r.driver_id,text:r=>r.driver_name}],openDetail,
      presentation:{panelClassName:'settlements-operational-panel',summary,
        mount(host,{controls}){const temp=document.createElement('div');temp.innerHTML=controls;host.replaceChildren(elements.summary,elements.panel);elements.summary.hidden=false;elements.panel.hidden=false;elements.summary.setAttribute('data-operational-summary','');const menu=elements.panel.querySelector('.settlements-filter-menu');menu.replaceChildren();for(const f of temp.querySelectorAll('[data-operational-filter]'))menu.append(f.closest('label'));menu.append(temp.querySelector('[data-operational-retry]'));elements.search.setAttribute('data-operational-search','');elements.search.value='';document.getElementById('settlements-list').setAttribute('data-operational-results','');const page=document.getElementById('settlements-pagination');page.replaceChildren();page.hidden=false;for(const s of ['[data-operational-prev]','[data-operational-page]','[data-operational-next]']){const e=temp.querySelector(s);if(e.tagName==='BUTTON')e.className='button button--compact button--muted';page.append(e);}host.append(temp.querySelector('[data-operational-detail-content]'));const headers=elements.panel.querySelectorAll('.settlements-list-header span');['Liquidación / periodo','Conductor','Servicios','Base de cálculo','Porcentajes','Pagable / pendiente','Estado','Acciones'].forEach((t,i)=>headers[i].textContent=t);},
        rows:rows=>rows.map((r,i)=>`<article class="settlements-row settlements-list-grid" data-operational-settlement-id="${esc(r.settlement_id)}"><div class="settlements-row__main"><strong>${esc(r.human_code)}</strong><small>${esc(date(r.period_start))} – ${esc(date(r.period_end))}</small></div><div class="settlements-row__stack"><strong>${esc(r.driver_name)}</strong><small>${esc(label(r.driver_type_snapshot))}</small></div><span>${esc(r.service_item_count??'Sin información')}</span>${[3,4].includes(Number(r.calculation_version))?`<div class="settlements-row__stack"><strong>${esc(money(r.calculation_base_amount,r.currency_code))}</strong><small>Bruto heredado</small></div>`:`<strong>${esc(money(r.calculation_base_amount,r.currency_code))}</strong>`}<span>${[2,3,4].includes(Number(r.calculation_version))?'Por servicio':esc(percent(r.driver_percentage))+' conductor'}</span><div class="settlements-row__stack"><strong>${esc(money(r.payable_amount,r.currency_code))}</strong><small>Pagado: ${esc(money(r.paid_amount,r.currency_code))}</small><small>Pendiente: ${esc(money(r.pending_amount,r.currency_code))}</small></div><div class="settlements-row__stack"><span class="expense-status-badge expense-status-badge--info">${esc(label(r.status))}</span><small>${esc(r.payment_status==='paid'&&minor(r.paid_amount)>0n?'Pago completo':label(r.payment_status))}</small></div><div class="settlements-row__actions"><button class="button button--compact button--muted" type="button" data-operational-detail="${i}">Detalle</button></div></article>`).join(''),
        ready(rows,context){view={...context,scope:scope()};document.getElementById('page-eyebrow').textContent='FINANZAS';document.getElementById('page-summary').textContent='Liquidaciones, participación de conductores y pagos. Importes confirmados por el servidor, separados por moneda.';const b=document.getElementById('primary-action');b.hidden=false;b.className='button button--primary';b.textContent='Generar liquidación';b.removeAttribute('data-expense-admin-create');b.removeAttribute('data-modal-target');b.removeAttribute('data-modal-open');b.onclick=()=>{if(current())void openAction('generate');};}
      }});
  }
  return Object.freeze({show,minor,money,enrich,summary,allowed,preview,planReady,planHtml,execute,openAction,openDetail,close});
})();

// 0096 owns unified reads/capabilities; 0093/0095 retain all economic operations.
// financial table reads, legacy generation or payment calls in this controller.
window.ElaraMonthlySettlements=(()=>{
  const esc=escapeSettlementHtml,money=(v,c)=>window.ElaraSettlementAdmin.money(v,c),minor=v=>window.ElaraSettlementAdmin.minor(v);
  const labels={draft:'Borrador',in_review:'En Revisión',approved:'Aprobada',paid:'Pagada',generated:'Generada · histórica',submitted:'Pendiente de aprobación · histórica',cancelled:'Anulada · histórica',rejected:'Rechazada · histórica',unpaid:'Sin pagar',partial:'Pago parcial',internal_driver:'Chofer',external_collaborator:'Colaborador'};
  const uuid=v=>/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(v||''),label=v=>labels[v]||v||'—';
  const context=()=>window.ElaraAuth?.getActiveContext?.(),scope=()=>String(window.ElaraAuth?.getCurrentUser?.()?.id||'')+'/'+context();
  const administrative=()=>['administrativo','superadmin'].includes(context());
  const lastClosedMonth=()=>{const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Madrid',year:'numeric',month:'2-digit'}).formatToParts(new Date()).map(p=>[p.type,p.value])),month=Number(parts.month);return String(Number(parts.year)-(month===1?1:0))+'-'+String(month===1?12:month-1).padStart(2,'0');};
  const driverPeriods=new Map(),driverPeriodKey=()=>scope()+'/'+String(window.ElaraAuth?.getCurrentUser?.()?.driverId||'');
  const date=v=>v?(/^\d{4}-\d{2}-\d{2}$/.test(v)?v.slice(8)+'/'+v.slice(5,7)+'/'+v.slice(0,4):new Intl.DateTimeFormat('es-ES',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Madrid'}).format(new Date(v))):'—';
  const percent=v=>{const s=String(v??'');if(!/^-?\d+(?:\.\d+)?$/.test(s))return '—';const [i,f='']=s.split('.'),d=f.replace(/0+$/,'');return i+(d?','+d:'')+' %';};
  const periodLabel=v=>{if(!/^\d{4}-(0[1-9]|1[0-2])(?:-\d{2})?$/.test(v||''))return '—';const s=new Intl.DateTimeFormat('es-ES',{month:'long',year:'numeric',timeZone:'Europe/Madrid'}).format(new Date(v.slice(0,7)+'-01T12:00:00Z'));return s.charAt(0).toUpperCase()+s.slice(1);};
  const batchEligible=r=>r.document_type==='ordinary'&&['draft','in_review'].includes(r.status)&&eligible(r,'approve')&&r.actions.approve_batch===true;
  let root,summary,viewId,period,workspaceView='pending',filters={},offset=0,response=null,selected=new Map(),sequence=0,modalSequence=0,busy=false,timer=null,notificationSequence=0,returnFocus=null,selectionSequence=0,selectionUniverse=null,selectionUniverseScope=null;
  const active=()=>root&&document.getElementById(viewId)?.hidden===false;
  const field=(k,title,values)=>`<label class="field"><span>${esc(title)}</span><select data-monthly-filter="${k}"><option value="">Todos</option>${values.map(([v,t])=>`<option value="${esc(v)}"${filters[k]===v?' selected':''}>${esc(t)}</option>`).join('')}</select></label>`;
  const badge=r=>`<span class="monthly-status monthly-status--${esc(['draft','in_review','approved','paid'].includes(r.status)?r.status:'legacy')}">${esc(label(r.status))}</span>`;
  const eligible=(r,action)=>administrative()&&r.lifecycle_version===2&&r.actions?.[action]===true;
  async function rpc(name,args={}){const r=await window.ElaraSupabase.client.rpc(name,args);if(r?.error){const code=r.error.code,original=r.error.message||'',message=/^(El |La |Los |Las |No |Error |Saldos |Selecci|Conflicto |Vista )|[áéíóúñ]/i.test(original)?original:({'22023':'Revisa los datos obligatorios de la solicitud.','23514':'La operación no cumple las condiciones requeridas.','23505':'La solicitud no coincide con la original. No se ha repetido la operación.','40001':'Los datos han cambiado. Actualiza la información y confirma de nuevo.','42501':'No tienes permisos para realizar esta operación.','28000':'La sesión no es válida. Vuelve a identificarte.','P0002':'La liquidación no está disponible.'})[code]||'No se ha podido confirmar la operación. Conserva la solicitud y consulta su resultado.';throw Object.assign(new Error(message),r.error,{message});}if(r?.data==null)throw Error('Respuesta sin confirmar.');return r.data;}
  function args(extra={}){return {...(administrative()?{p_view:workspaceView}:{}),p_year:period?Number(period.slice(0,4)):null,p_month:period?Number(period.slice(5,7)):null,p_driver_id:filters.driver||null,p_status:filters.status||null,p_driver_type:filters.type||null,p_payment_status:filters.payment||null,p_document_type:filters.document||null,p_search:filters.search||null,p_limit:50,p_offset:offset,...extra};}
  function validate(r){if(r?.contract!==(administrative()?'0112':'0096')||(administrative()&&(r.view!==workspaceView||!Array.isArray(r.period_options)||!Array.isArray(r.status_options)))||!Array.isArray(r.rows)||!Number.isSafeInteger(Number(r.total_count))||Number(r.total_count)<r.rows.length||!r.summary||!r.permissions||Boolean(r.permissions.admin)!==administrative()||Boolean(r.permissions.superadmin)!==(context()==='superadmin'))throw Error('Contrato mensual o permisos sin confirmar.');
    const ids=new Set();for(const x of r.rows){if(!['ordinary','complementary'].includes(x.document_type)||!uuid(x.ordinary_id)||!x.ordinary_reference||!uuid(x.id)||ids.has(x.id)||!Number.isSafeInteger(Number(x.row_version))||Number(x.row_version)<1||![1,2].includes(x.lifecycle_version)||minor(x.driver_amount)===null||minor(x.pending_amount)===null||!x.actions)throw Error('Listado incompleto. Actualiza la consulta.');if(!administrative()&&!['approved','paid'].includes(x.status))throw Error('Estado no autorizado.');ids.add(x.id);}return r;}
  function selectionText(){const currencies=new Map();for(const r of selected.values()){const n=minor(r.driver_amount);if(n===null)throw Error('Importe sin confirmar.');currencies.set(r.currency_code,(currencies.get(r.currency_code)||0n)+n);}return selected.size+(selected.size===1?' liquidación · ':' liquidaciones · ')+([...currencies].map(([c,n])=>money(n,c)).join(' · ')||money('0','EUR'));}
  const selectionScope=()=>JSON.stringify([scope(),args({p_offset:0})]);
  const validBatch=rows=>rows.length>0&&rows.length<=200&&rows.every(batchEligible)&&new Set(rows.map(r=>r.period_start)).size===1;
  function selectionUI(){if(!root)return;for(const [id,r] of selected)if(!batchEligible(r))selected.delete(id);
    const all=root.querySelector('[data-monthly-all]'),eligibleRows=(response?.rows||[]).filter(batchEligible),universe=selectionUniverseScope===selectionScope()?selectionUniverse:response?.total_count===response?.rows.length?new Set(eligibleRows.map(r=>r.id)):null;
    const complete=universe?.size>0&&[...universe].every(id=>selected.has(id));all.checked=Boolean(complete);all.indeterminate=selected.size>0&&!complete;all.disabled=busy||!response||response.total_count===0||(response.total_count===response.rows.length&&!eligibleRows.length);
    root.querySelector('[data-monthly-selection]').textContent=selectionText();const b=root.querySelector('[data-monthly-approve-selected]'),rows=[...selected.values()],valid=validBatch(rows);b.hidden=!administrative()||workspaceView==='history';b.disabled=!valid||busy;
    let hint=root.querySelector('[data-monthly-selection-hint]');if(!hint){hint=document.createElement('span');hint.setAttribute('data-monthly-selection-hint','');hint.setAttribute('role','status');root.querySelector('.monthly-selection').append(hint);}hint.textContent=rows.length&&!valid?'Selecciona liquidaciones de un único período (máximo 200).':'';
    root.querySelector('.monthly-selection').hidden=!administrative()||workspaceView==='history';
  }
  function render(){if(!response)return;const s=response.summary;
    const values=key=>(s.currencies||[]).map(c=>money(c[key],c.currency_code)).join(' · ')||money('0','EUR');
    const cards=administrative()?(workspaceView==='pending'?[['Borradores',s.draft],['En revisión',s.in_review],['Aprobadas',s.approved],['Aprobado pendiente de pago',values('approved_pending')],['Servicios incluidos',s.service_count],...(s.legacy_pending?[['Históricas pendientes',s.legacy_pending]]:[])]:[['Saldadas',s.paid_in_full],['Pagos registrados',values('paid_amount')],...((s.currencies||[]).some(c=>minor(c.cash_offset_amount)>0n)?[['Compensación histórica',values('cash_offset_amount')]]:[]),['Servicios incluidos',s.service_count],...(s.archived_other?[['Archivo sin pago',s.archived_other]]:[])]):[['Importe conductor',(s.currencies||[]).map(c=>money(c.approved_amount,c.currency_code)).join(' · ')||money('0','EUR')],['Total pagado',(s.currencies||[]).map(c=>money(c.paid_amount,c.currency_code)).join(' · ')||money('0','EUR')],['Pendiente',(s.currencies||[]).map(c=>money(c.pending_amount,c.currency_code)).join(' · ')||money('0','EUR')],['Liquidaciones',s.settlement_count]];
    summary.innerHTML=cards.map(([t,v])=>`<article class="summary-card"><span>${esc(t)}</span><strong>${esc(v)}</strong></article>`).join('');
    const menu=root.querySelector('[data-monthly-filters]'),drivers=response.filter_options||[];
    if(administrative()){
      const chooser=root.querySelector('[data-monthly-period]'),periods=[...new Set([...(response.period_options||[]).map(p=>p.slice(0,7)),...(period?[period]:[])])].sort().reverse();
      chooser.innerHTML='<option value="">Todos los períodos</option>'+periods.map(p=>'<option value="'+esc(p)+'"'+(period===p?' selected':'')+'>'+esc(periodLabel(p))+'</option>').join('');chooser.value=period||'';
      root.querySelectorAll('[data-monthly-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.monthlyView===workspaceView)));
      root.querySelector('[data-monthly-history-note]').hidden=workspaceView!=='history';
    }
    menu.innerHTML=field('document','Liquidación',[['ordinary','Ordinaria'],['complementary','Complementaria']])+field('status','Estado',Object.entries(labels).filter(([v])=>administrative()?(workspaceView==='pending'?['draft','in_review','approved',...(response.status_options||[])]:['paid',...(response.status_options||[])]).includes(v):['approved','paid'].includes(v)))+field('type','Tipo',[['internal_driver','Chofer'],['external_collaborator','Colaborador']])+field('driver','Conductor',drivers.map(d=>[d.driver_id,d.driver_name]))+field('payment','Situación de pago',[['unpaid','Sin pagar'],['partial','Pago parcial'],['paid','Saldada'],['cancelled','Anulada'],['not_payable','No pagable']]);
    root.querySelector('[data-monthly-results]').innerHTML=response.rows.length?response.rows.map(r=>`<article class="monthly-row" data-monthly-id="${esc(r.id)}"><div class="monthly-reference">${administrative()&&workspaceView==='pending'?`<input type="checkbox" data-monthly-select="${esc(r.id)}" aria-label="Seleccionar ${esc(r.human_code)}"${batchEligible(r)?'':' disabled'}${selected.has(r.id)?' checked':''}>`:''}<div><strong>${esc(r.human_code)}</strong><span class="monthly-document-kind">${r.document_type==='complementary'?'Complementaria':'Ordinaria'}</span>${r.document_type==='complementary'?`<small>Ordinaria: ${esc(r.ordinary_reference)}</small>`:''}<small>${esc(periodLabel(r.period_start))}</small>${r.regularization_reason?`<small class="monthly-regularization-reason" title="${esc(r.regularization_reason)}">${esc(r.regularization_reason)}</small>`:''}</div></div><div><strong>${esc(r.driver_name)}</strong><small>${esc(label(r.driver_type_snapshot))}</small></div><span data-column="Servicios">${esc(r.service_count)}</span><span data-column="Base económica">${esc(money(r.economic_base_amount,r.currency_code))}</span><span data-column="Porcentaje">${r.variable_percentage?'Variable':esc(percent(r.driver_percentage))}</span><div><strong>${esc(money(r.driver_amount,r.currency_code))}</strong><small>Pendiente: ${esc(money(r.pending_amount,r.currency_code))}</small></div><div>${badge(r)}${r.workspace_class==='archive'?'<small>Archivo · sin nuevo pago</small>':''}</div><div class="monthly-actions"><button type="button" class="button button--compact button--muted" data-monthly-detail="${esc(r.id)}">Detalle</button>${eligible(r,'pay')&&r.status==='approved'&&minor(r.pending_amount)>0n||pendingPayment(r)?`<button type="button" class="button button--compact button--secondary" data-monthly-pay="${esc(r.id)}">${pendingPayment(r)?'Confirmar pago pendiente':'Pagar'}</button>`:''}${eligible(r,'approve')?`<button type="button" class="button button--compact button--secondary" data-monthly-action="approve" data-id="${esc(r.id)}">Aprobar</button>`:''}${eligible(r,'review')?`<button type="button" class="button button--compact button--muted" data-monthly-action="review" data-id="${esc(r.id)}">Revisión</button>`:''}${eligible(r,'edit_notes')?`<button type="button" class="button button--compact button--muted" data-monthly-action="edit_notes" data-id="${esc(r.id)}">Editar notas</button>`:''}</div></article>`).join(''):'<p>No hay liquidaciones en este período con estos filtros.</p>';
    root.querySelector('[data-monthly-page]').textContent=`${response.total_count} liquidaciones · Página ${Math.floor(offset/50)+1}`;root.querySelector('[data-monthly-prev]').disabled=offset===0;root.querySelector('[data-monthly-next]').disabled=offset+response.rows.length>=response.total_count;
    root.querySelector('[data-monthly-all-label]').hidden=!administrative();root.querySelector('.monthly-selection').hidden=!administrative()||workspaceView==='history';selectionUI();
  }
  async function refresh(){const n=++sequence,owner=scope();if(!active())return;root.querySelector('[data-monthly-status]').textContent='Consultando liquidaciones…';try{const r=validate(await rpc(administrative()?'list_settlement_workspace_0112':'list_settlements_unified_0096',args()));if(n!==sequence||owner!==scope()||!active())return;response=r;for(const row of r.rows){const chosen=selected.get(row.id);if(chosen&&(!batchEligible(row)||String(chosen.row_version)!==String(row.row_version)))selected.delete(row.id);}render();root.querySelector('[data-monthly-status]').textContent='';}catch(e){if(n===sequence&&owner===scope()&&active()){response=null;selected.clear();root.querySelector('[data-monthly-results]').replaceChildren();summary.replaceChildren();root.querySelector('[data-monthly-status]').textContent=['PGRST202','42883'].includes(e.code)?'Se requiere el contrato de lectura '+(administrative()?'0112':'0096')+'. No se utilizarán lecturas incompletas ni rutas alternativas.':e.message;selectionUI();}}}
  async function selectAll(checked){if(!administrative()||workspaceView==='history')return;const selection=++selectionSequence;selected.clear();root.querySelector('[data-monthly-approve-selected]').disabled=true;root.querySelector('[data-monthly-selection]').textContent=selectionText();if(!checked){render();return;}const owner=scope(),n=sequence;try{let start=0,total=null;const ids=new Set(),found=[];while(start<10000){const r=validate(await rpc(administrative()?'list_settlement_workspace_0112':'list_settlements_unified_0096',args({p_limit:200,p_offset:start})));if(selection!==selectionSequence||owner!==scope()||n!==sequence||!active())return;if(total!==null&&total!==Number(r.total_count))throw Error('El listado cambió. Actualiza antes de seleccionar.');total=Number(r.total_count);for(const row of r.rows){if(ids.has(row.id))throw Error('Paginación inconsistente.');ids.add(row.id);if(batchEligible(row))found.push(row);}start+=r.rows.length;if(start===total)break;if(!r.rows.length||start>total)throw Error('Listado incompleto.');}
      if(start!==total||found.length>200)throw Error('Filtra la selección: el máximo por aprobación es de 200 liquidaciones.');selected=new Map(found.map(r=>[r.id,r]));selectionUniverse=new Set(found.map(r=>r.id));selectionUniverseScope=selectionScope();render();
    }catch(e){if(selection===selectionSequence&&owner===scope()&&n===sequence){selected.clear();root.querySelector('[data-monthly-status]').textContent=e.message;root.querySelector('[data-monthly-all]').checked=false;selectionUI();}}}
  function modal(){let m=document.getElementById('monthly-settlement-modal');if(!m){m=document.createElement('div');m.id='monthly-settlement-modal';m.className='modal-backdrop';m.hidden=true;m.setAttribute('role','dialog');m.setAttribute('aria-modal','true');m.setAttribute('aria-labelledby','monthly-modal-title');m.innerHTML='<section class="modal monthly-dialog"><header class="monthly-modal-header"><h2 id="monthly-modal-title"></h2><button class="button button--compact button--muted" type="button" data-monthly-close>Cerrar</button></header><div class="modal__body" data-monthly-body></div></section>';document.body.append(m);m.onclick=e=>{if(e.target===m||e.target.closest('[data-monthly-close]'))close();};m.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();close();}if(e.key==='Tab'){const nodes=[...m.querySelectorAll('button,input,textarea,select')].filter(e=>!e.disabled&&!e.hidden),first=nodes[0],last=nodes[nodes.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}};}return m;}
  function close(){modalSequence++;const m=document.getElementById('monthly-settlement-modal');if(m)m.hidden=true;if(returnFocus?.isConnected)returnFocus.focus();}
  function open(title){returnFocus=document.activeElement;const m=modal();m.hidden=false;m.querySelector('h2').textContent=title;m.querySelector('[data-monthly-body]').textContent='Consultando…';m.querySelector('[data-monthly-close]').focus();return m;}
  const section=(title,fields)=>`<section class="monthly-section"><h3>${esc(title)}</h3><dl>${fields.map(([k,v])=>`<div><dt>${esc(k)}</dt><dd>${esc(v??'—')}</dd></div>`).join('')}</dl></section>`;
  const operationalText=v=>({'Administrative approval':'Aprobación administrativa','Late source captured':'Devengo tardío incorporado','Explicit accrual reconciliation':'Conciliación expresa de devengos','Monthly draft generated without custody reservation.':'Borrador mensual generado sin reservar custodia.','Monthly note edited.':'Notas de la liquidación actualizadas.','Monthly settlement approved without cash reservation.':'Liquidación aprobada sin generar pagos ni reservar efectivo.','Manual monthly draft generation and existing late-accrual reconciliation.':'Generación mensual de borradores y conciliación de devengos pendientes.','late_accrual':'Devengo tardío','full_reversal':'Reversión total','pending_review':'Pendiente de revisión'})[v]||v||'—';
  const actionHeading=rows=>`<header class="monthly-action-heading"><strong>${rows.length===1?esc(rows[0].human_code):esc(rows.length+' liquidaciones')}</strong><span>${rows.length===1?esc(rows[0].driver_name):'Selección múltiple'}</span>${rows.length===1?`<small>${esc(periodLabel(rows[0].period_start))} · ${rows[0].document_type==='ordinary'?'Ordinaria':'Complementaria'}</small>`:''}</header>`;
  const disclosure=(key,title,html,open=false)=>`<details data-monthly-section="${key}"${open?' open':''}><summary>${esc(title)}</summary>${html}</details>`;
  const compactRow=(reference,fields,actions='')=>`<article class="monthly-detail-row"><strong>${esc(reference)}</strong><dl>${fields.map(([name,value])=>`<div><dt>${esc(name)}</dt><dd>${esc(value??'—')}</dd></div>`).join('')}</dl>${actions}</article>`;
  async function detail(row){const m=open('Detalle de liquidación'),n=++modalSequence,owner=scope();try{
      const c=await rpc('get_settlement_detail_0096',{p_id:row.id,p_document_type:row.document_type});
      if(c.contract!=='0096'||c.settlement?.id!==row.id||c.settlement.document_type!==row.document_type||c.ordinary?.id!==row.ordinary_id||!Number.isSafeInteger(Number(c.ordinary?.row_version))||Number(c.ordinary.row_version)<1||!Array.isArray(c.items)||!Array.isArray(c.events))throw Error('Detalle sin confirmar.');
      if(n!==modalSequence||owner!==scope()||!active())return;
      const d=c.settlement,items=c.items,events=c.events,body=m.querySelector('[data-monthly-body]');
      const paymentHistory=d.payment_contract==='0109'?await rpc('get_settlement_payments_0109',{p_id:d.id,p_document_type:d.document_type}):null;if(n!==modalSequence||owner!==scope())return;
      if(paymentHistory&&(paymentHistory.contract!=='0109'||paymentHistory.id!==d.id||!Array.isArray(paymentHistory.payments)||new Set(paymentHistory.payments.map(p=>p.id)).size!==paymentHistory.payments.length||paymentHistory.payments.some(p=>!uuid(p.id)||['cash','offset','total'].some(k=>minor(p[k])===null)||minor(p.cash)+minor(p.offset)!==minor(p.total))))throw Error('No se ha podido verificar el historial de pagos. Actualiza el detalle.');
      const payments=paymentHistory?.payments||[],paymentSum=payments.reduce((sum,p)=>sum+minor(p.total),0n),paid=minor(d.paid_amount);
      const reconciliation=paymentHistory?`<p class="monthly-history-check" data-monthly-payment-check role="status">${paid!==null&&paymentSum===paid?'Historial conciliado':'El historial no coincide con el importe pagado. Actualiza y revisa los registros antes de continuar.'} · Total registrado: ${esc(money(paymentSum,d.currency_code))} · Importe pagado: ${esc(money(d.paid_amount,d.currency_code))}</p>`:'';
      const reverseButton=(source,kind)=>eligible(d,'reverse_total')&&source.can_reverse?`<details class="monthly-item-action"><summary>Acciones del devengo</summary><button type="button" class="button button--compact button--muted" data-monthly-reverse="${esc(source.id)}" data-source-kind="${kind}">Reversión total del devengo</button></details>`:'';
      const serviceRows=d.document_type==='ordinary'?items:events;
      const services=serviceRows.map(i=>{const event=d.document_type==='complementary',snapshot=event?i.snapshot?.item:i;return compactRow(i.service_human_code||'Concepto histórico',[
       ['Fecha económica',date(event?(snapshot?.occurred_on||i.recorded_at):i.occurred_on)],['Base económica',money(snapshot?.economic_snapshot?.taxable_base??snapshot?.eligible_amount,d.currency_code)],['Porcentaje',percent(snapshot?.driver_percentage_snapshot)],['Remuneración',money(event?i.amount:i.driver_amount_snapshot,d.currency_code)],['Acuerdo / regla',snapshot?.economic_snapshot?.agreement_id?'Acuerdo individual':snapshot?.economic_snapshot?.policy_rule_id?'Regla vigente':'Referencia histórica']
      ],event?'':reverseButton(i,'item'));}).join('')||'<p>No hay conceptos disponibles.</p>';
      body.innerHTML=`<header class="monthly-detail-heading"><div><h3>${esc(d.human_code)}</h3><strong>${esc(d.driver_name)}</strong><p>${esc(periodLabel(d.period_start))} · ${d.document_type==='ordinary'?'Ordinaria':'Complementaria'}</p>${d.document_type==='complementary'?`<small>Ordinaria vinculada: ${esc(d.ordinary_reference)}</small>`:''}</div>${badge(d)}</header>`+
       `<div class="monthly-economic-summary">${section('Resumen económico',[
        ['Bruto de servicios',money(d.gross_eligible_amount,d.currency_code)],['Base económica',money(d.economic_base_amount,d.currency_code)],['Remuneración',money(d.driver_amount,d.currency_code)],['Importe pagado',money(d.paid_amount,d.currency_code)],['Pendiente',money(d.pending_amount,d.currency_code)]])}</div>`+
       `<p class="monthly-detail-note">${['approved','paid'].includes(d.status)?'Importe aprobado':'Importe calculado; no representa deuda aprobada.'}${d.lifecycle_version===1?' · Compensación histórica: '+esc(money(d.cash_offset_amount,d.currency_code)):''}</p>`+
       (c.notes?`<p><strong>Observaciones:</strong> ${esc(c.notes)}</p>`:'')+(c.review_note?`<p><strong>Nota de revisión:</strong> ${esc(c.review_note)}</p>`:'')+
       (d.regularization_reason?`<p><strong>Motivo:</strong> ${esc(operationalText(d.regularization_reason))}</p>`:'')+
       disclosure('services',d.document_type==='ordinary'?`Servicios incluidos (${d.service_count})`:`Servicios regularizados: ${d.service_count}`,services)+
       disclosure('payments',`Historial de pagos (${payments.length})`,reconciliation+payments.map(p=>compactRow(p.reference,[['Fecha',date(p.date)],['Compensación de custodia',money(p.offset,d.currency_code)],['Entrega desde Caja central',money(p.cash,d.currency_code)],['Total liquidado',money(p.total,d.currency_code)],['Observación',operationalText(p.notes)]])).join('')+(payments.length?'':`<p>${paymentHistory?'No hay pagos registrados.':'Documento histórico: el detalle de pagos 0109 no está disponible. Consulte su auditoría; no se generan registros sustitutivos.'}</p>`))+
       disclosure('events',`Devengos y regularizaciones (${events.length})`,(!d.is_payable&&d.document_type==='complementary'?'<p>Regularización no pagable. No se compensa automáticamente.</p>':'')+(c.zero_event_count?`<p>${esc(c.zero_event_count)} eventos de saldo cero auditados; sin documento pagable adicional.</p>`:'')+(c.pending_event_count?`<p>${esc(c.pending_event_count)} devengos pendientes de conciliación${d.status==='in_review'?' · En revisión':''}.</p>`:'')+(d.actions?.reconcile_pending?'<button type="button" class="button button--muted" data-monthly-reconcile>Conciliar devengos pendientes</button>':'')+events.map(e=>compactRow(e.service_human_code||'Servicio regularizado',[
        ['Operación',e.kind==='full_reversal'?'Reversión total':'Devengo tardío'],['Importe',money(e.amount,d.currency_code)],['Motivo',operationalText(e.reason)],['Fecha',date(e.recorded_at)],['Asignación',e.destination==='zero'?'Saldo cero auditado':e.destination==='complementary'?'Complementaria':e.destination==='ordinary'?'Ordinaria':'Pendiente'],['Porcentaje aplicado',percent(e.snapshot?.item?.driver_percentage_snapshot)]
       ],reverseButton(e,'event'))).join('')+(!events.length?'<p>No hay eventos de regularización disponibles para este documento.</p>':''))+
       disclosure('audit','Historial y auditoría',(c.history||[]).map(h=>compactRow(label(h.to_status),[['Fecha',date(h.changed_at)],['Motivo',operationalText(h.reason)]])).join('')+(c.audit||[]).map(a=>compactRow(({capture:'Captura de devengos',reverse:'Reversión total',reconcile:'Conciliación',approve:'Aprobación',review:'Envío a revisión',review_note:'Nota de revisión',status_change:'Cambio de estado'})[a.operation||a.action]||'Registro de auditoría',[['Fecha',date(a.recorded_at||a.created_at)],['Motivo',operationalText(a.reason)]])).join('')+(!(c.history?.length||c.audit?.length)?'<p>No hay registros de auditoría disponibles para este perfil.</p>':''))+
       (context()==='superadmin'?`<details data-monthly-technical><summary>Identificadores y versiones</summary>${section('Información técnica',[['Liquidación',d.id],['Ordinaria',c.ordinary.id],['Versión',d.row_version],['Versión económica',d.calculation_version]])}</details>`:'');
      body.onclick=e=>{const t=e.target.closest('button');if(!t)return;
       if(t.hasAttribute('data-monthly-reverse')){const kind=t.dataset.sourceKind,list=kind==='item'?items:events,source=list.find(i=>i.id===t.dataset.monthlyReverse);if(source?.can_reverse&&eligible(d,'reverse_total'))regularizationAction('reverse',d,c.ordinary,{id:source.id,kind});}
       if(t.hasAttribute('data-monthly-reconcile')&&d.actions?.reconcile_pending)regularizationAction('reconcile',d,c.ordinary);
      };
    }catch(e){if(n===modalSequence&&owner===scope())m.querySelector('[data-monthly-body]').textContent=e.message;}}

  function rejection(e){let details;try{details=JSON.parse(e.details||e.detail||'null');}catch{}const messages={stale_version:'versión desactualizada',period_mismatch:'período diferente',invalid_state:'estado no elegible',superadmin_required:'requiere Superadministración',economic_integrity:'integridad económica pendiente',unavailable:'no disponible'};return Array.isArray(details)?details.map(x=>((response?.rows||[]).find(r=>r.id===x.id)?.human_code||x.id)+': '+(messages[x.reason]||x.reason)).join(' · '):e.message;}
  const storageKey=owner=>'elara.monthly.0096.pending/'+owner;
  async function generate(){
    if(context()!=='superadmin'||!active())return;
    const m=open('Generar liquidaciones'),n=++modalSequence,owner=scope(),body=m.querySelector('[data-monthly-body]');let load=0,preview=null,frozen=null;
    const pending=window.sessionStorage.getItem(storageKey(owner));
    if(pending){try{const saved=JSON.parse(pending);if(saved.name!=='generate_monthly_period_0107')throw Error('Resuelve primero la solicitud pendiente del módulo.');frozen=saved.payload;}catch(e){body.textContent=e.message;return;}}
    const current=()=>n===modalSequence&&owner===scope()&&context()==='superadmin'&&active();
    const generationReady=r=>Boolean(r?.can_generate&&r.rows?.length&&r.rows.some(x=>Array.isArray(x.sources)||Array.isArray(x.pending_events)?x.sources?.length||x.pending_events?.length:x.service_count>0));
    function form(r,retry=false){
      body.innerHTML=`<form data-monthly-generation><header class="monthly-action-heading"><strong>Generación mensual</strong><span>Previsualización del período cerrado</span></header><label class="field"><span>Período mensual cerrado</span><input type="month" name="period" min="2026-12" max="${esc((r?.latest_closed_period||frozen?.p_period)?.slice(0,7)||'2026-11')}" value="${esc((frozen?.p_period||r?.period||'').slice(0,7))}"${retry||!r?.period?' disabled':''}></label><div data-generation-preview>${retry?'<p>Hay una solicitud sin confirmar. Reintenta la misma solicitud para consultar su resultado sin duplicarla.</p>':r?.period?section('Previsión informativa',[['Conductores con devengos pendientes',r.driver_count],['Servicios elegibles',r.service_count],['Remuneración prevista',money(r.total_amount,r.currency_code)]])+(r.rows.length?`<div class="monthly-generation-drivers">${r.rows.map(x=>section(x.driver_name,[['Referencia',x.driver_reference],['Tipo',x.driver_type==='internal_driver'?'Chofer':'Colaborador'],['Servicios',x.service_count],['Remuneración prevista',money(x.amount,x.currency_code)],['Destino',({new_draft:'Nueva ordinaria en Borrador',ordinary_update:'Actualizar ordinaria en Borrador',complementary:'Regularización complementaria',pending_review:'Pendiente: documento en revisión'})[x.disposition]||'Revisar'],...(x.blockers.length?[['Bloqueos',x.blockers.map(x=>operationalText(x)===x?'Incidencia administrativa pendiente de resolver':operationalText(x)).join(' · ')]]:[])])).join('')}</div>`:'<p>No hay devengos pendientes en este período.</p>'):'<p>El primer período disponible será diciembre de 2026, desde el 1 de enero de 2027.</p>'}</div><p>El backend volverá a validar los devengos al confirmar. No se aprueba ni se paga ninguna liquidación.</p><label class="monthly-confirm"><input type="checkbox" name="confirm"${retry?' checked':''}> Confirmo generar los borradores del período indicado</label><p role="status" aria-live="polite" data-generation-status></p><div class="monthly-action-footer"><button type="button" class="button button--muted" data-generation-cancel>Cancelar</button><button type="submit" class="button button--primary" disabled>${retry?'Reintentar misma solicitud':'Generar liquidaciones'}</button></div></form>`;
      const f=body.querySelector('form'),status=f.querySelector('[data-generation-status]'),button=f.querySelector('[type=submit]'),input=f.querySelector('[name=period]');
      f.querySelector('[data-generation-cancel]').onclick=close;const validGeneration=()=>{button.disabled=busy||!f.querySelector('[name=confirm]').checked||(!frozen&&!generationReady(preview));};f.onchange=f.oninput=validGeneration;validGeneration();
      input.onchange=()=>{const v=input.value;if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(v)||v<'2026-12'||v>r.latest_closed_period.slice(0,7)){button.disabled=true;preview=null;status.textContent='Selecciona un mes cerrado válido.';return;}read(v+'-01');};
      f.onsubmit=async e=>{e.preventDefault();if(!current()||busy||!f.querySelector('[name=confirm]').checked||(!frozen&&!generationReady(preview)))return;const payload=frozen||{p_period:preview.period,p_preview_version:preview.version};frozen=payload;button.disabled=true;input.disabled=true;f.querySelector('[name=confirm]').disabled=true;status.textContent='Esperando confirmación del backend…';
        try{const result=await execute('generate_monthly_period_0107',payload,owner);if(!current())return;const review=result.outcomes.filter(x=>x.status==='pending_review').length;body.innerHTML=section('Operación confirmada',[['Período',date(result.period)],['Conductores procesados',result.driver_count],['Remuneración procesada',money(result.total_amount,result.currency_code)],['Pendientes de revisión',review]])+'<p>Consulta el detalle de las liquidaciones. No se han realizado pagos ni compensaciones.</p>';period=result.period.slice(0,7);offset=0;selected.clear();await refresh();await refreshNotifications();}
        catch(error){if(!current())return;status.textContent=['40001','23514'].includes(error.code)?'La previsión cambió o contiene bloqueos. Cierra y vuelve a consultar antes de generar.':rejection(error);if(window.sessionStorage.getItem(storageKey(owner))){button.disabled=false;button.textContent='Reintentar misma solicitud';}else{frozen=null;preview=null;status.textContent+=' · Cierra y actualiza la previsión.';}}
      };
    }
    async function read(p=null){const seq=++load;preview=null;body.textContent='Consultando previsión…';try{const r=await rpc('preview_monthly_generation_0107',{p_period:p});
        if(!current()||seq!==load)return;
        if(r.contract!=='0107'||!Array.isArray(r.rows)||!Number.isSafeInteger(r.driver_count)||r.driver_count!==r.rows.length||(!Number.isSafeInteger(r.service_count)||r.service_count<0)||minor(r.total_amount)===null||r.currency_code!=='EUR'||!/^\d{4}-\d{2}-01$/.test(r.latest_closed_period)||typeof r.can_generate!=='boolean'||(r.period&&(!/^\d{4}-\d{2}-01$/.test(r.period)||r.period>r.latest_closed_period||r.period<'2026-12-01'||!/^[a-f\d]{64}$/.test(r.version)))||(r.can_generate&&(!r.period||!r.rows.length||r.rows.some(x=>x.blockers?.length)))||new Set(r.rows.map(x=>x.driver_id)).size!==r.rows.length||r.rows.some(x=>!uuid(x.driver_id)||minor(x.amount)===null||!Array.isArray(x.blockers)||(!Number.isSafeInteger(x.service_count)||x.service_count<0)))throw Error('Previsión o permisos sin confirmar.');
        preview=r;form(r);
      }catch(e){if(current()&&seq===load)body.textContent=['PGRST202','42883'].includes(e.code)?'Se requiere el contrato de generación manual 0107.':e.message;}}
    if(frozen)form(null,true);else await read();
  }
  function pendingPayment(row=null){try{const a=JSON.parse(window.sessionStorage.getItem(storageKey(scope()))||'null');return administrative()&&a?.name==='pay_settlement_cash_0109'&&uuid(a.payload?.p_id)&&a.expected?.[0]&&(!row||a.payload.p_id===row.id&&a.payload.p_document_type===row.document_type)?a:null;}catch{return null;}}
  async function payment(row){
    const resume=pendingPayment(row);
    if(!administrative()||(!resume&&(!eligible(row,'pay')||row.status!=='approved'||minor(row.pending_amount)<=0n)))return;
    const m=open('Pagar liquidación'),n=++modalSequence,owner=scope(),body=m.querySelector('[data-monthly-body]');
    const current=()=>n===modalSequence&&owner===scope()&&administrative()&&active();
    let quote,frozen=null,expected=null;
    function valid(q){return q?.contract==='0109'&&q.id===row.id&&q.document_type===row.document_type&&q.currency==='EUR'&&
      /^[a-f\d]{64}$/.test(q.version||'')&&['pending','custody','cash_available'].every(k=>minor(q[k])!==null&&minor(q[k])>=0n)&&minor(q.pending)>0n;}
    function draw(message=''){
      if(!current())return;const q=quote;
      body.innerHTML=`<form data-monthly-payment><div class="monthly-payment-heading"><div><strong>${esc(q.reference)}</strong><p>${esc(q.driver_name)} · ${esc(periodLabel(q.period))}</p></div><div><span>Pendiente</span><strong>${esc(money(q.pending,'EUR'))}</strong></div></div><label class="monthly-confirm"><input type="checkbox" name="custody"${minor(q.custody)>0n?' checked':' disabled'}> Usar efectivo en custodia (${esc(money(q.custody,'EUR'))})</label>${minor(q.custody)===0n?'<p>No hay efectivo en custodia elegible para compensar.</p>':''}<label class="field"><span>Pago desde Caja central (€)</span><input type="number" name="cash" min="0" step="0.01" inputmode="decimal"></label><p>Disponible en Caja central: ${esc(money(q.cash_available,'EUR'))}</p><div data-payment-summary aria-live="polite"></div><p role="status" data-payment-status>${esc(message)}</p><button class="button button--primary" type="submit">Registrar pago</button></form>`;
      const f=body.querySelector('form'),check=f.querySelector('[name=custody]'),cash=f.querySelector('[name=cash]'),button=f.querySelector('[type=submit]'),status=f.querySelector('[data-payment-status]');
      const decimal=v=>(v/100n).toString()+'.'+(v%100n).toString().padStart(2,'0');
      const values=()=>{const p=minor(q.pending),available=minor(q.cash_available),custody=minor(q.custody),c=minor(cash.value);
        const o=check.checked?(p<custody?p:custody):0n;
        return {cash:c,offset:o,total:c===null?null:c+o,pending:c===null?null:p-c-o,valid:c!==null&&c>=0n&&c<=available&&c+o>0n&&c+o<=p};};
      const update=()=>{const v=values();f.querySelector('[data-payment-summary]').innerHTML=section('Resumen de la operación',[
        ['Compensación de custodia',money(v.offset,'EUR')],['Entrega desde Caja central',v.cash===null?'Importe inválido':money(v.cash,'EUR')],
        ['Total a liquidar',v.total===null?'—':money(v.total,'EUR')],['Saldo pendiente resultante',v.pending===null?'—':money(v.pending,'EUR')],
        ['Estado resultante',!v.valid?'Operación no válida':v.pending===0n?'Pagada':'Aprobada']]);button.disabled=busy||!v.valid;
        cash.max=decimal(minor(q.pending)-v.offset<minor(q.cash_available)?minor(q.pending)-v.offset:minor(q.cash_available));
        status.textContent=v.valid?message:v.cash===null||v.cash<0n?'Introduce un importe válido con céntimos exactos.':v.cash>minor(q.cash_available)?'El importe supera el saldo disponible en Caja central.':v.pending<0n?'El importe supera la deuda restante después de la compensación.':'Indica un total positivo para registrar el pago.';
        cash.setAttribute('aria-invalid',String(!v.valid));};
      const propose=()=>{const p=minor(q.pending),c=minor(q.custody),a=minor(q.cash_available),o=check.checked?(p<c?p:c):0n,r=p-o;cash.value=decimal(r<a?r:a);update();};
      check.onchange=propose;cash.oninput=update;propose();
      if(frozen){check.checked=frozen.p_use_custody;cash.value=frozen.p_cash;check.disabled=true;cash.disabled=true;button.textContent='Reintentar misma solicitud';update();}
      f.onsubmit=async e=>{e.preventDefault();if(!current()||busy)return;const v=values();if(!v.valid){status.textContent='Indica céntimos exactos y un total positivo dentro de los saldos disponibles.';return;}
        const payload=frozen||{p_id:row.id,p_document_type:row.document_type,p_expected_version:q.version,p_use_custody:check.checked,p_cash:decimal(v.cash)};
        expected||={...q,cash:decimal(v.cash),offset:decimal(v.offset),total:decimal(v.total),result_pending:decimal(v.pending)};
        button.disabled=true;check.disabled=true;cash.disabled=true;status.textContent='Esperando confirmación del backend…';
        try{await execute('pay_settlement_cash_0109',payload,owner,[expected]);if(!current())return;close();selected.clear();await refresh();await refreshNotifications();window.dispatchEvent(new window.CustomEvent('elara:cash-updated'));}
        catch(error){if(!current())return;
          if(window.sessionStorage.getItem(storageKey(owner))){frozen=payload;button.disabled=false;button.textContent='Reintentar misma solicitud';status.textContent='Resultado sin confirmar. Reintenta la misma solicitud; no se duplicará el pago.';}
          else if(error.code==='40001'){frozen=null;expected=null;try{const latest=await rpc('get_settlement_payment_context_0109',{p_id:row.id,p_document_type:row.document_type});if(!current())return;if(!valid(latest))throw Error('Saldos sin confirmar.');quote=latest;draw('Los saldos han cambiado. Revisa los nuevos importes y confirma expresamente de nuevo.');}catch(e){if(current())body.textContent=e.message;}}
          else{status.textContent=error.message+' · Cierra y actualiza antes de volver a intentarlo.';button.disabled=true;}
        }
      };
    }
    try{const stored=window.sessionStorage.getItem(storageKey(owner));if(stored){const attempt=JSON.parse(stored);if(attempt.name!=='pay_settlement_cash_0109'||attempt.payload.p_id!==row.id||attempt.payload.p_document_type!==row.document_type||!attempt.expected?.[0])throw Error('Resuelve primero la solicitud pendiente del módulo.');frozen=attempt.payload;expected=attempt.expected[0];quote=expected;}
      else quote=await rpc('get_settlement_payment_context_0109',{p_id:row.id,p_document_type:row.document_type});
      if(!current())return;if(!valid(quote))throw Error('Saldos o documento sin confirmar.');draw();
    }catch(error){if(current())body.textContent=error.message;}
  }

  async function execute(name,payload,owner,expectedRows=[]){if(busy||owner!==scope())throw Error('La sesión o la operación cambió.');const key=storageKey(owner),stored=window.sessionStorage.getItem(key);let attempt=stored?JSON.parse(stored):null;
    if(attempt&&(attempt.name!==name||JSON.stringify(attempt.payload)!==JSON.stringify(payload)))throw Error('Hay una solicitud sin confirmar. Reintenta la misma solicitud antes de iniciar otra.');
    if(!attempt){attempt={name,payload,key:window.crypto.randomUUID(),...(name==='pay_settlement_cash_0109'?{expected:expectedRows}:{})};window.sessionStorage.setItem(key,JSON.stringify(attempt));}busy=true;
    try{const economic0095=['change_monthly_complementary','reverse_monthly_accrual','reconcile_monthly_regularizations'].includes(name);
      const r=await rpc(name,{...payload,[economic0095?'p_request':'p_request_key']:attempt.key,p_confirm:true});
      const confirmed=name==='pay_settlement_cash_0109'?r.contract==='0109'&&r.id===payload.p_id&&r.document_type===payload.p_document_type&&r.request_key===attempt.key&&uuid(r.payment_id)&&minor(r.cash)===minor(payload.p_cash)&&['offset','total'].every(k=>minor(r[k])===minor(expectedRows[0]?.[k]))&&minor(r.pending)===minor(expectedRows[0]?.result_pending)&&r.status===(minor(r.pending)===0n?'paid':'approved')&&(minor(r.cash)===0n?r.cash_movement_id===null:uuid(r.cash_movement_id)):name==='generate_monthly_period_0107'?r.contract==='0107'&&r.period===payload.p_period&&r.request_key===attempt.key&&Array.isArray(r.outcomes)&&Number.isSafeInteger(r.driver_count)&&r.driver_count===r.outcomes.length&&Number.isSafeInteger(r.service_count)&&minor(r.total_amount)!==null&&r.currency_code==='EUR'&&new Set(r.outcomes.map(x=>x.driver_id)).size===r.driver_count&&r.outcomes.every(x=>uuid(x.driver_id)&&uuid(x.ordinary_id)&&['generated','pending_review','no_pending','ordinary_updated','zero_audited','complementary_updated'].includes(x.status)):economic0095?r.contract==='0095'&&(name==='change_monthly_complementary'?r.complementary?.id===payload.p_id&&r.complementary.row_version===Number(payload.p_version)+1&&r.complementary.status===(payload.p_action==='approve'?'approved':'in_review')&&minor(r.complementary.net_amount)===minor(expectedRows[0]?.driver_amount):name==='reverse_monthly_accrual'?uuid(r.event_id)&&minor(r.amount)!==null&&minor(r.amount)<0n:r.status&&['pending_review','no_pending','ordinary_updated','zero_audited','complementary_updated'].includes(r.status)):
       r.contract==='0093'&&(name==='approve_monthly_settlements'?Array.isArray(r.approved)&&r.approved.length===payload.p_rows.length&&new Set(r.approved.map(x=>x.id)).size===payload.p_rows.length&&r.approved.every(x=>payload.p_rows.some(p=>p.id===x.id&&Number(x.version)===Number(p.version)+1)&&x.status==='approved'&&minor(x.amount)!==null&&minor(x.amount)===minor(expectedRows.find(r=>r.id===x.id)?.driver_amount)):r.settlement_id===payload.p_id);
      if(!confirmed)throw Error('Respuesta sin confirmar; reintenta la misma solicitud.');window.sessionStorage.removeItem(key);return r;}
    catch(e){if(['22023','23514','23505','40001','42501','28000','P0002'].includes(e.code))window.sessionStorage.removeItem(key);throw e;}finally{busy=false;}}
  async function act(action,rows){if(!['approve','review','edit_notes'].includes(action)||!rows.length||(rows.length>1&&rows.some(r=>r.document_type==='complementary'||!r.actions?.approve_batch))||rows.some(r=>!eligible(r,action==='approve'?'approve':action)))return;const m=open(action==='approve'?'Confirmar aprobación':action==='review'?'Enviar a Revisión':'Editar notas'),n=++modalSequence,owner=scope(),body=m.querySelector('[data-monthly-body]');let note='';
    try{if(action==='edit_notes'){const c=await rpc('get_settlement_detail_0096',{p_id:rows[0].id,p_document_type:rows[0].document_type});if(n!==modalSequence||owner!==scope())return;if(c.contract!=='0096'||c.settlement?.id!==rows[0].id)throw Error('Detalle sin confirmar.');note=(rows[0].document_type==='complementary'?c.review_note:c.notes)||'';}}
    catch(e){body.textContent=e.message;return;}
    if(action==='approve'&&rows[0].document_type==='ordinary'&&!validBatch(rows)){body.textContent='Selecciona liquidaciones ordinarias elegibles de un único período.';return;}
    const needsReason=action==='review'||(action==='approve'&&rows.some(r=>r.status==='in_review'))||(action==='edit_notes'&&rows[0].document_type==='complementary'&&rows[0].status==='in_review');
    const totals=new Map();for(const r of rows)totals.set(r.currency_code,(totals.get(r.currency_code)||0n)+minor(r.driver_amount));
    body.innerHTML=`<form data-monthly-form>${actionHeading(rows)}<p>${rows.length} ${rows.length===1?'liquidación':'liquidaciones'} · ${esc([...totals].map(([c,v])=>money(v,c)).join(' · '))}</p>${action==='approve'?'<p>Aprobar no genera pagos ni reserva efectivo.</p>':''}${action!=='approve'||needsReason?`<label class="field"><span>${needsReason?'Motivo obligatorio':'Notas'}</span><textarea name="note" maxlength="1000"${needsReason?' required':''}>${esc(note)}</textarea></label>`:''}<label class="monthly-confirm"><input name="confirm" type="checkbox" required> Confirmo ${action==='approve'?'la aprobación de estas liquidaciones':action==='review'?'el envío a revisión de esta liquidación':'guardar las notas de esta liquidación'}</label><p role="status" aria-live="polite"></p><footer class="monthly-action-footer"><button class="button button--muted" type="button" data-action-cancel>Cancelar</button><button class="button button--primary" type="submit" disabled>${action==='approve'?'Confirmar aprobación':action==='review'?'Enviar a revisión':'Guardar notas'}</button></footer></form>`;
    const form=body.querySelector('form'),status=form.querySelector('[role=status]'),button=form.querySelector('[type=submit]');let frozenPayload=null,rejected=false;
    const ready=()=>!busy&&!rejected&&form.querySelector('[name=confirm]').checked&&(!needsReason||Boolean(form.querySelector('[name=note]')?.value.trim()));
    const validity=()=>{button.disabled=!ready();let hint=form.querySelector('[data-action-reason]');if(needsReason&&!hint){hint=document.createElement('small');hint.setAttribute('data-action-reason','');form.querySelector('[name=note]').after(hint);}if(hint)hint.textContent=form.querySelector('[name=note]').value.trim()?'':'El motivo es obligatorio.';};form.oninput=form.onchange=validity;form.querySelector('[data-action-cancel]').onclick=close;validity();
    form.onsubmit=async e=>{e.preventDefault();if(busy||rejected||owner!==scope()||n!==modalSequence)return;if(!form.querySelector('[name=confirm]').checked){status.textContent='Confirma expresamente la operación.';return;}const value=form.querySelector('[name=note]')?.value??null;if(needsReason&&!value?.trim()){status.textContent='El motivo es obligatorio.';return;}
      const complementary=rows[0].document_type==='complementary';const payload=frozenPayload||(complementary?{p_id:rows[0].id,p_version:rows[0].row_version,p_action:action==='edit_notes'?'review_note':action,p_reason:value}:action==='approve'?{p_rows:rows.map(r=>({id:r.id,version:r.row_version,...(r.status==='in_review'?{review_reason:value.trim()}:{} )})),p_period:rows[0].period_start.slice(0,7)+'-01'}:{p_id:rows[0].id,p_version:rows[0].row_version,p_action:action,p_note:value});button.disabled=true;form.querySelectorAll('textarea,input').forEach(e=>e.disabled=true);status.textContent='Esperando confirmación…';
      try{await execute(complementary?'change_monthly_complementary':action==='approve'?'approve_monthly_settlements':'change_monthly_settlement',payload,owner,rows);if(owner!==scope()||n!==modalSequence)return;selected.clear();close();await refresh();await refreshNotifications();}
      catch(error){if(owner===scope()&&n===modalSequence){status.textContent=rejection(error);button.disabled=false;if(window.sessionStorage.getItem(storageKey(owner))){frozenPayload=payload;form.querySelectorAll('textarea,input').forEach(e=>e.disabled=true);button.textContent='Reintentar misma solicitud';}else{rejected=true;button.disabled=true;status.textContent+=' · Cierra y actualiza el listado antes de volver a seleccionar.';}}}
    };
  }
  async function regularizationAction(action,row,ordinary,source){
    if(!administrative()||(action==='reverse'&&!eligible(row,'reverse_total'))||(action==='reconcile'&&!row.actions?.reconcile_pending))return;
    const m=open(action==='reverse'?'Confirmar reversión total':'Confirmar conciliación'),n=++modalSequence,owner=scope(),body=m.querySelector('[data-monthly-body]');
    body.innerHTML=`<form data-monthly-form><p>${esc(row.human_code)} · ${esc(row.ordinary_reference)}</p><p>${action==='reverse'?'Se registrará un evento de reversión total pendiente de conciliación. '+(['approved','paid'].includes(row.status)?'La liquidación aprobada se conserva.':row.status==='in_review'?'Los devengos permanecen pendientes durante la revisión.':'El borrador solo cambia mediante conciliación controlada.'):'Se aplicarán los devengos pendientes conforme al estado de la ordinaria. No se ejecutan pagos ni compensaciones.'}</p>${action==='reverse'?'<label class="field"><span>Motivo obligatorio</span><textarea name="note" maxlength="1000" required></textarea></label>':''}<label class="monthly-confirm"><input name="confirm" type="checkbox" required> Confirmo expresamente esta operación</label><p role="status" aria-live="polite"></p><button class="button button--primary" type="submit">Confirmar</button></form>`;
    const f=body.querySelector('form'),status=f.querySelector('[role=status]'),button=f.querySelector('[type=submit]');let frozenPayload=null;
    const validity=()=>{button.disabled=busy||!f.querySelector('[name=confirm]').checked||(action==='reverse'&&!f.querySelector('textarea').value.trim());};f.oninput=f.onchange=validity;validity();
    f.onsubmit=async e=>{e.preventDefault();if(busy||owner!==scope()||n!==modalSequence)return;
      if(!f.querySelector('[name=confirm]').checked){status.textContent='Confirma expresamente la operación.';return;}
      const reason=f.querySelector('textarea')?.value?.trim();if(action==='reverse'&&!reason){status.textContent='El motivo es obligatorio.';return;}
      const payload=frozenPayload||{p_ordinary:ordinary.id,p_version:ordinary.row_version,...(action==='reverse'?{p_source:source.id,p_source_kind:source.kind,p_reason:reason}:{})};
      button.disabled=true;status.textContent='Esperando confirmación…';
      try{const result=await execute(action==='reverse'?'reverse_monthly_accrual':'reconcile_monthly_regularizations',payload,owner);
       if(owner!==scope()||n!==modalSequence)return;close();selected.clear();await refresh();
       root.querySelector('[data-monthly-status]').textContent=action==='reverse'?'Reversión total registrada; pendiente de conciliación.':result.status==='pending_review'?'Devengos pendientes conservados: documento en revisión.':result.status==='zero_audited'?'Saldo cero auditado; no se ha creado un documento pagable.':'Conciliación confirmada. Consulta el detalle para comprobar el resultado.';
      }catch(error){if(owner!==scope()||n!==modalSequence)return;status.textContent=rejection(error);button.disabled=false;
       if(window.sessionStorage.getItem(storageKey(owner))){frozenPayload=payload;f.querySelectorAll('textarea,input').forEach(e=>e.disabled=true);button.textContent='Reintentar misma solicitud';}
       else{button.disabled=true;status.textContent+=' · Cierra y actualiza antes de volver a intentarlo.';}}
    };
  }

  async function show(driverMode){close();sequence++;viewId=driverMode?'mis-liquidaciones':'liquidaciones';period=driverMode?(driverPeriods.get(driverPeriodKey())||lastClosedMonth()):'';workspaceView='pending';selectionSequence++;filters={};offset=0;selected.clear();response=null;
    root=driverMode?document.querySelector('#mis-liquidaciones .driver-settlement-panel'):document.querySelector('#liquidaciones .settlements-panel');summary=document.getElementById(driverMode?'driver-settlement-summary':'settlements-summary');if(!root||!summary)return;
    document.getElementById('page-eyebrow').textContent='FINANZAS';document.getElementById('page-title').textContent=driverMode?'Mis liquidaciones':'Liquidaciones';document.getElementById('page-summary').textContent='Consulta mensual de remuneraciones y liquidaciones.';
    root.classList.add('monthly-root');root.setAttribute('aria-labelledby',viewId+'-monthly-title');root.hidden=false;summary.hidden=false;const primary=document.getElementById('primary-action');if(primary)primary.hidden=true;
    root.innerHTML=`<div class="monthly-toolbar"><h2 id="${viewId}-monthly-title">${driverMode?'Mis liquidaciones':'Liquidaciones mensuales'}</h2>${!driverMode&&context()==='superadmin'?'<button class="button button--compact button--primary" type="button" data-monthly-generate>Generar liquidaciones</button>':''}${!driverMode&&pendingPayment()?'<button class="button button--compact button--secondary" type="button" data-monthly-resume-payment>Confirmar pago pendiente</button>':''}${driverMode?'<button class="button button--compact button--muted" type="button" data-monthly-history>Historial</button>':''}<button class="button button--compact button--muted" type="button" data-monthly-refresh>Actualizar</button></div>${driverMode?`<label class="field" data-monthly-period-label hidden><span>Mes y año</span><input type="month" data-monthly-period value="${period}"></label><p data-monthly-period-title>${esc(periodLabel(period))}</p>`:`<div class="monthly-workspace-controls"><div class="services-state-chips" aria-label="Vista de liquidaciones"><button class="button button--compact button--muted" type="button" data-monthly-view="pending" aria-pressed="true">Pendientes</button><button class="button button--compact button--muted" type="button" data-monthly-view="history" aria-pressed="false">Historial</button></div><label class="field monthly-period"><span>Período</span><select data-monthly-period><option value="">Todos los períodos</option></select></label></div><p data-monthly-history-note hidden>Liquidaciones saldadas y archivo cerrado. Los registros anulados, rechazados o no pagables conservan su estado; no representan nuevos pagos.</p>`}<label class="field"><span>Buscar</span><input type="search" data-monthly-search placeholder="${driverMode?'Buscar por referencia':'Referencia o conductor'}"></label><details><summary>Filtros</summary><div class="monthly-filters" data-monthly-filters></div></details><div class="monthly-selection"><label data-monthly-all-label><input type="checkbox" data-monthly-all> Seleccionar ordinarias elegibles</label><span data-monthly-selection></span><button class="button button--compact button--secondary" type="button" data-monthly-approve-selected disabled>Aprobar seleccionadas</button></div><p role="status" aria-live="polite" data-monthly-status></p><div class="monthly-table-header monthly-row"><span>Liquidación / período</span><span>Conductor</span><span>Servicios</span><span>Base económica</span><span>Porcentaje</span><span>Remuneración / pendiente</span><span>Estado</span><span>Acciones</span></div><div data-monthly-results></div><div class="monthly-pagination"><button class="button button--compact button--muted" data-monthly-prev type="button">Anterior</button><span data-monthly-page></span><button class="button button--compact button--muted" data-monthly-next type="button">Siguiente</button></div>`;
    root.onclick=e=>{const t=e.target.closest('button');if(!t)return;if(t.hasAttribute('data-monthly-history'))root.querySelector('[data-monthly-period-label]').hidden=!root.querySelector('[data-monthly-period-label]').hidden;
      if(t.hasAttribute('data-monthly-view')){const next=t.dataset.monthlyView;if(!['pending','history'].includes(next)||next===workspaceView)return;workspaceView=next;filters.status='';filters.payment='';offset=0;selectionSequence++;selected.clear();response=null;selectionUI();root.querySelector('[data-monthly-results]').replaceChildren();refresh();return;}
      if(t.hasAttribute('data-monthly-generate'))generate();if(t.hasAttribute('data-monthly-refresh')){selected.clear();refresh();refreshNotifications();}if(t.hasAttribute('data-monthly-prev')||t.hasAttribute('data-monthly-next')){offset=Math.max(0,offset+(t.hasAttribute('data-monthly-prev')?-50:50));refresh();}
      if(t.hasAttribute('data-monthly-resume-payment')){const a=pendingPayment(),owner=scope();if(a)rpc('get_settlement_detail_0096',{p_id:a.payload.p_id,p_document_type:a.payload.p_document_type}).then(c=>{if(owner===scope()&&active()&&c.contract==='0096')return payment(c.settlement);}).catch(e=>{if(owner===scope()&&active())root.querySelector('[data-monthly-status]').textContent=e.message;});}
      if(t.hasAttribute('data-monthly-pay')){const r=response?.rows.find(r=>r.id===t.dataset.monthlyPay);if(r)payment(r);}
      if(t.hasAttribute('data-monthly-detail')){const r=response?.rows.find(r=>r.id===t.dataset.monthlyDetail);if(r)detail(r);}
      if(t.hasAttribute('data-monthly-action')){const r=response?.rows.find(r=>r.id===t.dataset.id);if(r)act(t.dataset.monthlyAction,[r]);}
      if(t.hasAttribute('data-monthly-approve-selected'))act('approve',[...selected.values()]);};
    root.onchange=e=>{const t=e.target;if(t.hasAttribute('data-monthly-select')){const r=response?.rows.find(r=>r.id===t.dataset.monthlySelect);if(r&&batchEligible(r)){if(t.checked)selected.set(r.id,r);else selected.delete(r.id);selectionUI();}}
      if(t.hasAttribute('data-monthly-all'))selectAll(t.checked);if(t.hasAttribute('data-monthly-filter')){filters[t.dataset.monthlyFilter]=t.value;offset=0;selected.clear();refresh();}
      if(t.hasAttribute('data-monthly-period')&&(administrative()&&t.value===''||/^\d{4}-(0[1-9]|1[0-2])$/.test(t.value))){period=t.value;if(driverMode)driverPeriods.set(driverPeriodKey(),period);offset=0;selectionSequence++;selected.clear();response=null;selectionUI();root.querySelector('[data-monthly-results]').replaceChildren();const title=root.querySelector('[data-monthly-period-title]');if(title)title.textContent=periodLabel(period);refresh();}};
    let searchTimer;root.querySelector('[data-monthly-search]').oninput=e=>{filters.search=e.target.value;offset=0;selected.clear();if(typeof clearTimeout==='function')clearTimeout(searchTimer);if(typeof setTimeout==='function')searchTimer=setTimeout(refresh,250);else refresh();};
    await refresh();refreshNotifications();
  }
  function dot(route,on,text){const link=document.querySelector(`[data-route="${route}"]`);if(!link)return;let d=link.querySelector('[data-monthly-dot]');if(!on){d?.remove();return;}if(!d){d=document.createElement('span');d.className='monthly-notification-dot';d.setAttribute('data-monthly-dot','');d.setAttribute('role','img');link.append(d);}d.setAttribute('aria-label',text);}
  let notificationTask=null,notificationDirty=false,notificationOwner=null,notificationStarted=-Infinity;
  function refreshNotifications(reason='access'){
    if(typeof clearTimeout==='function')clearTimeout(timer);
    const owner=scope(),client=window.ElaraSupabase?.client;
    if(!administrative()||!window.ElaraAuth?.getCurrentUser?.()||document.visibilityState==='hidden'){notificationSequence++;dot('liquidaciones',false);dot('cuentas-por-cobrar',false);return Promise.resolve();}
    if(reason==='resume'&&Date.now()-notificationStarted<1000)return notificationTask||Promise.resolve();
    if(notificationTask){if(['mutation','resume'].includes(reason)||notificationOwner!==owner)notificationDirty=true;if(reason==='mutation')notificationSequence++;return notificationTask;}
    notificationDirty=false;const n=++notificationSequence;notificationOwner=owner;notificationStarted=Date.now();dot('liquidaciones',false);dot('cuentas-por-cobrar',false);
    notificationTask=(async()=>{
      try{const tasks=[context()==='superadmin'?rpc('get_settlement_attention_0096'):Promise.resolve(null),client.from('v_admin_receivable_overview').select('receivable_id').in('status',['open','overdue','partial']).gt('pending_amount',0).limit(1)];const [a,b]=await Promise.allSettled(tasks);if(n!==notificationSequence||owner!==scope()||client!==window.ElaraSupabase?.client||document.visibilityState==='hidden')return;if(a.status==='fulfilled'&&a.value?.contract==='0096')dot('liquidaciones',a.value.requires_attention===true,'Liquidaciones en revisión');if(b.status==='fulfilled'&&!b.value.error)dot('cuentas-por-cobrar',b.value.data?.length>0,'Cuentas por cobrar pendientes');}
      catch{/* A failed attention read leaves the indicator cleared. */}
    })().finally(()=>{notificationTask=null;if(!administrative()||!window.ElaraAuth?.getCurrentUser?.()||document.visibilityState==='hidden')return;if(notificationDirty){notificationDirty=false;void refreshNotifications();}else if(typeof setTimeout==='function')timer=setTimeout(()=>refreshNotifications('periodic'),30000);});return notificationTask;
  }
  window.addEventListener('focus',()=>refreshNotifications('resume'));
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'){notificationSequence++;notificationStarted=-Infinity;if(typeof clearTimeout==='function')clearTimeout(timer);}else refreshNotifications('resume');});
  window.addEventListener('elara:auth-session-updated',()=>{sequence++;close();selected.clear();if(root){root.querySelector('[data-monthly-results]')?.replaceChildren();summary?.replaceChildren();}refreshNotifications('mutation');});
  window.addEventListener('elara:service-admin-confirmed',()=>refreshNotifications('mutation'));window.addEventListener('elara:cash-updated',()=>refreshNotifications('mutation'));window.addEventListener('elara:receivables-updated',()=>refreshNotifications('mutation'));
  return Object.freeze({showAdmin:()=>show(false),showDriver:()=>show(true),refresh,detail,act,payment,generate,close,selectAll,refreshNotifications});
})();
