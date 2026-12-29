/*
  Proyecto Atlas / ELARA Transport
  Archivo: services.js
  Responsabilidad: renderizado y logica de la pantalla Servicios.
*/

"use strict";

// =========================
// Estado local del modulo
// =========================

const servicesData = window.ElaraServicesMock;

const serviceStatusClassByName = {
  Pendiente: "operation-card--warning",
  "Por asignar": "operation-card--warning",
  "Por aceptar": "operation-card--warning",
  Confirmado: "operation-card--success",
  "En curso": "operation-card--info",
  Cancelado: "operation-card--danger",
  Finalizado: "operation-card--success",
  "No show": "operation-card--warning",
  "No realizado": "operation-card--neutral",
};

const serviceDetailStatusCardClassByName = {
  Pendiente: "status-card--warning",
  "Por asignar": "status-card--warning",
  "Por aceptar": "status-card--warning",
  "Reasignaci\u00f3n requerida": "status-card--warning",
  Confirmado: "status-card--success",
  "En curso": "status-card--info",
  Cancelado: "status-card--danger",
  Finalizado: "status-card--success",
  "No show": "status-card--warning",
  "No realizado": "status-card--neutral",
};

const serviceSummaryDisplayStatuses = ["Por asignar", "Por aceptar", "Confirmado", "En curso"];
const SERVICE_FINANCIAL_PAYMENT_STATUSES = ["Sin definir", "Pendiente", "Parcial", "Pagado", "Reembolsado", "Incobrable"];
const SERVICE_FINANCIAL_PAYMENT_METHODS = ["Efectivo", "Transferencia"];
const SERVICE_FINANCIAL_DEFAULT_SETTINGS = {
  vatRate: 0,
  collaboratorElaraPercentage: 10,
  internalDriverPercentage: 35,
};
const SERVICE_FINANCIAL_STATUS_TONES = {
  "Sin definir": "neutral",
  Pendiente: "warning",
  Parcial: "info",
  Cobrado: "success",
  Pagado: "success",
  Reembolsado: "neutral",
  Incobrable: "danger",
};

const serviceTypeIconByName = {
  Aeropuerto: "fa-plane",
  "Punto a punto": "fa-location-dot",
  "Full Day": "fa-clock",
  Mascotas: "fa-dog",
  "Larga distancia": "fa-road",
};

const paymentIconByName = {
  Efectivo: "fa-money-bill-wave",
  Pendiente: "fa-clock",
};

const newServiceDraft = {
  stops: [],
  selectedCustomer: null,
  assignmentDecision: "",
  assignment: null,
  assignmentSearchTerm: "",
  showAssignmentCollaborators: false,
  pendingAssignmentAction: null,
  assignmentNotice: "",
};

const NEW_SERVICE_DEFAULT_TYPE = "Aeropuerto";

const SERVICE_TYPE_SPECIFIC_FIELDS = {
  Aeropuerto: [
    { key: "flightNumber", label: "Número de vuelo", type: "text", sourceId: "new-service-flight-number", required: true },
    { key: "flightTerminal", label: "Terminal", type: "text", sourceId: "new-service-flight-terminal", required: true },
    { key: "luggage", label: "Equipaje", type: "text", sourceId: "new-service-luggage", required: false },
  ],
  Mascotas: [
    {
      key: "petType",
      label: "Tipo de mascota",
      type: "select",
      sourceId: "new-service-pet-type",
      required: true,
      options: ["Perro", "Gato", "Ave", "Otro"],
    },
    {
      key: "petSize",
      label: "Tamaño",
      type: "select",
      sourceId: "new-service-pet-size",
      required: true,
      options: ["Pequeño", "Mediano", "Grande"],
    },
  ],
  "Full Day": [
    { key: "fullDayHours", label: "Horas contratadas", type: "number", sourceId: "new-service-full-day-hours", required: true, min: "1" },
    { key: "fullDayZone", label: "Ciudad o zona principal", type: "text", sourceId: "new-service-full-day-zone", required: true },
    {
      key: "fullDayNotes",
      label: "Requerimientos especiales",
      type: "textarea",
      sourceId: "new-service-full-day-notes",
      required: false,
    },
  ],
  "Punto a punto": [],
  "Larga distancia": [],
  Personalizado: [],
};

const serviceCustomerCreationState = {
  selectedType: "",
  duplicateCustomer: null,
};

const serviceAssignmentState = {
  serviceId: "",
  searchTerm: "",
  pendingAction: null,
  showCollaborators: false,
};

const servicesViewState = {
  mode: "active",
  historySearchTerm: "",
};

const servicesFilterState = {
  search: "",
  dates: [],
  statuses: [],
  types: [],
};

const serviceDetailState = {
  serviceId: "",
  editMode: false,
  cancelMode: false,
  originalType: "",
  activeType: "",
  pendingType: "",
  originalSpecificValues: {},
  typeChangeConfirmed: false,
};

const serviceFinancialState = {
  returnToDetail: false,
};

const CLOSED_SERVICE_STATUSES = ["Cancelado", "Finalizado", "No show", "No realizado"];
const SERVICE_CANCELLATION_REASONS = [
  { code: "CLIENT_REQUEST", label: "Cancelación solicitada por el cliente" },
  { code: "BOOKING_ERROR", label: "Error en la reserva" },
  { code: "SCHEDULE_CHANGE", label: "Cambio de fecha u horario" },
  { code: "DUPLICATE_SERVICE", label: "Servicio duplicado" },
  { code: "NO_OPERATIONAL_AVAILABILITY", label: "Falta de disponibilidad operativa" },
  { code: "COLLABORATOR_ISSUE", label: "Incidencia con el colaborador" },
  { code: "VEHICLE_ISSUE", label: "Incidencia con el vehículo" },
  { code: "CONDITIONS_NOT_ACCEPTED", label: "Condiciones del servicio no aceptadas" },
  { code: "PAYMENT_ISSUE", label: "Falta de pago o garantía" },
  { code: "OTHER", label: "Otro motivo" },
];
const SERVICE_ASSIGNMENT_CONFLICT_THRESHOLD_MINUTES = 60;
let isServicesUpdatedListenerRegistered = false;

// =========================
// Inicializacion y estado de vista
// =========================

function initServices() {
  // Operational view owns its read-only controls; do not initialize demo handlers.
  return;

  initServicesUpdatedListener();
  ensureServiceFinancialSettings();
  reconcileAllServiceFinancials();
  ensureServiceFinancialModals();
  reconcileInProgressServicesWithoutPortalAccess();
  reconcileExpiredServices();
  renderServicesSummary();
  renderServicesList();
  initServicesListControls();
  initServiceAssignmentControls();
  initServiceDetailControls();
  initServiceFinancialControls();
  initServicesHistoryControls();
  initNewServiceModal();
  initServicesFilterControls();
  initServicesSearchControls();
}

function initServicesUpdatedListener() {
  if (isServicesUpdatedListenerRegistered) {
    return;
  }

  window.addEventListener("elara:services-updated", refreshServicesFromServicesUpdate);
  window.addEventListener("elara:receivables-updated", refreshServicesFromReceivablesUpdate);
  isServicesUpdatedListenerRegistered = true;
}

function ensureServiceFinancialSettings() {
  if (!servicesData.financialSettings) {
    servicesData.financialSettings = { ...SERVICE_FINANCIAL_DEFAULT_SETTINGS };
    return;
  }

  servicesData.financialSettings = {
    ...SERVICE_FINANCIAL_DEFAULT_SETTINGS,
    ...servicesData.financialSettings,
    vatRate: normalizeServiceVatRate(servicesData.financialSettings.vatRate),
  };
}

function reconcileAllServiceFinancials() {
  (servicesData.services || []).forEach(reconcileServicePaymentStatus);
}

function roundMoney(value) {
  const amount = Number(value);

  if (!Number.isFinite(amount)) {
    return 0;
  }

  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

function calculateServiceFinancialSummary(service) {
  const financial = getNormalizedServiceFinancial(service);
  const payments = getValidServicePaymentMovements(financial.payments);
  const paidAmount = roundMoney(payments.reduce((total, payment) => total + payment.amount, 0));
  const basePrice = getNullableMoneyValue(financial.basePrice);
  const vatRateApplied = basePrice === null ? normalizeServiceVatRate(financial.vatRateApplied) : normalizeServiceVatRate(financial.vatRateApplied);
  const vatAmount = basePrice === null ? 0 : roundMoney((basePrice * vatRateApplied) / 100);
  const totalPrice = basePrice === null ? null : roundMoney(basePrice + vatAmount);
  const pendingAmount = totalPrice === null ? 0 : roundMoney(Math.max(totalPrice - paidAmount, 0));
  const storedStatus = normalizeServicePaymentStatus(financial.paymentStatus);
  const paymentStatus = getDerivedServicePaymentStatus({
    storedStatus,
    totalPrice,
    paidAmount,
    pendingAmount,
    writeOff: financial.writeOff,
  });

  return {
    currency: "EUR",
    basePrice,
    vatRateApplied,
    vatAmount,
    totalPrice,
    paymentStatus,
    payments,
    paidAmount,
    pendingAmount,
    writeOff: financial.writeOff || null,
  };
}

function reconcileServicePaymentStatus(service) {
  if (!service) {
    return null;
  }

  const previousFinancial = service.financial || {};
  const summary = calculateServiceFinancialSummary(service);

  service.financial = {
    currency: "EUR",
    basePrice: summary.basePrice,
    vatRateApplied: summary.vatRateApplied,
    vatAmount: summary.vatAmount,
    totalPrice: summary.totalPrice,
    paymentStatus: summary.paymentStatus,
    payments: summary.payments,
    paidAmount: summary.paidAmount,
    pendingAmount: summary.pendingAmount,
    ...(previousFinancial.collectionStatus ? { collectionStatus: previousFinancial.collectionStatus } : {}),
    ...(previousFinancial.collectionMethod ? { collectionMethod: previousFinancial.collectionMethod } : {}),
    ...(previousFinancial.collectionDate ? { collectionDate: previousFinancial.collectionDate } : {}),
    ...(previousFinancial.collectionReference ? { collectionReference: previousFinancial.collectionReference } : {}),
    ...(summary.writeOff ? { writeOff: summary.writeOff } : {}),
  };

  if (!service.billing) {
    service.billing = {
      invoiceStatus: "No emitida",
      invoiceId: null,
    };
  }

  return service.financial;
}

function getNormalizedServiceFinancial(service) {
  const financial = service?.financial || {};
  const basePrice = getNullableMoneyValue(financial.basePrice);
  const legacyPrice = getNullableMoneyValue(getServiceLegacyPriceNumber(service));
  const resolvedBasePrice = basePrice !== null ? basePrice : legacyPrice;
  const hasAppliedVat = financial.vatRateApplied !== undefined && financial.vatRateApplied !== null && financial.vatRateApplied !== "";
  const vatRateApplied = hasAppliedVat ? normalizeServiceVatRate(financial.vatRateApplied) : resolvedBasePrice === null ? 0 : getServiceGlobalVatRate();

  return {
    currency: "EUR",
    basePrice: resolvedBasePrice,
    vatRateApplied,
    vatAmount: getMoneyValue(financial.vatAmount),
    totalPrice: getNullableMoneyValue(financial.totalPrice),
    paymentStatus: normalizeServicePaymentStatus(financial.paymentStatus),
    payments: Array.isArray(financial.payments) ? financial.payments : [],
    paidAmount: getMoneyValue(financial.paidAmount),
    pendingAmount: getMoneyValue(financial.pendingAmount),
    writeOff: normalizeServiceWriteOff(financial.writeOff),
  };
}

function getDerivedServicePaymentStatus({ storedStatus, totalPrice, paidAmount, writeOff }) {
  if (storedStatus === "Reembolsado") {
    return "Reembolsado";
  }

  if (writeOff) {
    return "Incobrable";
  }

  if (totalPrice === null) {
    return "Sin definir";
  }

  if (paidAmount === 0) {
    return "Pendiente";
  }

  if (paidAmount < totalPrice) {
    return "Parcial";
  }

  return "Pagado";
}

function getValidServicePaymentMovements(payments) {
  return (Array.isArray(payments) ? payments : [])
    .filter((payment) => payment && payment.type === "payment" && payment.status !== "Anulado")
    .map((payment) => ({
      ...payment,
      amount: roundMoney(payment.amount),
      method: SERVICE_FINANCIAL_PAYMENT_METHODS.includes(payment.method) ? payment.method : "Efectivo",
      status: payment.status || "Registrado",
    }))
    .filter((payment) => payment.amount > 0);
}

function normalizeServiceWriteOff(writeOff) {
  if (!writeOff || typeof writeOff !== "object") {
    return null;
  }

  const amount = roundMoney(writeOff.amount);

  if (amount <= 0) {
    return null;
  }

  return {
    amount,
    reason: String(writeOff.reason || "").trim(),
    authorizedByUserId: String(writeOff.authorizedByUserId || "").trim(),
    authorizedByName: String(writeOff.authorizedByName || "").trim(),
    authorizedAt: String(writeOff.authorizedAt || "").trim(),
  };
}

function normalizeServicePaymentStatus(status) {
  const normalizedStatus = String(status || "").trim();

  return SERVICE_FINANCIAL_PAYMENT_STATUSES.includes(normalizedStatus) ? normalizedStatus : "Sin definir";
}

function getNullableMoneyValue(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  const normalizedValue = String(value).replace(",", ".").replace(/[^\d.-]/g, "");

  if (!normalizedValue) {
    return null;
  }

  const parsedValue = Number(normalizedValue);

  return Number.isFinite(parsedValue) && parsedValue >= 0 ? roundMoney(parsedValue) : null;
}

function getMoneyValue(value) {
  const moneyValue = getNullableMoneyValue(value);

  return moneyValue === null ? 0 : moneyValue;
}

function normalizeServiceVatRate(value) {
  const vatRate = Number(String(value ?? 0).replace(",", "."));

  return Number.isFinite(vatRate) && vatRate >= 0 ? roundMoney(vatRate) : 0;
}

function getServiceGlobalVatRate() {
  ensureServiceFinancialSettings();

  return normalizeServiceVatRate(servicesData.financialSettings?.vatRate);
}

function canServiceStartWithFinancialData(service) {
  const summary = calculateServiceFinancialSummary(service);

  return Boolean(
    summary.basePrice !== null &&
      summary.totalPrice !== null &&
      summary.totalPrice > 0 &&
      ["Pendiente", "Parcial", "Pagado"].includes(summary.paymentStatus),
  );
}

function refreshServicesFromServicesUpdate(event) {
  const serviceIds = Array.isArray(event?.detail?.serviceIds) ? event.detail.serviceIds : [];
  const serviceId = event?.detail?.serviceId || serviceIds[0] || "";
  const openService = getCurrentServiceDetailService();
  const service = openService || (serviceId ? findServiceById(serviceId) : null);

  renderServicesSummary();
  renderServicesList();

  if (service) {
    refreshCurrentServiceDetailIfOpen(service);
  }
}

function refreshServicesFromReceivablesUpdate() {
  const servicesView = getElement("servicios");
  const openService = getCurrentServiceDetailService();

  if (servicesView && !servicesView.hidden) {
    renderServicesSummary();
    renderServicesList();
  }

  if (openService) {
    refreshCurrentServiceDetailIfOpen(openService);
  }
}

function showServices() {
  return showOperationalServices();

  showActiveServicesView();
  return;
  setText("page-eyebrow", "Módulo Servicios");
  setText("page-title", "Servicios");
  setText("page-summary", "Gestiona reservas, asignaciones, estados, pagos y riesgos operativos desde una única lista.");
  setText("primary-action", "Nuevo servicio");
  setModalTarget("primary-action", "new-service-modal");
}

function showActiveServicesView() {
  reconcileInProgressServicesWithoutPortalAccess();
  reconcileExpiredServices();
  servicesViewState.mode = "active";
  servicesViewState.historySearchTerm = "";
  setText("page-eyebrow", "Módulo Servicios");
  setText("page-title", "Servicios");
  setText("page-summary", "Gestiona reservas, asignaciones, estados, pagos y riesgos operativos desde una única lista.");
  setText("primary-action", "Nuevo servicio");
  setModalTarget("primary-action", "new-service-modal");
  const primaryAction = getElement("primary-action");
  const historySearch = getElement("services-history-search");

  if (primaryAction) {
    primaryAction.hidden = false;
  }

  if (historySearch) {
    historySearch.value = "";
  }

  syncServicesFilterStateFromControls();
  renderServicesViewState();
  renderServicesList();
}

function showServicesHistoryView() {
  reconcileExpiredServices();
  servicesViewState.mode = "history";
  setText("page-eyebrow", "Servicios");
  setText("page-title", "Historial de servicios");
  setText("page-summary", "Consulta los servicios cerrados y su información histórica.");
  setModalTarget("primary-action", "");

  const primaryAction = getElement("primary-action");

  if (primaryAction) {
    primaryAction.hidden = true;
  }

  renderServicesViewState();
  renderServicesHistoryList();
}

// =========================
// Render principal
// =========================

function renderServicesSummary() {
  const container = getElement("services-summary");

  container.innerHTML = getServicesSummary(getActiveServices())
    .map(
      (metric) => `
        <article class="summary-card summary-card--${metric.tone}">
          <span>${escapeHtml(metric.label)}</span>
          <strong>${escapeHtml(metric.value)}</strong>
        </article>
      `,
    )
    .join("");
}

function getServicesSummary(services) {
  const sourceServices = Array.isArray(services) ? services : [];
  const metrics = sourceServices.reduce(
    (acc, service) => {
      const displayStatus = getServiceDisplayStatus(service);

      if (!serviceSummaryDisplayStatuses.includes(displayStatus)) {
        return acc;
      }

      acc.total += 1;

      if (displayStatus === "Por asignar") {
        acc.unassigned += 1;
      } else if (displayStatus === "Por aceptar") {
        acc.awaitingAcceptance += 1;
      } else if (displayStatus === "Confirmado") {
        acc.confirmed += 1;
      } else if (displayStatus === "En curso") {
        acc.inProgress += 1;
      }

      return acc;
    },
    {
      total: 0,
      unassigned: 0,
      awaitingAcceptance: 0,
      confirmed: 0,
      inProgress: 0,
    },
  );

  return [
    {
      label: "Total",
      value: String(metrics.total),
      tone: "neutral",
    },
    {
      label: "Por asignar",
      value: String(metrics.unassigned),
      tone: "warning",
    },
    {
      label: "Por aceptar",
      value: String(metrics.awaitingAcceptance),
      tone: "warning",
    },
    {
      label: "Confirmados",
      value: String(metrics.confirmed),
      tone: "success",
    },
    {
      label: "En curso",
      value: String(metrics.inProgress),
      tone: "info",
    },
  ];
}

function renderServicesList() {
  const container = getElement("services-list");
  const services = getFilteredServices();

  if (!services.length) {
    container.innerHTML = '<p class="service-assignment-empty">No se encontraron servicios.</p>';
    return;
  }

  container.innerHTML = services
    .map(({ service, index }) => {
      const serviceId = ensureServiceId(service, index);
      const statusClass = getServiceStatusClass(service);
      const route = getServiceRoute(service);
      const serviceTypeIcon = serviceTypeIconByName[service.type] || "fa-car";
      const visibleClient = getServiceListClientName(service);
      const assignmentNotApplicable = !canServiceAssignmentBeChanged(service);
      const serviceInProgress = isServiceInProgress(service);
      const operationLabel = getServiceDisplayStatus(service);
      const assignmentButton = serviceInProgress
        ? `<button class="button button--compact service-assignment-button" type="button" disabled aria-disabled="true" title="No se puede reasignar un servicio en curso.">Reasignar</button>`
        : assignmentNotApplicable
          ? ""
        : `<button class="button button--compact service-assignment-button" type="button" data-service-id="${escapeHtml(serviceId)}">${escapeHtml(getServiceAssignmentActionLabel(service))}</button>`;

      return `
        <article class="operation-card services-list-grid ${statusClass}">
          <div class="operation-card__marker" aria-hidden="true"></div>
          <time class="operation-card__time">${escapeHtml(formatServiceDateTime(service))}</time>
          <div class="operation-card__type" title="${escapeHtml(service.type)}" aria-label="${escapeHtml(service.type)}">
            <i class="fa-solid ${serviceTypeIcon} service-type-icon" aria-hidden="true"></i>
          </div>
          <strong class="operation-card__client">${escapeHtml(visibleClient)}</strong>
          <p class="operation-card__route">${route}</p>
          <span class="operation-card__collaborator">${escapeHtml(operationLabel)}</span>
          ${getServiceFinancialListHtml(service)}
          <div class="operation-card__actions">
            ${assignmentButton}
            <button class="button button--compact button--muted service-detail-button" type="button" data-service-id="${escapeHtml(serviceId)}">Detalle</button>
          </div>
        </article>
      `;
    })
    .join("");
}

function renderServicesViewState() {
  const activePanel = getElement("services-active-panel");
  const historyPanel = getElement("services-history-panel");
  const summary = getElement("services-summary");
  const historyAction = getElement("services-history-action");
  const isHistory = servicesViewState.mode === "history";

  if (activePanel) {
    activePanel.hidden = isHistory;
  }

  if (historyPanel) {
    historyPanel.hidden = !isHistory;
  }

  if (summary) {
    summary.hidden = isHistory;
  }

  if (historyAction) {
    historyAction.hidden = false;
    historyAction.textContent = isHistory ? "Volver a servicios" : "Historial";
  }
}

function renderServicesHistoryList() {
  const container = getElement("services-history-list");
  const services = getFilteredClosedServices();

  if (!container) {
    return;
  }

  if (!services.length) {
    container.innerHTML = '<p class="service-assignment-empty">No hay servicios en el historial.</p>';
    return;
  }

  container.innerHTML = services
    .map(({ service, index }) => {
      const serviceId = ensureServiceId(service, index);
      const statusClass = getServiceStatusClass(service);
      const route = getServiceRoute(service);
      const serviceTypeIcon = serviceTypeIconByName[service.type] || "fa-car";
      const visibleClient = getServiceListClientName(service);
      const collaborator = getServiceAssignedCollaboratorName(service) || "Sin asignar";

      return `
        <article class="operation-card services-list-grid ${statusClass}">
          <div class="operation-card__marker" aria-hidden="true"></div>
          <time class="operation-card__time">${escapeHtml(formatServiceDateTime(service))}</time>
          <div class="operation-card__type" title="${escapeHtml(service.type)}" aria-label="${escapeHtml(service.type)}">
            <i class="fa-solid ${serviceTypeIcon} service-type-icon" aria-hidden="true"></i>
          </div>
          <strong class="operation-card__client">${escapeHtml(visibleClient)}</strong>
          <p class="operation-card__route">${route}</p>
          <span class="operation-card__collaborator">${escapeHtml(collaborator)}</span>
          <span class="operation-card__payment">${escapeHtml(getServiceHistoryStatusLabel(service))}</span>
          <div class="operation-card__actions">
            <button class="button button--compact button--muted service-history-detail-button" type="button" data-service-id="${escapeHtml(serviceId)}">Detalle</button>
          </div>
        </article>
      `;
    })
    .join("");
}

function getFilteredClosedServices() {
  const searchTerm = servicesViewState.historySearchTerm;

  return getClosedServices()
    .map((service, index) => ({ service, index }))
    .filter(({ service }) => !searchTerm || getServiceHistorySearchHaystack(service).includes(searchTerm));
}

function getClosedServices() {
  return servicesData.services.filter((service) => isClosedService(service));
}

function reconcileExpiredServices({ emitEvent = true } = {}) {
  // Operational status is authoritative in Supabase; never reconcile demo services.
  return [];
  const todayStart = getServiceLocalDayStart(new Date());
  const expiredServices = servicesData.services.filter((service) => isServiceExpiredWithoutCompletion(service, todayStart));

  if (!expiredServices.length) {
    return [];
  }

  const closedAt = new Date().toISOString();

  expiredServices.forEach((service) => {
    markServiceAsExpiredNotCompleted(service, closedAt);
    registerServiceExpiredNotCompletedActivity(service);
  });

  if (emitEvent) {
    window.dispatchEvent(
      new CustomEvent("elara:services-updated", {
        detail: {
          reason: "expired-services-reconciled",
          serviceIds: expiredServices.map(getServiceIdentifier),
        },
      }),
    );
  }

  return expiredServices;
}

function reconcileInProgressServicesWithoutPortalAccess() {
  return [];
  const affectedServices = servicesData.services.filter(isInProgressServiceWithoutActivePortalAccess);

  if (!affectedServices.length) {
    return [];
  }

  affectedServices.forEach((service) => {
    const serviceId = getServiceIdentifier(service);
    const collaboratorId = getServiceAssignedCollaboratorId(service);

    console.warn("[ELARA] Servicio En curso sin acceso activo al Portal reconciliado:", serviceId, collaboratorId);
    moveInvalidInProgressServiceToPreviousState(service);
  });

  if (window.ElaraCollaborators && typeof window.ElaraCollaborators.reconcileCollaboratorOperationalStatuses === "function") {
    window.ElaraCollaborators.reconcileCollaboratorOperationalStatuses();
  }

  window.dispatchEvent(
    new CustomEvent("elara:services-updated", {
      detail: {
        reason: "in-progress-portal-access-reconciled",
        serviceIds: affectedServices.map(getServiceIdentifier),
      },
    }),
  );

  return affectedServices;
}

function isInProgressServiceWithoutActivePortalAccess(service) {
  if (!isServiceInProgress(service)) {
    return false;
  }

  const collaboratorId = getServiceAssignedCollaboratorId(service);

  if (!collaboratorId) {
    return false;
  }

  const access = getServiceAssignmentPortalAccessStatus(collaboratorId);

  return Boolean(access && access.status !== "active");
}

function moveInvalidInProgressServiceToPreviousState(service) {
  const assignmentStatus = normalizeServiceDetailText(service?.assignmentStatus || "");

  service.previousServiceStatus = service.previousServiceStatus || service.status;
  service.status = assignmentStatus === "aceptado" ? "Confirmado" : "Pendiente";

  if (!service.assignmentStatus) {
    service.assignmentStatus = "Pendiente";
  }

  if (service.startedAt) {
    service.previousStartedAt = service.previousStartedAt || service.startedAt;
    service.startedAt = "";
  }

  if (service.driverStage) {
    service.previousDriverStage = service.previousDriverStage || service.driverStage;
    service.driverStage = "";
  }

  if (service.stageUpdatedAt) {
    service.previousStageUpdatedAt = service.previousStageUpdatedAt || service.stageUpdatedAt;
    service.stageUpdatedAt = "";
  }
}

function isServiceExpiredWithoutCompletion(service, todayStart) {
  const status = normalizeServiceStatus(getServiceDetailStatus(service));

  return (
    ["Pendiente", "Confirmado"].includes(status) &&
    !service.startedAt &&
    !service.driverStage &&
    isServiceScheduledBeforeLocalDay(service, todayStart)
  );
}

function isServiceScheduledBeforeLocalDay(service, todayStart) {
  const serviceDate = getServiceLocalDateOnly(service);

  return Boolean(serviceDate && serviceDate.getTime() < todayStart.getTime());
}

function getServiceLocalDateOnly(service) {
  const rawDate = getServiceDetailDate(service);

  if (!rawDate || rawDate === "Sin definir") {
    return null;
  }

  const dateParts = getServiceDateParts(rawDate);

  if (!dateParts) {
    return null;
  }

  return getServiceLocalDayStart(new Date(dateParts.year, dateParts.month - 1, dateParts.day));
}

function getServiceLocalDayStart(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function getServiceDateParts(rawDate) {
  const normalizedDate = String(rawDate || "").trim().split("T")[0];
  const slashMatch = normalizedDate.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const dashMatch = normalizedDate.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);

  if (slashMatch) {
    return {
      day: Number(slashMatch[1]),
      month: Number(slashMatch[2]),
      year: Number(slashMatch[3]),
    };
  }

  if (dashMatch) {
    return {
      year: Number(dashMatch[1]),
      month: Number(dashMatch[2]),
      day: Number(dashMatch[3]),
    };
  }

  return null;
}

function markServiceAsExpiredNotCompleted(service, closedAt) {
  return false;

  service.previousServiceStatus = service.status || "";
  service.previousAssignmentStatus = service.assignmentStatus || "";
  service.status = "No realizado";
  service.closedAt = closedAt;
  service.closedReasonCode = "SERVICE_EXPIRED";
  service.closedReason = "Servicio vencido sin realizar";
  service.requiresReassignment = false;
}

function isClosedService(service) {
  return CLOSED_SERVICE_STATUSES.includes(normalizeServiceStatus(getServiceDetailStatus(service)));
}

function getServiceHistorySearchHaystack(service) {
  const values = [
    getServiceIdentifier(service),
    getServiceListClientName(service),
    service.type,
    service.origin,
    service.destination,
    getServiceAssignedCollaboratorName(service),
    getServiceDetailStatus(service),
    getServiceCancellationReasonText(service),
    getServiceFinalizedClosureDetailText(service),
    getServiceNoShowClosureDetailText(service),
  ];

  return normalizeServiceListSearchText(values.filter(Boolean).join(" "));
}

function getServiceHistoryStatusLabel(service) {
  return normalizeServiceStatus(getServiceDetailStatus(service)) || getServiceDetailStatus(service);
}

function getServiceHistoryClosureReasonLabel(service) {
  const reason = service.closureReason || "";
  const details = service.closureReasonDetails || "";

  if (!reason) {
    return "";
  }

  if (service.closureReasonCode === "OTHER" && details) {
    return `Otro motivo: ${details}`;
  }

  return reason;
}

function getFilteredServices() {
  const searchTerm = servicesFilterState.search;

  return getActiveServices()
    .map((service, index) => ({ service, index }))
    .filter(({ service }) => matchesServiceListFilters(service, servicesFilterState))
    .filter(({ service }) => !searchTerm || getServiceListSearchHaystack(service).includes(searchTerm))
    .slice()
    .sort((first, second) => compareServicesChronologically(first.service, second.service));
}

function getActiveServices() {
  return servicesData.services.filter((service) => !isClosedService(service));
}

function syncServicesFilterStateFromControls() {
  servicesFilterState.search = normalizeServiceListSearchText(getInputValue("services-search"));
  syncServicesFilterChipsFromControls();
}

function syncServicesFilterSearchFromControls() {
  servicesFilterState.search = normalizeServiceListSearchText(getInputValue("services-search"));
}

function syncServicesFilterChipsFromControls() {
  const filterMenu = document.querySelector("[data-services-clear]")?.closest(".customer-filter__menu");

  servicesFilterState.dates = [];
  servicesFilterState.statuses = [];
  servicesFilterState.types = [];

  if (!filterMenu) {
    return;
  }

  filterMenu.querySelectorAll(".customer-filter__group").forEach((group) => {
    const groupName = normalizeServiceListSearchText(group.querySelector("strong")?.textContent);
    const selectedLabels = Array.from(group.querySelectorAll('input[type="checkbox"]:checked')).map((input) =>
      normalizeServiceListSearchText(input.closest("label")?.textContent),
    );

    if (groupName.includes("fecha")) {
      servicesFilterState.dates = selectedLabels;
    } else if (groupName.includes("estado")) {
      servicesFilterState.statuses = selectedLabels;
    } else if (groupName.includes("tipo")) {
      servicesFilterState.types = selectedLabels;
    }
  });
}

function resetServicesFilterState() {
  servicesFilterState.search = "";
  servicesFilterState.dates = [];
  servicesFilterState.statuses = [];
  servicesFilterState.types = [];
}

function clearServicesFilters() {
  const searchInput = getElement("services-search");
  const filterMenu = document.querySelector("[data-services-clear]")?.closest(".customer-filter__menu");

  if (searchInput) {
    searchInput.value = "";
  }

  if (filterMenu) {
    filterMenu.querySelectorAll('input[type="checkbox"]').forEach((input) => {
      input.checked = false;
    });
  }

  resetServicesFilterState();
  renderServicesList();
}

function matchesServiceListFilters(service, filters) {
  const serviceType = normalizeServiceListSearchText(service.type);

  return (
    (!filters.dates.length || filters.dates.some((filterValue) => matchesServiceDateFilter(service, filterValue))) &&
    (!filters.statuses.length || filters.statuses.some((filterValue) => matchesServiceStatusFilter(service, filterValue))) &&
    (!filters.types.length || filters.types.includes(serviceType))
  );
}

function matchesServiceDateFilter(service, filterValue) {
  const serviceDate = getServiceListDateValue(service);
  const today = new Date();

  today.setHours(0, 0, 0, 0);

  if (!serviceDate) {
    return false;
  }

  const diffDays = Math.round((serviceDate.getTime() - today.getTime()) / 86400000);

  if (filterValue === "hoy") {
    return diffDays === 0;
  }

  if (filterValue === "manana") {
    return diffDays === 1;
  }

  if (filterValue === "esta semana") {
    return diffDays >= 0 && diffDays <= 6;
  }

  return true;
}

function matchesServiceStatusFilter(service, filterValue) {
  const displayStatus = normalizeServiceListSearchText(getServiceDisplayStatus(service));

  return getServiceListStatusAliases(displayStatus).includes(filterValue);
}

function compareServicesChronologically(firstService, secondService) {
  const firstTimestamp = getServiceChronologicalTimestamp(firstService);
  const secondTimestamp = getServiceChronologicalTimestamp(secondService);

  if (firstTimestamp !== secondTimestamp) {
    return firstTimestamp - secondTimestamp;
  }

  return getServiceIdentifier(firstService).localeCompare(getServiceIdentifier(secondService), "es", {
    numeric: true,
    sensitivity: "base",
  });
}

function getServiceChronologicalTimestamp(service) {
  const dateParts = getServiceDateParts(getServiceDetailDate(service));
  const timeParts = getServiceTimeParts(getServiceDetailTime(service));

  if (!dateParts) {
    return Number.POSITIVE_INFINITY;
  }

  const dateTime = new Date(
    dateParts.year,
    dateParts.month - 1,
    dateParts.day,
    timeParts.hours,
    timeParts.minutes,
    0,
    0,
  );

  return Number.isNaN(dateTime.getTime()) ? Number.POSITIVE_INFINITY : dateTime.getTime();
}

function getServiceTimeParts(rawTime) {
  const timeMatch = String(rawTime || "").trim().match(/^(\d{1,2}):(\d{2})$/);

  if (!timeMatch) {
    return { hours: 0, minutes: 0 };
  }

  const hours = Number(timeMatch[1]);
  const minutes = Number(timeMatch[2]);

  return {
    hours: Number.isFinite(hours) ? hours : 0,
    minutes: Number.isFinite(minutes) ? minutes : 0,
  };
}

function getServiceListDateValue(service) {
  const dateValue = getServiceDetailDate(service);
  const dateMatch = String(dateValue || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);

  if (!dateMatch) {
    return null;
  }

  const [, day, month, year] = dateMatch;
  const parsedDate = new Date(Number(year), Number(month) - 1, Number(day));
  parsedDate.setHours(0, 0, 0, 0);

  return Number.isNaN(parsedDate.getTime()) ? null : parsedDate;
}

function getServiceListStatusAliases(status) {
  const aliasesByStatus = {
    "por asignar": ["por asignar"],
    "por aceptar": ["por aceptar"],
    confirmado: ["confirmado", "confirmados"],
    "en curso": ["en curso"],
  };

  return aliasesByStatus[status] || [status];
}

function getServiceListSearchHaystack(service) {
  const values = [
    getServiceIdentifier(service),
    getServiceListClientName(service),
    service.customerCode,
    service.type,
    service.origin,
    service.destination,
    getServiceAssignedCollaboratorName(service),
    getServiceAssignedCollaborator(service)?.name,
    getServiceDetailStatus(service),
    getServiceAssignmentStatusText(service),
    isServiceRejectedWithoutAssignment(service) ? getServiceRejectedAssignmentText(service) : "",
    getServiceOperationLabel(service),
    getServiceDetailDate(service),
  ];

  return normalizeServiceListSearchText(values.filter(Boolean).join(" "));
}

function normalizeServiceListSearchText(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

// =========================
// Formateadores de servicios
// =========================

function getServiceStatusClass(service) {
  return (
    serviceStatusClassByName[getServiceDisplayStatus(service)] ||
    serviceStatusClassByName[normalizeServiceStatus(service.status)] ||
    "operation-card--neutral"
  );
}

function getServiceDisplayStatus(service) {
  if (isServiceReassignmentRequired(service)) {
    return "Reasignaci\u00f3n requerida";
  }

  const status = normalizeServiceStatus(getServiceDetailStatus(service));
  const collaboratorId = String(service?.collaboratorId || "").trim();
  const assignmentStatus = normalizeServiceDetailText(service?.assignmentStatus || "");
  const isWaitingForAcceptance = ["pendiente", "pendiente de aceptacion"].includes(assignmentStatus);
  const isAcceptedAssignment = ["aceptado", "aceptada"].includes(assignmentStatus);
  const canUseAssignmentDisplayStatus = ["Pendiente", "Confirmado"].includes(status);

  if (canUseAssignmentDisplayStatus && !collaboratorId) {
    return "Por asignar";
  }

  if (canUseAssignmentDisplayStatus && collaboratorId && isWaitingForAcceptance) {
    return "Por aceptar";
  }

  if (canUseAssignmentDisplayStatus && (isAcceptedAssignment || status === "Confirmado")) {
    return "Confirmado";
  }

  return getServiceDetailStatus(service);
}

function setServiceDetailStatusCardClass(service, isViewMode) {
  const statusValue = getElement("summary-service-status");
  const statusField = statusValue?.closest(".modal__field");
  const statusClasses = [
    "status-card--warning",
    "status-card--success",
    "status-card--info",
    "status-card--danger",
    "status-card--neutral",
  ];

  if (!statusField) {
    return;
  }

  statusField.classList.remove(...statusClasses);

  if (!isViewMode) {
    return;
  }

  statusField.classList.add(
    serviceDetailStatusCardClassByName[getServiceDisplayStatus(service)] ||
      serviceDetailStatusCardClassByName[normalizeServiceStatus(getServiceDetailStatus(service))] ||
      "status-card--neutral",
  );
}

function normalizeServiceStatus(status) {
  const normalizedStatus = normalizeServiceListSearchText(status);
  const statusByNormalizedName = {
    pendiente: "Pendiente",
    confirmado: "Confirmado",
    "en curso": "En curso",
    cancelado: "Cancelado",
    finalizado: "Finalizado",
    "no show": "No show",
    "no-show": "No show",
    "no realizado": "No realizado",
    "no-realizado": "No realizado",
  };

  return statusByNormalizedName[normalizedStatus] || status;
}

function initServicesListControls() {
  const list = getElement("services-list");

  if (!list || list.dataset.servicesListReady) {
    return;
  }

  list.dataset.servicesListReady = "true";
  list.addEventListener("click", (event) => {
    const assignmentButton = event.target.closest(".service-assignment-button[data-service-id]");
    const detailButton = event.target.closest(".service-detail-button[data-service-id]");

    if (assignmentButton) {
      openServiceAssignmentModal(assignmentButton.dataset.serviceId);
      return;
    }

    if (!detailButton) {
      return;
    }

    openServiceDetailModal(detailButton.dataset.serviceId);
  });
}

function initServiceAssignmentControls() {
  const searchInput = getElement("service-assignment-search");
  const removeButton = getElement("service-assignment-remove");
  const candidateList = getElement("service-assignment-list");
  const confirmCancelButton = getElement("service-assignment-confirm-cancel");
  const confirmActionButton = getElement("service-assignment-confirm-action");

  if (searchInput && !searchInput.dataset.serviceAssignmentReady) {
    searchInput.dataset.serviceAssignmentReady = "true";
    searchInput.addEventListener("input", () => {
      serviceAssignmentState.searchTerm = normalizeServiceDetailText(searchInput.value);
      renderServiceAssignmentCandidates();
    });
  }

  if (removeButton && !removeButton.dataset.serviceAssignmentReady) {
    removeButton.dataset.serviceAssignmentReady = "true";
    removeButton.addEventListener("click", confirmRemoveServiceAssignment);
  }

  if (candidateList && !candidateList.dataset.serviceAssignmentReady) {
    candidateList.dataset.serviceAssignmentReady = "true";
    candidateList.addEventListener("click", (event) => {
      const collaboratorsToggle = event.target.closest("[data-service-assignment-toggle-collaborators]");
      const candidateButton = event.target.closest("[data-service-assignment-candidate]");

      if (collaboratorsToggle) {
        serviceAssignmentState.showCollaborators = !serviceAssignmentState.showCollaborators;
        renderServiceAssignmentCandidates();
        return;
      }

      if (candidateButton) {
        confirmServiceAssignmentCandidate(candidateButton.dataset.serviceAssignmentCandidate);
      }
    });
  }

  if (confirmCancelButton && !confirmCancelButton.dataset.serviceAssignmentReady) {
    confirmCancelButton.dataset.serviceAssignmentReady = "true";
    confirmCancelButton.addEventListener("click", cancelServiceAssignmentConfirmation);
  }

  if (confirmActionButton && !confirmActionButton.dataset.serviceAssignmentReady) {
    confirmActionButton.dataset.serviceAssignmentReady = "true";
    confirmActionButton.addEventListener("click", confirmServiceAssignmentAction);
  }
}

function openServiceAssignmentModal(serviceId) {
  reconcileExpiredServices();
  const service = findServiceAssignmentServiceById(serviceId);

  if (!service) {
    notifyNewService("No se encontro el servicio seleccionado.", "error");
    return;
  }

  if (!canServiceAssignmentBeChanged(service)) {
    notifyServiceAssignmentChangeBlocked(service);
    return;
  }

  serviceAssignmentState.serviceId = service.serviceId;
  serviceAssignmentState.searchTerm = "";
  serviceAssignmentState.pendingAction = null;
  serviceAssignmentState.showCollaborators = false;

  const searchInput = getElement("service-assignment-search");

  if (searchInput) {
    searchInput.value = "";
  }

  renderServiceAssignmentModal();
  openServiceModal("service-assignment-modal");
}

function renderServiceAssignmentModal() {
  const service = getCurrentServiceAssignmentService();

  if (!service) {
    return;
  }

  const assignedCollaborator = getServiceAssignedCollaborator(service);
  const assignedVehicle = getServiceAssignmentVehicleForService(service);
  const isAssigned = Boolean(assignedCollaborator);
  const isRejectedWithoutAssignment = isServiceRejectedWithoutAssignment(service);

  setText(
    "service-assignment-title",
    isRejectedWithoutAssignment ? "Reasignar conductor" : isAssigned ? "Reasignar colaborador" : "Asignar colaborador",
  );
  setText(
    "service-assignment-description",
    isRejectedWithoutAssignment
      ? "El conductor anterior rechaz\u00f3 la asignaci\u00f3n. Selecciona un nuevo conductor apto."
      : isAssigned
      ? "Revisa la asignación actual y selecciona un nuevo colaborador."
      : "Selecciona un colaborador con vehículo apto para este servicio.",
  );
  setText("service-assignment-number", getServiceIdentifier(service));
  setText("service-assignment-type", service.type || "Sin tipo");
  setText("service-assignment-date", getServiceDetailDate(service));
  setText("service-assignment-time", getServiceDetailTime(service));
  setText("service-assignment-origin", service.origin || "Sin origen");
  setText("service-assignment-destination", service.destination || "Sin destino");
  setText(
    "service-assignment-current",
    isRejectedWithoutAssignment ? getServiceRejectedAssignmentText(service) : getServiceAssignmentCurrentText(assignedCollaborator, assignedVehicle),
  );

  const removeButton = getElement("service-assignment-remove");

  if (removeButton) {
    removeButton.hidden = !isAssigned;
  }

  renderServiceAssignmentViewMode();
  renderServiceAssignmentCandidates();
}

function renderServiceAssignmentViewMode() {
  const hasConfirmation = Boolean(serviceAssignmentState.pendingAction);
  const currentService = getCurrentServiceAssignmentService();
  const assignedCollaborator = currentService ? getServiceAssignedCollaborator(currentService) : null;
  const listView = getElement("service-assignment-list-view");
  const confirmation = getElement("service-assignment-confirm");
  const closeButton = getElement("service-assignment-close");
  const removeButton = getElement("service-assignment-remove");
  const canChangeAssignment = currentService ? canServiceAssignmentBeChanged(currentService) : false;

  if (listView) {
    listView.hidden = hasConfirmation;
  }

  if (confirmation) {
    confirmation.hidden = !hasConfirmation;
  }

  if (closeButton) {
    closeButton.hidden = hasConfirmation;
  }

  if (removeButton) {
    removeButton.hidden = hasConfirmation || !assignedCollaborator || !canChangeAssignment;
  }
}

function renderServiceAssignmentCandidates() {
  const list = getElement("service-assignment-list");

  if (!list) {
    return;
  }

  const service = getCurrentServiceAssignmentService();
  const assignableCandidates = getServiceAssignableCollaboratorsForService(service);
  const choferCandidates = getSortedServiceAssignmentCandidates(assignableCandidates, service)
    .filter((candidate) => getServiceAssignmentDriverType(candidate.collaborator) === "Chofer")
    .filter(matchesServiceAssignmentSearch);
  const collaboratorCandidates = serviceAssignmentState.showCollaborators
    ? getSortedServiceAssignmentCandidates(assignableCandidates, service)
        .filter((candidate) => getServiceAssignmentDriverType(candidate.collaborator) === "Colaborador")
        .filter(matchesServiceAssignmentSearch)
    : [];
  const collaboratorsToggleLabel = serviceAssignmentState.showCollaborators ? "Ocultar colaboradores" : "Ver colaboradores";

  if (!service) {
    list.innerHTML = '<p class="service-assignment-empty">No hay candidatos asignables con este criterio.</p>';
    return;
  }

  list.innerHTML = `
    <div class="service-assignment-group">
      ${
        choferCandidates.length
          ? choferCandidates.map((candidate) => renderServiceAssignmentCandidate(candidate, service)).join("")
          : '<p class="service-assignment-empty">No hay choferes disponibles para este servicio.</p>'
      }
    </div>
    <button class="button button--compact button--muted service-assignment-toggle" type="button" data-service-assignment-toggle-collaborators>${collaboratorsToggleLabel}</button>
    ${
      serviceAssignmentState.showCollaborators
        ? `<div class="service-assignment-group">
            ${
              collaboratorCandidates.length
                ? collaboratorCandidates.map((candidate) => renderServiceAssignmentCandidate(candidate, service)).join("")
                : '<p class="service-assignment-empty">No hay colaboradores disponibles para este servicio.</p>'
            }
          </div>`
        : ""
    }
  `;
}

function renderServiceAssignmentCandidate(candidate, service) {
  const vehicleText = getServiceAssignmentVehicleText(candidate.vehicle);
  const plate = getServiceAssignmentVehiclePlate(candidate.vehicle);
  const operationalStatus = getServiceAssignmentOperationalStatus(candidate.collaborator);
  const isCurrent = isServiceAssignedToCollaborator(service, candidate.collaborator);
  const isPreviousRejector = isServicePreviousRejectorCandidate(service, candidate.collaborator);
  const actionLabel = isCurrent ? "Actual" : isServiceAssigned(service) || isServiceRejectedWithoutAssignment(service) ? "Reasignar" : "Asignar";

  return `
    <article class="service-assignment-item">
      <div class="service-assignment-item__content">
        <div class="service-assignment-item__name-row">
          <strong>${escapeHtml(candidate.collaborator.name)}</strong>
          <span class="service-assignment-item__driver-type">${escapeHtml(getServiceAssignmentDriverType(candidate.collaborator))}</span>
          ${isPreviousRejector ? '<span class="service-assignment-item__rejector">Rechazó este servicio</span>' : ""}
        </div>
        <span>${escapeHtml(vehicleText)} · ${escapeHtml(plate)}</span>
        <small>Estado operativo: ${escapeHtml(operationalStatus)}</small>
      </div>
      <button class="button button--compact${isCurrent ? " button--muted" : ""}" type="button" data-service-assignment-candidate="${escapeHtml(candidate.collaborator.id)}">${actionLabel}</button>
    </article>
  `;
}

function confirmServiceAssignmentCandidate(collaboratorId) {
  const service = getCurrentServiceAssignmentService();
  const collaborator = getServiceCollaboratorById(collaboratorId);
  const vehicle = collaborator ? getServiceAssignmentVehicle(collaborator) : null;

  if (!canServiceAssignmentBeChanged(service)) {
    notifyServiceAssignmentChangeBlocked(service);
    serviceAssignmentState.pendingAction = null;
    renderServiceAssignmentModal();
    return;
  }

  if (!service || !collaborator || !vehicle || !isServiceCollaboratorAdministrativelyAssignable(collaborator) || !isServiceAssignmentVehicleAssignable(vehicle)) {
    notifyNewService("No se pudo completar la asignación del servicio.", "error");
    renderServiceAssignmentModal();
    return;
  }

  if (isServiceAssignedToCollaborator(service, collaborator)) {
    notifyNewService("Este colaborador ya está asignado al servicio.", "info");
    return;
  }

  if (isServicePreviousRejectorCandidate(service, collaborator)) {
    openServiceAssignmentConfirmation({
      type: "assign",
      collaboratorId,
      title: "Confirmar reasignaci\u00f3n",
      message: "Este conductor ya rechaz\u00f3 este servicio. \u00bfQuieres volver a asign\u00e1rselo?",
      confirmLabel: "Reasignar de todos modos",
      isReassignment: true,
      isPreviousRejector: true,
    });
    return;
  }

  const conflict = getServiceAssignmentTimeConflict(service, collaborator);
  const isReassignment = isServiceAssigned(service) || isServiceRejectedWithoutAssignment(service);
  const currentCollaborator = getServiceAssignedCollaborator(service);
  const vehicleSummary = `${getServiceAssignmentVehicleText(vehicle)} · ${getServiceAssignmentVehiclePlate(vehicle)}`;
  const message = conflict
    ? getServiceAssignmentConflictMessage(collaborator, conflict, vehicleSummary, isReassignment)
    : getServiceAssignmentConfirmationMessage(service, collaborator, currentCollaborator, vehicleSummary);
  const confirmLabel = conflict
    ? isReassignment
      ? "Reasignar de todos modos"
      : "Asignar de todos modos"
    : isReassignment
      ? "Reasignar"
      : "Asignar";

  openServiceAssignmentConfirmation({
    type: "assign",
    collaboratorId,
    title: conflict ? "Advertencia de horario" : isReassignment ? "Confirmar reasignación" : "Confirmar asignación",
    message,
    confirmLabel,
    isReassignment,
  });
}

function confirmRemoveServiceAssignment() {
  const service = getCurrentServiceAssignmentService();
  const collaborator = service ? getServiceAssignedCollaborator(service) : null;
  const vehicle = service ? getServiceAssignmentVehicleForService(service) : null;

  if (!service || !collaborator) {
    return;
  }

  if (!canServiceAssignmentBeChanged(service)) {
    notifyServiceAssignmentChangeBlocked(service);
    renderServiceAssignmentModal();
    return;
  }

  openServiceAssignmentConfirmation({
    type: "remove",
    title: "Quitar asignación",
    message: `Vas a quitar la asignación actual de este servicio. Colaborador: ${collaborator.name}. Vehículo: ${getServiceAssignmentVehicleText(vehicle)} · ${getServiceAssignmentVehiclePlate(vehicle)}.`,
    confirmLabel: "Quitar asignación",
  });
}

function openServiceAssignmentConfirmation(action) {
  serviceAssignmentState.pendingAction = action;
  setText("service-assignment-title", action.title);
  setText("service-assignment-confirm-message", action.message);
  setText("service-assignment-confirm-action", action.confirmLabel);
  renderServiceAssignmentViewMode();
  getElement("service-assignment-confirm-action")?.focus();
}

function cancelServiceAssignmentConfirmation() {
  serviceAssignmentState.pendingAction = null;
  renderServiceAssignmentModal();
}

function confirmServiceAssignmentAction() {
  const action = serviceAssignmentState.pendingAction;

  if (!action) {
    return;
  }

  if (action.type === "remove") {
    const service = getCurrentServiceAssignmentService();

    if (!canServiceAssignmentBeChanged(service)) {
      notifyServiceAssignmentChangeBlocked(service);
      serviceAssignmentState.pendingAction = null;
      renderServiceAssignmentModal();
      return;
    }

    removeServiceAssignment();
    return;
  }

  if (shouldPauseServiceAssignmentForPortalAccess(action)) {
    return;
  }

  assignServiceCollaborator(action.collaboratorId);
}

function shouldPauseServiceAssignmentForPortalAccess(action) {
  const service = getCurrentServiceAssignmentService();
  const collaborator = getServiceCollaboratorById(action.collaboratorId);

  if (!service || !collaborator) {
    notifyNewService("No se pudo completar la asignaci\u00f3n del servicio.", "error");
    return true;
  }

  if (!canServiceAssignmentBeChanged(service)) {
    notifyServiceAssignmentChangeBlocked(service);
    serviceAssignmentState.pendingAction = null;
    renderServiceAssignmentModal();
    return true;
  }

  const access = getServiceAssignmentPortalAccessStatus(action.collaboratorId);

  if (!access) {
    notifyNewService("No se pudo verificar el acceso del conductor. Int\u00e9ntalo nuevamente.", "error");
    return true;
  }

  if (access.status === "active") {
    return false;
  }

  if (action.portalAccessWarningAccepted && action.portalAccessStatus === access.status) {
    return false;
  }

  openServiceAssignmentConfirmation({
    ...action,
    title: getServicePortalAccessWarningTitle(access.status),
    message: getServicePortalAccessWarningMessage({
      collaborator,
      service,
      access,
      serviceLabel: getServiceIdentifier(service),
    }),
    confirmLabel: action.isReassignment ? "Reasignar de todos modos" : "Asignar de todos modos",
    portalAccessWarningAccepted: true,
    portalAccessStatus: access.status,
  });

  return true;
}

function assignServiceCollaborator(collaboratorId) {
  return document.getElementById('service-admin-form')?.requestSubmit();
}

function removeServiceAssignment() {
  const service = getCurrentServiceAssignmentService();

  if (!service) {
    return;
  }

  if (!canServiceAssignmentBeChanged(service)) {
    notifyServiceAssignmentChangeBlocked(service);
    serviceAssignmentState.pendingAction = null;
    renderServiceAssignmentModal();
    return;
  }

  service.collaboratorId = "";
  service.assignedCollaboratorId = "";
  service.driverId = "";
  service.vehicleId = "";
  service.assignedVehicleId = "";
  service.vehicleCode = "";
  service.collaborator = "Sin asignar";
  service.driver = "";
  service.chofer = "";
  service.vehicle = "Pendiente";
  service.vehicleName = "";
  service.plate = "";
  service.vehiclePlate = "";
  service.registration = "";
  service.matricula = "";
  service.assignmentStatus = "";
  service.action = "Asignar";

  serviceAssignmentState.pendingAction = null;
  renderServicesList();
  renderServiceAssignmentModal();
  emitServiceUpdatedEvent("unassigned", service);
  notifyNewService("La asignación del servicio se quitó correctamente.", "success");
}


function getCurrentServiceAssignmentService() {
  return serviceAssignmentState.serviceId ? findServiceById(serviceAssignmentState.serviceId) : null;
}

function resetServiceAssignmentModal() {
  serviceAssignmentState.serviceId = "";
  serviceAssignmentState.searchTerm = "";
  serviceAssignmentState.pendingAction = null;
  serviceAssignmentState.showCollaborators = false;

  const searchInput = getElement("service-assignment-search");

  if (searchInput) {
    searchInput.value = "";
  }

  renderServiceAssignmentViewMode();
}

function getServiceOperationLabel(service) {
  if (isServiceAssignmentNotApplicable(service)) {
    return "No aplica";
  }

  if (isServiceReassignmentRequired(service)) {
    return "Reasignaci\u00f3n requerida";
  }

  if (isServiceRejectedWithoutAssignment(service)) {
    return getServiceRejectedAssignmentText(service);
  }

  const assignedCollaborator = getServiceAssignedCollaborator(service);

  if (assignedCollaborator) {
    const assignmentStatusText = getServiceAssignmentStatusText(service);

    return assignmentStatusText ? `${assignedCollaborator.name} - ${assignmentStatusText}` : assignedCollaborator.name;
  }

  return isServiceAssigned(service) ? getServiceAssignedCollaboratorName(service) : "Sin asignar";
}

function getServiceAssignmentActionLabel(service) {
  if (isServiceReassignmentRequired(service)) {
    return "Reasignar conductor";
  }

  if (isServiceRejectedWithoutAssignment(service)) {
    return "Reasignar conductor";
  }

  return isServiceAssigned(service) ? "Reasignar" : "Asignar";
}

function isServiceReassignmentRequired(service) {
  return Boolean(service?.requiresReassignment && !isClosedService(service) && !isServiceAssigned(service));
}

function isServiceRejectedWithoutAssignment(service) {
  if (!service || isClosedService(service) || normalizeServiceStatus(getServiceDetailStatus(service)) !== "Confirmado") {
    return false;
  }

  const assignmentStatus = normalizeServiceDetailText(service.assignmentStatus || "");
  const vehicleId = service.vehicleId || service.assignedVehicleId || service.vehicleCode || "";

  return Boolean(service.rejectedByDriverId) && !assignmentStatus && !vehicleId && !isServiceAssigned(service);
}

function getServiceRejectedAssignmentText(service) {
  const rejectedCollaborator = getServiceRejectedCollaborator(service);
  const rejectedName = rejectedCollaborator?.name || "Conductor no disponible";
  const rejectedDate = formatServiceClosedAt(service.rejectedAt);

  return `Rechazado por el conductor - ${rejectedName} - ${rejectedDate}`;
}

function getServiceRejectedCollaborator(service) {
  return service?.rejectedByDriverId ? getServiceCollaboratorById(service.rejectedByDriverId) : null;
}

function isServicePreviousRejectorCandidate(service, collaborator) {
  return Boolean(service?.rejectedByDriverId && collaborator?.id && service.rejectedByDriverId === collaborator.id);
}

function getServiceAssignmentStatusText(service) {
  const assignmentStatus = normalizeServiceDetailText(service?.assignmentStatus || "");

  if (assignmentStatus === "pendiente") {
    return "Pendiente de aceptaci\u00f3n";
  }

  if (assignmentStatus === "aceptado") {
    return "Aceptado";
  }

  return "";
}

function isServiceAssignmentNotApplicable(service) {
  return [service.collaborator, service.vehicle].some((value) => normalizeServiceDetailText(value) === "no aplica");
}

function canServiceAssignmentBeChanged(service) {
  if (!service) {
    return false;
  }

  return !isServiceInProgress(service) && !isClosedService(service) && !isServiceAssignmentNotApplicable(service);
}

function notifyServiceAssignmentChangeBlocked(service) {
  if (!service) {
    notifyNewService("No se pudo completar la asignaci\u00f3n del servicio.", "error");
    return;
  }

  if (isServiceInProgress(service)) {
    notifyNewService("No se puede cambiar el conductor de un servicio en curso.", "warning");
    return;
  }

  if (isClosedService(service)) {
    notifyNewService("Este servicio cerrado no admite reasignaci\u00f3n.", "warning");
    return;
  }

  notifyNewService("Este servicio no admite asignaci\u00f3n.", "warning");
}

function isServiceAssigned(service) {
  const collaboratorName = normalizeServiceDetailText(getServiceAssignedCollaboratorName(service));

  return (
    !isServiceAssignmentNotApplicable(service) &&
    (Boolean(getServiceAssignedCollaborator(service)) || (Boolean(collaboratorName) && collaboratorName !== "sin asignar"))
  );
}

function getServiceAssignedCollaboratorName(service) {
  return service.collaborator || service.driver || service.chofer || "";
}

function getServiceAssignedCollaboratorId(service) {
  return service?.collaboratorId || service?.assignedCollaboratorId || service?.driverId || "";
}

function getServiceAssignedCollaborator(service) {
  const collaborators = getServiceCollaborators();
  const collaboratorId = getServiceAssignedCollaboratorId(service);

  if (collaboratorId) {
    const collaboratorById = collaborators.find((collaborator) => collaborator.id === collaboratorId);

    if (collaboratorById) {
      return collaboratorById;
    }
  }

  const collaboratorName = normalizeServiceDetailText(getServiceAssignedCollaboratorName(service));

  if (!collaboratorName || ["sin asignar", "no aplica"].includes(collaboratorName)) {
    return null;
  }

  return collaborators.find((collaborator) => normalizeServiceDetailText(collaborator.name) === collaboratorName) || null;
}

function getServiceCollaboratorById(collaboratorId) {
  return getServiceCollaborators().find((collaborator) => collaborator.id === collaboratorId) || null;
}

function getServiceCollaborators() {
  return window.ElaraCollaboratorsMock?.collaborators || [];
}

function getServiceAssignableCollaborators() {
  return getServiceAssignableCollaboratorsForService(getCurrentServiceAssignmentService());
}

function getServiceAssignableCollaboratorsForService(service) {
  return getServiceCollaborators()
    .map((collaborator) => ({
      collaborator,
      vehicle: getServiceAssignmentVehicle(collaborator),
    }))
    .filter(({ collaborator, vehicle }) =>
      isServiceCollaboratorAdministrativelyAssignable(collaborator) &&
      Boolean(getServiceAssignmentVehicleId(collaborator)) &&
      Boolean(vehicle) &&
      isServiceAssignmentVehicleAssignable(vehicle),
    );
}

function isServiceCollaboratorAdministrativelyAssignable(collaborator) {
  return normalizeServiceDetailText(collaborator?.administrativeStatus) === "activo";
}

function sortRejectedServiceAssignmentCandidateLast(candidates) {
  return getSortedServiceAssignmentCandidates(candidates, getCurrentServiceAssignmentService());
}

function getSortedServiceAssignmentCandidates(candidates, service) {
  return [...candidates].sort((first, second) => {
    const firstIsRejector = isServicePreviousRejectorCandidate(service, first.collaborator);
    const secondIsRejector = isServicePreviousRejectorCandidate(service, second.collaborator);

    if (firstIsRejector === secondIsRejector) {
      return 0;
    }

    return firstIsRejector ? 1 : -1;
  });
}

function matchesServiceAssignmentSearch(candidate) {
  return matchesServiceAssignmentSearchTerm(candidate, serviceAssignmentState.searchTerm);
}

function matchesServiceAssignmentSearchTerm(candidate, searchTerm) {
  if (!searchTerm) {
    return true;
  }

  const values = [
    candidate.collaborator.name,
    candidate.vehicle.brand,
    candidate.vehicle.model,
    candidate.vehicle.plate,
    candidate.vehicle.registration,
    candidate.vehicle.matricula,
    getServiceAssignmentOperationalStatus(candidate.collaborator),
    getServiceAssignmentDriverType(candidate.collaborator),
  ];

  return normalizeServiceDetailText(values.filter(Boolean).join(" ")).includes(searchTerm);
}

function getServiceAssignmentVehicleId(collaborator) {
  return collaborator?.vehicleId || (collaborator?.vehicle && collaborator.vehicle.id) || "";
}

function getServiceAssignmentVehicle(collaborator) {
  const vehicleId = getServiceAssignmentVehicleId(collaborator);

  return vehicleId ? getServiceVehicles().find((vehicle) => vehicle.id === vehicleId) || null : null;
}

function getServiceAssignmentVehicleForService(service) {
  const assignedCollaborator = getServiceAssignedCollaborator(service);

  if (assignedCollaborator) {
    const collaboratorVehicle = getServiceAssignmentVehicle(assignedCollaborator);

    if (collaboratorVehicle) {
      return collaboratorVehicle;
    }
  }

  return getServiceDetailVehicle(service);
}

function isServiceAssignmentVehicleAssignable(vehicle) {
  const validDocumentationStatuses = ["al dia", "proxima a vencer"];

  return (
    vehicle &&
    normalizeServiceDetailText(vehicle.availability) === "operativo" &&
    validDocumentationStatuses.includes(normalizeServiceDetailText(vehicle.documentationStatus))
  );
}

function getServiceAssignmentCurrentText(collaborator, vehicle) {
  if (!collaborator) {
    return "Sin asignación actual";
  }

  return `${collaborator.name} · ${getServiceAssignmentVehicleText(vehicle)} · ${getServiceAssignmentVehiclePlate(vehicle)}`;
}

function getServiceAssignmentVehicleText(vehicle) {
  if (!vehicle) {
    return "Sin vehículo";
  }

  return joinFilledValues([vehicle.brand, vehicle.model]).replace(" / ", " ") || "Vehículo sin identificar";
}

function getServiceAssignmentVehiclePlate(vehicle) {
  if (!vehicle) {
    return "Matrícula no indicada";
  }

  return getServiceDetailPlate(vehicle);
}

function getServiceAssignmentOperationalStatus(collaborator) {
  return collaborator.operationalStatus || collaborator.availability || "No disponible";
}

function getServiceAssignmentDriverType(collaborator) {
  return collaborator?.driverType === "Chofer" ? "Chofer" : "Colaborador";
}

function isServiceAssignedToCollaborator(service, collaborator) {
  const assignedCollaborator = getServiceAssignedCollaborator(service);

  return Boolean(assignedCollaborator && collaborator && assignedCollaborator.id === collaborator.id);
}

function getServiceAssignmentConfirmationMessage(service, collaborator, currentCollaborator, vehicleSummary) {
  if (currentCollaborator) {
    return `Vas a reasignar este servicio de ${currentCollaborator.name} a ${collaborator.name}. Nuevo vehículo: ${vehicleSummary}.`;
  }

  return `Vas a asignar este servicio a ${collaborator.name} con el vehículo ${vehicleSummary}.`;
}

function getServiceAssignmentPortalAccessStatus(collaboratorId) {
  const collaboratorApi = window.ElaraCollaborators;

  if (!collaboratorApi || typeof collaboratorApi.getCollaboratorPortalAccessStatus !== "function") {
    console.error("[ELARA] No se pudo verificar el acceso al Portal del conductor:", collaboratorId);
    return null;
  }

  const access = collaboratorApi.getCollaboratorPortalAccessStatus(collaboratorId);

  if (!access || !["active", "inactive", "none"].includes(access.status)) {
    console.error("[ELARA] Estado de acceso al Portal no reconocido:", collaboratorId, access);
    return null;
  }

  return access;
}

function getServicePortalAccessWarningTitle(accessStatus) {
  return accessStatus === "inactive" ? "Conductor sin acceso activo" : "Conductor sin acceso al Portal";
}

function getServicePortalAccessRiskText(accessStatus) {
  if (accessStatus === "inactive") {
    return "Este conductor tiene un usuario vinculado, pero la cuenta est\u00e1 inactiva. No podr\u00e1 ver ni gestionar el servicio desde el Portal.";
  }

  return "Este conductor no tiene un usuario activo vinculado y no podr\u00e1 ver ni gestionar el servicio desde el Portal.";
}

function getServicePortalAccessWarningMessage({ collaborator, service, access, serviceLabel }) {
  return [
    `Conductor seleccionado: ${collaborator.name}.`,
    `Tipo: ${getServiceAssignmentDriverType(collaborator)}.`,
    `Servicio afectado: ${serviceLabel || getServiceIdentifier(service)}.`,
    `Estado de acceso: ${access.label}.`,
    getServicePortalAccessRiskText(access.status),
    "Deber\u00e1s comunicarle la asignaci\u00f3n por otro medio.",
  ].join(" ");
}

function getServiceAssignmentConflictMessage(collaborator, conflict, vehicleSummary, isReassignment) {
  const actionText = isReassignment ? "reasignar" : "asignar";

  return `${collaborator.name} tiene otro servicio programado a las ${conflict.time}. La diferencia entre ambos servicios es de ${conflict.minutes} minutos. Puedes ${actionText} de todos modos con el vehículo ${vehicleSummary}.`;
}

function getServiceAssignmentTimeConflict(service, collaborator) {
  return getServiceAssignmentTimeConflictForService(service, collaborator);
}

function getServiceAssignmentTimeConflictForService(service, collaborator) {
  const targetDateTime = getServiceAssignmentDateTime(service);

  if (!targetDateTime) {
    return null;
  }

  return servicesData.services
    .filter((candidateService, index) => ensureServiceId(candidateService, index) !== getServiceIdentifier(service))
    .filter((candidateService) => !isServiceClosedForAssignment(candidateService))
    .filter((candidateService) => isServiceAssignedToCollaborator(candidateService, collaborator))
    .map((candidateService) => {
      const candidateDateTime = getServiceAssignmentDateTime(candidateService);

      if (!candidateDateTime) {
        return null;
      }

      const minutes = Math.abs(Math.round((candidateDateTime.getTime() - targetDateTime.getTime()) / 60000));

      return {
        service: candidateService,
        minutes,
        time: getServiceDetailTime(candidateService),
      };
    })
    .filter((conflict) => conflict && conflict.minutes < SERVICE_ASSIGNMENT_CONFLICT_THRESHOLD_MINUTES)
    .sort((firstConflict, secondConflict) => firstConflict.minutes - secondConflict.minutes)[0] || null;
}

function getServiceAssignmentDateTime(service) {
  const date = getServiceDetailDate(service);
  const time = getServiceDetailTime(service);

  if (!date || !time || date === "Sin definir" || time === "Sin definir") {
    return null;
  }

  const [hours, minutes] = time.split(":").map(Number);

  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) {
    return null;
  }

  const dateParts = date.includes("-") ? date.split("-") : date.split("/");
  let year;
  let month;
  let day;

  if (date.includes("-")) {
    [year, month, day] = dateParts.map(Number);
  } else {
    [day, month, year] = dateParts.map(Number);
  }

  if (!Number.isFinite(day) || !Number.isFinite(month)) {
    return null;
  }

  const resolvedYear = Number.isFinite(year) ? year : new Date().getFullYear();
  const dateTime = new Date(resolvedYear, month - 1, day, hours, minutes, 0, 0);

  return Number.isNaN(dateTime.getTime()) ? null : dateTime;
}

function isServiceClosedForAssignment(service) {
  return getServiceAssignmentClosedStatuses().includes(normalizeServiceDetailText(getServiceDetailStatus(service)));
}

function getServiceAssignmentClosedStatuses() {
  const actualStatuses = new Set(servicesData.services.map((service) => normalizeServiceDetailText(getServiceDetailStatus(service))));
  const closedStatusCandidates = ["cancelado", "finalizado", "no show", "no-show", "no realizado", "no-realizado", "completado"];

  return closedStatusCandidates.filter((status) => actualStatuses.has(status));
}

function openServiceDetailModal(serviceId) {
  const service = findServiceById(serviceId);

  if (!service) {
    notifyNewService("No se encontró el servicio seleccionado.", "warning");
    return;
  }

  serviceDetailState.serviceId = getServiceIdentifier(service);
  serviceDetailState.editMode = false;
  serviceDetailState.cancelMode = false;
  renderServiceDetailModal(service);
  openServiceModal("service-summary-modal");
}

function renderServiceDetailModal(service) {
  const passenger = getServiceDetailPassenger(service);
  const vehicle = getServiceDetailVehicle(service);
  const isEditing = serviceDetailState.editMode;
  const isCanceling = serviceDetailState.cancelMode;
  const isCanceled = isServiceCanceled(service);
  const isFinalized = isServiceFinalized(service);
  const isNoShow = isServiceNoShow(service);
  const isClosed = isClosedService(service);
  const canCancel = isServiceEligibleForAdministrativeCancellation(service);
  const isRejectedWithoutAssignment = isServiceRejectedWithoutAssignment(service);
  const requiresReassignment = isServiceReassignmentRequired(service);
  const canChangeAssignment = canServiceAssignmentBeChanged(service);
  const reassignButton = getElement("service-detail-reassign");
  const editButton = getElement("service-detail-edit");
  const cancelButton = getElement("service-detail-cancel-service");
  const viewActions = getElement("service-detail-view-actions");
  const editActions = getElement("service-detail-edit-actions");
  const view = getElement("service-detail-view");
  const cancelForm = getElement("service-detail-cancel-form");
  const editForm = getElement("service-detail-edit-form");

  setText("summary-service-number", getServiceIdentifier(service));
  setText("summary-service-status", getServiceDisplayStatus(service));
  setServiceDetailStatusCardClass(service, !isEditing && !isCanceling);
  setText("summary-service-date", getServiceDetailDate(service));
  setText("summary-service-time", getServiceDetailTime(service));
  setText("summary-service-type", service.type || "Sin tipo");
  setText("summary-service-client", getServiceListClientName(service) || "Sin cliente");
  setText("summary-service-collaborator", service.collaborator || "Sin asignar");
  setServiceDetailAssignmentSummary(service, isRejectedWithoutAssignment, requiresReassignment);
  setText("summary-service-origin", service.origin || "Sin origen");
  setText("summary-service-destination", service.destination || "Sin destino");
  setServiceDetailVehicleSummary(service, vehicle);
  setText("summary-service-notes", getServiceDetailNotes(service));
  setServiceDetailPortalAccessWarning(service);
  setServicePassengerVisibility(passenger);
  renderServiceFinancialSection(service);

  const cancellationReasonField = getElement("summary-service-cancellation-reason-field");
  const finishClosureField = getElement("summary-service-finish-closure-field");
  const noShowField = getElement("summary-service-no-show-field");

  if (cancellationReasonField) {
    cancellationReasonField.hidden = !isCanceled;
  }

  if (finishClosureField) {
    finishClosureField.hidden = !isFinalized;
  }

  if (noShowField) {
    noShowField.hidden = !isNoShow;
  }

  setText("summary-service-cancellation-reason", isCanceled ? getServiceCancellationReasonDetailText(service) : "-");
  setText("summary-service-finish-closure", isFinalized ? getServiceFinalizedClosureDetailText(service) : "-");
  setText("summary-service-no-show", isNoShow ? getServiceNoShowClosureDetailText(service) : "-");

  if (reassignButton) {
    reassignButton.hidden = !canChangeAssignment || (!isRejectedWithoutAssignment && !requiresReassignment);
  }

  if (editButton) {
    editButton.hidden = isClosed;
  }

  if (cancelButton) {
    cancelButton.hidden = !canCancel;
  }

  if (viewActions) {
    viewActions.hidden = isEditing || isCanceling;
  }

  if (editActions) {
    editActions.hidden = !isEditing;
  }

  if (view) {
    view.hidden = isEditing || isCanceling;
  }

  if (cancelForm) {
    cancelForm.hidden = !isCanceling;
  }

  if (editForm) {
    editForm.hidden = !isEditing || isCanceling;
  }

  if (isEditing) {
    populateServiceDetailEditForm(service);
  } else if (isCanceling) {
    clearServiceDetailCancelValidation();
    updateServiceCancellationReasonDetailsVisibility();
  } else {
    clearServiceDetailEditValidation();
    clearServiceDetailCancelValidation();
  }
}

function renderServiceFinancialSection(service) {
  const summary = reconcileServicePaymentStatus(service);
  const canManage = canManageServiceFinancials();
  const canRegisterPayment = canManage && summary.totalPrice !== null && summary.pendingAmount > 0 && !["Pagado", "Reembolsado", "Incobrable"].includes(summary.paymentStatus);
  const canWriteOff = canMarkServiceFinancialAsWriteOff(service, summary);
  const editButton = getElement("service-detail-financial-edit");
  const paymentButton = getElement("service-detail-payment-register");
  const writeOffButton = getElement("service-detail-writeoff");
  const writeOffField = getElement("summary-service-financial-writeoff-field");

  setText("summary-service-financial-base", formatServiceMoney(summary.basePrice));
  setText("summary-service-financial-vat", `${formatServiceMoney(summary.vatAmount)} (${formatServicePercent(summary.vatRateApplied)})`);
  setText("summary-service-financial-total", formatServiceMoney(summary.totalPrice));
  const collectionDisplayStatus = service.financial?.collectionStatus || summary.paymentStatus;
  setText("summary-service-financial-status", collectionDisplayStatus);
  setServiceFinancialStatusTone("summary-service-financial-status", collectionDisplayStatus);
  setText("summary-service-financial-paid", formatServiceMoney(summary.paidAmount));
  setText("summary-service-financial-pending", formatServiceMoney(summary.pendingAmount));
  renderServicePaymentHistory(summary.payments);
  renderServiceReceivableSection(service);

  if (writeOffField) {
    writeOffField.hidden = summary.paymentStatus !== "Incobrable";
  }

  if (summary.writeOff) {
    setText(
      "summary-service-financial-writeoff",
      `${formatServiceMoney(summary.writeOff.amount)} · ${summary.writeOff.reason || "Sin motivo"} · ${summary.writeOff.authorizedByName || "Usuario no registrado"}`,
    );
  }

  if (editButton) {
    editButton.hidden = !canManage || serviceDetailState.editMode || serviceDetailState.cancelMode;
  }

  if (paymentButton) {
    paymentButton.hidden = !canManage || serviceDetailState.editMode || serviceDetailState.cancelMode;
    paymentButton.disabled = !canRegisterPayment;
    paymentButton.title = canRegisterPayment
      ? ""
      : summary.paymentStatus === "Pagado"
        ? "El servicio est\u00e1 completamente pagado."
        : "No hay saldo pendiente disponible para registrar pago.";
  }

  if (writeOffButton) {
    writeOffButton.hidden = !isCurrentContextSuperadmin() || serviceDetailState.editMode || serviceDetailState.cancelMode;
    writeOffButton.disabled = !canWriteOff;
    writeOffButton.title = canWriteOff ? "" : "Solo se puede marcar incobrable un saldo pendiente.";
  }
}

function renderServiceReceivableSection(service) {
  const section = getElement("summary-service-receivable-section");

  if (!section || !window.ElaraReceivablesCore?.getReceivableByServiceId) {
    return;
  }

  window.ElaraReceivablesCore.reconcileReceivablesFromServices?.(getServiceCurrentUser());

  const receivable = window.ElaraReceivablesCore.getReceivableByServiceId(getServiceIdentifier(service), { includeAnulada: true });

  section.hidden = !receivable;

  if (!receivable) {
    return;
  }

  const collectButton = getElement("service-detail-receivable-collect");

  setText("summary-service-receivable-id", receivable.id);
  setText("summary-service-receivable-status", receivable.status);
  setText("summary-service-receivable-original", formatServiceMoney(receivable.originalAmount));
  setText("summary-service-receivable-pending", formatServiceMoney(receivable.pendingAmount));
  section.dataset.receivableId = receivable.id;

  if (collectButton) {
    const canCollect = window.ElaraReceivablesCore.canCollectReceivable?.(receivable, getServiceCurrentUser());
    collectButton.hidden = !canCollect;
  }
}

function renderServicePaymentHistory(payments) {
  const container = getElement("summary-service-payment-history");

  if (!container) {
    return;
  }

  if (!payments.length) {
    container.innerHTML = "Sin pagos registrados";
    return;
  }

  container.innerHTML = payments
    .slice()
    .sort((first, second) => getServicePaymentSortTime(second.registeredAt) - getServicePaymentSortTime(first.registeredAt))
    .map(
      (payment) => `
        <article class="service-financial-payment">
          <time>${escapeHtml(formatServicePaymentDateTime(payment.registeredAt))}</time>
          <strong>${escapeHtml(formatServiceMoney(payment.amount))}</strong>
          <span>${escapeHtml(payment.method)}</span>
          ${
            payment.method === "Efectivo" && (payment.receiverName || payment.cashCollectorName)
              ? `<small>Cobrado por ${escapeHtml(payment.receiverName || payment.cashCollectorName)}</small>`
              : ""
          }
          ${payment.reference ? `<small>Ref. ${escapeHtml(payment.reference)}</small>` : ""}
          <small>${escapeHtml(payment.registeredByName || "Usuario no registrado")}</small>
        </article>
      `,
    )
    .join("");
}

function setServiceFinancialStatusTone(elementId, status) {
  const element = getElement(elementId);

  if (!element) {
    return;
  }

  Object.values(SERVICE_FINANCIAL_STATUS_TONES).forEach((tone) => {
    element.classList.remove(`financial-status--${tone}`);
  });
  element.classList.add("financial-status");
  element.classList.add(`financial-status--${SERVICE_FINANCIAL_STATUS_TONES[status] || "neutral"}`);
}

function initServiceFinancialControls() {
  const editPriceButton = getElement("service-detail-financial-edit");
  const paymentButton = getElement("service-detail-payment-register");
  const writeOffButton = getElement("service-detail-writeoff");
  const receivableOpenButton = getElement("service-detail-receivable-open");
  const receivableCollectButton = getElement("service-detail-receivable-collect");
  const paymentForm = getElement("service-payment-form");
  const paymentCancel = getElement("service-payment-cancel");
  const writeOffForm = getElement("service-writeoff-form");
  const writeOffCancel = getElement("service-writeoff-cancel");

  if (editPriceButton && !editPriceButton.dataset.serviceFinancialReady) {
    editPriceButton.dataset.serviceFinancialReady = "true";
    editPriceButton.addEventListener("click", enterServiceDetailEditMode);
  }

  if (paymentButton && !paymentButton.dataset.serviceFinancialReady) {
    paymentButton.dataset.serviceFinancialReady = "true";
    paymentButton.addEventListener("click", openServicePaymentModal);
  }

  if (writeOffButton && !writeOffButton.dataset.serviceFinancialReady) {
    writeOffButton.dataset.serviceFinancialReady = "true";
    writeOffButton.addEventListener("click", openServiceWriteOffModal);
  }

  if (receivableOpenButton && !receivableOpenButton.dataset.serviceFinancialReady) {
    receivableOpenButton.dataset.serviceFinancialReady = "true";
    receivableOpenButton.addEventListener("click", openServiceReceivableDetail);
  }

  if (receivableCollectButton && !receivableCollectButton.dataset.serviceFinancialReady) {
    receivableCollectButton.dataset.serviceFinancialReady = "true";
    receivableCollectButton.addEventListener("click", openServiceReceivablePayment);
  }

  if (paymentForm && !paymentForm.dataset.serviceFinancialReady) {
    paymentForm.dataset.serviceFinancialReady = "true";
    paymentForm.addEventListener("submit", registerServicePayment);
  }

  if (paymentCancel && !paymentCancel.dataset.serviceFinancialReady) {
    paymentCancel.dataset.serviceFinancialReady = "true";
    paymentCancel.addEventListener("click", () => closeServiceModal(getElement("service-payment-modal")));
  }

  if (writeOffForm && !writeOffForm.dataset.serviceFinancialReady) {
    writeOffForm.dataset.serviceFinancialReady = "true";
    writeOffForm.addEventListener("submit", markServiceAsWriteOff);
  }

  if (writeOffCancel && !writeOffCancel.dataset.serviceFinancialReady) {
    writeOffCancel.dataset.serviceFinancialReady = "true";
    writeOffCancel.addEventListener("click", () => closeServiceModal(getElement("service-writeoff-modal")));
  }
}

function ensureServiceFinancialModals() {
  return Boolean(getElement("service-payment-modal") && getElement("service-writeoff-modal"));
}

function getServiceDetailReceivableId() {
  return getElement("summary-service-receivable-section")?.dataset.receivableId || "";
}

function openServiceReceivableDetail() {
  const receivableId = getServiceDetailReceivableId();

  if (!receivableId || !window.ElaraReceivables?.openReceivableDetail) {
    notifyNewService("No se encontr\u00f3 la cuenta por cobrar asociada.", "warning");
    return;
  }

  window.ElaraReceivables.openReceivableDetail(receivableId);
}

function openServiceReceivablePayment() {
  const receivableId = getServiceDetailReceivableId();

  if (!receivableId || !window.ElaraReceivables?.openReceivablePaymentModal) {
    notifyNewService("No se encontr\u00f3 la cuenta por cobrar asociada.", "warning");
    return;
  }

  window.ElaraReceivables.openReceivablePaymentModal(receivableId);
}

function openServicePaymentModal() {
  const service = getCurrentServiceDetailService();

  if (!service || !canManageServiceFinancials()) {
    notifyNewService("No tienes permiso para registrar pagos.", "error");
    return;
  }

  const summary = reconcileServicePaymentStatus(service);

  if (summary.totalPrice === null) {
    notifyNewService("Define el precio del servicio antes de registrar pagos.", "warning");
    return;
  }

  if (summary.pendingAmount <= 0) {
    notifyNewService(summary.paymentStatus === "Pagado" ? "El servicio est\u00e1 completamente pagado." : "Este servicio no tiene saldo pendiente.", "info");
    return;
  }

  clearServicePaymentValidation();
  setInputValue("service-payment-amount", "");
  setInputValue("service-payment-reference", "");
  setInputValue("service-payment-notes", "");
  renderServicePaymentSummary(summary);
  openServiceFinancialModal("service-payment-modal");
}

function openServiceFinancialModal(modalId) {
  const detailModal = getElement("service-summary-modal");

  if (detailModal && !detailModal.hidden) {
    detailModal.hidden = true;
    serviceFinancialState.returnToDetail = true;
  }

  openServiceModal(modalId);
}

function registerServicePayment(event) {
  return window.ElaraOperationalData.blocked();

  event.preventDefault();

  const service = getCurrentServiceDetailService();
  const summary = service ? reconcileServicePaymentStatus(service) : null;
  const currentUser = getServiceCurrentUser();
  const amount = getNullableMoneyValue(getInputValue("service-payment-amount"));
  const method = "Efectivo";

  clearServicePaymentValidation();

  if (!service || !summary || !canManageServiceFinancials()) {
    showServicePaymentError("No tienes permiso para registrar pagos.");
    return;
  }

  if (!currentUser) {
    showServicePaymentError("La sesion no es valida. Vuelve a iniciar sesion.");
    return;
  }

  if (summary.totalPrice === null) {
    showServicePaymentError("Define el precio del servicio antes de registrar pagos.", ["service-payment-amount"]);
    return;
  }

  if (amount === null || amount <= 0) {
    showServicePaymentError("Introduce un importe mayor que 0.", ["service-payment-amount"]);
    return;
  }

  if (amount > summary.pendingAmount) {
    showServicePaymentError("El importe no puede superar el saldo pendiente.", ["service-payment-amount"]);
    return;
  }

  const payment = {
    id: getNextServicePaymentId(),
    type: "payment",
    amount,
    method,
    reference: getInputValue("service-payment-reference"),
    notes: getInputValue("service-payment-notes"),
    serviceId: getServiceIdentifier(service),
    customerId: service.customerCode || service.customerId || null,
    registeredByUserId: currentUser?.id || "",
    registeredByName: currentUser?.name || "Administracion",
    registeredAt: new Date().toISOString(),
    status: "Registrado",
  };

  if (!window.ElaraCash || typeof window.ElaraCash.registerServiceCashPayment !== "function") {
    showServicePaymentError("No se pudo registrar el movimiento de caja. Intentalo nuevamente.");
    return;
  }

  try {
    window.ElaraCash.registerServiceCashPayment({
      service,
      payment,
      collector: {
        type: "Elara",
        id: currentUser.id,
        name: currentUser.name || "Administracion",
      },
    });
  } catch (error) {
    console.error("[ELARA] No se pudo registrar el cobro en efectivo:", error);
    showServicePaymentError("No se pudo registrar el movimiento de caja. Intentalo nuevamente.");
    return;
  }

  service.financial.payments.push(payment);
  reconcileServicePaymentStatus(service);
  refreshServiceFinancialViews("payment-registered", service);
  closeServiceModal(getElement("service-payment-modal"));
  notifyNewService("Pago registrado correctamente.", "success");
}

function openServiceWriteOffModal() {
  const service = getCurrentServiceDetailService();
  const summary = service ? reconcileServicePaymentStatus(service) : null;

  if (!service || !summary || !isCurrentContextSuperadmin()) {
    notifyNewService("Solo Superadmin puede marcar un saldo como incobrable.", "error");
    return;
  }

  if (!canMarkServiceFinancialAsWriteOff(service, summary)) {
    notifyNewService("Solo se puede marcar incobrable un servicio con saldo pendiente.", "warning");
    return;
  }

  clearServiceWriteOffValidation();
  setInputValue("service-writeoff-reason", "");
  setText("service-writeoff-summary", `Saldo pendiente: ${formatServiceMoney(summary.pendingAmount)} · Servicio ${getServiceIdentifier(service)}`);
  openServiceFinancialModal("service-writeoff-modal");
}

function markServiceAsWriteOff(event) {
  event.preventDefault();

  const service = getCurrentServiceDetailService();
  const summary = service ? reconcileServicePaymentStatus(service) : null;
  const currentUser = getServiceCurrentUser();
  const reason = getInputValue("service-writeoff-reason");

  clearServiceWriteOffValidation();

  if (!service || !summary || !isCurrentContextSuperadmin()) {
    showServiceWriteOffError("Solo Superadmin puede marcar un saldo como incobrable.");
    return;
  }

  if (!currentUser) {
    showServiceWriteOffError("La sesion no es valida. Vuelve a iniciar sesion.");
    return;
  }

  if (!canMarkServiceFinancialAsWriteOff(service, summary)) {
    showServiceWriteOffError("Solo se puede marcar incobrable un servicio con saldo pendiente.");
    return;
  }

  if (!reason) {
    showServiceWriteOffError("Introduce el motivo obligatorio.", ["service-writeoff-reason"]);
    return;
  }

  service.financial.writeOff = {
    amount: summary.pendingAmount,
    reason,
    authorizedByUserId: currentUser?.id || "",
    authorizedByName: currentUser?.name || "Superadmin",
    authorizedAt: new Date().toISOString(),
  };
  reconcileServicePaymentStatus(service);
  refreshServiceFinancialViews("writeoff", service);
  closeServiceModal(getElement("service-writeoff-modal"));
  notifyNewService("Saldo marcado como incobrable.", "success");
}

function refreshServiceFinancialViews(reason, service) {
  renderServicesSummary();
  renderServicesList();
  renderServiceDetailModal(service);
  emitServiceUpdatedEvent(reason, service);
}

function getNextServicePaymentId() {
  const maxPaymentNumber = (servicesData.services || []).reduce((maxValue, service) => {
    const serviceMaxPaymentNumber = (service.financial?.payments || []).reduce((paymentMaxValue, payment) => {
      const match = String(payment.id || "").match(/PAY-(\d+)/);

      return Math.max(paymentMaxValue, match ? Number(match[1]) : 0);
    }, 0);

    return Math.max(maxValue, serviceMaxPaymentNumber);
  }, 0);

  return `PAY-${String(maxPaymentNumber + 1).padStart(4, "0")}`;
}

function getServiceCurrentUser() {
  return window.ElaraAuth && typeof window.ElaraAuth.getCurrentUser === "function" ? window.ElaraAuth.getCurrentUser() : null;
}

function getServiceActiveContext() {
  return window.ElaraAuth && typeof window.ElaraAuth.getActiveContext === "function" ? window.ElaraAuth.getActiveContext() : "";
}

function canManageServiceFinancials() {
  return ["superadmin", "administrativo"].includes(getServiceActiveContext());
}

function isCurrentContextSuperadmin() {
  return getServiceActiveContext() === "superadmin";
}

function canMarkServiceFinancialAsWriteOff(service, summary = calculateServiceFinancialSummary(service)) {
  return Boolean(
    isCurrentContextSuperadmin() &&
      summary.totalPrice !== null &&
      summary.pendingAmount > 0 &&
      !["Pagado", "Incobrable", "Reembolsado"].includes(summary.paymentStatus),
  );
}

function renderServicePaymentSummary(summary) {
  const container = getElement("service-payment-summary");

  if (!container) {
    return;
  }

  container.innerHTML = `
    <span>Total: <strong>${escapeHtml(formatServiceMoney(summary.totalPrice))}</strong></span>
    <span>Pagado: <strong>${escapeHtml(formatServiceMoney(summary.paidAmount))}</strong></span>
    <span>Pendiente: <strong>${escapeHtml(formatServiceMoney(summary.pendingAmount))}</strong></span>
  `;
}

function clearServicePaymentValidation() {
  clearServiceFinancialFormValidation("service-payment-form", "service-payment-error");
}

function showServicePaymentError(message, fieldIds = []) {
  showServiceFinancialFormError("service-payment-form", "service-payment-error", message, fieldIds);
}

function clearServiceWriteOffValidation() {
  clearServiceFinancialFormValidation("service-writeoff-form", "service-writeoff-error");
}

function showServiceWriteOffError(message, fieldIds = []) {
  showServiceFinancialFormError("service-writeoff-form", "service-writeoff-error", message, fieldIds);
}

function clearServiceFinancialFormValidation(formId, errorId) {
  const form = getElement(formId);
  const error = getElement(errorId);

  form?.querySelectorAll(".field--invalid").forEach((field) => field.classList.remove("field--invalid"));

  if (error) {
    error.textContent = "";
    error.hidden = true;
  }
}

function showServiceFinancialFormError(formId, errorId, message, fieldIds = []) {
  const error = getElement(errorId);

  fieldIds.forEach((fieldId) => getElement(fieldId)?.closest(".field")?.classList.add("field--invalid"));

  if (error) {
    error.textContent = message;
    error.hidden = false;
  }

  if (fieldIds[0]) {
    getElement(fieldIds[0])?.focus();
  }
}

function initServiceDetailControls() {
  const reassignButton = getElement("service-detail-reassign");
  const editButton = getElement("service-detail-edit");
  const administrativeCancelButton = getElement("service-detail-cancel-service");
  const cancelButton = getElement("service-detail-cancel");
  const cancelForm = getElement("service-detail-cancel-form");
  const cancelBackButton = getElement("service-detail-cancel-back");
  const cancelReasonCode = getElement("service-detail-cancel-reason-code");
  const editForm = getElement("service-detail-edit-form");
  const typeSelect = getElement("service-detail-edit-type");
  const typeChangeCancel = getElement("service-detail-type-change-cancel");
  const typeChangeConfirm = getElement("service-detail-type-change-confirm-action");

  if (reassignButton && !reassignButton.dataset.serviceDetailReady) {
    reassignButton.dataset.serviceDetailReady = "true";
    reassignButton.addEventListener("click", openRejectedServiceReassignmentFromDetail);
  }

  if (editButton && !editButton.dataset.serviceDetailReady) {
    editButton.dataset.serviceDetailReady = "true";
    editButton.addEventListener("click", enterServiceDetailEditMode);
  }

  if (administrativeCancelButton && !administrativeCancelButton.dataset.serviceDetailReady) {
    administrativeCancelButton.dataset.serviceDetailReady = "true";
    administrativeCancelButton.addEventListener("click", enterServiceDetailCancelMode);
  }

  if (cancelButton && !cancelButton.dataset.serviceDetailReady) {
    cancelButton.dataset.serviceDetailReady = "true";
    cancelButton.addEventListener("click", exitServiceDetailEditMode);
  }

  if (cancelBackButton && !cancelBackButton.dataset.serviceDetailReady) {
    cancelBackButton.dataset.serviceDetailReady = "true";
    cancelBackButton.addEventListener("click", exitServiceDetailCancelMode);
  }

  if (editForm && !editForm.dataset.serviceDetailReady) {
    editForm.dataset.serviceDetailReady = "true";
    editForm.addEventListener("submit", saveServiceDetailEdit);
  }

  if (cancelForm && !cancelForm.dataset.serviceDetailReady) {
    cancelForm.dataset.serviceDetailReady = "true";
    cancelForm.addEventListener("submit", confirmServiceAdministrativeCancellation);
  }

  if (cancelReasonCode && !cancelReasonCode.dataset.serviceDetailReady) {
    cancelReasonCode.dataset.serviceDetailReady = "true";
    cancelReasonCode.addEventListener("change", handleServiceCancellationReasonChange);
  }

  if (typeSelect && !typeSelect.dataset.serviceDetailReady) {
    typeSelect.dataset.serviceDetailReady = "true";
    typeSelect.addEventListener("change", handleServiceDetailTypeChange);
  }

  if (typeChangeCancel && !typeChangeCancel.dataset.serviceDetailReady) {
    typeChangeCancel.dataset.serviceDetailReady = "true";
    typeChangeCancel.addEventListener("click", cancelServiceDetailTypeChange);
  }

  if (typeChangeConfirm && !typeChangeConfirm.dataset.serviceDetailReady) {
    typeChangeConfirm.dataset.serviceDetailReady = "true";
    typeChangeConfirm.addEventListener("click", confirmServiceDetailTypeChange);
  }
}

function enterServiceDetailEditMode() {
  const service = getCurrentServiceDetailService();

  if (!service || isServiceCanceled(service)) {
    return;
  }

  serviceDetailState.editMode = true;
  serviceDetailState.originalType = service.type || NEW_SERVICE_DEFAULT_TYPE;
  serviceDetailState.activeType = service.type || NEW_SERVICE_DEFAULT_TYPE;
  serviceDetailState.pendingType = "";
  serviceDetailState.originalSpecificValues = getServiceTypeSpecificValues(service);
  serviceDetailState.typeChangeConfirmed = false;
  renderServiceDetailModal(service);
}

function enterServiceDetailCancelMode() {
  const service = getCurrentServiceDetailService();

  if (!service || !isServiceEligibleForAdministrativeCancellation(service)) {
    return;
  }

  serviceDetailState.editMode = false;
  serviceDetailState.cancelMode = true;
  setInputValue("service-detail-cancel-reason-code", "");
  setInputValue("service-detail-cancel-reason-details", "");
  updateServiceCancellationReasonDetailsVisibility();
  renderServiceDetailModal(service);
}

function exitServiceDetailCancelMode() {
  const service = getCurrentServiceDetailService();

  serviceDetailState.cancelMode = false;
  clearServiceDetailCancelValidation();

  if (service) {
    renderServiceDetailModal(service);
  }
}

function confirmServiceAdministrativeCancellation(event) {
  event?.preventDefault();
  return document.getElementById('service-admin-form')?.requestSubmit();
}

function exitServiceDetailEditMode() {
  const service = getCurrentServiceDetailService();

  serviceDetailState.editMode = false;
  serviceDetailState.pendingType = "";
  restoreServiceDetailSpecificSnapshot(service);
  clearServiceDetailEditValidation();

  if (service) {
    renderServiceDetailModal(service);
  }
}

function saveServiceDetailEdit(event) {
  event?.preventDefault();
  return document.getElementById('service-admin-form')?.requestSubmit();
}

function populateServiceDetailEditForm(service) {
  const isInProgress = isServiceInProgress(service);
  const notice = getElement("service-detail-edit-notice");
  const passengerName = getServiceDetailPassengerNameValue(service);
  const activeType = serviceDetailState.activeType || service.type || NEW_SERVICE_DEFAULT_TYPE;

  setInputValue("service-detail-edit-type", activeType);
  setInputValue("service-detail-edit-date", formatServiceDateForInput(getServiceDetailDate(service)));
  setInputValue("service-detail-edit-time", getServiceDetailTime(service) === "Sin definir" ? "" : getServiceDetailTime(service));
  setInputValue("service-detail-edit-origin", service.origin || "");
  setInputValue("service-detail-edit-destination", service.destination || "");
  setInputValue("service-detail-edit-price", getServiceDetailPriceNumber(service));
  setInputValue("service-detail-edit-notes", getServiceDetailRawNotes(service));
  setInputValue("service-detail-edit-passenger-name", passengerName);
  setInputValue("service-detail-edit-passenger-phone", service.passengerPhone || "");
  setInputValue("service-detail-edit-passenger-email", service.passengerEmail || "");

  setServiceDetailEditOperationalFieldsDisabled(isInProgress);
  renderServiceDetailSpecificFields(activeType, getServiceTypeSpecificValues(service));
  renderServiceDetailTypeChangeConfirmation();

  if (notice) {
    notice.hidden = !isInProgress;
  }
}

function getServiceDetailEditFormData() {
  const type = serviceDetailState.activeType || getInputValue("service-detail-edit-type");

  return {
    type,
    date: getInputValue("service-detail-edit-date"),
    time: getInputValue("service-detail-edit-time"),
    origin: getInputValue("service-detail-edit-origin"),
    destination: getInputValue("service-detail-edit-destination"),
    price: getInputValue("service-detail-edit-price"),
    notes: getInputValue("service-detail-edit-notes"),
    passengerName: getInputValue("service-detail-edit-passenger-name"),
    passengerPhone: getInputValue("service-detail-edit-passenger-phone"),
    passengerEmail: getInputValue("service-detail-edit-passenger-email"),
    specifics: getServiceDetailSpecificFormData(type),
  };
}

function handleServiceDetailTypeChange() {
  const typeSelect = getElement("service-detail-edit-type");
  const selectedType = typeSelect ? typeSelect.value : "";
  const currentType = serviceDetailState.activeType || serviceDetailState.originalType;

  if (!selectedType || selectedType === currentType) {
    serviceDetailState.pendingType = "";
    renderServiceDetailTypeChangeConfirmation();
    return;
  }

  serviceDetailState.pendingType = selectedType;
  renderServiceDetailTypeChangeConfirmation();
}

function cancelServiceDetailTypeChange() {
  serviceDetailState.pendingType = "";
  setInputValue("service-detail-edit-type", serviceDetailState.activeType || serviceDetailState.originalType || NEW_SERVICE_DEFAULT_TYPE);
  renderServiceDetailTypeChangeConfirmation();
}

function confirmServiceDetailTypeChange() {
  const pendingType = serviceDetailState.pendingType;
  const service = getCurrentServiceDetailService();

  if (!pendingType) {
    return;
  }

  if (service) {
    clearServiceTypeSpecificProperties(service);
    serviceDetailState.typeChangeConfirmed = true;
  }

  serviceDetailState.activeType = pendingType;
  serviceDetailState.pendingType = "";
  setInputValue("service-detail-edit-type", pendingType);
  clearServiceDetailSpecificFormFields();
  renderServiceDetailSpecificFields(pendingType, {});
  renderServiceDetailTypeChangeConfirmation();
  clearServiceDetailEditValidation();
}

function renderServiceDetailTypeChangeConfirmation() {
  const confirmation = getElement("service-detail-type-change-confirm");

  if (confirmation) {
    confirmation.hidden = !serviceDetailState.pendingType;
  }
}

function renderServiceDetailSpecificFields(type, values = {}) {
  const container = getElement("service-detail-specific-fields");
  const fields = getServiceTypeSpecificFields(type);

  if (!container) {
    return;
  }

  if (!fields.length) {
    container.innerHTML = "";
    return;
  }

  container.innerHTML = `
    <div class="form-grid">
      ${fields.map((field) => renderServiceDetailSpecificField(field, values[field.key] || "")).join("")}
    </div>
  `;
}

function renderServiceDetailSpecificField(field, value) {
  const fieldId = getServiceDetailSpecificFieldId(field.key);
  const optionalClass = field.required ? "" : " field--optional";

  if (field.type === "select") {
    return `
      <label class="field${optionalClass}">
        <span>${escapeHtml(field.label)}</span>
        <select id="${escapeHtml(fieldId)}" data-service-detail-specific="${escapeHtml(field.key)}"${field.required ? " required" : ""}>
          ${(field.options || [])
            .map((option) => `<option value="${escapeHtml(option)}"${option === value ? " selected" : ""}>${escapeHtml(option)}</option>`)
            .join("")}
        </select>
      </label>
    `;
  }

  if (field.type === "textarea") {
    return `
      <label class="field${optionalClass} field--compact-textarea">
        <span>${escapeHtml(field.label)}</span>
        <textarea id="${escapeHtml(fieldId)}" data-service-detail-specific="${escapeHtml(field.key)}" rows="2">${escapeHtml(value)}</textarea>
      </label>
    `;
  }

  return `
    <label class="field${optionalClass}">
      <span>${escapeHtml(field.label)}</span>
      <input id="${escapeHtml(fieldId)}" data-service-detail-specific="${escapeHtml(field.key)}" type="${escapeHtml(field.type)}" value="${escapeHtml(value)}"${field.min ? ` min="${escapeHtml(field.min)}"` : ""}${field.required ? " required" : ""} />
    </label>
  `;
}

function getServiceDetailSpecificFormData(type) {
  return getServiceTypeSpecificFields(type).reduce((data, field) => {
    data[field.key] = getInputValue(getServiceDetailSpecificFieldId(field.key));
    return data;
  }, {});
}

function clearServiceDetailSpecificFormFields() {
  const container = getElement("service-detail-specific-fields");

  if (!container) {
    return;
  }

  container.querySelectorAll("input, textarea").forEach((input) => {
    input.value = "";
  });

  container.querySelectorAll("select").forEach((select) => {
    select.selectedIndex = 0;
  });
}

function getServiceDetailSpecificFieldId(key) {
  return `service-detail-specific-${key}`;
}

function validateServiceDetailEditForm(formData, service) {
  const invalidFields = [];

  if (serviceDetailState.pendingType) {
    return {
      valid: false,
      fields: ["service-detail-edit-type"],
      message: "Confirma o cancela el cambio de tipo antes de guardar.",
    };
  }

  if (!isServiceInProgress(service)) {
    if (!formData.type) {
      invalidFields.push("service-detail-edit-type");
    }

    if (!formData.date) {
      invalidFields.push("service-detail-edit-date");
    }

    if (!formData.time) {
      invalidFields.push("service-detail-edit-time");
    }

    if (!formData.origin) {
      invalidFields.push("service-detail-edit-origin");
    }

    if (!formData.destination) {
      invalidFields.push("service-detail-edit-destination");
    }

    if (formData.origin && formData.destination && normalizeServiceDetailText(formData.origin) === normalizeServiceDetailText(formData.destination)) {
      invalidFields.push("service-detail-edit-origin", "service-detail-edit-destination");
    }

    if (formData.price && !isValidServiceDetailPrice(formData.price)) {
      invalidFields.push("service-detail-edit-price");
    }

    const priceValidationMessage = getServiceDetailPriceValidationMessage(formData.price, service);

    if (priceValidationMessage) {
      invalidFields.push("service-detail-edit-price");
      return {
        valid: false,
        fields: [...new Set(invalidFields)],
        message: priceValidationMessage,
      };
    }

    getServiceTypeSpecificFields(formData.type)
      .filter((field) => field.required && !formData.specifics[field.key])
      .forEach((field) => invalidFields.push(getServiceDetailSpecificFieldId(field.key)));
  }

  if (invalidFields.length) {
    return {
      valid: false,
      fields: [...new Set(invalidFields)],
      message: "Revisa los campos obligatorios del servicio.",
    };
  }

  return { valid: true, fields: [], message: "" };
}

function updateServiceFromDetailEdit(service, formData) {
  if (!isServiceInProgress(service)) {
    clearServiceTypeSpecificProperties(service);
    service.type = formData.type;
    service.date = formatDateForMock(formData.date);
    service.time = formData.time;
    service.origin = formData.origin;
    service.destination = formData.destination;
    service.price = formatServiceDetailPriceForMock(formData.price);
    updateServiceFinancialBasePrice(service, formData.price);
    applyServiceTypeSpecificProperties(service, formData.type, formData.specifics);
  }

  service.notes = formData.notes || "Sin observaciones.";
  setServiceDetailPassengerData(service, formData);
}

function getServiceDetailPriceValidationMessage(price, service) {
  const summary = calculateServiceFinancialSummary(service);

  if (!price) {
    return summary.paidAmount > 0 ? "El nuevo total no puede ser inferior al importe ya pagado." : "";
  }

  const basePrice = getNullableMoneyValue(price);

  if (basePrice === null || basePrice <= 0) {
    return "Revisa los campos obligatorios del servicio.";
  }

  const vatRateApplied = summary.basePrice === null ? getServiceGlobalVatRate() : summary.vatRateApplied;
  const totalPrice = roundMoney(basePrice + (basePrice * vatRateApplied) / 100);

  return totalPrice < summary.paidAmount ? "El nuevo total no puede ser inferior al importe ya pagado." : "";
}

function updateServiceFinancialBasePrice(service, price) {
  const summary = reconcileServicePaymentStatus(service);
  const basePrice = getNullableMoneyValue(price);

  if (basePrice === null) {
    service.financial = {
      ...service.financial,
      basePrice: null,
      vatRateApplied: 0,
      vatAmount: 0,
      totalPrice: null,
    };
    reconcileServicePaymentStatus(service);
    return;
  }

  const vatRateApplied = summary.basePrice === null ? getServiceGlobalVatRate() : summary.vatRateApplied;

  service.financial = {
    ...service.financial,
    basePrice,
    vatRateApplied,
    vatAmount: roundMoney((basePrice * vatRateApplied) / 100),
    totalPrice: roundMoney(basePrice + (basePrice * vatRateApplied) / 100),
  };
  reconcileServicePaymentStatus(service);
}

function setServiceDetailPassengerData(service, formData) {
  const nameKey = ["passengerName", "passenger", "passengerFullName", "pasajero", "travelerName"].find((key) =>
    Object.prototype.hasOwnProperty.call(service, key),
  );
  const resolvedNameKey = nameKey || "passengerName";

  service[resolvedNameKey] = formData.passengerName;

  if (Object.prototype.hasOwnProperty.call(service, "passengerPhone") || formData.passengerPhone) {
    service.passengerPhone = formData.passengerPhone;
  }

  if (Object.prototype.hasOwnProperty.call(service, "passengerEmail") || formData.passengerEmail) {
    service.passengerEmail = formData.passengerEmail;
  }
}

function getServiceTypeSpecificFields(type) {
  return SERVICE_TYPE_SPECIFIC_FIELDS[type] || [];
}

function getServiceTypeSpecificValues(service) {
  return getAllServiceTypeSpecificFields().reduce((values, field) => {
    values[field.key] = service[field.key] || "";
    return values;
  }, {});
}

function getAllServiceTypeSpecificFields() {
  return Object.values(SERVICE_TYPE_SPECIFIC_FIELDS).flat();
}

function clearServiceTypeSpecificProperties(service) {
  getAllServiceTypeSpecificFields().forEach((field) => {
    delete service[field.key];
  });
}

function applyServiceTypeSpecificProperties(service, type, specifics) {
  getServiceTypeSpecificFields(type).forEach((field) => {
    const value = specifics[field.key];

    if (value) {
      service[field.key] = value;
    }
  });
}

function restoreServiceDetailSpecificSnapshot(service) {
  if (!service || !serviceDetailState.typeChangeConfirmed) {
    return;
  }

  clearServiceTypeSpecificProperties(service);
  Object.entries(serviceDetailState.originalSpecificValues || {}).forEach(([key, value]) => {
    if (value) {
      service[key] = value;
    }
  });
  serviceDetailState.typeChangeConfirmed = false;
}

function getServiceSpecificsSummary(type, specifics) {
  if (type === "Mascotas") {
    return `Mascota: ${specifics.petType || "Sin tipo"}, tamaño ${specifics.petSize || "sin definir"}`;
  }

  if (type === "Full Day") {
    return joinFilledValues([
      formatFullDayHours(specifics.fullDayHours),
      specifics.fullDayZone ? `Zona: ${specifics.fullDayZone}` : "",
      specifics.fullDayNotes ? `Requerimientos: ${specifics.fullDayNotes}` : "",
    ]) || "Full Day sin detalles adicionales";
  }

  if (type === "Aeropuerto") {
    return joinFilledValues([
      specifics.flightNumber ? `Vuelo: ${specifics.flightNumber}` : "",
      specifics.flightTerminal ? `Terminal: ${specifics.flightTerminal}` : "",
      specifics.luggage ? `Equipaje: ${specifics.luggage}` : "",
    ]) || "Sin detalles adicionales";
  }

  return "Sin detalles adicionales";
}

function getCurrentServiceDetailService() {
  return serviceDetailState.serviceId ? findServiceById(serviceDetailState.serviceId) : null;
}

function openRejectedServiceReassignmentFromDetail() {
  const service = getCurrentServiceDetailService();

  if (!service || (!isServiceRejectedWithoutAssignment(service) && !isServiceReassignmentRequired(service))) {
    return;
  }

  if (!canServiceAssignmentBeChanged(service)) {
    notifyServiceAssignmentChangeBlocked(service);
    return;
  }

  openServiceAssignmentModal(getServiceIdentifier(service));
}

function refreshCurrentServiceDetailIfOpen(service) {
  if (!serviceDetailState.serviceId || serviceDetailState.serviceId !== getServiceIdentifier(service)) {
    return;
  }

  serviceDetailState.editMode = false;
  serviceDetailState.cancelMode = false;
  renderServiceDetailModal(service);
}

function setServiceDetailAssignmentSummary(service, isRejectedWithoutAssignment, requiresReassignment = isServiceReassignmentRequired(service)) {
  const field = getElement("summary-service-assignment-status-field");
  const assignmentStatusText = requiresReassignment
    ? "Reasignaci\u00f3n requerida"
    : isRejectedWithoutAssignment
      ? getServiceRejectedAssignmentText(service)
      : getServiceAssignmentStatusText(service);

  if (!field) {
    return;
  }

  field.hidden = !assignmentStatusText;
  setText("summary-service-assignment-status", assignmentStatusText || "-");
}

function isServiceCanceled(service) {
  return normalizeServiceStatus(getServiceDetailStatus(service)) === "Cancelado";
}

function isServiceFinalized(service) {
  return normalizeServiceStatus(getServiceDetailStatus(service)) === "Finalizado";
}

function isServiceNoShow(service) {
  return normalizeServiceStatus(getServiceDetailStatus(service)) === "No show";
}

function isServiceEligibleForAdministrativeCancellation(service) {
  return ["Pendiente", "Confirmado"].includes(normalizeServiceStatus(getServiceDetailStatus(service)));
}

function isServiceInProgress(service) {
  return normalizeServiceDetailText(getServiceDetailStatus(service)) === "en curso";
}

function cancelServiceFromAdministration(service, cancellation) {
  service.status = "Cancelado";
  service.closureType = "Cancelación";
  service.closureSource = "Administración";
  service.closureReasonCode = cancellation.reasonCode;
  service.closureReason = cancellation.reason;
  service.closureReasonDetails = cancellation.reasonDetails || "";
  service.closedAt = new Date().toISOString();
  service.action = "Revisar";
}

function getServiceCancellationReasonLabel(reasonCode) {
  return SERVICE_CANCELLATION_REASONS.find((reason) => reason.code === reasonCode)?.label || "";
}

function getServiceCancellationReasonText(service) {
  const reason = getServiceCancellationReasonLabel(service.closureReasonCode) || service.closureReason || "";
  const details = service.closureReasonDetails || "";

  return joinFilledValues([reason, details]);
}

function getServiceCancellationReasonDetailText(service) {
  if (service.closureReasonCode === "OTHER" && service.closureReasonDetails) {
    return `Otro motivo: ${service.closureReasonDetails}`;
  }

  return service.closureReason || "No indicado";
}

function getServiceFinalizedClosureDetailText(service) {
  if (!isServiceFinalized(service)) {
    return "";
  }

  const closing = service.closing || {};
  const values = [
    `Finalizado por: ${service.closureSource || "No indicado"}`,
    `Fecha de cierre: ${formatServiceClosedAt(service.closedAt)}`,
    closing.ratingLabel || closing.rating ? `Valoraci\u00f3n: ${closing.ratingLabel || closing.rating}` : "",
    Array.isArray(closing.reasons) && closing.reasons.length ? `Motivos: ${closing.reasons.join(", ")}` : "",
    closing.finalNotes || closing.notes ? `Observaciones: ${closing.finalNotes || closing.notes}` : "",
  ];

  return values.filter(Boolean).join(" · ") || "No indicado";
}

function getServiceNoShowClosureDetailText(service) {
  if (!isServiceNoShow(service)) {
    return "";
  }

  const values = [
    service.closureReason || "No indicado",
    service.closureReasonDetails ? `Detalle: ${service.closureReasonDetails}` : "",
    `Registrado por: ${service.closureSource || "No indicado"}`,
    `Fecha de cierre: ${formatServiceClosedAt(service.closedAt)}`,
  ];

  return values.filter(Boolean).join(" · ");
}

function formatServiceClosedAt(closedAt) {
  if (!closedAt) {
    return "No indicado";
  }

  const date = new Date(closedAt);

  if (Number.isNaN(date.getTime())) {
    return closedAt;
  }

  return date.toLocaleString("es-ES", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function handleServiceCancellationReasonChange() {
  clearServiceDetailCancelValidation();
  updateServiceCancellationReasonDetailsVisibility();
}

function updateServiceCancellationReasonDetailsVisibility() {
  const reasonCode = getInputValue("service-detail-cancel-reason-code");
  const detailsField = getElement("service-detail-cancel-reason-details-field");

  if (!detailsField) {
    return;
  }

  detailsField.hidden = reasonCode !== "OTHER";

  if (reasonCode !== "OTHER") {
    setInputValue("service-detail-cancel-reason-details", "");
  }
}

function setServiceDetailEditOperationalFieldsDisabled(disabled) {
  [
    "service-detail-edit-type",
    "service-detail-edit-date",
    "service-detail-edit-time",
    "service-detail-edit-origin",
    "service-detail-edit-destination",
    "service-detail-edit-price",
  ].forEach((fieldId) => {
    const field = getElement(fieldId);

    if (field) {
      field.disabled = disabled;
    }
  });
}

function clearServiceDetailEditValidation() {
  const form = getElement("service-detail-edit-form");
  const error = getElement("service-detail-edit-error");

  if (form) {
    form.querySelectorAll(".field--invalid").forEach((field) => field.classList.remove("field--invalid"));
  }

  if (error) {
    error.hidden = true;
    error.textContent = "";
  }
}

function markServiceDetailEditInvalid(fieldIds, message) {
  const error = getElement("service-detail-edit-error");

  fieldIds.forEach((fieldId) => {
    getElement(fieldId)?.closest(".field")?.classList.add("field--invalid");
  });

  if (error) {
    error.hidden = false;
    error.textContent = message;
  }
}

function clearServiceDetailCancelValidation() {
  const form = getElement("service-detail-cancel-form");
  const error = getElement("service-detail-cancel-error");

  if (form) {
    form.querySelectorAll(".field--invalid").forEach((field) => field.classList.remove("field--invalid"));
  }

  if (error) {
    error.hidden = true;
    error.textContent = "";
  }
}

function markServiceDetailCancelInvalid(fieldIds, message) {
  const error = getElement("service-detail-cancel-error");

  fieldIds.forEach((fieldId) => {
    getElement(fieldId)?.closest(".field")?.classList.add("field--invalid");
  });

  if (error) {
    error.hidden = false;
    error.textContent = message;
  }
}

function setInputValue(id, value) {
  const input = getElement(id);

  if (input) {
    input.value = value || "";
  }
}

function formatServiceDateForInput(dateValue) {
  const value = String(dateValue || "").trim();
  const match = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);

  if (match) {
    const [, day, month, year] = match;
    return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  }

  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";
}

function getServiceDetailPriceNumber(service) {
  const financial = calculateServiceFinancialSummary(service);

  if (financial.basePrice !== null) {
    return String(financial.basePrice);
  }

  return getServiceLegacyPriceNumber(service);
}

function getServiceLegacyPriceNumber(service) {
  const value = service.price || service.amount || service.importe || "";
  const match = String(value).replace(",", ".").match(/(\d+(?:\.\d+)?)/);

  return match ? match[1] : "";
}

function isValidServiceDetailPrice(price) {
  const value = Number(String(price).replace(",", "."));

  return Number.isFinite(value) && value > 0;
}

function formatServiceDetailPriceForMock(price) {
  if (!price) {
    return "Sin definir";
  }

  const value = Number(String(price).replace(",", "."));

  return `${formatServiceMoneyValue(value)} EUR`;
}

function formatServiceMoney(value) {
  if (value === null || value === undefined || value === "") {
    return "Sin definir";
  }

  return `${formatServiceMoneyValue(value)} EUR`;
}

function formatServiceMoneyValue(value) {
  const amount = roundMoney(value);

  return amount.toLocaleString("es-ES", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatServicePercent(value) {
  return `${formatServiceMoneyValue(value)} %`;
}

function getServiceFinancialListHtml(service) {
  const summary = reconcileServicePaymentStatus(service);

  if (summary.totalPrice === null) {
    return `
      <span class="operation-card__payment operation-card__payment--financial">
        <strong>Sin definir</strong>
      </span>
    `;
  }

  return `
    <span class="operation-card__payment operation-card__payment--financial">
      <strong>${escapeHtml(formatServiceMoney(summary.totalPrice))}</strong>
      <span class="financial-status financial-status--${escapeHtml(SERVICE_FINANCIAL_STATUS_TONES[summary.paymentStatus] || "neutral")}">${escapeHtml(summary.paymentStatus)}</span>
    </span>
  `;
}

function getServicePaymentSortTime(value) {
  const date = new Date(value);

  return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

function formatServicePaymentDateTime(value) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Sin fecha";
  }

  return date.toLocaleString("es-ES", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getServiceDetailRawNotes(service) {
  const notes = service.notes || service.observations || service.serviceNotes || service.observaciones || service.comments || service.comentarios || "";

  return normalizeServiceDetailText(notes) === "sin observaciones" ? "" : notes;
}

function getServiceDetailPassengerNameValue(service) {
  return (
    service.passengerName ||
    service.passenger ||
    service.passengerFullName ||
    service.pasajero ||
    service.travelerName ||
    ""
  );
}

function findServiceById(serviceId) {
  return servicesData.services.find((service, index) => ensureServiceId(service, index) === serviceId) || null;
}

function findServiceAssignmentServiceById(serviceId) {
  const normalizedServiceId = String(serviceId || "").trim();

  if (!normalizedServiceId) {
    return null;
  }

  return (
    (window.ElaraServicesMock?.services || []).find(
      (service) => String(service.serviceId || "").trim() === normalizedServiceId,
    ) || null
  );
}

function ensureServiceId(service, index) {
  if (service.serviceId || service.id) {
    return service.serviceId || service.id;
  }

  service.serviceId = `SRV-${String(index + 1).padStart(4, "0")}`;
  return service.serviceId;
}

function getNextServiceId() {
  const nextNumber =
    servicesData.services.reduce((highestNumber, service, index) => {
      const serviceId = ensureServiceId(service, index);
      const match = String(serviceId || "").match(/^SRV-(\d+)$/);
      const number = match ? Number(match[1]) : 0;

      return Math.max(highestNumber, number);
    }, 0) + 1;

  return `SRV-${String(nextNumber).padStart(4, "0")}`;
}

function getServiceIdentifier(service) {
  return service.serviceId || service.id || "Servicio mock";
}

function getServiceDetailDate(service) {
  return service.date || service.serviceDate || service.fecha || getDatePartFromServiceDateTime(service.dateTime) || "Sin definir";
}

function getServiceDetailTime(service) {
  return service.time || service.serviceTime || service.hora || getTimePartFromServiceDateTime(service.dateTime) || "Sin definir";
}

function getServiceDetailStatus(service) {
  return service.status || service.serviceStatus || service.estado || "Sin definir";
}

function getServiceDetailPassenger(service) {
  const passenger =
    service.passengerName ||
    service.passenger ||
    service.passengerFullName ||
    service.pasajero ||
    service.travelerName ||
    "";
  const normalizedPassenger = normalizeServiceDetailText(passenger);
  const normalizedClient = normalizeServiceDetailText(getServiceListClientName(service));

  if (!normalizedPassenger || normalizedPassenger === normalizedClient || normalizedPassenger === "cliente") {
    return "";
  }

  return passenger;
}

function setServicePassengerVisibility(passenger) {
  const passengerField = getElement("summary-service-passenger-field");

  if (!passengerField) {
    return;
  }

  passengerField.hidden = !passenger;
  setText("summary-service-passenger", passenger || "-");
}

function setServiceDetailVehicleSummary(service, vehicle) {
  const vehicleField = getElement("summary-service-vehicle");

  if (!vehicleField) {
    return;
  }

  const vehicleName = getServiceDetailVehicleName(service, vehicle);

  if (vehicleName === "Sin asignar") {
    vehicleField.textContent = vehicleName;
    return;
  }

  const plate = getServiceDetailPlate(vehicle);
  vehicleField.innerHTML = [
    `<span class="service-summary__vehicle-name">${escapeServiceDetailHtml(vehicleName)}</span>`,
    `<span class="service-summary__vehicle-plate">${escapeServiceDetailHtml(plate)}</span>`,
  ].join("");
}

function setServiceDetailPortalAccessWarning(service) {
  const field = getElement("summary-service-portal-access-warning-field");

  if (!field) {
    return;
  }

  const collaboratorId = service?.collaboratorId || service?.assignedCollaboratorId || service?.driverId || "";
  const access = collaboratorId ? getServiceAssignmentPortalAccessStatus(collaboratorId) : null;
  const shouldShowWarning = isServiceInProgress(service) && access && access.status !== "active";

  field.hidden = !shouldShowWarning;
  setText(
    "summary-service-portal-access-warning",
    shouldShowWarning
      ? "Este servicio est\u00e1 en curso y su conductor no tiene acceso activo al Portal. La coordinaci\u00f3n debe realizarse por otro medio."
      : "-",
  );
}

function getServiceDetailVehicle(service) {
  const vehicles = getServiceVehicles();
  const vehicleId = service.vehicleId || service.assignedVehicleId || service.vehicleCode;

  if (vehicleId) {
    const vehicleById = vehicles.find((vehicle) => vehicle.id === vehicleId || vehicle.code === vehicleId);

    if (vehicleById) {
      return vehicleById;
    }
  }

  const collaboratorName = normalizeServiceDetailText(service.collaborator || service.driver || service.chofer || "");

  if (collaboratorName && !["sin asignar", "no aplica"].includes(collaboratorName)) {
    const vehicleByCollaborator = vehicles.find((vehicle) =>
      [vehicle.assignedCollaboratorName, vehicle.driver].some((name) => normalizeServiceDetailText(name) === collaboratorName),
    );

    if (vehicleByCollaborator) {
      return vehicleByCollaborator;
    }
  }

  const vehicleName = normalizeServiceDetailText(service.vehicle || service.vehicleName || "");

  if (!vehicleName || ["pendiente", "sin asignar", "no aplica"].includes(vehicleName)) {
    return null;
  }

  return (
    vehicles.find((vehicle) => {
      const fullName = normalizeServiceDetailText(`${vehicle.brand || ""} ${vehicle.model || ""}`);
      const compactModel = normalizeServiceDetailText(vehicle.model || "");

      return fullName.includes(vehicleName) || vehicleName.includes(fullName) || compactModel.includes(vehicleName);
    }) || null
  );
}

function getServiceDetailVehicleName(service, vehicle) {
  const vehicleText = service.vehicle || service.vehicleName;
  const normalizedVehicleText = normalizeServiceDetailText(vehicleText);

  if (vehicleText && !["pendiente", "sin asignar", "no aplica"].includes(normalizedVehicleText)) {
    return vehicleText;
  }

  if (vehicle) {
    return joinFilledValues([vehicle.brand, vehicle.model]).replace(" / ", " ");
  }

  return "Sin asignar";
}

function getServiceDetailPlate(vehicle) {
  const plate = vehicle?.plate || vehicle?.registration || vehicle?.matricula || "";
  const formattedPlate = formatServiceDetailPlate(plate);

  return formattedPlate || "Matrícula no indicada";
}

function formatServiceDetailPlate(plate) {
  const plateValue = String(plate || "").trim();

  if (!plateValue) {
    return "";
  }

  if (typeof formatSpanishPlate === "function") {
    return formatSpanishPlate(plateValue);
  }

  return plateValue.toUpperCase();
}

function getServiceDetailNotes(service) {
  return (
    service.notes ||
    service.observations ||
    service.serviceNotes ||
    service.observaciones ||
    service.comments ||
    service.comentarios ||
    "Sin observaciones."
  );
}

function getDatePartFromServiceDateTime(dateTime) {
  const [date] = String(dateTime || "").split(" ");

  return date || "";
}

function getTimePartFromServiceDateTime(dateTime) {
  const [, time] = String(dateTime || "").split(" ");

  return time || "";
}

function getServiceVehicles() {
  return window.ElaraVehiclesMock?.vehicles || [];
}

function normalizeServiceDetailText(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function escapeServiceDetailHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getServiceListClientName(service) {
  if (service.customerCode) {
    const customer = getServiceCustomers().find((item) => item.code === service.customerCode);

    if (customer) {
      return getServiceCustomerDisplayName(customer);
    }
  }

  return stripServiceCustomerCode(service.client);
}

function stripServiceCustomerCode(clientName) {
  return String(clientName || "").replace(/\s+\((?:CL|EMP)-\d+\)$/i, "");
}

function getServiceRoute(service) {
  const stops = Array.isArray(service.stops) ? service.stops.length : 0;
  const stopsLabel = stops > 0 ? ` <span class="operation-card__stops">(+${stops})</span>` : "";

  return `${escapeHtml(service.origin)} -&gt; ${escapeHtml(service.destination)}${stopsLabel}`;
}

function formatServiceDateTime(service) {
  const shortDate = service.date.split("/").slice(0, 2).join("/");

  return `${shortDate} ${service.time}`;
}

function getElement(id) {
  return document.getElementById(id);
}

// =========================
// Modal nuevo servicio
// =========================

function initNewServiceModal() {
  initModalControls();
  initWizardControls();
  initServiceTypeFields();
  initNewServiceDraftControls();
  initNewServiceAssignmentControls();
  initClientControls();
  initPassengerControls();
}

function initModalControls() {
  document.addEventListener("click", (event) => {
    const openButton = event.target.closest("[data-modal-open]");
    const closeButton = event.target.closest("[data-modal-close]");

    if (openButton) {
      openServiceModal(openButton.dataset.modalOpen);
      return;
    }

    if (closeButton) {
      closeServiceModal(closeButton.closest(".modal-backdrop"));
      return;
    }

    if (event.target.classList.contains("modal-backdrop")) {
      closeServiceModal(event.target);
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") {
      return;
    }

    document.querySelectorAll(".modal-backdrop:not([hidden])").forEach((modal) => {
      closeServiceModal(modal);
    });
  });
}

function initWizardControls() {
  document.addEventListener("click", (event) => {
    const toggleButton = event.target.closest("[data-step-toggle]");

    if (toggleButton) {
      const step = toggleButton.closest("[data-step]");
      showWizardStep(Number(step.dataset.step));
    }
  });
}

function initServiceTypeFields() {
  const serviceTypeSelect = getElement("service-type-select");

  if (!serviceTypeSelect) {
    return;
  }

  serviceTypeSelect.addEventListener("change", () => {
    updateServiceExtraFields(serviceTypeSelect.value);
    updateNewServiceSummary();
  });
  updateServiceExtraFields(serviceTypeSelect.value);
}

function initNewServiceDraftControls() {
  const modal = getElement("new-service-modal");
  const addStopButton = getElement("new-service-add-stop");
  const stopsList = getElement("new-service-stops-list");
  const createServiceButton = getElement("new-service-create");

  if (!modal) {
    return;
  }

  modal.addEventListener("input", handleNewServiceDraftChange);
  modal.addEventListener("change", handleNewServiceDraftChange);

  if (addStopButton) {
    addStopButton.addEventListener("click", addNewServiceStop);
  }

  if (stopsList) {
    stopsList.addEventListener("input", (event) => {
      const stopInput = event.target.closest("[data-new-service-stop-input]");

      if (stopInput) {
        updateNewServiceStop(Number(stopInput.dataset.newServiceStopInput), stopInput.value);
      }
    });

    stopsList.addEventListener("click", (event) => {
      const removeButton = event.target.closest("[data-new-service-remove-stop]");

      if (removeButton) {
        removeNewServiceStop(Number(removeButton.dataset.newServiceRemoveStop));
      }
    });
  }

  if (createServiceButton) {
    createServiceButton.addEventListener("click", createNewServiceFromModal);
  }

  renderNewServiceStops();
  updateNewServiceSummary();
}

function handleNewServiceDraftChange(event) {
  const target = event.target;

  if (target?.closest("#new-service-assignment-search")) {
    return;
  }

  reconcileNewServiceAssignmentSelection();
  updateNewServiceSummary();
}

function initNewServiceAssignmentControls() {
  const searchInput = getElement("new-service-assignment-search");
  const list = getElement("new-service-assignment-list");
  const skipButton = getElement("new-service-assignment-skip");
  const clearButton = getElement("new-service-assignment-clear");
  const confirmCancelButton = getElement("new-service-assignment-confirm-cancel");
  const confirmActionButton = getElement("new-service-assignment-confirm-action");

  if (searchInput && !searchInput.dataset.newServiceAssignmentReady) {
    searchInput.dataset.newServiceAssignmentReady = "true";
    searchInput.addEventListener("input", () => {
      newServiceDraft.assignmentSearchTerm = normalizeServiceDetailText(searchInput.value);
      renderNewServiceAssignmentStep();
    });
  }

  if (list && !list.dataset.newServiceAssignmentReady) {
    list.dataset.newServiceAssignmentReady = "true";
    list.addEventListener("click", (event) => {
      const collaboratorsToggle = event.target.closest("[data-new-service-assignment-toggle-collaborators]");
      const candidateButton = event.target.closest("[data-new-service-assignment-candidate]");

      if (collaboratorsToggle) {
        newServiceDraft.showAssignmentCollaborators = !newServiceDraft.showAssignmentCollaborators;
        renderNewServiceAssignmentStep();
        return;
      }

      if (candidateButton) {
        selectNewServiceAssignmentCandidate(candidateButton.dataset.newServiceAssignmentCandidate);
      }
    });
  }

  if (skipButton && !skipButton.dataset.newServiceAssignmentReady) {
    skipButton.dataset.newServiceAssignmentReady = "true";
    skipButton.addEventListener("click", skipNewServiceAssignment);
  }

  if (clearButton && !clearButton.dataset.newServiceAssignmentReady) {
    clearButton.dataset.newServiceAssignmentReady = "true";
    clearButton.addEventListener("click", clearNewServiceAssignmentSelection);
  }

  if (confirmCancelButton && !confirmCancelButton.dataset.newServiceAssignmentReady) {
    confirmCancelButton.dataset.newServiceAssignmentReady = "true";
    confirmCancelButton.addEventListener("click", cancelNewServiceAssignmentConfirmation);
  }

  if (confirmActionButton && !confirmActionButton.dataset.newServiceAssignmentReady) {
    confirmActionButton.dataset.newServiceAssignmentReady = "true";
    confirmActionButton.addEventListener("click", confirmNewServiceAssignmentAction);
  }
}

function initClientControls() {
  const createClientToggle = getElement("create-client-toggle");
  const clientSearch = getElement("new-service-client-search");
  const customerCreationBlock = getElement("new-client-fields");

  if (createClientToggle) {
    createClientToggle.addEventListener("click", openServiceCustomerCreation);
  }

  if (clientSearch) {
    clientSearch.addEventListener("input", () => {
      if (newServiceDraft.selectedCustomer) {
        newServiceDraft.selectedCustomer = null;
        renderServiceSelectedCustomer();
      }

      renderServiceCustomerSearchResults(clientSearch.value);
      updateNewServiceSummary();
    });
  }

  if (customerCreationBlock) {
    customerCreationBlock.addEventListener("input", () => {
      serviceCustomerCreationState.duplicateCustomer = null;
      renderServiceCustomerDuplicate(null);
      clearServiceCustomerValidation();
      updateNewServiceSummary();
    });
  }

  document.addEventListener("change", (event) => {
    const typeInput = event.target.closest("[data-service-customer-type]");

    if (typeInput) {
      selectServiceNewCustomerType(typeInput.value);
    }
  });

  document.addEventListener("click", (event) => {
    const cancelCreationButton = event.target.closest("#service-customer-cancel-create");
    const saveCustomerButton = event.target.closest("#service-customer-save");
    const useDuplicateButton = event.target.closest("[data-service-customer-use-duplicate]");
    const changeCustomerButton = event.target.closest("#service-customer-change");
    const customerResultButton = event.target.closest("[data-service-customer-result]");

    if (cancelCreationButton) {
      closeServiceCustomerCreation();
      return;
    }

    if (saveCustomerButton) {
      createAndSelectServiceCustomer();
      return;
    }

    if (customerResultButton) {
      const customer = findServiceCustomerByCode(customerResultButton.dataset.serviceCustomerResult);

      selectServiceCustomer(customer);
      return;
    }

    if (useDuplicateButton) {
      if (selectServiceCustomer(serviceCustomerCreationState.duplicateCustomer)) {
        closeServiceCustomerCreation();
      }
      return;
    }

    if (changeCustomerButton) {
      newServiceDraft.selectedCustomer = null;
      const searchInput = getElement("new-service-client-search");

      if (searchInput) {
        searchInput.value = "";
        searchInput.focus();
      }

      renderServiceSelectedCustomer();
      renderServiceCustomerSearchResults("");
      updateNewServiceSummary();
    }
  });
}

function initPassengerControls() {
  const passengerToggle = getElement("alternate-passenger-toggle");
  const passengerFields = getElement("alternate-passenger-fields");

  if (!passengerToggle || !passengerFields) {
    return;
  }

  passengerToggle.addEventListener("change", () => {
    if (isNewServiceCompanyClient()) {
      passengerToggle.checked = true;
      passengerFields.hidden = false;
      return;
    }

    passengerFields.hidden = !passengerToggle.checked;

    if (passengerFields.hidden) {
      clearFields(passengerFields);
      updateNewServiceSummary();
    }
  });
}

function openServiceModal(modalId) {
  const modal = getElement(modalId);

  if (modal) {
    if (modalId === "new-service-modal") {
      resetNewServiceModal();
    }

    if (modalId === "new-service-modal") {
      showWizardStep(1);
      renderNewServiceStops();
      updateNewServiceSummary();
    }

    modal.hidden = false;
  }
}

function closeServiceModal(modal) {
  if (modal) {
    if (modal.id === "new-service-modal") {
      resetNewServiceModal();
    }

    if (modal.id === "service-assignment-modal") {
      resetServiceAssignmentModal();
    }

    if (modal.id === "service-summary-modal") {
      restoreServiceDetailSpecificSnapshot(getCurrentServiceDetailService());
      serviceDetailState.serviceId = "";
      serviceDetailState.editMode = false;
      serviceDetailState.cancelMode = false;
      clearServiceDetailEditValidation();
      clearServiceDetailCancelValidation();
    }

    if (modal.id === "service-payment-modal") {
      clearServicePaymentValidation();
    }

    if (modal.id === "service-writeoff-modal") {
      clearServiceWriteOffValidation();
    }

    modal.hidden = true;

    if ((modal.id === "service-payment-modal" || modal.id === "service-writeoff-modal") && serviceFinancialState.returnToDetail) {
      serviceFinancialState.returnToDetail = false;
      const detailService = getCurrentServiceDetailService();

      if (detailService) {
        renderServiceDetailModal(detailService);
        const detailModal = getElement("service-summary-modal");

        if (detailModal) {
          detailModal.hidden = false;
        }
      }
    }
  }
}

function showWizardStep(stepNumber) {
  if (stepNumber >= 4 && !newServiceDraft.assignmentDecision) {
    notifyNewService("Selecciona un conductor o elige Continuar sin asignar antes de avanzar a Pago.", "warning");
    stepNumber = 3;
  }

  if (stepNumber === 3) {
    reconcileNewServiceAssignmentSelection();
    renderNewServiceAssignmentStep();
  }

  if (stepNumber === 5) {
    updateNewServiceSummary();
  }

  document.querySelectorAll(".wizard-step").forEach((step) => {
    const currentStepNumber = Number(step.dataset.step);
    const body = step.querySelector(".wizard-step__body");
    const isActive = currentStepNumber === stepNumber;

    step.classList.toggle("wizard-step--active", isActive);
    step.classList.toggle("wizard-step--complete", currentStepNumber < stepNumber);
    step.classList.toggle("wizard-step--pending", currentStepNumber > stepNumber);

    if (body) {
      body.hidden = !isActive;
    }

    const toggleButton = step.querySelector("[data-step-toggle]");

    if (toggleButton) {
      toggleButton.setAttribute("aria-expanded", String(isActive));
    }
  });
}

function updateServiceExtraFields(selectedType) {
  document.querySelectorAll("[data-service-extra]").forEach((group) => {
    const isActive = group.dataset.serviceExtra === selectedType;

    group.hidden = !isActive;

    if (!isActive) {
      clearFields(group);
    }
  });
}

function addNewServiceStop() {
  const lastStop = newServiceDraft.stops[newServiceDraft.stops.length - 1];

  if (newServiceDraft.stops.length && !lastStop.trim()) {
    notifyNewService("Completa la parada actual antes de a\u00f1adir otra.", "warning");
    return;
  }

  newServiceDraft.stops.push("");
  renderNewServiceStops();
  updateNewServiceSummary();
}

function updateNewServiceStop(stopIndex, value) {
  if (Number.isNaN(stopIndex) || !newServiceDraft.stops[stopIndex] && newServiceDraft.stops[stopIndex] !== "") {
    return;
  }

  newServiceDraft.stops[stopIndex] = value;
  updateNewServiceSummary();
}

function removeNewServiceStop(stopIndex) {
  if (Number.isNaN(stopIndex)) {
    return;
  }

  newServiceDraft.stops = newServiceDraft.stops.filter((_, index) => index !== stopIndex);
  renderNewServiceStops();
  updateNewServiceSummary();
}

function renderNewServiceStops() {
  const stopsList = getElement("new-service-stops-list");

  if (!stopsList) {
    return;
  }

  if (!newServiceDraft.stops.length) {
    stopsList.innerHTML = "";
    return;
  }

  stopsList.innerHTML = newServiceDraft.stops
    .map(
      (stop, index) => `
        <div class="new-service-stop-item">
          <label class="field">
            <span>Parada ${escapeHtml(index + 1)}</span>
            <input type="text" value="${escapeHtml(stop)}" data-new-service-stop-input="${escapeHtml(index)}" placeholder="Direcci&oacute;n o punto de paso" />
          </label>
          <button class="button button--compact button--muted" type="button" data-new-service-remove-stop="${escapeHtml(index)}">Eliminar</button>
        </div>
      `,
    )
    .join("");
}

function renderNewServiceAssignmentStep() {
  const serviceDraft = getNewServiceAssignmentDraftService();
  const assignment = newServiceDraft.assignment;
  const clearButton = getElement("new-service-assignment-clear");
  const listView = getElement("new-service-assignment-list-view");
  const confirmation = getElement("new-service-assignment-confirm");

  setText("new-service-assignment-date-time", formatNewServiceDateTime(getInputValue("new-service-date"), getInputValue("new-service-time")));
  setText("new-service-assignment-type", serviceDraft.type || "Sin tipo");
  setText("new-service-assignment-route", `${serviceDraft.origin || "Sin origen"} - ${serviceDraft.destination || "Sin destino"}`);
  setText("new-service-assignment-passengers", getNewServicePassengerSummary());
  setText("new-service-assignment-needs", getNewServiceAssignmentNeedsSummary(serviceDraft));
  setText("new-service-assignment-current", getNewServiceAssignmentCurrentText());

  if (clearButton) {
    clearButton.hidden = !assignment;
  }

  if (listView) {
    listView.hidden = Boolean(newServiceDraft.pendingAssignmentAction);
  }

  if (confirmation) {
    confirmation.hidden = !newServiceDraft.pendingAssignmentAction;
  }

  if (newServiceDraft.pendingAssignmentAction) {
    setText("new-service-assignment-confirm-title", newServiceDraft.pendingAssignmentAction.title || "Confirmar asignaci\u00f3n");
    setText("new-service-assignment-confirm-message", newServiceDraft.pendingAssignmentAction.message);
    setText("new-service-assignment-confirm-action", newServiceDraft.pendingAssignmentAction.confirmLabel);
    getElement("new-service-assignment-confirm-action")?.focus();
  }

  renderNewServiceAssignmentCandidates(serviceDraft);
}

function renderNewServiceAssignmentCandidates(serviceDraft = getNewServiceAssignmentDraftService()) {
  const list = getElement("new-service-assignment-list");

  if (!list) {
    return;
  }

  const assignableCandidates = getServiceAssignableCollaboratorsForService(serviceDraft);
  const choferCandidates = getSortedServiceAssignmentCandidates(assignableCandidates, serviceDraft)
    .filter((candidate) => getServiceAssignmentDriverType(candidate.collaborator) === "Chofer")
    .filter(matchesNewServiceAssignmentSearch);
  const collaboratorCandidates = newServiceDraft.showAssignmentCollaborators
    ? getSortedServiceAssignmentCandidates(assignableCandidates, serviceDraft)
        .filter((candidate) => getServiceAssignmentDriverType(candidate.collaborator) === "Colaborador")
        .filter(matchesNewServiceAssignmentSearch)
    : [];
  const collaboratorsToggleLabel = newServiceDraft.showAssignmentCollaborators ? "Ocultar colaboradores" : "Ver colaboradores";
  const notice = newServiceDraft.assignmentNotice
    ? `<p class="service-assignment-empty">${escapeHtml(newServiceDraft.assignmentNotice)}</p>`
    : "";

  list.innerHTML = `
    ${notice}
    <div class="service-assignment-group">
      ${
        choferCandidates.length
          ? choferCandidates.map((candidate) => renderNewServiceAssignmentCandidate(candidate, serviceDraft)).join("")
          : '<p class="service-assignment-empty">No hay choferes disponibles para este servicio.</p>'
      }
    </div>
    <button class="button button--compact button--muted service-assignment-toggle" type="button" data-new-service-assignment-toggle-collaborators>${collaboratorsToggleLabel}</button>
    ${
      newServiceDraft.showAssignmentCollaborators
        ? `<div class="service-assignment-group">
            ${
              collaboratorCandidates.length
                ? collaboratorCandidates.map((candidate) => renderNewServiceAssignmentCandidate(candidate, serviceDraft)).join("")
                : '<p class="service-assignment-empty">No hay colaboradores disponibles para este servicio.</p>'
            }
          </div>`
        : ""
    }
  `;
}

function renderNewServiceAssignmentCandidate(candidate, serviceDraft) {
  const vehicleText = getServiceAssignmentVehicleText(candidate.vehicle);
  const plate = getServiceAssignmentVehiclePlate(candidate.vehicle);
  const operationalStatus = getServiceAssignmentOperationalStatus(candidate.collaborator);
  const driverType = getServiceAssignmentDriverType(candidate.collaborator);
  const isSelected = newServiceDraft.assignment?.collaboratorId === candidate.collaborator.id;
  const conflict = getServiceAssignmentTimeConflictForService(serviceDraft, candidate.collaborator);

  return `
    <article class="service-assignment-item${isSelected ? " service-assignment-item--selected" : ""}">
      <div class="service-assignment-item__content">
        <div class="service-assignment-item__name-row">
          <strong>${escapeHtml(candidate.collaborator.name)}</strong>
          <span class="service-assignment-item__driver-type">${escapeHtml(driverType)}</span>
        </div>
        <span>${escapeHtml(vehicleText)} \u00b7 ${escapeHtml(plate)}</span>
        <small>Estado operativo: ${escapeHtml(operationalStatus)}</small>
        ${conflict ? `<small class="service-assignment-item__warning">Conflicto: otro servicio a ${escapeHtml(conflict.time)} (${escapeHtml(conflict.minutes)} min).</small>` : ""}
      </div>
      <button class="button button--compact${isSelected ? " button--muted" : ""}" type="button" data-new-service-assignment-candidate="${escapeHtml(candidate.collaborator.id)}">${isSelected ? "Seleccionado" : "Seleccionar"}</button>
    </article>
  `;
}

function selectNewServiceAssignmentCandidate(collaboratorId) {
  const serviceDraft = getNewServiceAssignmentDraftService();
  const collaborator = getServiceCollaboratorById(collaboratorId);
  const vehicle = collaborator ? getServiceAssignmentVehicle(collaborator) : null;

  if (!collaborator || !vehicle || !isServiceAssignmentVehicleAssignable(vehicle)) {
    notifyNewService("No se pudo seleccionar este conductor.", "error");
    clearNewServiceAssignmentSelection();
    return;
  }

  const conflict = getServiceAssignmentTimeConflictForService(serviceDraft, collaborator);

  if (conflict) {
    const vehicleSummary = `${getServiceAssignmentVehicleText(vehicle)} \u00b7 ${getServiceAssignmentVehiclePlate(vehicle)}`;

    newServiceDraft.pendingAssignmentAction = {
      collaboratorId,
      title: "Advertencia de horario",
      message: getServiceAssignmentConflictMessage(collaborator, conflict, vehicleSummary, false),
      confirmLabel: "Asignar de todos modos",
    };
    renderNewServiceAssignmentStep();
    return;
  }

  if (shouldPauseNewServiceAssignmentForPortalAccess({ collaboratorId }, collaborator, serviceDraft)) {
    return;
  }

  applyNewServiceAssignmentSelection(collaborator, vehicle);
}

function confirmNewServiceAssignmentAction() {
  const action = newServiceDraft.pendingAssignmentAction;
  const collaborator = action ? getServiceCollaboratorById(action.collaboratorId) : null;
  const vehicle = collaborator ? getServiceAssignmentVehicle(collaborator) : null;

  if (!action || !collaborator || !vehicle || !isServiceAssignmentVehicleAssignable(vehicle)) {
    notifyNewService("No se pudo completar la selecci\u00f3n.", "error");
    cancelNewServiceAssignmentConfirmation();
    return;
  }

  if (shouldPauseNewServiceAssignmentForPortalAccess(action, collaborator, getNewServiceAssignmentDraftService())) {
    return;
  }

  applyNewServiceAssignmentSelection(collaborator, vehicle, action);
}

function cancelNewServiceAssignmentConfirmation() {
  newServiceDraft.pendingAssignmentAction = null;
  renderNewServiceAssignmentStep();
}

function shouldPauseNewServiceAssignmentForPortalAccess(action, collaborator, serviceDraft) {
  const access = getServiceAssignmentPortalAccessStatus(action.collaboratorId);

  if (!access) {
    notifyNewService("No se pudo verificar el acceso del conductor. Int\u00e9ntalo nuevamente.", "error");
    return true;
  }

  if (access.status === "active") {
    return false;
  }

  if (action.portalAccessWarningAccepted && action.portalAccessStatus === access.status) {
    return false;
  }

  newServiceDraft.pendingAssignmentAction = {
    ...action,
    title: getServicePortalAccessWarningTitle(access.status),
    message: getServicePortalAccessWarningMessage({
      collaborator,
      service: serviceDraft,
      access,
      serviceLabel: "Nuevo servicio",
    }),
    confirmLabel: "Asignar de todos modos",
    portalAccessWarningAccepted: true,
    portalAccessStatus: access.status,
  };
  renderNewServiceAssignmentStep();

  return true;
}

function applyNewServiceAssignmentSelection(collaborator, vehicle, action = {}) {
  newServiceDraft.assignmentDecision = "assigned";
  newServiceDraft.assignment = {
    collaboratorId: collaborator.id,
    vehicleId: vehicle.id,
    collaborator: collaborator.name,
    driverType: getServiceAssignmentDriverType(collaborator),
    vehicle: getServiceAssignmentVehicleText(vehicle),
    plate: getServiceAssignmentVehiclePlate(vehicle),
    assignmentStatus: "Pendiente",
    portalAccessWarningAccepted: Boolean(action.portalAccessWarningAccepted),
    portalAccessStatus: action.portalAccessStatus || "",
  };
  newServiceDraft.pendingAssignmentAction = null;
  newServiceDraft.assignmentNotice = "";
  renderNewServiceAssignmentStep();
  updateNewServiceSummary();
}

function skipNewServiceAssignment() {
  newServiceDraft.assignmentDecision = "skipped";
  newServiceDraft.assignment = null;
  newServiceDraft.pendingAssignmentAction = null;
  newServiceDraft.assignmentNotice = "";
  updateNewServiceSummary();
  showWizardStep(4);
}

function clearNewServiceAssignmentSelection() {
  newServiceDraft.assignmentDecision = "";
  newServiceDraft.assignment = null;
  newServiceDraft.pendingAssignmentAction = null;
  renderNewServiceAssignmentStep();
  updateNewServiceSummary();
}

function reconcileNewServiceAssignmentSelection() {
  if (!newServiceDraft.assignment) {
    return;
  }

  const collaborator = getServiceCollaboratorById(newServiceDraft.assignment.collaboratorId);
  const vehicle = collaborator ? getServiceAssignmentVehicle(collaborator) : null;
  const isStillAssignable =
    collaborator &&
    vehicle &&
    getServiceAssignableCollaboratorsForService(getNewServiceAssignmentDraftService()).some(
      (candidate) => candidate.collaborator.id === collaborator.id,
    );

  if (isStillAssignable) {
    const conflict = getServiceAssignmentTimeConflictForService(getNewServiceAssignmentDraftService(), collaborator);

    if (conflict) {
      newServiceDraft.assignmentDecision = "";
      newServiceDraft.assignment = null;
      newServiceDraft.pendingAssignmentAction = null;
      newServiceDraft.assignmentNotice = "La selecci\u00f3n anterior presenta un conflicto horario con los datos actuales. Vuelve a seleccionarla para confirmar.";
      return;
    }

    return;
  }

  newServiceDraft.assignmentDecision = "";
  newServiceDraft.assignment = null;
  newServiceDraft.pendingAssignmentAction = null;
  newServiceDraft.assignmentNotice = "La selecci\u00f3n anterior ya no es apta con los datos actuales del servicio.";
}

function getNewServiceAssignmentCurrentText() {
  const assignment = newServiceDraft.assignment;

  if (assignment) {
    return `${assignment.collaborator} \u00b7 ${assignment.driverType} \u00b7 ${assignment.vehicle} \u00b7 ${assignment.plate} \u00b7 Pendiente de aceptaci\u00f3n`;
  }

  if (newServiceDraft.assignmentDecision === "skipped") {
    return "Sin conductor asignado. El servicio quedar\u00e1 disponible para asignaci\u00f3n posterior.";
  }

  return "Selecciona un conductor o contin\u00faa sin asignar.";
}

function getNewServiceAssignmentSummary() {
  const assignment = newServiceDraft.assignment;

  if (!assignment) {
    return "Sin conductor asignado";
  }

  return `${assignment.collaborator} (${assignment.driverType}) \u00b7 ${assignment.vehicle} \u00b7 ${assignment.plate} \u00b7 Pendiente de aceptaci\u00f3n`;
}

function getNewServiceAssignmentNeedsSummary(serviceDraft) {
  return (
    joinFilledValues([
      serviceDraft.luggage ? `Equipaje: ${serviceDraft.luggage}` : "",
      serviceDraft.petType ? `Mascota: ${serviceDraft.petType} ${serviceDraft.petSize || ""}`.trim() : "",
      serviceDraft.fullDayNotes ? `Requerimientos: ${serviceDraft.fullDayNotes}` : "",
    ]) || "Sin necesidades indicadas"
  );
}

function getNewServiceAssignmentDraftService() {
  const serviceData = getNewServiceDraftData();
  const typeSpecificValues = getServiceTypeSpecificFields(serviceData.type).reduce((values, field) => {
    values[field.key] = getInputValue(field.sourceId);
    return values;
  }, {});

  return {
    serviceId: "__NEW_SERVICE_DRAFT__",
    status: "Pendiente",
    date: formatDateForMock(getInputValue("new-service-date")),
    time: getInputValue("new-service-time"),
    type: serviceData.type,
    origin: serviceData.origin,
    destination: serviceData.destination,
    stops: getFilledNewServiceStops(),
    ...typeSpecificValues,
  };
}

function matchesNewServiceAssignmentSearch(candidate) {
  return matchesServiceAssignmentSearchTerm(candidate, newServiceDraft.assignmentSearchTerm);
}

function updateNewServiceSummary() {
  const serviceData = getNewServiceDraftData();

  setText("new-service-summary-type", serviceData.type);
  setText("new-service-summary-date-time", serviceData.dateTime);
  setText("new-service-summary-client", serviceData.client);
  setText("new-service-summary-passenger", serviceData.passenger);
  renderNewServiceRouteSummary(serviceData.route);
  setText("new-service-summary-specifics", serviceData.specifics);
  setText("new-service-summary-notes", serviceData.notes);
  setText("new-service-summary-assignment", getNewServiceAssignmentSummary());
  setText("new-service-summary-payment", serviceData.payment);
  setText("new-service-summary-price", serviceData.price);
}

function getNewServiceDraftData() {
  const type = getInputValue("service-type-select") || "Aeropuerto";
  const date = getInputValue("new-service-date");
  const time = getInputValue("new-service-time");
  const origin = getInputValue("new-service-origin") || "Sin origen";
  const destination = getInputValue("new-service-destination") || "Sin destino";
  const currentCustomer = getCurrentServiceCustomer();

  return {
    type,
    dateTime: formatNewServiceDateTime(date, time),
    client: getNewServiceClientSummary(currentCustomer),
    customerCode: currentCustomer?.code || "",
    customerType: currentCustomer?.type || "",
    passenger: getNewServicePassengerSummary(),
    origin,
    destination,
    route: getNewServiceRouteItems(origin, destination),
    specifics: getNewServiceSpecifics(type),
    notes: getNewServiceNotes(),
    payment: getSelectedPaymentMethod(),
    price: getInputValue("new-service-estimated-price") || "Sin definir",
  };
}

function formatNewServiceDateTime(date, time) {
  if (date && time) {
    return `${date} ${time}`;
  }

  if (date) {
    return `${date} sin hora`;
  }

  if (time) {
    return `Sin fecha ${time}`;
  }

  return "Sin fecha ni hora";
}

function getNewServiceClientSummary(currentCustomer = getCurrentServiceCustomer()) {
  if (currentCustomer) {
    return getServiceCustomerDisplayLabel(currentCustomer);
  }

  const searchedClient = getInputValue("new-service-client-search");
  const newClientFields = getElement("new-client-fields");
  const isCreatingClient = newClientFields && !newClientFields.hidden;

  if (isCreatingClient) {
    return "Cliente pendiente de guardar";
  }

  return searchedClient || "Pendiente de seleccionar";
}

function getNewServicePassengerSummary() {
  const alternatePassengerToggle = getElement("alternate-passenger-toggle");
  const alternatePassengerName = getInputValue("alternate-passenger-name");
  const alternatePassengerContact = joinFilledValues([
    getInputValue("alternate-passenger-phone") ? `Tel: ${getInputValue("alternate-passenger-phone")}` : "",
    getInputValue("alternate-passenger-email") ? `Email: ${getInputValue("alternate-passenger-email")}` : "",
  ]);

  if (isNewServiceCompanyClient()) {
    return joinFilledValues([alternatePassengerName || "Pasajero/contacto pendiente", alternatePassengerContact]);
  }

  if (alternatePassengerToggle && alternatePassengerToggle.checked) {
    return joinFilledValues([alternatePassengerName || "Pasajero alternativo pendiente", alternatePassengerContact]);
  }

  return "Cliente";
}

function getNewServiceRouteItems(origin, destination) {
  return [
    { label: "Origen", value: origin },
    ...getFilledNewServiceStops().map((stop, index) => ({ label: `Parada ${index + 1}`, value: stop })),
    { label: "Destino", value: destination },
  ];
}

function renderNewServiceRouteSummary(routeItems) {
  const routeSummary = getElement("new-service-summary-route");

  if (!routeSummary) {
    return;
  }

  routeSummary.innerHTML = `
    <div class="new-service-route-summary">
      ${routeItems
        .map(
          (item) => `
            <div class="new-service-route-summary__item">
              <span class="new-service-route-summary__label">${escapeHtml(item.label)}:</span>
              <span class="new-service-route-summary__value">${escapeHtml(item.value)}</span>
            </div>
          `,
        )
        .join("")}
    </div>
  `;
}

function getNewServiceSpecifics(type) {
  return getServiceSpecificsSummary(
    type,
    getServiceTypeSpecificFields(type).reduce((values, field) => {
      values[field.key] = getInputValue(field.sourceId);
      return values;
    }, {}),
  );
}

function getNewServiceNotes() {
  return (
    joinFilledValues([
      getInputValue("new-service-route-notes") ? `Trayecto: ${getInputValue("new-service-route-notes")}` : "",
      getInputValue("new-service-internal-notes") ? `Internas: ${getInputValue("new-service-internal-notes")}` : "",
    ]) || "Sin observaciones"
  );
}

function getSelectedPaymentMethod() {
  return "Efectivo";
}

function createNewServiceFromModal() {
  return document.getElementById('service-admin-form')?.requestSubmit();
}

function getNewServiceValidationMessage(serviceData) {
  if (!getInputValue("new-service-date") || !getInputValue("new-service-time")) {
    return "Completa fecha y hora para crear el servicio.";
  }

  if (serviceData.origin === "Sin origen" || serviceData.destination === "Sin destino") {
    return "Completa origen y destino para crear el servicio.";
  }

  if (["Pendiente de seleccionar", "Cliente pendiente de guardar"].includes(serviceData.client)) {
    return "Selecciona o crea un cliente para el servicio.";
  }

  if (!newServiceDraft.assignmentDecision) {
    return "Selecciona un conductor o elige Continuar sin asignar antes de crear el servicio.";
  }

  if (serviceData.price !== "Sin definir" && !isValidServiceDetailPrice(serviceData.price)) {
    return "El precio base debe ser mayor que 0.";
  }

  const currentCustomer = getCurrentServiceCustomer();
  const customerApi = getServiceCustomerApi();

  if (
    currentCustomer &&
    customerApi &&
    typeof customerApi.isCustomerBlockedForNewService === "function" &&
    customerApi.isCustomerBlockedForNewService(currentCustomer)
  ) {
    return "Este cliente está bloqueado y no puede recibir nuevos servicios.";
  }

  return "";
}

function shouldPauseNewServiceCreationForPortalAccess() {
  const assignment = newServiceDraft.assignment;

  if (!assignment) {
    return false;
  }

  const collaborator = getServiceCollaboratorById(assignment.collaboratorId);

  if (!collaborator) {
    notifyNewService("No se pudo verificar el acceso del conductor. Int\u00e9ntalo nuevamente.", "error");
    showWizardStep(3);
    return true;
  }

  const shouldPause = shouldPauseNewServiceAssignmentForPortalAccess(
    {
      collaboratorId: assignment.collaboratorId,
      portalAccessWarningAccepted: Boolean(assignment.portalAccessWarningAccepted),
      portalAccessStatus: assignment.portalAccessStatus || "",
    },
    collaborator,
    getNewServiceAssignmentDraftService(),
  );

  if (shouldPause) {
    showWizardStep(3);
  }

  return shouldPause;
}

function buildNewMockService(serviceData) {
  const date = getInputValue("new-service-date");
  const assignment = newServiceDraft.assignment;
  const service = {
    serviceId: getNextServiceId(),
    status: "Pendiente",
    date: formatDateForMock(date),
    time: getInputValue("new-service-time"),
    type: serviceData.type,
    client: serviceData.client,
    customerCode: serviceData.customerCode,
    customerType: serviceData.customerType,
    origin: serviceData.origin,
    destination: serviceData.destination,
    stops: getFilledNewServiceStops(),
    collaboratorId: assignment?.collaboratorId || "",
    vehicleId: assignment?.vehicleId || "",
    collaborator: assignment?.collaborator || "",
    vehicle: assignment?.vehicle || "",
    plate: assignment?.plate || "",
    assignmentStatus: assignment ? "Pendiente" : "",
    payment: serviceData.payment,
    price: serviceData.price,
    risk: "none",
    action: assignment ? "Ver" : "Asignar",
  };

  updateServiceFinancialBasePrice(service, serviceData.price === "Sin definir" ? "" : serviceData.price);

  return service;
}

function resetNewServiceModal() {
  const modal = getElement("new-service-modal");

  if (!modal) {
    return;
  }

  modal.querySelectorAll("input, textarea").forEach((field) => {
    if (field.type === "checkbox" || field.type === "radio") {
      field.checked = false;
    } else {
      field.value = "";
    }
  });

  modal.querySelectorAll("select").forEach((select) => {
    select.selectedIndex = 0;
  });

  const serviceTypeSelect = getElement("service-type-select");

  if (serviceTypeSelect) {
    serviceTypeSelect.value = NEW_SERVICE_DEFAULT_TYPE;
  }

  const pendingPayment = modal.querySelector('input[name="payment-method"][value="Efectivo"]');

  if (pendingPayment) {
    pendingPayment.checked = true;
  }

  newServiceDraft.stops = [];
  newServiceDraft.selectedCustomer = null;
  newServiceDraft.assignmentDecision = "";
  newServiceDraft.assignment = null;
  newServiceDraft.assignmentSearchTerm = "";
  newServiceDraft.showAssignmentCollaborators = false;
  newServiceDraft.pendingAssignmentAction = null;
  newServiceDraft.assignmentNotice = "";
  resetNewServiceDependentBlocks();
  renderNewServiceStops();
  updateServiceExtraFields(NEW_SERVICE_DEFAULT_TYPE);
  renderNewServiceAssignmentStep();
  updateNewServiceSummary();
  showWizardStep(1);
}

function resetNewServiceDependentBlocks() {
  const alternatePassengerToggle = getElement("alternate-passenger-toggle");
  const alternatePassengerToggleField = getElement("alternate-passenger-toggle-field");
  const alternatePassengerFields = getElement("alternate-passenger-fields");

  closeServiceCustomerCreation();
  renderServiceSelectedCustomer();
  renderServiceCustomerSearchResults("");

  if (alternatePassengerToggle) {
    alternatePassengerToggle.checked = false;
    delete alternatePassengerToggle.dataset.companyPassenger;
  }

  if (alternatePassengerToggleField) {
    alternatePassengerToggleField.hidden = false;
  }

  if (alternatePassengerFields) {
    alternatePassengerFields.hidden = true;
  }
}

function openServiceCustomerCreation() {
  const creationBlock = getElement("new-client-fields");

  if (!creationBlock) {
    return;
  }

  resetServiceCustomerCreation();
  creationBlock.hidden = false;
  renderServiceCustomerSearchResults("");
  updateNewServiceSummary();
}

function closeServiceCustomerCreation() {
  const creationBlock = getElement("new-client-fields");

  if (creationBlock) {
    creationBlock.hidden = true;
  }

  resetServiceCustomerCreation();
  updateNewServiceSummary();
}

function selectServiceNewCustomerType(customerType) {
  if (!["Particular", "Empresa"].includes(customerType) || customerType === serviceCustomerCreationState.selectedType) {
    updateServiceCustomerTypeControls();
    return;
  }

  activateServiceCustomerType(customerType);
}

function activateServiceCustomerType(customerType) {
  serviceCustomerCreationState.selectedType = customerType;
  serviceCustomerCreationState.duplicateCustomer = null;
  clearServiceCustomerCreationFields();
  clearServiceCustomerValidation();
  renderServiceCustomerDuplicate(null);
  updateServiceCustomerTypeControls();
  updateNewServiceSummary();
}

function resetServiceCustomerCreation() {
  serviceCustomerCreationState.selectedType = "";
  serviceCustomerCreationState.duplicateCustomer = null;
  clearServiceCustomerCreationFields();
  clearServiceCustomerValidation();
  renderServiceCustomerDuplicate(null);
  updateServiceCustomerTypeControls();
}

function updateServiceCustomerTypeControls() {
  document.querySelectorAll("[data-service-customer-type]").forEach((input) => {
    input.checked = input.value === serviceCustomerCreationState.selectedType;
  });

  document.querySelectorAll("[data-service-customer-section]").forEach((section) => {
    section.hidden = section.dataset.serviceCustomerSection !== serviceCustomerCreationState.selectedType;
  });
}

function getServiceCustomerCreationData() {
  if (serviceCustomerCreationState.selectedType === "Particular") {
    return {
      type: "Particular",
      firstName: getInputValue("service-customer-first-name"),
      lastName: getInputValue("service-customer-last-name"),
      countryCode: getInputValue("service-customer-country-code"),
      phone: getInputValue("service-customer-phone"),
      email: getInputValue("service-customer-email"),
      status: "Nuevo",
      notes: getInputValue("service-customer-notes"),
      needs: getInputValue("service-customer-needs"),
    };
  }

  if (serviceCustomerCreationState.selectedType === "Empresa") {
    return {
      type: "Empresa",
      companyName: getInputValue("service-customer-company-name"),
      tradeName: getInputValue("service-customer-trade-name"),
      taxId: getInputValue("service-customer-tax-id"),
      mainContact: getInputValue("service-customer-main-contact"),
      status: "Nuevo",
      countryCode: getInputValue("service-customer-company-country-code"),
      phone: getInputValue("service-customer-company-phone"),
      email: getInputValue("service-customer-company-email"),
      billing: getInputValue("service-customer-billing"),
      notes: getInputValue("service-customer-company-notes"),
      needs: getInputValue("service-customer-company-needs"),
    };
  }

  return {
    type: "",
  };
}

function validateServiceCustomerCreation(customerData) {
  clearServiceCustomerValidation();
  const customerApi = getServiceCustomerApi();
  const validationError =
    customerApi && typeof customerApi.validateCustomerCreationData === "function"
      ? customerApi.validateCustomerCreationData(customerData)
      : null;

  if (!validationError) {
    return "";
  }

  markServiceCustomerFieldInvalid(getServiceCustomerValidationFieldId(customerData.type, validationError.field));
  return validationError.message;
}

function createAndSelectServiceCustomer() {
  return window.ElaraOperationalData.blocked();

  const customerApi = getServiceCustomerApi();

  if (!customerApi) {
    notifyNewService("No se pudo acceder al módulo Clientes.", "error");
    return;
  }

  const customerData = getServiceCustomerCreationData();
  const validationMessage = validateServiceCustomerCreation(customerData);

  if (validationMessage) {
    notifyNewService(validationMessage, "error");
    return;
  }

  const duplicateCustomer =
    typeof customerApi.findCustomerCreationDuplicate === "function"
      ? customerApi.findCustomerCreationDuplicate(customerData)
      : findExistingServiceCustomerDuplicate(customerData);

  if (duplicateCustomer) {
    serviceCustomerCreationState.duplicateCustomer = duplicateCustomer;
    renderServiceCustomerDuplicate(duplicateCustomer);
    return;
  }

  const customer =
    typeof customerApi.addCustomerCreationRecord === "function" &&
    typeof customerApi.buildCustomerCreationRecord === "function"
      ? customerApi.addCustomerCreationRecord(customerApi.buildCustomerCreationRecord(customerData))
      : null;

  if (!customer) {
    notifyNewService("No se pudo crear el cliente.", "error");
    return;
  }

  if (!selectServiceCustomer(customer)) {
    return;
  }

  closeServiceCustomerCreation();
  notifyNewService(
    customerData.type === "Particular"
      ? "El cliente particular se creó y seleccionó correctamente."
      : "El cliente empresa se creó y seleccionó correctamente.",
    "success",
  );
}

function findExistingServiceCustomerDuplicate(customerData) {
  const customers = getServiceCustomers();

  if (customerData.type === "Particular") {
    const email = normalizeServiceCustomerEmail(customerData.email);

    return (
      customers.find((customer) => customer.type === "Particular" && normalizeServiceCustomerEmail(customer.email) === email) ||
      null
    );
  }

  if (customerData.type === "Empresa") {
    const taxId = normalizeServiceCustomerTaxId(customerData.taxId);

    return (
      customers.find((customer) => customer.type === "Empresa" && normalizeServiceCustomerTaxId(customer.taxId) === taxId) ||
      null
    );
  }

  return null;
}

function renderServiceCustomerDuplicate(customer) {
  const container = getElement("service-customer-duplicate");

  if (!container) {
    return;
  }

  if (!customer) {
    container.hidden = true;
    container.innerHTML = "";
    return;
  }

  container.hidden = false;
  container.innerHTML = `
    <div>
      <strong>Ya existe un cliente con esos datos.</strong>
      <span>${escapeHtml(getServiceCustomerDisplayLabel(customer))}</span>
      <small>${escapeHtml(getServiceCustomerSecondaryInfo(customer))}</small>
    </div>
    <button class="button button--compact" type="button" data-service-customer-use-duplicate>Usar cliente existente</button>
  `;
}

function selectServiceCustomer(customer) {
  if (!customer) {
    return false;
  }

  const customerApi = getServiceCustomerApi();

  if (customerApi && typeof customerApi.isCustomerBlockedForNewService === "function" && customerApi.isCustomerBlockedForNewService(customer)) {
    notifyNewService("Este cliente está bloqueado y no puede recibir nuevos servicios.", "error");
    return false;
  }

  newServiceDraft.selectedCustomer = customer;

  const searchInput = getElement("new-service-client-search");

  if (searchInput) {
    searchInput.value = getServiceCustomerDisplayName(customer);
  }

  renderServiceSelectedCustomer();
  renderServiceCustomerSearchResults("");
  updateNewServiceSummary();
  return true;
}

function renderServiceSelectedCustomer() {
  const container = getElement("service-customer-selected");

  if (!container) {
    return;
  }

  const customer = newServiceDraft.selectedCustomer;

  if (!customer) {
    container.hidden = true;
    container.innerHTML = "";
    return;
  }

  container.hidden = false;
  container.innerHTML = `
    <div>
      <strong>${escapeHtml(getServiceCustomerDisplayName(customer))}</strong>
      <span>${escapeHtml(getServiceCustomerSecondaryInfo(customer))}</span>
    </div>
    <button class="button button--compact button--muted" id="service-customer-change" type="button">Cambiar cliente</button>
  `;
}

function renderServiceCustomerSearchResults(searchTerm = getInputValue("new-service-client-search")) {
  const container = getElement("service-customer-results");
  const term = normalizeServiceCustomerSearchTerm(searchTerm);

  if (!container) {
    return;
  }

  if (!term || newServiceDraft.selectedCustomer) {
    container.hidden = true;
    container.innerHTML = "";
    return;
  }

  const results = getMatchingServiceCustomers(term);

  if (!results.length) {
    container.hidden = false;
    container.innerHTML = '<p class="service-customer-results__empty">No se encontraron clientes.</p>';
    return;
  }

  container.hidden = false;
  container.innerHTML = results.map((customer) => renderServiceCustomerSearchResult(customer)).join("");
}

function renderServiceCustomerSearchResult(customer) {
  const status = getServiceCustomerStatusLabel(customer);
  const isBlocked = status === "Bloqueado";

  return `
    <button class="service-customer-result${isBlocked ? " service-customer-result--blocked" : ""}" type="button" data-service-customer-result="${escapeHtml(customer.code || "")}">
      <span class="service-customer-result__code">${escapeHtml(customer.code || "Sin código")}</span>
      <strong>${escapeHtml(getServiceCustomerDisplayName(customer))}</strong>
      <span>${escapeHtml(getServiceCustomerSecondaryInfo(customer))}</span>
    </button>
  `;
}

function getMatchingServiceCustomers(term) {
  return getServiceCustomers()
    .filter((customer) => getServiceCustomerSearchTokens(customer).some((token) => token && token.includes(term)))
    .slice(0, 8);
}

function getCurrentServiceCustomer() {
  if (newServiceDraft.selectedCustomer) {
    return newServiceDraft.selectedCustomer;
  }

  return findServiceCustomerBySearchTerm(getInputValue("new-service-client-search"));
}

function findServiceCustomerBySearchTerm(searchTerm) {
  const term = normalizeServiceCustomerSearchTerm(searchTerm);

  if (!term) {
    return null;
  }

  return (
    getServiceCustomers().find((customer) =>
      getServiceCustomerSearchTokens(customer).some((token) => token && token.includes(term)),
    ) || null
  );
}

function findServiceCustomerByCode(customerCode) {
  return getServiceCustomers().find((customer) => customer.code === customerCode) || null;
}

function getServiceCustomerSearchTokens(customer) {
  const tokens = [
    customer.code,
    customer.customerCode,
    customer.name,
    customer.firstName,
    customer.lastName,
    `${customer.firstName || ""} ${customer.lastName || ""}`,
    customer.company,
    customer.companyName,
    customer.businessName,
    customer.tradeName,
    customer.email,
    customer.phone,
    customer.taxId,
  ].map(normalizeServiceCustomerSearchTerm);

  return [
    ...tokens,
    ...tokens.map((token) => token.replace(/\s+/g, "")),
  ];
}

function getServiceCustomerDisplayLabel(customer) {
  const name = getServiceCustomerDisplayName(customer);

  return customer.code ? `${name} (${customer.code})` : name;
}

function getServiceCustomerDisplayName(customer) {
  const customerApi = getServiceCustomerApi();

  if (customerApi && typeof customerApi.getCustomerCreationDisplayName === "function") {
    return customerApi.getCustomerCreationDisplayName(customer);
  }

  if (customer.type === "Empresa") {
    return customer.tradeName || customer.company || customer.companyName || customer.businessName || customer.name || "Cliente empresa";
  }

  return customer.name || [customer.firstName, customer.lastName].filter(Boolean).join(" ") || "Cliente particular";
}

function getServiceCustomerSecondaryInfo(customer) {
  const status = getServiceCustomerStatusLabel(customer);

  if (customer.type === "Empresa") {
    return joinFilledValues([
      "Empresa",
      status,
      customer.taxId ? `NIF/CIF: ${customer.taxId}` : "",
      customer.email,
      customer.phone,
    ]);
  }

  return joinFilledValues(["Particular", status, customer.email, customer.phone]);
}

function getServiceCustomerStatusLabel(customer) {
  const customerApi = getServiceCustomerApi();

  return customerApi && typeof customerApi.normalizeCustomerStatus === "function"
    ? customerApi.normalizeCustomerStatus(customer.status)
    : customer.status || "";
}

function clearServiceCustomerCreationFields() {
  const creationBlock = getElement("new-client-fields");

  if (!creationBlock) {
    return;
  }

  clearFields(creationBlock);

  const countryCode = getElement("service-customer-country-code");
  const companyCountryCode = getElement("service-customer-company-country-code");

  if (countryCode) {
    countryCode.value = "+34";
  }

  if (companyCountryCode) {
    companyCountryCode.value = "+34";
  }
}

function clearServiceCustomerValidation() {
  const creationBlock = getElement("new-client-fields");

  if (!creationBlock) {
    return;
  }

  creationBlock.querySelectorAll(".field--invalid").forEach((field) => {
    field.classList.remove("field--invalid");
  });
}

function markServiceCustomerFieldInvalid(fieldId) {
  const field = getElement(fieldId)?.closest(".field");

  if (field) {
    field.classList.add("field--invalid");
  }
}

function getServiceCustomerValidationFieldId(customerType, fieldName) {
  const fieldIdsByType = {
    Particular: {
      firstName: "service-customer-first-name",
      lastName: "service-customer-last-name",
      countryCode: "service-customer-country-code",
      phone: "service-customer-phone",
      email: "service-customer-email",
    },
    Empresa: {
      companyName: "service-customer-company-name",
      taxId: "service-customer-tax-id",
      countryCode: "service-customer-company-country-code",
      phone: "service-customer-company-phone",
      email: "service-customer-company-email",
    },
  };

  return fieldIdsByType[customerType]?.[fieldName] || "";
}

function getServiceCustomerApi() {
  return window.ElaraCustomers || null;
}

function getServiceCustomers() {
  const customerApi = getServiceCustomerApi();

  if (customerApi && typeof customerApi.getCustomerCreationCustomers === "function") {
    return customerApi.getCustomerCreationCustomers();
  }

  return window.ElaraCustomersMock?.customers || [];
}

function normalizeServiceCustomerEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function normalizeServiceCustomerTaxId(taxId) {
  return String(taxId || "").trim().replace(/\s+/g, "").toLowerCase();
}

function normalizeServiceCustomerSearchTerm(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isNewServiceCompanyClient() {
  return false;
}

function clearFields(container) {
  container.querySelectorAll("input, textarea").forEach((field) => {
    if (field.type === "checkbox" || field.type === "radio") {
      field.checked = false;
    } else {
      field.value = "";
    }
  });

  container.querySelectorAll("select").forEach((select) => {
    select.selectedIndex = 0;
  });
}

function getFilledNewServiceStops() {
  return newServiceDraft.stops.map((stop) => stop.trim()).filter(Boolean);
}

function formatDateForMock(dateValue) {
  const [year, month, day] = dateValue.split("-");

  return day && month && year ? `${day}/${month}/${year}` : dateValue;
}

function notifyNewService(message, type = "info") {
  if (window.ElaraNotifications && typeof window.ElaraNotifications.showToast === "function") {
    window.ElaraNotifications.showToast(message, type);
  } else if (typeof window.showToast === "function") {
    window.showToast(message, type);
  }
}

function emitServiceUpdatedEvent(reason, service, extraDetail = {}) {
  window.dispatchEvent(
    new CustomEvent("elara:services-updated", {
      detail: {
        reason,
        serviceId: getServiceIdentifier(service),
        customerCode: service?.customerCode || "",
        ...extraDetail,
      },
    }),
  );
}

function registerServiceAssignmentActivity(service, collaborator, isReassignment) {
  registerServiceActivity({
    eventType: "SERVICE_ASSIGNED",
    actorType: "Administraci\u00f3n",
    actorName: "Administraci\u00f3n",
    entityId: getServiceIdentifier(service),
    title: isReassignment ? "Servicio reasignado" : "Servicio asignado",
    description: `${getServiceIdentifier(service)} fue ${isReassignment ? "reasignado" : "asignado"} a ${collaborator.name}.`,
    metadata: {
      collaboratorId: collaborator.id,
      assignmentStatus: service.assignmentStatus,
    },
  });
}

function registerServiceCancellationActivity(service) {
  registerServiceActivity({
    eventType: "SERVICE_CANCELLED",
    actorType: "Administraci\u00f3n",
    actorName: "Administraci\u00f3n",
    entityId: getServiceIdentifier(service),
    title: "Servicio cancelado",
    description: `${getServiceIdentifier(service)} fue cancelado por administraci\u00f3n.`,
    metadata: {
      closureReasonCode: service.closureReasonCode || "",
    },
  });
}

function registerServiceExpiredNotCompletedActivity(service) {
  registerServiceActivity({
    eventType: "SERVICE_EXPIRED_NOT_COMPLETED",
    actorType: "Sistema",
    actorName: "Sistema",
    entityId: getServiceIdentifier(service),
    title: "Servicio no realizado",
    description: `${getServiceIdentifier(service)} pas\u00f3 a No realizado porque venci\u00f3 sin iniciarse.`,
    metadata: {
      closedReasonCode: service.closedReasonCode,
    },
  });
}

function registerServiceActivity(eventData) {
  if (!window.ElaraActivityLog || typeof window.ElaraActivityLog.addEvent !== "function") {
    return;
  }

  window.ElaraActivityLog.addEvent({
    entityType: "Servicio",
    ...eventData,
  });
}

function formatFullDayHours(hours) {
  if (!hours) {
    return "";
  }

  return `${hours} ${hours === "1" ? "hora contratada" : "horas contratadas"}`;
}

function joinFilledValues(values) {
  return values.filter(Boolean).join(" / ");
}

function getInputValue(id) {
  const input = getElement(id);

  return input ? input.value.trim() : "";
}

function initServicesFilterControls() {
  const clearButton = document.querySelector("[data-services-clear]");
  const filterMenu = clearButton?.closest(".customer-filter__menu");

  if (!clearButton || !filterMenu || filterMenu.dataset.servicesFiltersReady) {
    return;
  }

  filterMenu.dataset.servicesFiltersReady = "true";
  filterMenu.addEventListener("change", () => {
    syncServicesFilterChipsFromControls();
    renderServicesList();
  });

  clearButton.addEventListener("click", clearServicesFilters);
}

function initServicesSearchControls() {
  const searchInput = getElement("services-search");

  if (!searchInput || searchInput.dataset.servicesSearchReady) {
    return;
  }

  searchInput.dataset.servicesSearchReady = "true";
  searchInput.addEventListener("input", () => {
    syncServicesFilterSearchFromControls();
    renderServicesList();
  });
  searchInput.addEventListener("search", () => {
    syncServicesFilterSearchFromControls();
    renderServicesList();
  });
}

function initServicesHistoryControls() {
  const historyAction = getElement("services-history-action");
  const historySearch = getElement("services-history-search");
  const historyList = getElement("services-history-list");

  if (historyAction && !historyAction.dataset.servicesHistoryReady) {
    historyAction.dataset.servicesHistoryReady = "true";
    historyAction.addEventListener("click", () => {
      if (servicesViewState.mode === "history") {
        showActiveServicesView();
      } else {
        showServicesHistoryView();
      }
    });
  }

  if (historySearch && !historySearch.dataset.servicesHistoryReady) {
    historySearch.dataset.servicesHistoryReady = "true";
    historySearch.addEventListener("input", () => {
      servicesViewState.historySearchTerm = normalizeServiceListSearchText(historySearch.value);
      renderServicesHistoryList();
    });
    historySearch.addEventListener("search", () => {
      servicesViewState.historySearchTerm = normalizeServiceListSearchText(historySearch.value);
      renderServicesHistoryList();
    });
  }

  if (historyList && !historyList.dataset.servicesHistoryReady) {
    historyList.dataset.servicesHistoryReady = "true";
    historyList.addEventListener("click", (event) => {
      const detailButton = event.target.closest(".service-history-detail-button[data-service-id]");

      if (detailButton) {
        openServiceDetailModal(detailButton.dataset.serviceId);
      }
    });
  }
}

// =========================
// Utilidades internas
// =========================

function setText(id, value) {
  const element = getElement(id);

  if (element) {
    element.textContent = value;
  }
}

function setModalTarget(id, modalId) {
  const element = getElement(id);

  if (!element) {
    return;
  }

  if (modalId) {
    element.dataset.modalOpen = modalId;
  } else {
    delete element.dataset.modalOpen;
  }
}

function escapeHtml(value) {
  const replacements = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;",
  };

  return String(value).replace(/[&<>"']/g, (character) => replacements[character]);
}

// =========================
// API publica del modulo
// =========================

window.ElaraServices = {
  navigateOperationalService,
  openOperationalDetail: openServiceOperationalDetail,
  closeOperationalDetail: closeOperationalServiceDetail,
  calculateServiceFinancialSummary,
  canServiceStartWithFinancialData,
  getNextServicePaymentId,
  getServiceDisplayStatus,
  initServices,
  openServiceAssignment: openServiceAssignmentModal,
  openServiceDetail: openServiceDetailModal,
  reconcileExpiredServices,
  reconcileServicePaymentStatus,
  showServices,
};

// Phase 1A: presentation only. No legacy service objects, reconciliation or writes.
const operationalServiceStates = Object.freeze({
  pending: ['Pendiente', 'warning'], confirmed: ['Confirmado', 'success'],
  in_progress: ['En curso', 'info'], completed: ['Completado', 'success'],
  cancelled: ['Cancelado', 'danger'], no_show: ['No presentado', 'neutral'],
  not_performed: ['No realizado', 'neutral'],
});
function operationalServiceMoney(value, currency) {
  if (value === null || value === undefined || String(value).trim() === '' ||
      !Number.isFinite(Number(value)) || !/^[A-Z]{3}$/.test(currency || '')) return 'No disponible';
  return new Intl.NumberFormat('es-ES', {style:'currency',currency}).format(Number(value));
}
function adaptOperationalService(row) {
  const presentation = window.ElaraOperationalData.servicePresentation(row);
  const state = [presentation.label,presentation.tone];
  const assignment = ({pending_acceptance:'Pendiente de aceptación',accepted:'Aceptada',
    reassignment_required:'Reasignación requerida'})[row.assignment_status] || row.assignment_status || 'Sin asignación actual';
  const date = row.scheduled_start_at ? new Date(row.scheduled_start_at) : null;
  const completed=row.operational_status==='completed';
  const informational=['cancelled','no_show','not_performed'].includes(row.operational_status);
  const amount=completed ? (row.pricing_status==='finalized'?row.total_amount:null)
    : informational&&row.pricing_status==='finalized'?row.total_amount:row.agreed_total_amount;
  const price=amount!==null&&amount!==undefined?operationalServiceMoney(amount,row.currency_code):null;
  return {
    id:row.service_id, code:row.human_code || 'Código no disponible',
    date:date && Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('es-ES', {
      dateStyle:'short',timeStyle:'short',timeZone:'Europe/Madrid'}).format(date) : 'Fecha no disponible',
    type:({transfer:'Traslado',hourly:'Por horas',airport:'Aeropuerto'})[row.service_type] || row.service_type || 'Tipo no disponible',
    customer:row.customer_display_name || 'Cliente no disponible', state:state[0], tone:state[1], assignment, action:presentation.action,
    driver:completed ? row.presentation_historical_driver || 'No determinado' : row.driver_display_name || 'Conductor no disponible',
    vehicle:row.plate_normalized || row.vehicle_human_code || 'Vehículo no disponible',
    origin:row.presentation_route?.origin || 'Origen no disponible',
    destination:row.presentation_route?.destination || 'Destino no disponible',
    stops:row.presentation_route?.stops || [],
    price:price || (completed?'Sin precio definitivo':row.presentation_price_unavailable?'Precio no disponible':'Sin precio'),
    priceHint:informational?'Referencia informativa; no implica deuda':completed?'Precio definitivo, IVA incluido':'Precio previsto, IVA incluido',
    paid:completed&&row.pricing_status==='finalized' ? operationalServiceMoney(row.paid_amount,row.currency_code) : null,
    pending:completed&&row.pricing_status==='finalized' ? operationalServiceMoney(row.pending_amount,row.currency_code) : null,
    close:row.financial_close_label || 'Cierre financiero: servicio no completado',
    receivable:row.active_receivable_id ? (row.active_receivable_code || 'CxC activa') : null,
  };
}
async function loadOperationalServices(op, isCurrent, identityReady) {
  const overview = await op.readAll('v_admin_service_overview','service_id');
  await identityReady;
  if (!isCurrent()) return [];
  const rows=await op.attachServiceStartWindows(await op.servicePresentationRows(overview,isCurrent),isCurrent);
  if(!isCurrent())return [];
  op.indexRecords({loaded:rows});
  const operational = rows.filter(op.isOperationalRecord);
  const ids = [...new Set(operational.map(r=>r.service_id))];
  const routesReady = (async () => {
  const locations = [];
  // One scoped, paginated read per batch, never one read per card.
  for (let offset=0;offset<ids.length;offset+=100) {
    locations.push(...await op.readAll('service_locations','id',{column:'service_id',values:ids.slice(offset,offset+100)}));
    if (!isCurrent()) return new Map();
  }
  op.indexRecords({locations});
  const routes = new Map();
  for (const location of locations.filter(op.isOperationalRecord)) {
    const route = routes.get(location.service_id) || {};
    if (['origin','destination'].includes(location.location_type)) {
      // Ambiguous historical locations are not guessed.
      const key=location.location_type;
      route[key] = Object.hasOwn(route,key) ? null : (op.serviceLocationText(location) || null);
    }
    if(location.location_type==='stop')(route.stops ||= []).push(location);
    routes.set(location.service_id,route);
  }
  for(const route of routes.values())route.stops=op.orderedServiceStops(route.stops||[]);
  return routes;
  })();
  const financesReady = (async()=>{
    const completed=operational.filter(row=>row.operational_status==='completed');
    if(!completed.length)return operational;
    try{
      const summaries=await op.readFinancialCloseSummaries(completed.map(row=>row.service_id));
      return operational.map(row=>{
        if(row.operational_status!=='completed')return row;
        const c=summaries.get(row.service_id);
        return {...row,financial_close:c.financial_close,
          financial_close_label:c.financial_close==='pending'?'Cierre financiero pendiente':c.no_charge?'Sin importe a cobrar · resuelto':'Cierre financiero resuelto'};
      });
    }catch(_){return operational.map(row=>row.operational_status==='completed'?{...row,financial_close_label:'Revisión necesaria: lectura no disponible'}:row);}
  })();
  const pricesReady=(async()=>{
    const records=[];
    try {for(let offset=0;offset<ids.length;offset+=100){
      records.push(...await op.readAll('service_financials','id',{column:'service_id',values:ids.slice(offset,offset+100)}));
      if(!isCurrent())return null;
    }return records.filter(op.isOperationalRecord);}catch{return null;}
  })();
  const historicalDriversReady=loadOperationalHistoricalDrivers(operational,op,isCurrent);
  const [routes, enriched, prices, historicalDrivers] = await Promise.all([routesReady, financesReady, pricesReady,historicalDriversReady]);
  if (!isCurrent()) return [];
  return enriched.map(row=>{
    const matches=prices?.filter(f=>f.service_id===row.service_id),f=matches?.length===1?matches[0]:null;
    return {...row,presentation_historical_driver:historicalDrivers.get(row.service_id)||null,agreed_total_amount:f?.agreed_total_amount??null,
      presentation_price_unavailable:prices===null||matches?.length>1,presentation_route:routes.get(row.service_id) || {}};
  });
}
async function loadOperationalHistoricalDrivers(rows,op,isCurrent) {
  const ids=rows.filter(r=>r.operational_status==='completed').map(r=>r.service_id),assignments=[],closures=[],names=new Map();
  try {
    for(let offset=0;offset<ids.length;offset+=100){
      const scope={column:'service_id',values:ids.slice(offset,offset+100)};
      const [a,c]=await Promise.all([op.readAll('service_assignments','id',scope),op.readAll('service_closures','id',scope)]);
      if(!isCurrent())return names;
      assignments.push(...a);closures.push(...c);
    }
    op.indexRecords({historicalAssignments:assignments,historicalClosures:closures});
    const drivers=op.getCollection('drivers'),validAssignments=assignments.filter(op.isOperationalRecord),validClosures=closures.filter(op.isOperationalRecord);
    for(const id of ids){
      const execution=getOperationalServiceExecution({id,operational_status:'completed'},validAssignments,validClosures);
      const driver=drivers.find(d=>d.id===execution.assignment?.driver_id),name=driver&&op.personName(driver.person_id);
      if(name&&name!=='No disponible')names.set(id,name);
    }
  }catch(_){ /* No historical identity is inferred when evidence cannot be read. */ }
  return names;
}
let operationalServiceCreateButton, operationalServiceHistoryButton, operationalServicesActionsObserver;
function placeOperationalServicesActions(panel) {
  operationalServiceCreateButton ||= panel.querySelector('[data-service-admin-action="create"]');
  const view=document.getElementById('servicios');
  const allowed=()=>Boolean(operationalServicesHistory?.valid());
  document.querySelector('.header__actions').appendChild(operationalServiceCreateButton);
  operationalServiceCreateButton.hidden=!allowed();
  operationalServiceCreateButton.onclick=()=>{if(allowed())void serviceAdminOpen('create','');};
  const refresh=panel.querySelector('[data-operational-retry]');
  refresh.before(operationalServiceHistoryButton);
  if(!operationalServicesActionsObserver&&window.MutationObserver){
    operationalServicesActionsObserver=new window.MutationObserver(()=>{operationalServiceCreateButton.hidden=!allowed();});
    operationalServicesActionsObserver.observe(view,{attributes:true,childList:true,subtree:true});
  }
}
function operationalServicesLayout({filters,notice}) {
  return `<div class="summary-grid compact-summary compact-summary--six" data-operational-summary aria-label="Resumen del conjunto filtrado"></div>
    <div class="services-toolbar list-toolbar">
      <div class="list-toolbar__heading"><p class="panel__eyebrow">Operación real</p><h2>Servicios</h2></div>
      <div class="list-toolbar__actions">${operationalServiceCreateButton?'':'<button type="button" class="button button--primary" data-service-admin-action="create">Nuevo servicio</button>'}
        <button type="button" class="button button--secondary" data-operational-retry>Actualizar</button></div>
    </div>
    <div class="services-search-toolbar"><label class="field field--search services-general-search"><span class="services-search-label">Buscar servicios</span><input type="search" data-operational-search placeholder="Número, cliente, conductor, origen o destino"></label>
      <div class="services-state-chips" role="group" aria-label="Grupo de servicios">${operationalServiceGroups.map(([key,label])=>`<button type="button" class="button button--compact button--secondary" data-service-group="${key}" aria-pressed="${operationalServiceGroup.value===key}">${label}</button>`).join('')}</div></div>
    <div class="services-list-wrapper"><div class="services-list-header services-list-grid" aria-hidden="true"><span></span><span>Servicio / fecha</span><span>Tipo</span><span>Cliente</span><span>Ruta</span><span>Operación / asignación</span><span>Finanzas</span><span>Acciones</span></div>
      <div class="services-list" data-operational-results></div></div>
    <div class="cash-pagination"><p data-operational-page aria-live="polite"></p><button type="button" class="button button--secondary" data-operational-prev>Anterior</button><button type="button" class="button button--secondary" data-operational-next>Siguiente</button></div>
    <div data-operational-detail-content aria-live="polite"></div>`;
}
function renderOperationalServicesSummary(rows, caption = '') {
  const count = (...states)=>rows.filter(r=>states.includes(window.ElaraOperationalData.servicePresentation(r).key)).length;
  return [['Total filtrado',rows.length,'neutral'],['Por asignar',count('unassigned'),'warning'],['Por aceptar',count('pending_acceptance'),'warning'],
    ['Confirmados',count('accepted'),'success'],['Revisar asignación',count('rejected','expired','reassignment_required','review'),'warning'],['En curso',count('in_progress'),'info'],
    ['Completados',count('completed'),'success'],['Cancelados / sin realizar',count('cancelled','no_show','not_performed'),'neutral']]
    .map(([label,value,tone])=>`<article class="summary-card summary-card--${tone}"><span>${label}</span><strong>${value}</strong></article>`).join('') +
    `<p class="services-summary-caption">Resultados del filtro: ${rows.length}. ${serviceAdminEscape(caption)}</p>`;
}
function renderOperationalServiceCards(rows) {
  const esc=serviceAdminEscape;
  return rows.map((row,index)=>{
    const s=adaptOperationalService(row), editable=['pending','confirmed'].includes(row.operational_status);
    const action=row.current_assignment_id?'reassign':'assign';
    return `<article class="operation-card services-list-grid operation-card--${s.tone}" data-operational-service-id="${esc(s.id)}">
      <div class="operation-card__marker" aria-hidden="true"></div>
      <time class="operation-card__time operation-card__payment operation-card__payment--financial"><strong>${esc(s.code)}</strong><small>${esc(s.date)}</small></time>
      <span class="operation-card__type">${esc(s.type)}</span><strong class="operation-card__client">${esc(s.customer)}</strong>
      <p class="operation-card__route">${esc(s.origin)} → ${esc(s.destination)}${s.stops?.length?` <span class="operation-card__stops">(+${s.stops.length} paradas)</span>`:""}</p>
      <div class="operation-card__collaborator operation-card__payment operation-card__payment--financial"><strong>Estado: ${esc(s.state)}</strong>${serviceNeedsAdministrativeResolution(row)?'<small class="service-resolution-notice">Pendiente de resoluci?n administrativa</small>':''}${s.action?`<small>${esc(s.action)}</small>`:''}<small>Asignación: ${esc(s.assignment)}</small><small>${esc(s.driver)}</small><small>${esc(s.vehicle)}</small></div>
      <div class="operation-card__payment operation-card__payment--financial"><strong title="${esc(s.priceHint)}">${esc(s.price)}</strong>${s.paid!==null?`<small>Pagado: ${esc(s.paid)}</small><small>Pendiente: ${esc(s.pending)}</small>`:''}${row.operational_status==='completed'?`<small>${esc(s.close)}</small>`:''}${s.priceHint.startsWith('Referencia')?`<small>${esc(s.priceHint)}</small>`:''}${s.receivable?`<small>${esc(s.receivable)}</small>`:''}</div>
      <div class="operation-card__actions"><button type="button" class="button button--compact button--muted" data-operational-detail="${index}">Ver</button>
        ${serviceNeedsAdministrativeResolution(row)?`<button type="button" class="button button--compact" data-service-admin-action="resolve-overdue" data-service-id="${esc(s.id)}">Resolver</button>`:''}${editable?`<button type="button" class="button button--compact" data-service-admin-action="${action}" data-service-id="${esc(s.id)}">${action==='assign'?'Asignar':'Reasignar'}</button>`:''}
        ${row.operational_status==='completed'?`<button type="button" class="button button--compact" data-financial-kind="admin" data-financial-id="${esc(s.id)}">Revisar cierre</button>`:''}</div>
    </article>`;
  }).join('');
}

// Operational entry stays authoritative; the original detail modal uses fresh real sources.
let pendingOperationalService = null;
const operationalServiceGroups = [['pending','Pendientes'],['completed','Finalizados'],['cancelled','Cancelados'],['all','Todos']];
let operationalServiceGroup = {scope:null,value:'pending'};
function operationalServiceGroupIncludes(row, group=operationalServiceGroup.value) {
  if(group==='pending')return ['pending','confirmed','in_progress'].includes(row.operational_status);
  if(group==='completed')return row.operational_status==='completed';
  if(group==='cancelled')return ['cancelled','no_show','not_performed'].includes(row.operational_status);
  return true;
}
function compareOperationalServiceGroup(a,b,group=operationalServiceGroup.value) {
  const first=Date.parse(a.scheduled_start_at),second=Date.parse(b.scheduled_start_at);
  const av=typeof a.scheduled_start_at==='string'&&Number.isFinite(first),bv=typeof b.scheduled_start_at==='string'&&Number.isFinite(second);
  if(av!==bv)return av?-1:1;
  const direction=group==='pending'?1:-1;
  return (av&&bv?(first-second)*direction:0)||String(a.service_id).localeCompare(String(b.service_id))*direction;
}
function operationalServiceScope() {
  const user=window.ElaraAuth?.getCurrentUser?.();
  return JSON.stringify([user?.id,user?.appSessionId,window.ElaraAuth?.getActiveContext?.()]);
}
function navigateOperationalService(serviceId) {
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(serviceId||'') ||
      !['administrativo','superadmin'].includes(window.ElaraAuth?.getActiveContext?.())) return false;
  pendingOperationalService={id:serviceId,scope:operationalServiceScope()};
  window.ElaraRouter.navigateTo('servicios');
  return true;
}
async function showOperationalServices({history=false}={}) {
  const op = window.ElaraOperationalData;
  if (!op) throw new Error('Lectura operativa no disponible.');
  const requestedService=pendingOperationalService;
  const groupScope=operationalServiceScope();
  if(operationalServiceGroup.scope!==groupScope)operationalServiceGroup={scope:groupScope,value:'pending'};
  if(requestedService?.scope===groupScope)operationalServiceGroup.value='all';
  closeOperationalServiceDetail();
  operationalServiceHistoryButton ||= document.getElementById('services-history-action');
  document.getElementById('services-history-refresh').before(operationalServiceHistoryButton);
  bindOperationalServicesHistory();
  operationalServicesHistory=null;
  if(operationalServiceCreateButton)operationalServiceCreateButton.hidden=true;
  document.getElementById('services-history-action').hidden=!['administrativo','superadmin'].includes(window.ElaraAuth?.getActiveContext?.());
  document.getElementById('services-history-action').disabled=true;
  document.getElementById('services-history-list').replaceChildren();
  const view = document.getElementById('servicios');
  if (view) view.onclick = event => {
    const button = event.target.closest('[data-service-admin-action]');
    if (button) void serviceAdminOpen(button.dataset.serviceAdminAction, button.dataset.serviceId || '');
  };
  const shown = await op.show('servicios', {title: 'Servicios', parallelLoad:true,
grouping:{value:()=>operationalServiceGroup.value,includes:operationalServiceGroupIncludes,compare:compareOperationalServiceGroup,
  select:value=>{if(operationalServiceGroups.some(([key])=>key===value))operationalServiceGroup.value=value;}},
    load: ({isCurrent,identityReady}) => loadOperationalServices(op, isCurrent, identityReady),
presentation:{panelClassName:'panel services-panel services-visual-panel',layout:operationalServicesLayout,
  summary:renderOperationalServicesSummary,rows:renderOperationalServiceCards,
  ready:(rows,guard)=>prepareOperationalServicesHistory(rows,guard,history)},
defaultFilters:false,
filters:[],
searchText:r=>Object.values(adaptOperationalService(r)).join(' '),
pageSummary:'Gestiona los servicios operativos de ELARA.',
rowActions:r=>r.operational_status==='completed'?`<button type="button" class="button button--secondary" data-financial-kind="admin" data-financial-id="${serviceAdminEscape(r.service_id)}">Revisar cierre</button>`:'',
notice: '',
columns: [['Servicio','human_code'],['Fecha','scheduled_start_at'],['Cliente','customer_display_name'],['Estado','operational_status'],['Cierre financiero',r=>r.financial_close_label||'No completado'],['Conductor',r=>op.display(r.driver_display_name)],['Matrícula',r=>op.display(r.plate_normalized)],['Pendiente','pending_amount'],['Moneda','currency_code']],
summary: rows=>'Pendiente global del filtro: '+op.money(rows,'pending_amount'),
openDetail: (row,guard)=>openOperationalServiceDetail(row.service_id,guard.isCurrent)});
  if (!shown) {
    if (pendingOperationalService===requestedService) pendingOperationalService=null;
    return;
  }
  if (!view || view.hidden) return;
  const panel = view.querySelector('[data-operational-panel]');
  if (!panel) return;
  if (panel.querySelector('[role="alert"]')) return false;
  const summary = document.getElementById('page-summary');
  if (summary&&!history) summary.textContent = 'Gestiona los servicios operativos de ELARA.';
  if (requestedService && pendingOperationalService===requestedService) {
    pendingOperationalService=null;
    if (requestedService.scope===operationalServiceScope() && op.getCollection('servicios').some(row=>row.service_id===requestedService.id)) {
      const search=panel.querySelector('[data-operational-search]');
      search.value=requestedService.id;
      search.oninput({target:search});
      panel.querySelector(`[data-operational-service-id="${requestedService.id}"] [data-operational-detail]`)?.click();
    }
  }
  return true;
}

// Phase 1B.3: one retained historical panel, no legacy initialization or second data load.
let operationalServicesHistory=null;
let operationalServicesHistoryBound=false;
const operationalClosedServiceStates=new Set(['completed','cancelled','no_show','not_performed']);
function prepareOperationalServicesHistory(rows,{panel,isCurrent},showHistory) {
  const scope=operationalServiceScope();
  operationalServicesHistory={panel,mode:false,page:1,query:'',version:0,
    rows:rows.filter(r=>operationalClosedServiceStates.has(r.operational_status)&&window.ElaraOperationalData.isOperationalRecord(r))
      .slice().sort((a,b)=>{
        const time=r=>Number.isFinite(Date.parse(r.scheduled_start_at))?Date.parse(r.scheduled_start_at):-Infinity;
        return time(b)-time(a)||String(b.service_id).localeCompare(String(a.service_id));
      }),
    valid:()=>isCurrent()&&scope===operationalServiceScope()&&!document.getElementById('servicios').hidden&&
      ['administrativo','superadmin'].includes(window.ElaraAuth?.getActiveContext?.())};
  const button=operationalServiceHistoryButton;button.disabled=false;button.textContent='Historial';
  placeOperationalServicesActions(panel);
  document.getElementById('services-history-search').value='';
  if(showHistory)setOperationalServicesHistory(true);
}
function setOperationalServicesHistory(visible) {
  const state=operationalServicesHistory;if(!state?.valid())return;
  closeOperationalServiceDetail();state.mode=visible;++state.version;
  state.panel.hidden=visible;document.getElementById('services-history-panel').hidden=!visible;
  document.getElementById('services-history-action').textContent=visible?'Volver a servicios':'Historial';
  const refresh=visible?document.getElementById('services-history-refresh'):state.panel.querySelector('[data-operational-retry]');
  refresh.before(document.getElementById('services-history-action'));
  document.getElementById('page-title').textContent=visible?'Historial de servicios':'Servicios';
  document.getElementById('page-summary').textContent=visible?'Consulta los servicios cerrados de ELARA.':'Gestiona los servicios operativos de ELARA.';
  if(visible)renderOperationalServicesHistory();
}
function renderOperationalServicesHistory() {
  const state=operationalServicesHistory;if(!state?.valid()||!state.mode)return;
  closeOperationalServiceDetail();++state.version;
  const op=window.ElaraOperationalData,html=serviceAdminEscape;
  const rows=state.rows.filter(r=>op.isOperationalRecord(r)&&Object.values(adaptOperationalService(r)).join(' ').toLocaleLowerCase('es').includes(state.query));
  state.page=Math.max(1,Math.min(state.page,Math.ceil(rows.length/25)||1));
  const visible=rows.slice((state.page-1)*25,state.page*25);
  document.getElementById('services-history-list').innerHTML=visible.length?visible.map(row=>{
    const s=adaptOperationalService(row);
    return `<article class="operation-card services-list-grid operation-card--${s.tone}" data-historical-service-id="${html(s.id)}"><div class="operation-card__marker" aria-hidden="true"></div><time class="operation-card__time operation-card__payment operation-card__payment--financial"><strong>${html(s.code)}</strong><small>${html(s.date)}</small></time><span class="operation-card__type">${html(s.type)}</span><strong class="operation-card__client">${html(s.customer)}</strong><p class="operation-card__route">${html(s.origin)} → ${html(s.destination)}${s.stops?.length?` <span class="operation-card__stops">(+${s.stops.length} paradas)</span>`:""}</p><div class="operation-card__collaborator operation-card__payment operation-card__payment--financial"><strong>${html(s.driver)}</strong><small>${html(s.vehicle)}</small></div><div class="operation-card__payment operation-card__payment--financial"><strong>${html(s.state)}</strong><small>${html(row.operational_status==='completed'?s.close:'Cierre financiero: no evaluado para este estado')}</small></div><div class="operation-card__actions"><button class="button button--compact button--muted" type="button" data-history-service-detail="${html(s.id)}">Detalle</button></div></article>`;
  }).join(''):'<p class="service-assignment-empty" role="status">No hay servicios cerrados para esta búsqueda.</p>';
  document.getElementById('services-history-status').textContent=`${rows.length} servicios cerrados. Orden: fecha programada descendente. Datos de la última lectura operativa completa; usa Actualizar para renovarlos.`;
  document.getElementById('services-history-page').textContent=`Página ${state.page} de ${Math.ceil(rows.length/25)||1}`;
  document.getElementById('services-history-prev').disabled=state.page===1;
  document.getElementById('services-history-next').disabled=state.page*25>=rows.length;
}
function bindOperationalServicesHistory() {
  if(operationalServicesHistoryBound)return;operationalServicesHistoryBound=true;
  window.addEventListener('elara:services-updated',()=>{
    if(operationalServicesHistory?.valid())void showOperationalServices({history:operationalServicesHistory.mode});
  });
  document.getElementById('services-history-action').addEventListener('click',()=>{
    if(operationalServicesHistory?.valid())setOperationalServicesHistory(!operationalServicesHistory.mode);
  });
  document.getElementById('services-history-search').addEventListener('input',event=>{
    const state=operationalServicesHistory;if(!state?.valid()||!state.mode)return;
    state.query=event.target.value.trim().toLocaleLowerCase('es');state.page=1;renderOperationalServicesHistory();
  });
  for(const [id,delta]of [['services-history-prev',-1],['services-history-next',1]])document.getElementById(id).addEventListener('click',()=>{
    const state=operationalServicesHistory;if(state?.valid()&&state.mode){state.page+=delta;renderOperationalServicesHistory();}
  });
  document.getElementById('services-history-refresh').addEventListener('click',()=>{
    if(operationalServicesHistory?.valid()&&operationalServicesHistory.mode)void showOperationalServices({history:true});
  });
  document.getElementById('services-history-list').addEventListener('click',event=>{
    const button=event.target.closest('[data-history-service-detail]'),state=operationalServicesHistory;
    if(!button||!state?.valid()||!state.mode||!state.rows.some(r=>r.service_id===button.dataset.historyServiceDetail))return;
    const version=state.version;
    void openOperationalServiceDetail(button.dataset.historyServiceDetail,()=>state===operationalServicesHistory&&state.valid()&&state.mode&&version===state.version);
  });
  window.addEventListener('elara:auth-session-updated',()=>{
    if(operationalServicesHistory&&!operationalServicesHistory.valid()){
      operationalServicesHistory=null;document.getElementById('services-history-panel').hidden=true;
      if(operationalServiceCreateButton)operationalServiceCreateButton.hidden=true;
      operationalServiceHistoryButton.hidden=true;
      document.getElementById('services-history-list').replaceChildren();
    }
  });
}

// Phase 1B.1: reuse the original summary DOM, with no legacy models or initializers.
let operationalServiceDetail = null;
let operationalServiceDetailTicket = 0;
let operationalServiceDetailBound = false;
const operationalServiceDetailDate = new Intl.DateTimeFormat('es-ES',{timeZone:'Europe/Madrid',day:'2-digit',month:'2-digit',year:'numeric'});
const operationalServiceDetailTime = new Intl.DateTimeFormat('es-ES',{timeZone:'Europe/Madrid',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function closeOperationalServiceDetail({reason='close'}={}) {
  const previous=operationalServiceDetail;
  ++operationalServiceDetailTicket;operationalServiceDetail=null;
  const modal=document.getElementById('service-summary-modal');if(!modal)return;
  modal.hidden=true;delete modal.dataset.serviceId;
  for(const node of modal.querySelectorAll('dd'))node.textContent='—';
  for(const button of modal.querySelectorAll('#service-detail-view-actions button:not([data-modal-close]),.service-financial-panel button')) {
    button.disabled=true;delete button.dataset.financialKind;delete button.dataset.financialId;
  }
  for(const id of ['service-detail-edit','service-detail-assign','service-detail-reassign','service-detail-unassign','service-detail-cancel-service'])document.getElementById(id).hidden=true;
  modal.querySelector('[data-service-overdue-resolve]')?.remove();
  document.getElementById('summary-service-payment-history').textContent='No consultado.';
  document.getElementById('service-operational-history').open=false;
  const history=document.getElementById('service-operational-history-content');
  history.removeAttribute('aria-busy');history.innerHTML='<p class="modal__hint" role="status">Despliega esta sección para consultar el historial.</p>';
  previous?.cleanup?.();
  previous?.onClose?.(reason);
}
function operationalServiceDetailText(name,value) {
  document.getElementById('summary-service-'+name).textContent=value===null||value===undefined||value===''?'No disponible':String(value);
}
function bindOperationalServiceDetail() {
  if(operationalServiceDetailBound)return;operationalServiceDetailBound=true;
  const modal=document.getElementById('service-summary-modal');
  modal.addEventListener('keydown',event=>{
    if(event.key!=='Tab')return;
    const controls=[...modal.querySelectorAll('button,input,select,textarea,a[href],[tabindex="0"]')].filter(e=>!e.disabled&&!e.closest('[hidden]'));
    if(event.shiftKey&&document.activeElement===controls[0]){event.preventDefault();controls.at(-1)?.focus();}
    else if(!event.shiftKey&&document.activeElement===controls.at(-1)){event.preventDefault();controls[0]?.focus();}
  });
  modal.addEventListener('click',event=>{
    if(event.target===modal||event.target.closest('[data-modal-close]')){
      event.preventDefault();event.stopPropagation();closeOperationalServiceDetail();return;
    }
    const state=operationalServiceDetail;if(!state?.valid()||!state.loaded){
      if(event.target.closest('[data-financial-kind]')){event.preventDefault();event.stopPropagation();}return;
    }
    const button=event.target.closest('button');if(!button||button.disabled)return;
    if(button.hasAttribute('data-service-history-retry')){void loadOperationalServiceHistory(state);return;}
    const actions={'service-detail-edit':'update','service-detail-assign':'assign','service-detail-reassign':'reassign','service-detail-unassign':'unassign','service-detail-cancel-service':'cancel','service-detail-resolve':'resolve-overdue'};
    if(actions[button.id]){const id=state.id;closeOperationalServiceDetail({reason:'handoff'});void window.ElaraServiceAdmin.open(actions[button.id],id);}
    // Financial buttons deliberately bubble to the existing 0050 delegated listener.
    if(button.dataset.financialKind==='pricing'&&window.ElaraServicePricing){
      event.preventDefault();event.stopPropagation();modal.hidden=true;
      const restore=()=>{if(operationalServiceDetail===state&&state.valid()){modal.hidden=false;button.focus?.();}};
      void window.ElaraServicePricing.open(state.id,button,{isCurrent:()=>operationalServiceDetail===state&&state.valid(),onClose:confirmed=>{
        restore();if(confirmed&&operationalServiceDetail===state&&state.valid()){
          button.disabled=true;button.textContent='Precio actualizado; vuelve a consultar';
          document.getElementById('service-detail-operational-status').textContent='Datos de precio guardados. Cierra y vuelve a abrir para consultar el estado financiero actualizado.';
          modal.querySelector('[data-modal-close]').focus?.();
        }
      }}).catch(error=>{restore();window.ElaraNotifications?.showToast(error.message,'error');});
      return;
    }
    if(button.dataset.financialKind){state.cleanup?.();state.cleanup=null;modal.hidden=true;++operationalServiceDetailTicket;operationalServiceDetail=null;}
  });
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&!modal.hidden){event.preventDefault();event.stopImmediatePropagation();closeOperationalServiceDetail();}
  },true);
  const invalidate=()=>{if(operationalServiceDetail&&!operationalServiceDetail.valid())closeOperationalServiceDetail({reason:'invalidated'});};
  window.addEventListener('hashchange',()=>closeOperationalServiceDetail({reason:'navigation'}));
  window.addEventListener('elara:auth-session-updated',invalidate);
  document.getElementById('service-operational-history').addEventListener('toggle',event=>{
    if(event.target.open&&operationalServiceDetail?.loaded)void loadOperationalServiceHistory(operationalServiceDetail);
  });
  if(window.MutationObserver){const observer=new window.MutationObserver(invalidate);
    for(const id of ['servicios','clientes','dashboard'])observer.observe(document.getElementById(id),{attributes:true,childList:true,subtree:true});}
}
function openServiceOperationalDetail(id,{viewId='servicios',isCurrent=()=>true,onClose}={}) {
  if(!['servicios','clientes','dashboard'].includes(viewId)||typeof isCurrent!=='function')return Promise.resolve(false);
  return openOperationalServiceDetail(id,isCurrent,viewId,onClose);
}
async function openOperationalServiceDetail(id,isCurrent=()=>true,viewId='servicios',onClose) {
  const op=window.ElaraOperationalData;
  if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id||'')||
    !['servicios','clientes','dashboard'].includes(viewId)||document.getElementById(viewId)?.hidden!==false||
    !window.ElaraAuth?.getCurrentUser?.()||!['administrativo','superadmin'].includes(window.ElaraAuth?.getActiveContext?.())||!isCurrent())return;
  bindOperationalServiceDetail();closeOperationalServiceDetail({reason:'replace'});
  const modal=document.getElementById('service-summary-modal'),scope=operationalServiceScope(),ticket=++operationalServiceDetailTicket;
  const state={id,loaded:false,onClose:typeof onClose==='function'?onClose:null,valid:()=>ticket===operationalServiceDetailTicket&&scope===operationalServiceScope()&&isCurrent()&&
    !document.getElementById(viewId).hidden&&['administrativo','superadmin'].includes(window.ElaraAuth?.getActiveContext?.())};
  const previousFocus=document.activeElement,overflow=document.body.style.overflow,background=document.querySelector('.app-shell'),wasInert=background?.hasAttribute('inert');
  document.body.style.overflow='hidden';background?.setAttribute('inert','');
  state.cleanup=()=>{document.body.style.overflow=overflow;if(!wasInert)background?.removeAttribute('inert');if(previousFocus?.isConnected)previousFocus.focus?.({preventScroll:true});};
  operationalServiceDetail=state;modal.dataset.serviceId=id;modal.hidden=false;
  modal.querySelector('[data-modal-close]').focus?.({preventScroll:true});
  document.getElementById('service-detail-view').hidden=false;
  for(const key of ['service-detail-edit-actions','service-detail-edit-form','service-detail-cancel-form','summary-service-portal-access-warning-field','summary-service-cancellation-reason-field','summary-service-finish-closure-field','summary-service-no-show-field','summary-service-financial-writeoff-field','summary-service-receivable-section'])document.getElementById(key).hidden=true;
  for(const key of ['summary-service-assignment-status-field','summary-service-passenger-field','summary-service-financial-section','service-detail-view-actions'])document.getElementById(key).hidden=false;
  const status=document.getElementById('service-detail-operational-status');status.setAttribute('role','status');status.textContent='Cargando detalle real…';
  operationalServiceDetailText('uuid',id);
  const executionTrace=document.getElementById('summary-service-execution-trace');if(executionTrace){executionTrace.textContent='Pendiente de consulta';executionTrace.closest('details').open=false;}
  try {
    await op.loadIdentity();if(!state.valid())return;
    let service=op.getCollection('services').find(r=>r.id===id&&op.isOperationalRecord(r)&&!r.deleted_at);
    if(!service)throw Error('Servicio no operativo o no accesible.');
    [service]=await op.attachServiceStartWindows([service],state.valid);if(!state.valid())return;
    const related=async table=>(await op.readAll(table,'id',{column:'service_id',values:[id]})).filter(r=>r.service_id===id&&op.isOperationalRecord(r));
    const financial=Promise.allSettled([related('service_financials'),related('service_payments'),service.operational_status==='completed'?
      op.shareRead('financial-close-context',{serviceId:id},()=>window.ElaraFinancialClose.context(id)):Promise.resolve(null),window.ElaraDriverPricing?window.ElaraDriverPricing.context(id):Promise.resolve(null)]);
    const [passengers,locations,assignments,economics,closures]=await Promise.all([related('service_passengers'),related('service_locations'),related('service_assignments'),financial,service.operational_status==='completed'?related('service_closures').catch(()=>null):Promise.resolve([])]);
    if(!state.valid())return;
    const date=service.scheduled_start_at?new Date(service.scheduled_start_at):null;
    const customer=op.getCollection('customers').find(r=>r.id===service.customer_id);
    const current=assignments.filter(a=>!a.ended_at&&['pending_acceptance','accepted','reassignment_required'].includes(a.assignment_status));
    const execution=getOperationalServiceExecution(service,assignments,closures);
    const assignment=execution.assignment;
    const driver=op.getCollection('drivers').find(r=>r.id===assignment?.driver_id),vehicle=op.getCollection('vehicles').find(r=>r.id===assignment?.vehicle_id);
    const person=driver?op.personName(driver.person_id):null;
    const assignmentLabels={pending_acceptance:'Pendiente de aceptación',accepted:'Aceptada',reassignment_required:'Reasignación requerida',rejected:'Rechazada',expired:'Caducada',ended:'Finalizada',cancelled:'Cancelada'};
    const lastAssignment=assignments.slice().sort((a,b)=>Date.parse(b.assigned_at||b.created_at||0)-Date.parse(a.assigned_at||a.created_at||0))[0];
    const types={transfer:'Punto a punto',airport:'Aeropuerto',full_day:'Full Day',pets:'Mascotas',long_distance:'Larga distancia',hourly:'Por horas'};
    const fields={number:service.human_code,uuid:id,type:types[service.service_type]||service.service_type,
      date:date&&Number.isFinite(date.getTime())?operationalServiceDetailDate.format(date):null,
      time:date&&Number.isFinite(date.getTime())?operationalServiceDetailTime.format(date):null,
      client:customer?op.customerName(customer):'Cliente no disponible',status:operationalServiceStates[service.operational_status]?.[0]||service.operational_status,
      collaborator:assignment?(person&&person!=='No disponible'?person:'No determinado'):execution.historical?'No determinado':'Sin asignación actual',
      'assignment-status':assignment?(execution.historical?'Finalizada · Sin asignación vigente':assignmentLabels[assignment.assignment_status]):execution.historical?'No determinado · Sin evidencia de ejecución inequívoca':current.length>1?'Asignación actual ambigua; revisar':lastAssignment?`Sin asignación actual · Último registro: ${assignmentLabels[lastAssignment.assignment_status]||lastAssignment.assignment_status}`:'Sin asignación actual',
      vehicle:assignment?(vehicle?[vehicle.plate_normalized,vehicle.brand,vehicle.model].filter(Boolean).join(' · '):'No determinado'):execution.historical?'No determinado':'Sin asignación actual',
      notes:service.notes||'Sin observaciones',passenger:passengers.length?passengers.sort((a,b)=>Number(b.is_primary)-Number(a.is_primary)||String(a.id).localeCompare(String(b.id))).map(p=>[p.display_name,p.phone,p.email,p.notes?`Notas del pasajero: ${p.notes}`:null].filter(Boolean).join(' · ')).join(' / '):'Sin pasajeros registrados'};
    for(const kind of ['origin','destination']){
      const values=locations.filter(l=>l.location_type===kind);
      fields[kind]=values.length===1?values[0].label:values.length?'Ubicación ambigua; revisar':'No registrado';
      fields[kind+'-address']=values.length===1?values[0].address||'Sin dirección registrada':'No disponible';
    }
    for(const [name,value]of Object.entries(fields))operationalServiceDetailText(name,value);
    document.getElementById('summary-service-status').parentElement.querySelector('dt').textContent='Estado operativo';
    const responsible=document.getElementById('summary-service-collaborator');
    responsible.parentElement.querySelector('dt').textContent=driver?.driver_type==='external_collaborator'?'Colaborador externo':execution.historical?'Conductor que realizó el servicio':'Conductor';
    const trace=document.getElementById('summary-service-execution-trace');
    if(trace){
      const evidence=assignment?['Asignación: '+assignment.id,'Conductor: '+assignment.driver_id,'Vehículo: '+assignment.vehicle_id,execution.closure?'Cierre: '+execution.closure.id+' · '+execution.closure.closed_at:null].filter(Boolean).join(' · '):'No hay evidencia inequívoca para identificar la ejecución.';
      const history=assignments.slice().sort((a,b)=>String(a.assigned_at||a.created_at||'').localeCompare(String(b.assigned_at||b.created_at||''))).map(a=>{
       const d=op.getCollection('drivers').find(d=>d.id===a.driver_id),v=op.getCollection('vehicles').find(v=>v.id===a.vehicle_id),name=d&&op.personName(d.person_id);
       return [a.id===assignment?.id?(execution.historical?'Ejecución acreditada':'Asignación vigente'):'Registro anterior',a.id,name&&name!=='No disponible'?name:a.driver_id,v?.plate_normalized||a.vehicle_id,assignmentLabels[a.assignment_status]||a.assignment_status,'Asignada: '+(a.assigned_at||'No registrada'),'Aceptada: '+(a.accepted_at||'No registrada'),'Finalizada: '+(a.ended_at||'No registrada')].join(' · ');
      });trace.textContent=evidence+(history.length?' · Historial de asignaciones: '+history.join(' / '):'');
    }

    const stops=op.orderedServiceStops(locations),stopView=document.getElementById('summary-service-stops');
    stopView.innerHTML=stops.length?`<ol>${stops.map(l=>`<li>${serviceAdminEscape(op.serviceLocationText(l))}</li>`).join('')}</ol>`:'Sin paradas intermedias';
    for(const kind of ['origin','destination']){
      const location=locations.find(l=>l.location_type===kind);
      document.getElementById('summary-service-'+kind+'-address').closest('.modal__field').hidden=Boolean(location&&String(location.label||'').trim().toLocaleLowerCase()===String(location.address||'').trim().toLocaleLowerCase());
    }
    const editable=['pending','confirmed'].includes(service.operational_status);
    if(serviceNeedsAdministrativeResolution(service)){
      const resolve=document.createElement('button');resolve.type='button';resolve.id='service-detail-resolve';resolve.dataset.serviceOverdueResolve='';resolve.className='button button--secondary';resolve.textContent='Resolver servicio vencido';document.getElementById('service-detail-view-actions').append(resolve);
    }
    for(const key of ['service-detail-edit','service-detail-assign','service-detail-reassign','service-detail-unassign','service-detail-cancel-service']){
      const button=document.getElementById(key);button.hidden=!editable;button.disabled=!editable;button.title=editable?'':'El estado operativo no permite esta acción';
    }
    const ambiguous=current.length>1;
    for(const [key,allowed] of [['assign',current.length===0],['reassign',current.length===1],['unassign',current.length===1]]){
      const b=document.getElementById('service-detail-'+key);b.hidden=!editable||!allowed||ambiguous;b.disabled=b.hidden;
    }
    renderOperationalServiceEconomics(service,economics);
    state.loaded=true;status.textContent='Lectura operativa actual · Fechas y horas en Europe/Madrid.';
    if(document.getElementById('service-operational-history').open)void loadOperationalServiceHistory(state);
  }catch(error){if(state.valid()){
    for(const node of modal.querySelectorAll('dd'))node.textContent='No disponible';operationalServiceDetailText('uuid',id);if(executionTrace)executionTrace.textContent='No disponible';
    status.setAttribute('role','alert');status.textContent='No se pudo cargar el detalle. Cierra y vuelve a abrir para reintentar.';
  }}
}
function getOperationalServiceExecution(service, assignments, closures) {
 const current=assignments.filter(a=>a.service_id===service.id&&!a.ended_at&&['pending_acceptance','accepted','reassignment_required'].includes(a.assignment_status));
 if(service.operational_status!=='completed')return {assignment:current.length===1?current[0]:null,historical:false,ambiguous:current.length>1};
 const completed=(closures||[]).filter(c=>c.service_id===service.id&&c.closure_type==='completed');
 if(completed.length!==1)return {assignment:null,historical:true};
 const closure=completed[0],linked=assignments.filter(a=>a.service_id===service.id&&a.id===closure.assignment_id);
 const a=linked.length===1?linked[0]:null;
 const reliable=a&&a.driver_id&&a.vehicle_id&&a.assignment_status==='ended'&&Number.isFinite(Date.parse(a.accepted_at))&&Number.isFinite(Date.parse(a.ended_at))&&Number.isFinite(Date.parse(closure.closed_at))&&Date.parse(a.accepted_at)<=Date.parse(closure.closed_at)&&(!closure.closed_by_driver_id||closure.closed_by_driver_id===a.driver_id);
 return {assignment:reliable?a:null,historical:true,closure:reliable?closure:null};
}
async function loadOperationalServiceHistory(state) {
  if(!state?.loaded||!state.valid()||operationalServiceDetail!==state||state.historyPending||state.historyStatus==='loaded')return;
  state.historyPending=true;state.historyStatus='loading';
  const op=window.ElaraOperationalData,content=document.getElementById('service-operational-history-content');
  const current=()=>operationalServiceDetail===state&&state.valid()&&!document.getElementById('service-summary-modal').hidden;
  content.setAttribute('aria-busy','true');content.innerHTML='<p class="modal__hint" role="status">Cargando historial operativo…</p>';
  try {
    const records=await op.readAll('service_status_history','id',{column:'service_id',values:[state.id]});
    if(!current())return;
    const events=records.filter(row=>row.service_id===state.id&&op.isOperationalRecord(row));
    if(events.some(row=>!Number.isFinite(Date.parse(row.changed_at))||!row.from_status||!row.to_status||row.from_status===row.to_status))throw Error('Historial incompleto.');
    events.sort((a,b)=>Date.parse(b.changed_at)-Date.parse(a.changed_at)||String(b.id).localeCompare(String(a.id)));
    const users=[];const ids=[...new Set(events.map(row=>row.changed_by_user_id).filter(Boolean))];
    // Names are optional. Read only actors actually recorded; never infer them from services.updated_by.
    for(let offset=0;offset<ids.length;offset+=100){
      try{users.push(...(await op.readAll('app_users','id',{column:'id',values:ids.slice(offset,offset+100)})).filter(op.isOperationalRecord));}
      catch{ /* Keep factual transitions when an authorized actor name cannot be resolved. */ }
      if(!current())return;
    }
    const html=serviceAdminEscape;
    const label=value=>operationalServiceStates[value]?.[0]||value;
    const badge=value=>`<span class="status-pill status--${operationalServiceStates[value]?.[1]||'neutral'}">${html(label(value))}</span>`;
    const personName=id=>{const name=id?op.personName(id):null;return name&&name!=='No disponible'?name:null;};
    const actor=row=>{
      if(row.changed_by_driver_id&&row.changed_by_user_id)return 'Responsable no identificable';
      if(row.changed_by_driver_id){
        const driver=op.getCollection('drivers').find(d=>d.id===row.changed_by_driver_id&&op.isOperationalRecord(d));
        const name=driver&&(personName(driver.person_id)||driver.human_code);
        return name?`Conductor · ${name}`:'Responsable no identificable';
      }
      const user=users.find(u=>u.id===row.changed_by_user_id),name=user&&personName(user.person_id);
      return name?`Usuario · ${name}`:'Responsable no identificable';
    };
    const stages={on_way:'En camino',waiting_passenger:'Esperando al pasajero',passenger_on_board:'Pasajero a bordo',finishing:'Finalizando',finished:'Finalizado'};
    const contexts={administrativo:'Administración',superadmin:'Superadministración',conductor:'Conductor'};
    content.innerHTML=events.length?`<ol class="activity-list">${events.map(row=>{
      const date=new Date(row.changed_at),fullDate=operationalServiceDetailDate.format(date)+' '+operationalServiceDetailTime.format(date);
      // Allowlist persisted, meaningful metadata. Never dump session IDs or financial/incident payloads.
      const additional=[Object.hasOwn(stages,row.metadata?.driver_stage)?`Etapa registrada: ${stages[row.metadata.driver_stage]}`:null,Object.hasOwn(contexts,row.metadata?.active_context)?`Contexto registrado: ${contexts[row.metadata.active_context]}`:null];
      return `<li data-service-history-event="${html(row.id)}"><time datetime="${html(date.toISOString())}" title="${html(fullDate)}">${html(operationalServiceDetailTime.format(date))}</time><div class="incident-item__content"><small>${html(operationalServiceDetailDate.format(date))}</small><strong>${badge(row.from_status)} → ${badge(row.to_status)}</strong><span>${html(actor(row))}</span>${typeof row.reason==='string'&&row.reason.trim()?`<span class="modal__field-value">Motivo registrado: ${html(row.reason)}</span>`:''}${additional.filter(Boolean).map(text=>`<small>${html(text)}</small>`).join('')}</div></li>`;
    }).join('')}</ol>`:'<p class="modal__hint" role="status">No hay transiciones operativas registradas para este servicio.</p>';
    state.historyStatus='loaded';
  }catch(error){if(current()){
    state.historyStatus='error';content.innerHTML='<p class="modal__hint" role="alert">No se pudo cargar el historial operativo.</p><button class="button button--compact button--muted" type="button" data-service-history-retry>Reintentar lectura</button>';
  }}finally{state.historyPending=false;if(current())content.removeAttribute('aria-busy');}
}
function renderOperationalServiceEconomics(service,results) {
  const id=service.id,html=serviceAdminEscape;
  const [finances,payments,close]=results;
  const records=finances.status==='fulfilled'?finances.value:[],f=records.length===1?records[0]:null;
  const finalized=f?.pricing_status==='finalized';
  const pricing=document.getElementById('service-detail-financial-edit');
  pricing.textContent='Finalizar precio';
  pricing.disabled=['cancelled','no_show','not_performed'].includes(service.operational_status);
  if(!pricing.disabled){pricing.dataset.financialKind='pricing';pricing.dataset.financialId=id;}
  const closing=document.getElementById('service-detail-payment-register');closing.disabled=service.operational_status!=='completed';
  if(!closing.disabled){closing.dataset.financialKind='admin';closing.dataset.financialId=id;}
  const money=value=>operationalServiceMoney(value,f?.currency_code);
  const lifecycle=results[3]?.status==='fulfilled'&&results[3].value?.service_id===id?results[3].value:null;
  for(const [key,value]of [['original',lifecycle?.original_planned_total],['planned',lifecycle?.planned_total],['difference',lifecycle?.difference]])operationalServiceDetailText('price-'+key,value!==null&&value!==undefined?money(value):'No disponible');
  operationalServiceDetailText('price-reason',lifecycle?(lifecycle.change_reason||'Sin cambio de precio registrado'):'No disponible');
  const confirmer=lifecycle?.confirmed_by_driver,driver=confirmer?window.ElaraOperationalData.getCollection('drivers').find(d=>d.id===confirmer):null;
  operationalServiceDetailText('price-driver',lifecycle?(confirmer?(driver?.human_code||confirmer):'Sin confirmación del conductor'):'No disponible');
  operationalServiceDetailText('price-confirmed',lifecycle?(lifecycle.confirmed_at?`${new Date(lifecycle.confirmed_at).toLocaleString('es-ES')} · Devengo: ${new Date(lifecycle.tax_point_at).toLocaleString('es-ES')}`:'Sin confirmación del conductor'):'No disponible');
  operationalServiceDetailText('financial-pricing',f?(finalized?'Precio definitivo':'Sin precio definitivo'):'Información financiera no disponible');
  operationalServiceDetailText('financial-base',finalized?money(f.taxable_base_amount):'No disponible');
  operationalServiceDetailText('financial-vat',finalized?`${f.tax_rate} % · ${money(f.tax_amount)}`:'No disponible');
  operationalServiceDetailText('financial-total',f?(finalized?money(f.total_amount):'Sin precio definitivo'):'No disponible');
  operationalServiceDetailText('financial-paid',finalized?money(f.paid_amount):'No disponible');
  operationalServiceDetailText('financial-pending',finalized?money(f.pending_amount):'No disponible');
  operationalServiceDetailText('financial-status',f?({pending:'Pendiente',paid:'Pagado',partial:'Parcial',cancelled:'Cancelado',not_collectible:'Incobrable'}[f.financial_status]||f.financial_status):null);
  const c=close.status==='fulfilled'?close.value:null;
  operationalServiceDetailText('financial-close',service.operational_status!=='completed'?'No corresponde todavía':c?.service_id===id&&['pending','resolved'].includes(c.financial_close)?c.financial_close==='pending'?'Cierre financiero pendiente':c.no_charge?'Sin importe a cobrar · resuelto':'Cierre financiero resuelto':'Lectura 0050 no disponible; revisar');
  document.getElementById('summary-service-payment-history').innerHTML=payments.status==='fulfilled'?(payments.value.length?payments.value.map(p=>`<article class="service-financial-payment"><time>${html(p.registered_at&&Number.isFinite(Date.parse(p.registered_at))?operationalServiceDetailDate.format(new Date(p.registered_at))+' '+operationalServiceDetailTime.format(new Date(p.registered_at)):'Fecha no disponible')}</time><strong>${html(operationalServiceMoney(p.amount,p.currency_code))}</strong><span>${html(p.payment_method==='cash'?'Efectivo':p.payment_method==='customer_credit'?'Saldo a favor aplicado':p.payment_method||'Método no disponible')}</span><small>${html(({completed:'Completado',pending:'Pendiente',failed:'Fallido',cancelled:'Cancelado',reversed:'Revertido'})[p.payment_status]||p.payment_status)}</small><small class="modal__field-value">${html(p.human_code||p.id)}</small></article>`).join(''):'Sin pagos registrados.'):'No se pudieron consultar los pagos.';
}

// Administrative writes are deliberately isolated from the legacy demo handlers.
const SERVICE_ADMIN_RPCS = Object.freeze({create: 'admin_create_service_with_itinerary', update: 'update_service',
  assign: 'assign_service', reassign: 'reassign_service', unassign: 'admin_change_service_assignment', cancel: 'cancel_service'});
let serviceAdminBusy = false;
let serviceAdminSubmitting = false;
let serviceAdminDialogRequest = 0;
const serviceAdminEscape = value => String(value ?? '').replace(/[&<>"']/g,
  c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));

function serviceAdminActions(row) {
  const editable = ['pending', 'confirmed'].includes(row.operational_status);
  const button = (action, text) => `<button type="button" class="button button--secondary" data-service-admin-action="${action}" data-service-id="${serviceAdminEscape(row.service_id)}" ${editable ? '' : 'disabled'}>${text}</button>`;
  return `<div class="modal__actions">${button('update','Editar servicio')}${row.current_assignment_id?button('reassign','Reasignar conductor')+button('unassign','Desasignar conductor'):button('assign','Asignar conductor')}${button('cancel','Cancelar servicio')}
    ${row.operational_status==='completed'?`<button type="button" data-financial-kind="admin" data-financial-id="${serviceAdminEscape(row.service_id)}">Consultar / registrar cierre financiero</button>`:'<button type="button" disabled>Cobro no disponible</button>'}
    ${!['cancelled','no_show','not_performed'].includes(row.operational_status)?`<button type="button" data-financial-kind="pricing" data-financial-id="${serviceAdminEscape(row.service_id)}">Finalizar precio</button>`:''}
    <button type="button" disabled>Finalización: requiere flujo de conductor</button></div>`;
}

function serviceAdminLocalDate(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (v, size = 2) => String(v).padStart(size, '0');
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(),3)}`;
}

// Administrative editing always uses Madrid wall time, independently of the device zone.
function serviceAdminMadridParts(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw Error('Fecha del servicio no válida.');
  return Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone:'Europe/Madrid',year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',hourCycle:'h23',
  }).formatToParts(date).map(p=>[p.type,p.value]));
}

function serviceAdminMadridInstant(day, time, original) {
  if(/^\d{2}\/\d{2}\/\d{4}$/.test(day||''))day=day.slice(6)+'-'+day.slice(3,5)+'-'+day.slice(0,2);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day||'') || !/^\d{2}:\d{2}$/.test(time||'')) throw Error('Completa fecha y hora (HH:mm).');
  const matches = value => {
    const p=serviceAdminMadridParts(value);
    return `${p.year}-${p.month}-${p.day}`===day && `${p.hour}:${p.minute}`===time;
  };
  // An untouched field preserves the exact stored instant, including sub-minute precision.
  if (original && matches(original)) return new Date(original).toISOString();
  const wall=Date.parse(`${day}T${time}:00Z`), candidates=[];
  if (!Number.isFinite(wall)) throw Error('Fecha no válida.');
  for (const offset of [60,120]) {
    const candidate=wall-offset*60000;
    if(matches(candidate))candidates.push(new Date(candidate).toISOString());
  }
  if (!candidates.length) throw Error('La fecha u hora no existe en Europe/Madrid. Revisa el cambio de horario.');
  if (candidates.length!==1) throw Error('Esta hora se repite por el cambio de horario en Europe/Madrid. Selecciona una hora inequívoca.');
  return candidates[0];
}

async function serviceAdminContext(action, serviceId) {
  const op = window.ElaraOperationalData;
  if (!SERVICE_ADMIN_RPCS[action]) throw new Error('Acción no autorizada.');
  if (!['administrativo','superadmin'].includes(window.ElaraAuth?.getActiveContext?.())) throw new Error('Se requiere contexto administrativo.');
  await op.loadIdentity(action==='create'?{tables:['persons','companies','customers','drivers','vehicles']}:undefined);
  const service = action === 'create' ? null : op.getCollection('services').find(r => r.id === serviceId);
  if (action !== 'create' && !service) throw new Error('Servicio no operativo o no accesible.');
  if (service && !['pending','confirmed'].includes(service.operational_status)) throw new Error('El estado remoto no permite esta acción administrativa.');
  const [links, assignments] = await Promise.all([
    ['assign','reassign'].includes(action) ? op.readAll('driver_vehicle_assignments') : [],
    service ? op.related('service_assignments','service_id',service.id) : [],
  ]);
  return {service, customers: op.getCollection('customers').filter(r => ['new','active'].includes(r.status)),
    drivers: op.getCollection('drivers').filter(r => r.administrative_status === 'active'),
    vehicles: op.getCollection('vehicles').filter(r => !r.inactive_at),
    links: links.filter(r => r.status === 'active' && op.isOperationalRecord(r)), assignments,
    initialSchedule: service ? serviceAdminLocalDate(service.scheduled_start_at) : ''};
}

function serviceAdminArgs(action, values, context) {
  const op = window.ElaraOperationalData;
  const text = key => String(values[key] ?? '').trim();
  const optional = key => text(key) || null;
  const date = value => {
    const d = new Date(value);
    if (!value || Number.isNaN(d.getTime())) throw new Error('Fecha y hora no válidas.');
    return d.toISOString();
  };
  if (!SERVICE_ADMIN_RPCS[action]) throw new Error('Acción no autorizada.');
  if (op.isQaRecord({notes: values.notes, internal_notes: values.internalNotes})) throw new Error('No se permiten etiquetas QA en este flujo operativo.');
  if (action === 'create') {
    if (!context.customers.some(r => r.id === values.customerId)) throw new Error('Selecciona un cliente operativo activo.');
    if (!text('serviceType') || !text('originAddress') || !text('destinationAddress')) throw new Error('Completa tipo y direcciones de origen y destino.');
    if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(values.requestKey||''))throw Error('Solicitud de alta no válida. Reabre el formulario.');
    const stops=values.stops===undefined?[]:values.stops;
    if(!Array.isArray(stops)||stops.length>20)throw Error('Se permiten hasta 20 paradas.');
    const itinerary=[{location_type:'origin',label:text('origin'),address:text('originAddress')},...stops.map(s=>({location_type:'stop',label:s?.label,address:s?.address})),{location_type:'destination',label:text('destination'),address:text('destinationAddress')}];
    const seen=new Set();
    for(const [i,point]of itinerary.entries()){
      if(typeof point.address!=='string'||!point.address.trim()||point.address.length>2000||(point.label!=null&&typeof point.label!=='string'))throw Error('Completa la dirección de cada parada.');
      point.address=point.address.trim();point.label=String(point.label||'').trim()||point.address;point.sort_order=i;
      if(point.label.length>3000||op.isQaRecord({notes:point.address+' '+point.label}))throw Error('Texto de ubicación no válido.');
      if(point.location_type==='stop'){const key=point.address.toLocaleLowerCase().replace(/\s+/g,' ');if(seen.has(key))throw Error('Hay paradas intermedias duplicadas.');seen.add(key);}
    }
    if (text('phone') && !text('passenger')) throw new Error('Indica el nombre del pasajero para guardar su teléfono.');
    return {p_request_key:values.requestKey,p_customer_id: values.customerId, p_service_type: text('serviceType'),
      p_scheduled_start_at: date(values.schedule),p_itinerary:itinerary,
      p_passenger_display_name: optional('passenger'), p_passenger_phone: optional('phone'), p_notes: optional('notes'),
      ...(values.initialAssignment?{p_driver_id:optional('driverId'),p_vehicle_id:optional('vehicleId'),p_driver_type:text('initialDriverType')||'internal_driver'}:{}),
      ...(text('agreedTotal')?{p_agreed_total:window.ElaraServicePricing.total(text('agreedTotal'))}:{})};
  }
  const service = context.service;
  if (!service || !op.isOperationalRecord(service) || !['pending','confirmed'].includes(service.operational_status)) throw new Error('Servicio no operativo o estado incompatible.');
  if (action === 'update') {
    if (values.serviceDate !== undefined || values.serviceTime !== undefined) {
      values = {...values, schedule:serviceAdminMadridInstant(values.serviceDate,values.serviceTime,service.scheduled_start_at)};
    }
    const reschedule = Boolean(values.schedule && Date.parse(values.schedule) !== Date.parse(service.scheduled_start_at));
    if (!values.editVersion && reschedule && service.operational_status === 'confirmed' && context.assignments.some(r => r.assignment_status === 'accepted' && !r.ended_at)) {
      throw new Error('El servicio confirmado y aceptado no admite cambio de fecha.');
    }
    const args = {p_service_id: service.id, p_scheduled_start_at: reschedule ? date(values.schedule) : null,
      p_notes: values.notes === undefined ? null : String(values.notes),
      p_internal_notes: values.internalNotes === undefined ? null : String(values.internalNotes)};
    if(values.serviceDate!==undefined || values.editVersion){
      if(!values.editVersion || !values.requestKey)throw Error('Recarga el formulario antes de guardar.');
      return {...args,p_request_id:values.requestKey,p_expected_version:values.editVersion,p_reason:optional('reason'),
        ...(values.conditionEdit?{p_origin:values.origin,p_destination:values.destination,p_stops:values.stops,
          p_total:String(values.agreedTotal??'').trim()?window.ElaraServicePricing.total(String(values.agreedTotal).trim()):null}:{})};
    }
    return args;
  }
  if (action === 'cancel') {
    if (!text('reasonCode')) throw new Error('Selecciona un motivo de cancelación.');
    return {p_service_id: service.id, p_reason_code: text('reasonCode'), p_reason_details: optional('reason')};
  }
  if (!context.drivers.some(r => r.id === values.driverId) || !context.vehicles.some(r => r.id === values.vehicleId) ||
      !context.links.some(r => r.driver_id === values.driverId && r.vehicle_id === values.vehicleId)) {
    throw new Error('Selecciona un conductor y vehículo operativos con vínculo activo.');
  }
  const exception = values.priorityException === true;
  if ((action === 'reassign' || exception) && !text('reason')) throw new Error('Esta acción requiere un motivo.');
  const args = {p_service_id: service.id, p_driver_id: values.driverId, p_vehicle_id: values.vehicleId};
  return action === 'reassign' ? {...args, p_reason: text('reason'), p_internal_priority_exception: exception}
    : {...args, p_internal_priority_exception: exception, p_priority_exception_reason: optional('reason')};
}

async function serviceAdminExecute(action, values, serviceId = '') {
  if (serviceAdminBusy) throw new Error('Ya hay una escritura en curso.');
  serviceAdminBusy = true;
  try {
    const scope=operationalServiceScope(),client=window.ElaraSupabase?.client;
    const context = await serviceAdminContext(action, serviceId);
    if(scope!==operationalServiceScope()||client!==window.ElaraSupabase?.client)throw Error('La sesión o el contexto han cambiado. Reabre el formulario.');
    let args;
    const assignmentAction=['assign','reassign','unassign'].includes(action);
    if(action==='unassign'){
      if(!String(values.reason||'').trim()||!values.confirmRemoval)throw Error('Confirma la retirada e indica el motivo.');
      args={};
    }else args=serviceAdminArgs(action, values, context);
    if(assignmentAction&&values.editVersion){
      args={p_request_id:values.requestKey,p_service_id:serviceId,p_expected_version:values.editVersion,p_action:action,
        p_driver_id:action==='unassign'?null:values.driverId,p_vehicle_id:action==='unassign'?null:values.vehicleId,
        p_reason:String(values.reason||'').trim()||null,p_internal_priority_exception:values.priorityException===true};
    }else if(action==='unassign')throw Error('Actualiza y vuelve a abrir el formulario.');
    let response;
    try { response = action==='create'&&values.initialAssignment ? await serviceAdminCreateAtomic(args,scope,client) : await window.ElaraSupabase.client.rpc(assignmentAction&&args.p_request_id?'admin_change_service_assignment':action==='update'&&args.p_request_id?(args.p_origin?'admin_edit_service_conditions':'admin_edit_service_versioned'):action==='create'&&args.p_agreed_total!==undefined?'admin_create_service_with_agreed_price':SERVICE_ADMIN_RPCS[action], args); }
    catch (error) {
      const failure = new Error(error?.message || 'Transporte interrumpido.');
      failure.remoteCommitted = true;
      throw failure;
    }
    const {data, error} = response;
    if (error) {
      const failure = new Error([error.message, error.details, error.hint].filter(Boolean).join(' · ') || 'La operación remota falló.');
      failure.code = error.code;
      failure.operation=action;
      // An interrupted transport does not prove that the server rolled back.
      failure.remoteCommitted = !error.code;
      throw failure;
    }
    const created = action === 'create' ? (Array.isArray(data) ? data[0] : data) : null;
    if (action === 'create' ? !created?.service_id || !created?.human_code : args.p_request_id ? data?.service_id!==serviceId : typeof data !== 'string' || !data) {
      const failure = new Error('Respuesta remota inesperada. Comprueba el listado antes de reintentar; la operación podría haberse confirmado.');
      failure.remoteCommitted = true;
      throw failure;
    }
    if(action==='update'&&values.conditionEdit&&(data?.contract!=='0103'||data.persisted!==true||data.request_key!==values.requestKey||!data.change_id||!data.version||!data.conditions)){
      const failure=new Error('No se pudo confirmar la persistencia. Actualiza el servicio antes de repetir.');failure.remoteCommitted=true;throw failure;
    }
    if(action==='create'&&values.initialAssignment)serviceAdminCreationJournal(scope,null);
    return {assignmentStatus:created?.assignment_status,serviceId: created?.service_id || serviceId, humanCode: created?.human_code || context.service?.human_code,
      returnedId: action === 'create' ? created.service_id : data};
  } finally { serviceAdminBusy = false; }
}

function serviceAdminRequestKey() {
  if(window.crypto?.randomUUID)return window.crypto.randomUUID();
  const bytes=window.crypto?.getRandomValues?.(new Uint8Array(16));
  if(!bytes)throw Error('Generador seguro no disponible.');
  bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  const h=[...bytes].map(b=>b.toString(16).padStart(2,'0')).join('');
  return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
}
// Initial creation and existing assignment screens share vehicle proposal and agenda warnings.
function serviceAdminAssignmentSection(optional=false) {
  return `<section class="service-assignment__section"><h3 class="modal__section-title">${optional?'Asignación inicial (opcional)':'Conductor y vehículo'}</h3>${optional?'<div class="new-customer-type-options" role="radiogroup" aria-label="Tipo de conductor"><label class="filter-chip customer-type-chip"><input type="radio" name="initialDriverType" value="internal_driver" data-initial-driver-type checked><span>Choferes</span></label><label class="filter-chip customer-type-chip"><input type="radio" name="initialDriverType" value="external_collaborator" data-initial-driver-type><span>Colaboradores</span></label></div>':''}<div class="modal__grid"><label class="field"><span>Conductor</span><select name="driverId" ${optional?'':'required'}><option value="">${optional?'Sin asignar — asignar más tarde':'Selecciona…'}</option></select></label><label class="field"><span>Vehículo</span><select name="vehicleId" disabled><option value="">Selecciona conductor</option></select></label></div><p id="${optional?'service-create-assignment-options-hint':'service-assignment-options-hint'}" class="modal__hint" aria-live="polite">Cargando conductores habilitados…</p><div data-assignment-warning class="service-assignment-warning" role="status" aria-live="polite" hidden></div></section>`;
}
function serviceAdminWarningText(rows) {
  if(!rows.length)return '';
  return 'Posible solapamiento: este conductor tiene otro servicio programado con menos de 30 minutos de diferencia. Comprueba su disponibilidad antes de continuar. '+rows.map(r=>`${r.human_code||'Servicio'} · ${serviceAdminSummarySchedule(r.scheduled_start_at)} · separación ${Number(r.separation_minutes).toLocaleString('es-ES',{maximumFractionDigits:2})} min`).join('; ');
}
function serviceAdminBindAssignmentSelection(form,context,{initial=false,serviceId='',current=()=>true,onChange=()=>{}}={}) {
  const driver=form.querySelector('[name="driverId"]'),vehicle=form.querySelector('[name="vehicleId"]'),hint=form.querySelector('#service-assignment-options-hint, #service-create-assignment-options-hint'),warning=form.querySelector('[data-assignment-warning]');
  const scope=operationalServiceScope(),client=window.ElaraSupabase?.client;let sequence=0;
  const valid=()=>current()&&scope===operationalServiceScope()&&client===window.ElaraSupabase?.client;
  const warn=async()=>{
    const ticket=++sequence;warning.hidden=true;warning.textContent='';
    const id=driver.value,date=initial?form.querySelector('[name="schedule"]').value:context.service?.scheduled_start_at,instant=new Date(date);
    if(!id||!Number.isFinite(instant.getTime()))return;
    try {const response=await client.rpc('get_service_assignment_warnings',{p_driver_id:id,p_scheduled_start_at:instant.toISOString(),p_excluded_service_id:serviceId||null});
      if(!valid()||ticket!==sequence)return;
      if(response.error||!Array.isArray(response.data))throw Error('Read failed');
      const text=serviceAdminWarningText(response.data);warning.textContent=text;warning.hidden=!text;
    }catch{if(valid()&&ticket===sequence){warning.textContent='No se pudo consultar la proximidad de otros servicios. Comprueba la agenda antes de continuar. Esta consulta no reserva el vehículo.';warning.hidden=false;}}
  };
  const change=()=>{
    const vehicles=context.vehicles.filter(v=>context.links.some(l=>l.driver_id===driver.value&&l.vehicle_id===v.id));
    vehicle.innerHTML='<option value="">Selecciona…</option>'+vehicles.map(v=>`<option value="${serviceAdminEscape(v.id)}">${serviceAdminEscape(v.plate_normalized||v.human_code||'Vehículo')} · ${serviceAdminEscape(v.brand||'')} ${serviceAdminEscape(v.model||'')}${context.vehicleOccupancies?.get(v.id)===true?' · Ocupado ahora':''}</option>`).join('');
    vehicle.disabled=!driver.value;vehicle.required=Boolean(driver.value);
    if(vehicles.length===1)vehicle.value=vehicles[0].id;
    if(hint)hint.textContent=!driver.value?(initial?'Sin conductor: el servicio quedará Por asignar.':'Configura una asociación activa y autorizada y selecciona conductor.'):!vehicles.length?'No hay un vehículo válido. Configura una asociación activa y autorizada o retira la selección.':vehicles.length===1?'Vehículo propuesto por su asociación activa. La asignación queda pendiente de aceptación.':'Hay varias asociaciones válidas. Selecciona el vehículo antes de confirmar.';
    void warn();onChange();
  };
  driver.onchange=change;vehicle.onchange=onChange;
  if(initial)form.querySelector('[name="schedule"]').addEventListener('input',()=>{void warn();onChange();});
  change();return {change,warn};
}
async function serviceAdminRecoverCreation(pending,form){
  if(serviceAdminBusy)throw Error('Ya hay una escritura en curso.');serviceAdminBusy=true;
  try {const scope=operationalServiceScope(),client=window.ElaraSupabase?.client,response=await serviceAdminCreateAtomic(pending.args,scope,client);
    if(response.error){const e=Error('No se pudo recuperar la creaci\u00f3n.');e.code=response.error.code;e.remoteCommitted=!e.code;throw e;}
    const data=response.data;if(!data?.service_id||!data?.human_code){const e=Error('Resultado sin confirmar.');e.remoteCommitted=true;throw e;}
    serviceAdminCreationJournal(scope,null);return {serviceId:data.service_id,humanCode:data.human_code,assignmentStatus:data.assignment_status};
  }finally{serviceAdminBusy=false;}
}
const serviceAdminCreationMemory=new Map();
function serviceAdminCreationJournal(scope,value) {
  const key='elara.initial-creation.v1:'+scope;
  if(value!==undefined){if(value===null){serviceAdminCreationMemory.delete(key);window.sessionStorage?.removeItem(key);}else{serviceAdminCreationMemory.set(key,value);window.sessionStorage?.setItem(key,JSON.stringify(value));}return value;}
  const stored=window.sessionStorage?.getItem(key);return stored?JSON.parse(stored):serviceAdminCreationMemory.get(key);
}
async function serviceAdminCreateAtomic(args,scope,client) {
  let pending=serviceAdminCreationJournal(scope),response;
  if(pending){
    let receipt;
    try {receipt=await client.rpc('get_initial_service_creation_receipt',{p_request_key:pending.args.p_request_key});}
    catch {const e=Error('No se pudo comprobar el resultado anterior. Vuelve a comprobarlo sin crear otra solicitud.');e.remoteCommitted=true;throw e;}
    if(scope!==operationalServiceScope()||client!==window.ElaraSupabase?.client)throw Error('La sesión ha cambiado.');
    if(receipt.error){const e=Error('No se pudo comprobar el resultado anterior.');e.remoteCommitted=true;throw e;}
    if(receipt.data)return {data:receipt.data,error:null};
  }else{pending={args:JSON.parse(JSON.stringify(args))};serviceAdminCreationJournal(scope,pending);}
  if(scope!==operationalServiceScope()||client!==window.ElaraSupabase?.client)throw Error('La sesión ha cambiado.');
  try {response=await client.rpc(pending.args.p_driver_type===undefined?'admin_create_service_with_optional_assignment':'admin_create_service_with_optional_assignment_v2',pending.args);}
  catch{const e=Error('No se pudo confirmar la creación.');e.remoteCommitted=true;throw e;}
  if(scope!==operationalServiceScope()||client!==window.ElaraSupabase?.client){const e=Error('La sesión ha cambiado. Comprueba el resultado en la sesión original.');e.remoteCommitted=true;throw e;}
  if(response.error?.code)serviceAdminCreationJournal(scope,null);
  return response;
}

function serviceAdminCreateWizard(customer, route, passenger) {
  const step = (number, title, content) => `<section class="wizard-step wizard-step--${number === 1 ? 'active' : 'pending'}" data-create-step="${number}"><button class="wizard-step__summary" type="button" data-create-toggle="${number}" aria-expanded="${number === 1}"><span>Paso ${number}</span><strong>${title}</strong></button><div class="wizard-step__body" ${number === 1 ? '' : 'hidden'}><div class="wizard-step__content">${content.replaceAll('class="form-field"','class="field"')}</div><div class="wizard-step__actions">${number > 1 ? `<button class="button button--compact button--muted" type="button" data-create-toggle="${number-1}">Anterior</button>` : ''}${number < 5 ? `<button class="button button--compact" type="button" data-create-toggle="${number+1}">Continuar</button>` : '<button class="button button--primary" type="submit">Crear servicio</button><button class="button button--compact button--muted" type="button" data-service-admin-close>Cancelar</button>'}</div></div></section>`;
  return `<div class="modal__body--wizard wizard" data-create-wizard>${step(1,'Servicio y trayecto',`<div class="wizard-field-group form-grid">${route}</div><p>Puedes añadir hasta 20 paradas, en orden de recorrido.</p>`)}${step(2,'Cliente y pasajero',`<label class="field"><span>Buscar cliente existente</span><input type="search" data-create-customer-search placeholder="Buscar entre clientes autorizados" autocomplete="off"></label><div class="form-grid">${customer}</div><div class="service-customer-results" data-create-customer-results hidden></div><div class="service-customer-selected" data-create-customer-selected hidden></div><button class="button button--compact button--muted" type="button" data-create-customer>Crear cliente</button><p>Al terminar el alta volverás a este paso conservando el servicio.</p><div class="form-grid form-grid--passenger">${passenger}</div>`)}${step(3,'Asignaci\u00f3n',serviceAdminAssignmentSection(true))}${step(4,'Precio previsto','<label class="field"><span>Precio previsto (€) — opcional</span><input name="agreedTotal" type="text" inputmode="decimal" autocomplete="off"></label><p>IVA incluido. El conductor ve el precio previsto al recibir el servicio y lo confirma al terminar, o justifica un cambio. El precio definitivo y el efectivo recibido se registran por separado.</p>')}${step(5,'Confirmación','<dl class="modal__grid summary-list" data-create-summary></dl>')}</div>`;
}

function serviceAdminSummarySchedule(value) {
  // Parse exactly as serviceAdminArgs does: datetime-local uses the browser zone.
  // Only the display is converted to Madrid; never write this string to the input.
  if (!value) return 'Sin indicar';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Fecha no válida';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('es-ES', {
    timeZone: 'Europe/Madrid', day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).map(part => [part.type,part.value]));
  return `${parts.day}/${parts.month}/${parts.year} — ${parts.hour}:${parts.minute}`;
}

function serviceAdminBindCreateWizard(form, context) {
  const modal = form.closest('.modal-backdrop');
  const field = name => form.querySelector(`[name="${name}"]`);
  const createCustomer=async()=>{
    if(form.hasAttribute('data-customer-flow')||serviceAdminBusy||serviceAdminSubmitting)return;
    const status=form.querySelector('[data-service-admin-result]'),view=document.querySelector('.view:not([hidden])');
    if(!['servicios','dashboard'].includes(view?.id)||!['administrativo','superadmin'].includes(window.ElaraAuth?.getActiveContext?.()))return;
    if(!window.ElaraCatalogAdmin?.openCustomerCreate){status.textContent='No se pudo cargar el formulario administrativo de clientes.';return;}
    const scope=operationalServiceScope(),route=window.location?.hash,ticket=serviceAdminDialogRequest,client=window.ElaraSupabase?.client,aria=modal.getAttribute('aria-hidden');
    const current=()=>ticket===serviceAdminDialogRequest&&scope===operationalServiceScope()&&client===window.ElaraSupabase?.client&&route===window.location?.hash&&!view.hidden&&!modal.hidden&&modal.querySelector('form')===form;
    const release=()=>{
      form.removeAttribute('data-customer-flow');modal.removeAttribute('inert');
      if(aria===null)modal.removeAttribute('aria-hidden');else modal.setAttribute('aria-hidden',aria);
      if(current())form.querySelector('[data-create-customer]')?.focus?.({preventScroll:true});
      else if(modal.querySelector('form')===form){modal.hidden=true;++serviceAdminDialogRequest;}
    };
    form.setAttribute('data-customer-flow','');modal.setAttribute('inert','');modal.setAttribute('aria-hidden','true');
    try{
      const opened=await window.ElaraCatalogAdmin.openCustomerCreate({returnTo:{viewId:view.id,isCurrent:current,onClose:release,onCreated:async row=>{
        if(!current())throw Error('Contexto invalidado.');
        const op=window.ElaraOperationalData,customers=op.getCollection('customers').filter(r=>op.isOperationalRecord(r)&&['new','active'].includes(r.status));
        const customer=customers.find(r=>r.id===row.customer_id);if(!customer)throw Error('El cliente confirmado no está disponible para este servicio.');
        context.customers=customers;
        const select=field('customerId');select.replaceChildren();
        for(const r of customers){const option=document.createElement('option');option.value=r.id;option.textContent=op.customerName(r);select.append(option);}
        select.value=customer.id;
        const selected=form.querySelector('[data-create-customer-selected]');selected.textContent=op.customerName(customer);selected.hidden=false;
        form.querySelector('[data-create-customer-search]').value='';form.querySelector('[data-create-customer-results]').hidden=true;
        const submit=form.querySelector('[type="submit"]');if(submit.dataset.keepDisabled!=='true')submit.disabled=false;
        status.textContent='Cliente confirmado y seleccionado.';summary();
      }}});
      if(!opened){release();if(current())status.textContent='No se pudo abrir el alta. Revisa si hay otra operación pendiente.';}
    }catch(error){release();if(current())status.textContent=error.message;}
  };
  const summary = () => {
    const labels = [['serviceType','Tipo de servicio'],['schedule','Fecha y hora (Europe/Madrid)'],['customerId','Cliente'],['originAddress','Origen'],['destinationAddress','Destino'],['passenger','Persona que viaja'],['phone','Teléfono'],['driverId','Conductor inicial'],['vehicleId','Veh\u00edculo inicial'],['agreedTotal','Precio acordado (IVA incluido)'],['notes','Observaciones']];
    form.querySelector('[data-create-summary]').innerHTML = labels.map(([name,label]) => {
      const el = field(name), value = el.tagName === 'SELECT' ? el.querySelector('option:checked')?.textContent || el.value : el.value;
      const alias=name==='originAddress'?field('origin').value:name==='destinationAddress'?field('destination').value:'';
      const display=alias&&alias.trim().toLocaleLowerCase()!==value.trim().toLocaleLowerCase()?alias+' · '+value:value;
      return `<div class="modal__field"><dt class="modal__field-label">${label}</dt><dd class="modal__field-value">${serviceAdminEscape(name === 'schedule' ? serviceAdminSummarySchedule(value) : display || 'Sin indicar')}</dd></div>`;
    }).join('') + '<div class="modal__field"><dt class="modal__field-label">Paradas intermedias</dt><dd class="modal__field-value"><ol>'+[...form.querySelectorAll('[data-create-stop]')].map(row=>{
      const address=row.querySelector('[data-stop-address]').value,label=row.querySelector('[data-stop-label]').value;
      return '<li>'+serviceAdminEscape(label&&label.trim().toLocaleLowerCase()!==address.trim().toLocaleLowerCase()?label+' · '+address:address||'Dirección pendiente')+'</li>';
    }).join('')+'</ol></dd></div><div class="modal__field"><dt class="modal__field-label">Asignación inicial</dt><dd class="modal__field-value">'+(field('driverId').value?'Pendiente de aceptación':'Por asignar')+'</dd></div><div class="modal__field"><dt class="modal__field-label">Precio definitivo y cobro</dt><dd class="modal__field-value">Se gestionan después de crear</dd></div>';
  };
  const show = number => {
    form.querySelectorAll('[data-create-step]').forEach(step => {
      const active = Number(step.dataset.createStep) === number;
      step.classList.toggle('wizard-step--active',active);
      step.classList.toggle('wizard-step--pending',!active);
      step.querySelector('.wizard-step__body').hidden = !active;
      step.querySelector('[data-create-toggle]').setAttribute('aria-expanded',String(active));
    });
    summary();
  };
  form.onclick = event => {
    if(event.target.closest('[data-create-customer]')){void createCustomer();return;}
    if(form.hasAttribute('data-customer-flow'))return;
    const add=event.target.closest('[data-create-add-stop]'),remove=event.target.closest('[data-create-remove-stop]');
    if((add||remove)&&!serviceAdminSubmitting&&!serviceAdminBusy){
      const list=form.querySelector('[data-create-stops]');
      if(remove)remove.closest('[data-create-stop]').remove();
      else if(list.children.length<20){const row=document.createElement('div');row.className='new-service-stop-item';row.dataset.createStop='';row.innerHTML='<div class="field"><label>Dirección completa de la parada<input type="text" data-stop-address required maxlength="2000"></label><label>Nombre del lugar (opcional)<input type="text" data-stop-label maxlength="3000"></label></div><button type="button" class="button button--compact button--muted" data-create-remove-stop>Eliminar parada</button>';list.append(row);row.querySelector('input').focus();}
      form.querySelector('[data-create-add-stop]').disabled=list.children.length>=20;
      summary();return;
    }
    const button = event.target.closest('[data-create-toggle]');
    if (!button || serviceAdminSubmitting || serviceAdminBusy) return;
    const target = Number(button.dataset.createToggle);
    for (const step of form.querySelectorAll('[data-create-step]')) {
      if (Number(step.dataset.createStep) >= target) break;
      const invalid = [...step.querySelectorAll('input,select,textarea')].find(el => !el.disabled && !el.checkValidity());
      if (invalid) { show(Number(step.dataset.createStep)); invalid.reportValidity(); return; }
    }
    show(target);
  };
  // Reveal invalid controls before the browser attempts to focus a collapsed step.
  form.addEventListener('invalid', event => {
    const step = event.target.closest('[data-create-step]');
    if (step) show(Number(step.dataset.createStep));
  }, true);
  form.oninput = event => {
    summary();
    if (!event.target.matches('[data-create-customer-search]')) return;
    const query = event.target.value.trim().toLocaleLowerCase();
    const results = form.querySelector('[data-create-customer-results]');
    results.hidden = !query;
    results.replaceChildren();
    if (!query) return;
    for (const customer of context.customers.filter(row => window.ElaraOperationalData.customerName(row).toLocaleLowerCase().includes(query))) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'button button--compact button--muted';
      button.textContent = window.ElaraOperationalData.customerName(customer);
      button.onclick = () => {
        field('customerId').value = customer.id;
        const selected = form.querySelector('[data-create-customer-selected]');
        selected.textContent = button.textContent; selected.hidden = false; results.hidden = true;
      };
      results.append(button);
    }
    if (!results.children.length) results.textContent = 'No hay clientes autorizados coincidentes.';
  };
  form.onkeydown = event => { if (event.key === 'Escape' && !serviceAdminSubmitting && !serviceAdminBusy) { ++serviceAdminDialogRequest; modal.hidden = true; } };
  show(1);
}


// 0103 extends the existing administrative modal; data and totals come from its RPC.
function serviceAdminConditionFields(context) {
  const esc=serviceAdminEscape,c=context.editConditions,p=serviceAdminMadridParts(context.service.scheduled_start_at);
  const location=(kind,name,label)=>{const row=c.route.find(r=>r.location_type===kind);return '<label class="field"><span>'+label+'</span><input name="'+name+'" value="'+esc(row?.address||row?.label||'')+'" maxlength="2000" required></label>';};
  return '<section class="service-assignment__section"><h3 class="modal__section-title">'+esc(context.service.human_code||'Servicio')+' · Programación y trayecto</h3><div class="modal__grid">'+
    '<label class="field"><span>Fecha · Europe/Madrid</span><input name="serviceDate" value="'+p.day+'/'+p.month+'/'+p.year+'" placeholder="DD/MM/AAAA" pattern="[0-9]{2}/[0-9]{2}/[0-9]{4}" maxlength="10" required></label>'+
    '<label class="field"><span>Hora · Europe/Madrid</span><input name="serviceTime" value="'+p.hour+':'+p.minute+'" placeholder="HH:mm" pattern="(?:[01][0-9]|2[0-3]):[0-5][0-9]" maxlength="5" required></label></div>'+
    location('origin','originAddress','Dirección de origen')+'<div data-edit-stops class="service-condition-stops"></div><button type="button" class="button button--secondary" data-edit-add-stop>Añadir parada</button>'+
    location('destination','destinationAddress','Dirección de destino')+'</section><section class="service-assignment__section"><h3 class="modal__section-title">Precio previsto y notas</h3>'+
    '<label class="field"><span>Precio previsto (€), IVA incluido</span><input name="agreedTotal" inputmode="decimal" value="'+esc(c.agreed_total??'')+'" maxlength="15" placeholder="Sin precio previsto"></label>'+
    '<label class="field"><span>Notas del servicio</span><textarea name="notes" rows="2">'+esc(context.service.notes||'')+'</textarea></label>'+
    '<label class="field"><span>Notas internas</span><textarea name="internalNotes" rows="2">'+esc(context.service.internal_notes||'')+'</textarea></label>'+
    '<label class="field"><span>Motivo de modificación</span><textarea name="reason" rows="2" maxlength="2000"></textarea></label>'+
    '<p class="modal__hint">Los cambios operativos o de precio con conductor asignado requieren motivo (10 caracteres) y una nueva aceptación. Las notas internas no renuevan la asignación.</p></section>';
}
function serviceAdminBindEditItinerary(form,conditions) {
  const list=form.querySelector('[data-edit-stops]'),add=form.querySelector('[data-edit-add-stop]');
  if(!list||!add||!conditions)return;
  const renderRow=row=>{const node=document.createElement('div');node.className='service-condition-stop';node.dataset.editStop='';node.dataset.locationId=row.id||'';
    node.innerHTML='<label class="field"><span>Parada intermedia</span><input maxlength="2000" required value="'+serviceAdminEscape(row.address||row.label||'')+'"></label><button type="button" class="button button--muted" aria-label="Eliminar parada">Eliminar</button>';
    node.querySelector('button').onclick=()=>{node.remove();add.disabled=list.children.length>=20;add.focus();};list.append(node);add.disabled=list.children.length>=20;return node;};
  for(const row of conditions.route.filter(r=>r.location_type==='stop'))renderRow(row);
  add.onclick=()=>{if(list.children.length<20)renderRow({}).querySelector('input').focus();};
}

function serviceAdminFields(action, context) {
  const op = window.ElaraOperationalData, esc = serviceAdminEscape;
  const input = (name, label, type = 'text', value = '', required = false, disabled = false) =>
    `<label class="form-field">${label}<input name="${name}" type="${type}" value="${esc(value)}" ${type === 'datetime-local' ? `step="${action === 'create' ? '60' : '0.001'}"` : ''} ${required ? 'required' : ''} ${disabled ? 'disabled' : ''}></label>`;
  const area = (name, label, value = '') => `<label class="form-field">${label}<textarea name="${name}">${esc(value)}</textarea></label>`;
  const select = (name, label, options) => `<label class="form-field">${label}<select name="${name}" required><option value="">Selecciona…</option>${options.map(([value,text]) => `<option value="${esc(value)}">${esc(text)}</option>`).join('')}</select></label>`;
  if (action === 'create') return serviceAdminCreateWizard(select('customerId','Cliente operativo',context.customers.map(r => [r.id,op.customerName(r)])),
    select('serviceType','Tipo',[['transfer','Punto a punto'],['airport','Aeropuerto'],['full_day','Full Day'],['pets','Mascotas'],['long_distance','Larga distancia']]) +
    input('schedule','Fecha y hora (zona horaria de este navegador)','datetime-local','',true) +
    input('originAddress','Dirección completa de origen','text','',true) + input('origin','Nombre del origen (opcional)') +
    '<div class="field field--wide"><div class="new-service-stops-list" data-create-stops aria-live="polite"></div><button type="button" class="button button--compact button--muted" data-create-add-stop>Añadir parada</button></div>' +
    input('destinationAddress','Dirección completa de destino','text','',true) + input('destination','Nombre del destino (opcional)') +
    area('notes','Observaciones del trayecto'),
    input('passenger','Nombre de pasajero') + input('phone','Teléfono de pasajero','tel'));
  if (action === 'update' && context.editConditions) return serviceAdminConditionFields(context);
  if (action === 'update') {
    const locked = !context.editVersion && context.service.operational_status === 'confirmed' && context.assignments.some(r => r.assignment_status === 'accepted' && !r.ended_at);
    const p=serviceAdminMadridParts(context.service.scheduled_start_at);
    const field=(name,label,type,value,disabled=false)=>`<label class="field"><span>${label}</span><input name="${name}" type="text" inputmode="text" autocomplete="off" value="${esc(value)}" ${disabled?'disabled':'required'} placeholder="${type==='time'?'HH:mm':'DD/MM/AAAA'}" pattern="${type==='time'?'(?:[01][0-9]|2[0-3]):[0-5][0-9]':'[0-9]{2}/[0-9]{2}/[0-9]{4}'}" maxlength="${type==='time'?5:10}"></label>`;
    return `<section class="service-assignment__section"><h3 class="modal__section-title">${esc(context.service.human_code||'Servicio')} · Programación</h3><p class="modal__hint">Europe/Madrid. Fecha DD/MM/AAAA y hora de 24 horas. No se modifican precios ni cobros.</p><div class="modal__grid">`+
      field('serviceDate','Fecha del servicio','date',`${p.day}/${p.month}/${p.year}`,locked)+
      field('serviceTime','Hora del servicio','time',`${p.hour}:${p.minute}`,locked)+'</div>'+
      (locked ? '<p role="note">La asignación aceptada impide reprogramar mediante el contrato actual. Las notas no renuevan la aceptación. No uses las notas para cambiar las condiciones del servicio.</p>' : '<p class="modal__hint">La fecha se valida de nuevo en el servidor antes de guardar.</p>')+
      (context.editVersion?'<p class="modal__hint">Cambiar fecha, hora o notas del servicio renueva la asignación y requiere que el conductor vuelva a aceptar. Las notas internas no renuevan la asignación.</p><label class="field"><span>Motivo del cambio relevante (obligatorio con asignación)</span><textarea name="reason" rows="2" minlength="10"></textarea></label>':'')+
      '</section><section class="service-assignment__section"><h3 class="modal__section-title">Notas</h3>'+
      `<label class="field"><span>Notas del servicio</span><textarea name="notes" rows="3">${esc(context.service.notes)}</textarea></label>`+
      `<label class="field"><span>Notas internas</span><textarea name="internalNotes" rows="3">${esc(context.service.internal_notes)}</textarea></label>`+
      '</section><p class="modal__hint">Cliente, pasajero, tipo, itinerario y precio previsto requieren un procedimiento específico; el contrato actual no permite editarlos.</p>';
  }
  if (action === 'cancel') return select('reasonCode','Motivo',SERVICE_CANCELLATION_REASONS.map(r => [r.code,r.label])) + area('reason','Detalles de la cancelación');
  if(action==='unassign')return '<section class="service-assignment__section"><h3 class="modal__section-title">Retirar asignación actual</h3><p>'+esc(context.service.human_code)+'</p><p>'+
    (context.currentAssignmentStatus==='accepted'?'El conductor ya ha aceptado. Se retirará su asignación y dejará de ver el servicio como activo.':'El servicio dejará de estar asignado al conductor actual.')+
    '</p><p>El historial, itinerario y precio previsto se conservan.</p><label class="field"><span>Motivo de desasignación</span><textarea name="reason" required rows="3"></textarea></label><label class="service-assignment-priority"><input type="checkbox" name="confirmRemoval" required><span>Confirmo que deseo retirar esta asignación.</span></label></section>';
  const drivers = context.drivers.filter(d => context.links.some(l => l.driver_id === d.id && context.vehicles.some(v => v.id === l.vehicle_id)));
  if (['assign','reassign'].includes(action)) {
    const service = context.service;
    return `<section class="service-assignment__section" aria-labelledby="service-assignment-service-title">
      <h3 class="modal__section-title" id="service-assignment-service-title">Servicio seleccionado</h3>
      <dl class="modal__grid service-summary__list">
        <div class="modal__field"><dt class="modal__field-label">Servicio</dt><dd class="modal__field-value">${esc(service.human_code)}</dd></div>
        <div class="modal__field"><dt class="modal__field-label">Fecha y hora</dt><dd class="modal__field-value">${esc(serviceAdminSummarySchedule(service.scheduled_start_at))}</dd></div>
        <div class="modal__field"><dt class="modal__field-label">Cliente</dt><dd class="modal__field-value">${esc(op.customerName(context.customers.find(row => row.id === service.customer_id) || {}))}</dd></div>
      </dl>
    </section><section class="service-assignment__section" aria-labelledby="service-assignment-selection-title">
      <h3 class="modal__section-title" id="service-assignment-selection-title">Conductor y vehículo</h3>
      <p class="modal__hint" id="service-assignment-options-hint">${drivers.length?'Selecciona un conductor autorizado y uno de sus vehículos con vínculo activo. La ocupación actual no reserva servicios futuros; se comprueba de nuevo al iniciar.':'No hay asociaciones válidas. Configura una asociación activa y autorizada en Conductores o Vehículos.'}</p>
      <div class="modal__grid">
        <label class="field"><span>Conductor operativo</span><select name="driverId" required aria-describedby="service-assignment-options-hint"><option value="">Selecciona…</option>${drivers.map(d => `<option value="${esc(d.id)}">${esc(op.personName(d.person_id))}</option>`).join('')}</select></label>
        <label class="field"><span>Vehículo con vínculo activo</span><select name="vehicleId" required aria-describedby="service-assignment-options-hint"><option value="">Selecciona…</option></select></label>
      </div>
    </section><section class="service-assignment-confirm" aria-labelledby="service-assignment-priority-title">
      <h3 class="modal__section-title" id="service-assignment-priority-title">Prioridad interna</h3>
      <label class="service-assignment-priority"><input type="checkbox" name="priorityException" aria-describedby="service-assignment-priority-hint"><span>Solicitar excepción de prioridad interna</span></label>
      <p class="modal__hint" id="service-assignment-priority-hint">Utiliza la excepción administrativa solo cuando corresponda. Si la solicitas, debes indicar el motivo; se mantienen las comprobaciones del servidor.</p>
      <label class="field"><span>${action==='reassign'?'Motivo de reasignación (obligatorio)':'Motivo obligatorio si se solicita excepción'}</span><textarea name="reason" rows="3" ${action==='reassign'?'required':''} aria-describedby="service-assignment-priority-hint"></textarea></label>
    </section>`;
  }
  return select('driverId','Conductor operativo',drivers.map(d => [d.id,op.personName(d.person_id)])) +
    select('vehicleId','Vehículo con vínculo activo',[]) +
    '<label><input type="checkbox" name="priorityException">Solicitar excepción de prioridad interna</label>' + area('reason',action === 'reassign' ? 'Motivo obligatorio de reasignación' : 'Motivo obligatorio si se solicita excepción');
}

// Presentation lifecycle only: the operational context, validation and RPC stay shared.
let serviceAdminAssignmentCleanup = null;
function serviceAdminBindAssignmentPresentation(modal) {
  const previousFocus = document.activeElement;
  const previousOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  const background = document.querySelector('.app-shell');
  const wasInert = background?.hasAttribute('inert');
  background?.setAttribute('inert','');
  let observer;
  const cleanup = () => {
    observer?.disconnect();
    modal.hidden = true;
    modal.querySelector('form')?.remove();
    modal.onkeydown = null;
    document.body.style.overflow = previousOverflow;
    if (!wasInert) background?.removeAttribute('inert');
    if (previousFocus?.isConnected && previousFocus.matches('button,input,select,textarea,a[href],[tabindex]') && !previousFocus.closest('[hidden]')) previousFocus.focus();
    else document.querySelector('#servicios [data-service-admin-action="assign"]')?.focus();
    if (serviceAdminAssignmentCleanup === cleanup) serviceAdminAssignmentCleanup = null;
  };
  modal.onkeydown = event => {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      if (!serviceAdminBusy && !serviceAdminSubmitting) { ++serviceAdminDialogRequest; modal.hidden = true; cleanup(); }
    } else if (event.key === 'Tab') {
      const controls = [...modal.querySelectorAll('button,input,select,textarea,[tabindex="0"]')].filter(el => !el.disabled && !el.closest('[hidden]'));
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  };
  if (window.MutationObserver) {
    observer = new window.MutationObserver(() => { if (modal.hidden) cleanup(); });
    observer.observe(modal,{attributes:true,attributeFilter:['hidden']});
  }
  serviceAdminAssignmentCleanup = cleanup;
}

async function serviceAdminOpen(action, serviceId = '') {
  if(action==='resolve-overdue')return serviceAdminOpenOverdueResolution(serviceId);
  if (serviceAdminBusy || serviceAdminSubmitting) return;
  if(document.querySelector('#service-admin-form[data-customer-flow]'))return;
  const ticket = ++serviceAdminDialogRequest;
  const scope=operationalServiceScope(),client=window.ElaraSupabase?.client,route=window.location?.hash;
  const modal = document.getElementById(action === 'create' ? 'new-service-modal' : 'service-assignment-modal');
  const titleId = action === 'create' ? 'new-service-modal-title' : 'service-assignment-title';
  const titles = {create:'Nuevo servicio',update:'Editar servicio',assign:'Asignar servicio',reassign:'Reasignar servicio',unassign:'Desasignar conductor',cancel:'Confirmar cancelación'};
  if (!modal || !titles[action]) return;
  serviceAdminAssignmentCleanup?.();
  modal.toggleAttribute('data-assignment-presentation',['assign','reassign','unassign','update'].includes(action));
  modal.hidden = false;
  modal.innerHTML = `<section class="modal${action === 'create' ? ' modal--wizard' : ['assign','reassign','unassign'].includes(action) ? ' modal--summary' : ''}"><header class="modal__header"><div>${action === 'create' ? '<p class="panel__eyebrow">Módulo Servicios</p>' : ''}<h2 id="${titleId}">${titles[action]}</h2>${action === 'create' ? '<p>Registra una reserva de transporte de forma guiada y sin saturar la pantalla.</p>' : action === 'assign' ? '<p>Selecciona el conductor y el vehículo para este servicio.</p>' : ''}</div><button class="button button--compact button--muted" type="button" data-service-admin-close>Cerrar</button></header><div class="modal__body" role="status">Cargando opciones operativas…</div></section>`;
  if (['assign','reassign','unassign','update'].includes(action)) { serviceAdminBindAssignmentPresentation(modal); modal.querySelector('[data-service-admin-close]').focus(); }
  modal.onclick = event => {
    if ((event.target.closest('[data-service-admin-close]') || (action === 'create' && event.target === modal)) && !serviceAdminBusy && !serviceAdminSubmitting) { ++serviceAdminDialogRequest; modal.hidden = true; serviceAdminAssignmentCleanup?.(); }
  };
  try {
    const context = await serviceAdminContext(action,serviceId);
    if(['update','assign','reassign','unassign'].includes(action)){
      const {data,error}=await window.ElaraSupabase.client.rpc(action==='update'?'get_scheduled_service_edit_context':'get_service_edit_context',{p_service_id:serviceId});
      if(error||!data?.version)throw Error('No se pudo consultar la versión vigente del servicio. No se guardarán cambios.');
      if(action==='update'){if(data.contract!=='0103'||!Array.isArray(data.conditions?.route))throw Error('Contrato de edición no disponible.');context.editConditions=data.conditions;}
      context.editVersion=data.version;context.currentAssignmentId=data.assignment_id;context.currentAssignmentStatus=data.assignment_status;
      // The form must show the exact snapshot protected by its version.
      context.service={...context.service,scheduled_start_at:data.scheduled_start_at,notes:data.notes,internal_notes:data.internal_notes};
    }
    if(['assign','reassign'].includes(action)){
      const {data,error}=await client.rpc('get_service_assignment_options',{p_service_id:serviceId});
      if(error||!Array.isArray(data))throw Error('No se pudieron consultar los vehículos autorizados. Vuelve a abrir el formulario.');
      context.links=context.links.filter(l=>data.some(o=>o.driver_id===l.driver_id&&o.vehicle_id===l.vehicle_id));
    }
    if(['assign','reassign'].includes(action))context.vehicleOccupancies=await window.ElaraOperationalData.vehicleOccupancy(context.vehicles.map(v=>v.id));
    if (ticket !== serviceAdminDialogRequest || modal.hidden) return;
    if(scope!==operationalServiceScope()||client!==window.ElaraSupabase?.client||route!==window.location?.hash){modal.hidden=true;serviceAdminAssignmentCleanup?.();return;}
    const body = modal.querySelector('.modal__body');
    body.removeAttribute('role');
    body.innerHTML = `<form id="service-admin-form"${['assign','reassign','unassign'].includes(action) ? ' class="service-assignment"' : ''}>${serviceAdminFields(action,context)}${['create','assign','reassign','unassign'].includes(action) ? '' : '<p>Solo se guardan los campos de este formulario. Cobros y finalizaci\u00f3n administrativa deshabilitados.</p>'}<p data-service-admin-result role="status" aria-live="polite"></p>${action === 'create' ? '' : ['assign','reassign','unassign'].includes(action) ? `<div class="modal__actions"><button type="button" class="button button--muted" data-service-admin-close>Cancelar</button><button class="button button--primary" type="submit">${action==='assign'?'Confirmar asignación':action==='reassign'?'Confirmar reasignación':'Confirmar desasignación'}</button></div>` : `<div class="modal__actions"><button class="button button--primary" type="submit">${titles[action]}</button><button type="button" data-service-admin-close>Volver sin guardar</button></div>`}</form>`;
    const form = body.querySelector('form');
    form.dataset.authScope=scope;
    if(action==='update') {
      form.classList.add('service-assignment');
      form.dataset.editVersion=context.editVersion;
      form._conditionSnapshot=context.editConditions;
      serviceAdminBindEditItinerary(form,context.editConditions);
      form.dataset.requestKey=serviceAdminRequestKey();
      const buttons=form.querySelector('.modal__actions');
      buttons.innerHTML='<button type="button" class="button button--muted" data-service-admin-close>Cancelar</button><button type="submit" class="button button--primary">Guardar cambios</button>';
    }
    if(['assign','reassign','unassign'].includes(action)){form.dataset.editVersion=context.editVersion;form.dataset.requestKey=serviceAdminRequestKey();}
    if(action==='create')form.dataset.requestKey=serviceAdminRequestKey();
    form.onsubmit = event => { event.preventDefault(); void serviceAdminSubmit(form,action,serviceId,modal); };
    if (action === 'create') serviceAdminBindCreateWizard(form,context);
    if(action==='create'){
      const selector=form.querySelector('[name="driverId"]');selector.disabled=true;
      try{const response=await client.rpc('get_initial_service_assignment_options_v2',{p_driver_type:null});
        if(ticket!==serviceAdminDialogRequest||modal.hidden||scope!==operationalServiceScope()||client!==window.ElaraSupabase?.client||route!==window.location?.hash){if(ticket===serviceAdminDialogRequest){modal.hidden=true;serviceAdminAssignmentCleanup?.();}return;}
        if(response.error||!Array.isArray(response.data))throw Error('Options unavailable');
        if(response.data.some(o=>!['internal_driver','external_collaborator'].includes(o.driver_type)))throw Error('Invalid options contract');
        context.links=response.data;selector.disabled=false;
      }catch{context.links=[];context.initialOptionsError=true;form.querySelector('#service-assignment-options-hint, #service-create-assignment-options-hint').textContent='No se pudieron consultar conductores habilitados. Puedes crear sin asignar.';}
      if(ticket!==serviceAdminDialogRequest||modal.hidden||scope!==operationalServiceScope()||client!==window.ElaraSupabase?.client||route!==window.location?.hash){if(ticket===serviceAdminDialogRequest){modal.hidden=true;serviceAdminAssignmentCleanup?.();}return;}
      const selection=serviceAdminBindAssignmentSelection(form,context,{initial:true,current:()=>ticket===serviceAdminDialogRequest&&!modal.hidden&&route===window.location?.hash,onChange:()=>form.oninput({target:selector})});
      const chips=[...form.querySelectorAll('[data-initial-driver-type]')];
      const renderType=()=>{
        if(ticket!==serviceAdminDialogRequest||modal.hidden||scope!==operationalServiceScope()||client!==window.ElaraSupabase?.client||route!==window.location?.hash){if(ticket===serviceAdminDialogRequest){modal.hidden=true;serviceAdminAssignmentCleanup?.();}return;}
        const type=chips.find(c=>c.checked)?.value||'internal_driver';
        const eligible=context.drivers.filter(d=>context.links.some(l=>l.driver_id===d.id&&l.driver_type===type));
        selector.innerHTML='<option value="">Sin asignar — asignar más tarde</option>'+eligible.map(d=>{
          const option=context.links.find(l=>l.driver_id===d.id&&l.driver_type===type);
          const availability=option.availability_preference==='available'?'Disponible':option.availability_preference==='unavailable'?'No disponible':'Sin preferencia';
          return '<option value="'+serviceAdminEscape(d.id)+'">'+serviceAdminEscape(window.ElaraOperationalData.personName(d.person_id))+' · '+availability+'</option>';
        }).join('');
        selector.value='';selection.change();
        if(!context.initialOptionsError&&!eligible.length)form.querySelector('#service-create-assignment-options-hint').textContent='No hay '+(type==='internal_driver'?'Choferes':'Colaboradores')+' habilitados con vehículo válido. Puedes crear sin asignar.';
      };
      for(const chip of chips)chip.onchange=()=>{if(chip.checked)renderType();};
      renderType();
      if(context.initialOptionsError)form.querySelector('#service-create-assignment-options-hint').textContent='No se pudieron consultar conductores habilitados. Puedes crear sin asignar.';

      const recover=document.createElement('button');recover.type='button';recover.className='button button--secondary';recover.dataset.createRecover='';recover.textContent='Comprobar creaci\u00f3n anterior';recover.hidden=!serviceAdminCreationJournal(scope);form.append(recover);
      if(!recover.hidden){form.querySelector('[type=submit]').dataset.keepDisabled='true';form.querySelector('[type=submit]').disabled=true;form.querySelector('[data-service-admin-result]').textContent='Hay una creaci\u00f3n pendiente de confirmar. Comprueba su resultado antes de crear otra.';}
      recover.onclick=()=>{void serviceAdminSubmit(form,'create','',modal,true);};
    }

    if (action === 'create' && !context.customers.length) {
      form.querySelector('[type="submit"]').disabled = true;
      form.querySelector('[data-service-admin-result]').textContent = 'No hay clientes operativos activos. Puedes crear uno desde el Paso 2.';
    }
    if(['assign','reassign'].includes(action)){
      const warning=document.createElement('div');warning.dataset.assignmentWarning='';warning.className='service-assignment-warning';warning.setAttribute('role','status');warning.setAttribute('aria-live','polite');warning.hidden=true;form.querySelector('#service-assignment-options-hint, #service-create-assignment-options-hint').after(warning);
      serviceAdminBindAssignmentSelection(form,context,{serviceId,current:()=>ticket===serviceAdminDialogRequest&&!modal.hidden});
    }
    form.onsubmit = event => { event.preventDefault(); void serviceAdminSubmit(form,action,serviceId,modal); };
    form.querySelector('input,select,textarea')?.focus();
  } catch (error) {
    if(ticket===serviceAdminDialogRequest&&(scope!==operationalServiceScope()||client!==window.ElaraSupabase?.client)){modal.hidden=true;serviceAdminAssignmentCleanup?.();return;}
    if (ticket === serviceAdminDialogRequest) modal.querySelector('.modal__body').textContent = serviceAdminErrorMessage(error,{loading:true});
  }
}

function serviceAdminErrorMessage(error, {committed=false,loading=false}={}) {
  if(committed)return 'El cambio se ha guardado, pero no se ha podido actualizar la vista. Actualiza la lista para comprobarlo. No repitas el envío.';
  if(error?.remoteCommitted)return 'No se puede confirmar si el cambio se ha guardado. No vuelvas a enviarlo. Actualiza la lista y revisa el servicio antes de continuar.';
  if(loading)return 'No se pudo consultar la información actual del servicio. Vuelve a abrir el formulario.';
  const code=String(error?.code||''),message=String(error?.message||'');
  if(error?.operation==='create'&&code==='22023')return 'Revisa los datos del servicio, el importe y la selección de conductor y vehículo. No se ha creado el servicio.';
  if(code==='23514') {
    if(/Eligible (?:internal driver|driver type) and vehicle/i.test(message))return 'El conductor o el veh\u00edculo ya no est\u00e1 habilitado. Actualiza la selecci\u00f3n. No se ha creado el servicio.';
    if(/accepted assignment before confirmation/i.test(message))return 'No se ha podido guardar el cambio porque el estado de la asignación necesita actualizarse. No se han aplicado modificaciones.';
    if(/cannot be edited|cannot be rescheduled|does not allow/i.test(message))return 'El estado actual del servicio no permite este cambio. No se han aplicado modificaciones. Actualiza la lista y revisa el servicio.';
    return 'No se ha podido guardar el cambio porque no se cumplen las condiciones operativas del servicio o de su asignación. No se han aplicado modificaciones.';
  }
  if(code==='40001'||code==='40P01')return 'Los datos del servicio han cambiado o hay otra operación en curso. No se han aplicado modificaciones. Actualiza y revisa las condiciones antes de guardar.';
  if(code==='22023')return 'Revisa la fecha, la hora y el motivo del cambio. Los cambios relevantes con conductor asignado requieren un motivo de al menos diez caracteres. No se han aplicado modificaciones.';
  if(code==='42501'||code==='28000')return 'Tu sesión o tus permisos no permiten realizar este cambio. No se han aplicado modificaciones. Vuelve a entrar y comprueba tu contexto de trabajo.';
  if(code==='23503')return 'El servicio o alguno de sus datos relacionados ya no está disponible. No se han aplicado modificaciones. Actualiza la lista.';
  if(code==='23505')return 'La solicitud entra en conflicto con una operación anterior. No se han aplicado modificaciones. Actualiza y vuelve a abrir el formulario.';
  if(code)return 'No se ha podido completar la operación. Actualiza la lista y revisa el servicio antes de continuar.';
  return message||'No se ha podido completar la operación. Actualiza la lista y revisa el servicio.';
}

async function serviceAdminSubmit(form, action, serviceId, modal, recovering=false) {
  if(form.dataset.authScope&&form.dataset.authScope!==operationalServiceScope()){modal.hidden=true;serviceAdminAssignmentCleanup?.();return;}
  if (serviceAdminBusy || serviceAdminSubmitting || (!recovering&&form.querySelector('[type="submit"]')?.dataset.keepDisabled==='true') || form.hasAttribute('data-customer-flow') || (!recovering&&!form.reportValidity())) return;
  serviceAdminSubmitting = true;
  const values = Object.fromEntries(new FormData(form));
  if(['update','assign','reassign','unassign'].includes(action)){values.editVersion=form.dataset.editVersion;values.requestKey=form.dataset.requestKey;}
  if(action==='update'&&form._conditionSnapshot){
    values.conditionEdit=true;
    const point=(row,input)=>{const address=input.trim();return {id:row.id,label:address===row.address?row.label:address,address};};
    const route=form._conditionSnapshot.route;
    values.origin=point(route.find(r=>r.location_type==='origin'),values.originAddress);
    values.destination=point(route.find(r=>r.location_type==='destination'),values.destinationAddress);
    values.stops=[...form.querySelectorAll('[data-edit-stop]')].map(row=>{const old=route.find(r=>r.id===row.dataset.locationId)||{id:null,label:'',address:''};return point(old,row.querySelector('input').value);});
  }
  if(action==='create'){values.initialAssignment=true;values.requestKey=form.dataset.requestKey;values.stops=[...form.querySelectorAll('[data-create-stop]')].map(row=>({address:row.querySelector('[data-stop-address]').value,label:row.querySelector('[data-stop-label]').value}));}
  values.priorityException = form.elements.priorityException?.checked === true;
  const result = form.querySelector('[data-service-admin-result]');
  const controls = [...modal.querySelectorAll('input,select,textarea,button')].map(el => [el,el.disabled]);
  controls.forEach(([el]) => { el.disabled = true; });
  form.setAttribute('aria-busy','true');
  result.textContent = action==='reassign'?'Guardando reasignación…':action==='unassign'?'Retirando asignación…':'Guardando…';
  let committed = false;
  try {
    const pending=action==='create'&&recovering?serviceAdminCreationJournal(operationalServiceScope()):null;
    const written = pending ? await serviceAdminRecoverCreation(pending,form) : await serviceAdminExecute(action,values,serviceId);
    committed = true;
    result.textContent = 'Cambios guardados. Actualizando la vista…';
    // Fresh sources, never optimistic array changes. The next dashboard navigation reloads too.
    const op = window.ElaraOperationalData;
    await op.loadIdentity();
    await Promise.all([op.readAll('v_admin_service_overview','service_id'),
      op.related('service_assignments','service_id',written.serviceId),
      op.related('service_status_history','service_id',written.serviceId)]);
    if (!op.getCollection('services').some(r => r.id === written.serviceId)) throw new Error('El servicio confirmado no está disponible en la colección operativa.');
    if (!document.getElementById('servicios')?.hidden && !await showOperationalServices()) throw new Error('No se pudo actualizar el listado remoto.');
    modal.hidden = true;
    window.dispatchEvent(new window.CustomEvent('elara:service-admin-confirmed'));
    window.ElaraNotifications?.showToast(action==='create'?(written.assignmentStatus==='pending_acceptance'?'Servicio creado. Pendiente de aceptaci\u00f3n.':'Servicio creado. Por asignar.'):action==='reassign'?'Reasignación guardada.':action==='unassign'?'Asignación retirada.':'Cambios guardados.', 'success');
  } catch (error) {
    const uncertain = committed || error.remoteCommitted;
    result.textContent = serviceAdminErrorMessage(error,{committed});
    if (uncertain) {form.querySelector('[type="submit"]').dataset.keepDisabled = 'true';const recover=form.querySelector('[data-create-recover]');if(recover){recover.hidden=false;recover.disabled=false;}}
  } finally {
    serviceAdminSubmitting = false;
    form.removeAttribute('aria-busy');
    controls.forEach(([el,wasDisabled]) => { el.disabled = wasDisabled || el.dataset.keepDisabled === 'true'; });
  }
}

window.ElaraServiceAdmin = Object.freeze({buildArgs:serviceAdminArgs, execute:serviceAdminExecute,
  actions:serviceAdminActions, fields:serviceAdminFields, needsResolution:serviceNeedsAdministrativeResolution,open:(action,id)=>serviceAdminOpen(action,id)});

// Derived notice only. Backend rechecks state, time, identity and economics under locks.
function serviceNeedsAdministrativeResolution(row,now=Date.now()) {
  if(row?.start_window)return row.start_window.requires_resolution===true;
  const at=Date.parse(row?.scheduled_start_at);
  return ['pending','confirmed'].includes(row?.operational_status)&&Number.isFinite(at)&&at<Number(now)&&!row.started_at&&!row.resolution_id;
}
function serviceOverdueResolutionFields(c) {
  const esc=serviceAdminEscape,p=serviceAdminMadridParts(c.service.scheduled_start_at),day=`${p.year}-${p.month}-${p.day}`;
  const field=(name,label,type,value='',extra='')=>`<label class="modal__field">${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
  const precision=(name,label)=>`<label class="modal__field">${label}<select name="${name}" required><option value="">Confirmar precisión</option><option value="real">Confirmada</option><option value="estimated">Estimada</option></select></label>`;
  return `<div class="service-resolution-summary"><strong>${esc(c.service.human_code)}</strong><span>${esc(c.customer?.name||'Cliente no disponible')}</span><span>${esc(c.driver?.name||'Sin conductor acreditado')} · ${esc(c.vehicle?.plate||'Sin vehículo')}</span><span>Programación original: ${esc(serviceAdminSummarySchedule(c.service.scheduled_start_at))}</span><ol>${c.route.map(x=>`<li>${esc(x.address||x.label)}</li>`).join('')}</ol><span>Precio previsto: ${esc(c.planned_total??'No registrado')} € · IVA incluido</span></div>
  ${c.blocker?`<p role="alert">${esc(c.blocker)}</p>`:''}
  <label class="modal__field">Resolución<select name="outcome"><option value="performed" ${c.capabilities.performed?'':'disabled'}>Se realizó</option><option value="not_performed" ${c.capabilities.performed?'':'selected'}>No se realizó</option></select></label>
  ${c.execution_blocker?`<p>${esc(c.execution_blocker)}</p>`:''}
  <div data-resolution-performance class="service-resolution-grid">
  ${field('serviceDate','Fecha de prestación (Europe/Madrid)','date',day,'required')}
  ${field('startTime','Hora de inicio','time',`${p.hour}:${p.minute}`,'required')}${precision('startPrecision','Precisión del inicio')}
  ${field('finishDate','Fecha de finalización','date',day,'required')}${field('finishTime','Hora de finalización','time','','required')}${precision('finishPrecision','Precisión del fin')}
  ${field('stopCount','Paradas intermedias realizadas','number',c.route.filter(x=>x.location_type==='stop').length,'required min="0" max="100" step="1"')}
  ${field('total','Precio definitivo · IVA incluido (€)','number',c.planned_total??'','required min="0" step="0.01"')}
  ${window.ElaraCustomerCredit.fields(c.customer_credit)}
  <label class="modal__field"><input type="checkbox" name="differentPayment">Pago diferente</label>
  ${field('received','Efectivo ya recibido (€)','number','','required min="0" step="0.01"')}
  <div data-resolution-credit aria-live="polite"></div>
  <label class="modal__field">Custodio real del efectivo<select name="custody"><option value="">Selecciona únicamente si hubo efectivo</option>${c.custodians.map(x=>`<option value="${esc(x.account_id)}">${esc(x.name)}</option>`).join('')}</select></label>
  <label class="modal__field">Justificación de horarios estimados<textarea name="estimateReason" maxlength="2000"></textarea></label>
  <label class="modal__field"><input type="checkbox" name="ordinary" required>Confirmo transporte ordinario sin anticipos previos.</label></div>
  <label class="modal__field" data-resolution-not-performed hidden>Estado final<select name="finalState"><option value="not_performed">No realizado</option><option value="no_show">No presentado</option><option value="cancelled">Cancelado</option></select></label>
  <label class="modal__field">Justificación de regularización<textarea name="reason" minlength="10" maxlength="2000" required></textarea></label>
  <label class="modal__field"><input name="confirmed" type="checkbox" required>Confirmo los hechos, horarios, importes y custodia declarados. La programación original se conserva.</label>
  <p data-resolution-result role="status" aria-live="polite"></p><div class="modal__actions"><button type="button" class="button button--muted" data-service-admin-close>Cancelar</button><button type="submit" class="button button--primary" ${c.capabilities.not_performed?'':'disabled'}>Confirmar resolución</button></div>`;
}
function serviceOverdueResolutionPayload(form) {
  const f=new FormData(form),reason=String(f.get('reason')||'').trim();
  if(reason.length<10||!f.get('confirmed'))throw Error('Confirma los hechos e introduce un motivo de al menos 10 caracteres.');
  if(f.get('outcome')!=='performed')return {outcome:f.get('finalState'),reason,confirmed:true};
  const received=String(f.get('received')||''),total=String(f.get('total')||''),custody=f.get('custody')||null;
  if(!/^\d+(?:\.\d{1,2})?$/.test(total)||!/^\d+(?:\.\d{1,2})?$/.test(received))throw Error('Introduce importes en euros con un máximo de dos decimales.');
  if(Number(received)>Number(total)&&!f.get('differentPayment')||Number(received)>0&&!custody||Number(received)===0&&custody)throw Error('Revisa el importe cobrado y selecciona su custodio solo si existe efectivo.');
  const start=f.get('startPrecision'),finish=f.get('finishPrecision'),estimate=String(f.get('estimateReason')||'').trim(),stops=String(f.get('stopCount')||'');
  if(!['real','estimated'].includes(start)||!['real','estimated'].includes(finish)||!/^\d+$/.test(stops)||Number(stops)>100||!f.get('ordinary'))throw Error('Completa precisión, paradas y confirmación fiscal.');
  if([start,finish].includes('estimated')&&estimate.length<10)throw Error('Justifica los horarios estimados.');
  const started=serviceAdminMadridInstant(f.get('serviceDate'),f.get('startTime')),ended=serviceAdminMadridInstant(f.get('finishDate'),f.get('finishTime'));
  if(Date.parse(started)>Date.parse(ended)||Date.parse(ended)>Date.now())throw Error('El fin debe ser posterior al inicio y no puede estar en el futuro.');
  return {outcome:'performed',reason,service_date:f.get('serviceDate'),started_at:started,finished_at:ended,start_estimated:start==='estimated',finish_estimated:finish==='estimated',estimate_reason:estimate,stop_count:Number(stops),total,received,custody_account_id:custody,ordinary_no_advance:true,confirmed:true};
}
async function serviceAdminOpenOverdueResolution(id) {
  if(serviceAdminBusy||serviceAdminSubmitting||!['administrativo','superadmin'].includes(window.ElaraAuth?.getActiveContext?.()))return;
  const ticket=++serviceAdminDialogRequest,scope=operationalServiceScope(),client=window.ElaraSupabase?.client,route=window.location?.hash,modal=document.getElementById('service-assignment-modal');
  if(!modal||!client)return;
  const valid=()=>ticket===serviceAdminDialogRequest&&!modal.hidden&&scope===operationalServiceScope()&&client===window.ElaraSupabase?.client&&route===window.location?.hash;
  serviceAdminAssignmentCleanup?.();modal.removeAttribute('data-assignment-presentation');modal.hidden=false;
  modal.innerHTML='<section class="modal modal--summary service-resolution-modal"><header class="modal__header"><h2 id="service-assignment-title">Resolver servicio vencido</h2><button type="button" class="button button--muted" data-service-admin-close>Cerrar</button></header><div class="modal__body" role="status">Consultando servicio y economía…</div></section>';
  modal.onclick=e=>{if(e.target.closest('[data-service-admin-close]')&&!serviceAdminSubmitting){++serviceAdminDialogRequest;modal.hidden=true;}};
  try{
    const {data:c,error}=await client.rpc('get_overdue_service_resolution_context',{p_service_id:id});if(!valid())return;
    if(error||c?.contract!=='0104'||c.service?.id!==id||!c.version||!Array.isArray(c.route)||!Array.isArray(c.custodians))throw Error('No se pudo consultar el contrato de resolución.');
    const body=modal.querySelector('.modal__body');body.removeAttribute('role');
    if(c.resolution){body.textContent='Este servicio ya fue resuelto. Actualiza el listado para consultar su cierre.';return;}
    body.innerHTML='<form class="service-resolution-form">'+serviceOverdueResolutionFields(c)+'</form>';const form=body.querySelector('form');let pending=null;
    const sync=event=>{const performed=form.elements.outcome.value==='performed',use=form.elements.useCredit?.checked===true,different=form.elements.differentPayment.checked;
      try{if(use&&!different&&['useCredit','total','differentPayment'].includes(event?.target?.name))form.elements.received.value=window.ElaraCustomerCredit.preview(form.elements.total.value,c.customer_credit,true).cash;
        form.querySelector('[data-resolution-credit]').innerHTML=use||different?window.ElaraCustomerCredit.summary(window.ElaraCustomerCredit.preview(form.elements.total.value,c.customer_credit,use,form.elements.received.value)):'';
      }catch(error){form.querySelector('[data-resolution-credit]').textContent=error.message;}
      const cash=Number(form.elements.received.value)>0;form.querySelector('[data-resolution-performance]').hidden=!performed;form.querySelector('[data-resolution-not-performed]').hidden=performed;for(const e of form.querySelectorAll('[data-resolution-performance] input,[data-resolution-performance] select,[data-resolution-performance] textarea'))e.disabled=!performed;form.elements.custody.required=performed&&cash;if(!cash)form.elements.custody.value='';};form.oninput=sync;form.onchange=sync;sync();
    form.onsubmit=async e=>{e.preventDefault();if(serviceAdminSubmitting||!valid())return;const status=form.querySelector('[data-resolution-result]');
      try{if(!pending){pending={p_request_key:serviceAdminRequestKey(),p_service_id:id,p_expected_version:c.version,p_resolution:serviceOverdueResolutionPayload(form)};
        const use=form.elements.useCredit?.checked===true,different=form.elements.differentPayment.checked;
        if(pending.p_resolution.outcome==='performed'&&(use||different)){const p=window.ElaraCustomerCredit.preview(pending.p_resolution.total,c.customer_credit,use,pending.p_resolution.received);pending.p_financial=window.ElaraCustomerCredit.financial(p,c.customer_credit,use,different,pending.p_resolution.reason);}
      }}catch(error){pending=null;status.textContent=error.message;return;}
      serviceAdminSubmitting=true;form.setAttribute('aria-busy','true');for(const el of form.elements)el.disabled=true;status.textContent='Registrando y verificando la resolución…';
      try{const r=await client.rpc(pending.p_financial?'resolve_overdue_service_credit_0110':'resolve_overdue_service',pending);if(!valid())return;
        if(r.error){const messages={'40001':'El servicio cambió. Cierra y vuelve a abrir el formulario para revisar su versión.','42501':'Los permisos actuales no permiten esta resolución.','28000':'La sesión ya no autoriza esta operación.','22023':'El backend rechazó las fechas, importes o datos declarados. Revisa el formulario.','23514':'El servicio necesita conciliación o su estado ya no permite esta resolución.','23505':'Existe un conflicto con la identificación de esta operación. Consulta su estado.'};if(messages[r.error.code]){const e=Error(messages[r.error.code]+' No se ha aplicado esta solicitud.');e.rejected=true;throw e;}}
        if(r.error||r.data?.contract!=='0104'||r.data.persisted!==true||r.data.service_id!==id||r.data.request_key!==pending.p_request_key||r.data.outcome!==pending.p_resolution.outcome)throw Error('La resolución no está confirmada. Reintenta para comprobar la misma operación; no se registrará dos veces.');
        status.textContent='Resolución confirmada por el backend.';window.dispatchEvent(new window.CustomEvent('elara:service-admin-confirmed'));window.ElaraOperationalData?.invalidate?.();
        if(!document.getElementById('servicios')?.hidden)await showOperationalServices();
        window.ElaraNotifications?.showToast('Resolución administrativa registrada.','success');modal.hidden=true;
      }catch(error){if(valid()){status.textContent=error.message;status.setAttribute('role','alert');const retry=form.querySelector('[type=submit]');retry.disabled=Boolean(error.rejected);retry.textContent=error.rejected?'Solicitud rechazada':'Comprobar la misma resolución';if(error.rejected){const refresh=document.createElement('button');refresh.type='button';refresh.className='button button--secondary';refresh.textContent='Actualizar formulario';refresh.onclick=()=>serviceAdminOpenOverdueResolution(id);form.querySelector('.modal__actions').append(refresh);}}}
      finally{serviceAdminSubmitting=false;form.removeAttribute('aria-busy');}
    };
  }catch(error){if(valid()){modal.querySelector('.modal__body').textContent=error.message;modal.querySelector('.modal__body').setAttribute('role','alert');}}
}
