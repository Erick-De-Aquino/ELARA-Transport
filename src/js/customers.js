/*
  Proyecto Atlas / ELARA Transport
  Archivo: customers.js
  Responsabilidad: renderizado y logica de la pantalla Clientes.
*/

"use strict";

// =========================
// Estado local del modulo
// =========================

const customersData = window.ElaraCustomersMock;
const NEW_CUSTOMER_MODAL_ID = "new-customer-modal";
const CUSTOMER_DETAIL_MODAL_ID = "customer-detail-modal";
const newCustomerTypes = ["Particular", "Empresa"];
const newCustomerStatuses = ["Nuevo", "Activo", "Bloqueado"];
const CUSTOMER_UPCOMING_SERVICE_STATUSES = ["Pendiente", "Confirmado"];
const CUSTOMER_NEXT_SERVICE_CLOSED_STATUSES = ["Finalizado", "Cancelado", "No show", "No realizado"];

const customerStatusClassByName = {
  Activo: "customer-card--success",
  Nuevo: "customer-card--warning",
  Bloqueado: "customer-card--danger",
};
const reportedUnexpectedCustomerStatuses = new Set();

let selectedNewCustomerType = "";
let pendingNewCustomerType = "";
let customerDetailCustomerIndex = null;
let customerHistoryCustomerIndex = null;
let newCustomerDuplicateCustomer = null;
let pendingCustomerStatusAction = "";
let isCustomerServicesUpdatedListenerRegistered = false;
let hasWarnedCustomerNextServiceLegacyFallback = false;

// =========================
// Inicializacion y estado de vista
// =========================

function initCustomers() {
  // Operational view owns its read-only controls; do not initialize demo handlers.
  return;

  initCustomerServicesUpdatedListener();
  renderCustomersSummary();
  renderCustomersList();
  initCustomersModalControls();
  initCustomersFilterControls();
  initCustomersSearchControls();
}

function initCustomerServicesUpdatedListener() {
  if (isCustomerServicesUpdatedListenerRegistered) {
    return;
  }

  window.addEventListener("elara:services-updated", refreshCustomersFromServicesUpdate);
  window.addEventListener("elara:receivables-updated", refreshCustomersFromReceivablesUpdate);
  isCustomerServicesUpdatedListenerRegistered = true;
}

function refreshCustomersFromServicesUpdate() {
  refreshCustomersSummaryData();
  renderCustomersSummary();
  renderCustomersList();
  refreshOpenCustomerDetailFromServicesUpdate();
  refreshOpenCustomerHistoryFromServicesUpdate();
}

function refreshCustomersFromReceivablesUpdate() {
  refreshOpenCustomerDetailFromServicesUpdate();
}

function refreshOpenCustomerDetailFromServicesUpdate() {
  const modal = getElement(CUSTOMER_DETAIL_MODAL_ID);
  const customer = getCustomerDetailCustomer();

  if (!modal || modal.hidden || !customer || isCustomerDetailEditing()) {
    if (modal && !modal.hidden && customer) {
      updateCustomerServiceCountInContainer(modal, customer);
    }
    return;
  }

  renderCustomerDetailByType(customer);
}

function refreshOpenCustomerHistoryFromServicesUpdate() {
  const modal = getElement("customer-history-modal");
  const customer =
    customerHistoryCustomerIndex === null ? null : customersData.customers[customerHistoryCustomerIndex] || null;

  if (!modal || modal.hidden || !customer) {
    return;
  }

  renderCustomerHistoryModalContent(customer);
}

function updateCustomerServiceCountInContainer(container, customer) {
  const totalField = Array.from(container.querySelectorAll(".modal__field")).find((field) => {
    const label = field.querySelector(".modal__field-label");

    return normalizeCustomerSearchText(label?.textContent) === "total de servicios";
  });

  const value = totalField?.querySelector(".modal__field-value");

  if (value) {
    value.textContent = getCustomerDetailTotalServices(customer);
  }
}

function showCustomers() {
  return showOperationalCustomers();

  setText("page-eyebrow", "Módulo Clientes");
  setText("page-title", "Clientes");
  setText("page-summary", "Gestiona la cartera de clientes y sus datos operativos.");
  setText("primary-action", "Nuevo cliente");
  setModalTarget("primary-action", "new-customer-modal");
}

// =========================
// Render principal
// =========================

function renderCustomersSummary() {
  const container = getElement("customers-summary");

  container.innerHTML = customersData.summary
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

function renderCustomersList() {
  const container = getElement("customers-list");
  const customers = getFilteredCustomers();

  if (!customers.length) {
    container.innerHTML = '<p class="customers-empty">No se encontraron clientes.</p>';
    return;
  }

  container.innerHTML = customers
    .map(({ customer, index }) => {
      const customerStatus = normalizeCustomerStatus(customer.status);
      const statusClass = customerStatusClassByName[customerStatus] || customerStatusClassByName.Bloqueado;
      const visibleName = getCustomerListDisplayName(customer);

      return `
        <article class="customer-card ${statusClass}">
          <div class="customer-card__marker" aria-hidden="true"></div>
          <div class="customer-card__identity">
            <button class="customer-card__code" type="button" data-customer-detail="${index}">${escapeHtml(customer.code)}</button>
            <button class="customer-card__name" type="button" data-customer-detail="${index}">${escapeHtml(visibleName)}</button>
          </div>
          <div class="customer-card__contact">
            <span>${escapeHtml(customer.phone)}</span>
            <span>${escapeHtml(customer.email)}</span>
          </div>
          <span class="customer-type-pill">${escapeHtml(customer.type)}</span>
          <strong class="customer-card__rating">${escapeHtml(getCustomerRatingLabel(customer))}</strong>
          <div class="customer-card__history">
            <button class="button button--compact button--muted" type="button" data-customer-history="${index}">Historial</button>
          </div>
          <strong class="customer-card__total">${escapeHtml(formatCustomerUpcomingServiceCount(customer))}</strong>
          <div class="customer-card__actions">
            <button class="button button--compact button--muted" type="button" data-customer-detail="${index}">Detalle</button>
          </div>
        </article>
      `;
    })
    .join("");
}

function getFilteredCustomers() {
  const searchTerm = normalizeCustomerSearchText(getInputValue("customers-search"));
  const activeFilters = getActiveCustomerListFilters();

  return customersData.customers
    .map((customer, index) => ({ customer, index }))
    .filter(({ customer }) => matchesCustomerListFilters(customer, activeFilters))
    .filter(({ customer }) => !searchTerm || getCustomerSearchHaystack(customer, searchTerm).includes(searchTerm));
}

function getActiveCustomerListFilters() {
  const filterMenu = document.querySelector("[data-customers-clear]")?.closest(".customer-filter__menu");
  const filters = {
    type: [],
    status: [],
    services: [],
  };

  if (!filterMenu) {
    return filters;
  }

  filterMenu.querySelectorAll(".customer-filter__group").forEach((group) => {
    const groupName = normalizeCustomerSearchText(group.querySelector("strong")?.textContent);
    const selectedLabels = Array.from(group.querySelectorAll('input[type="checkbox"]:checked')).map((input) =>
      normalizeCustomerSearchText(input.closest("label")?.textContent),
    );

    if (groupName.includes("tipo")) {
      filters.type = selectedLabels;
    } else if (groupName.includes("estado")) {
      filters.status = selectedLabels;
    } else if (groupName.includes("servicios")) {
      filters.services = selectedLabels;
    }
  });

  return filters;
}

function matchesCustomerListFilters(customer, filters) {
  const customerType = normalizeCustomerSearchText(customer.type);
  const customerStatus = normalizeCustomerSearchText(normalizeCustomerStatus(customer.status));
  const hasServices = getCustomerServiceCount(customer) > 0;

  return (
    (!filters.type.length || filters.type.includes(customerType)) &&
    (!filters.status.length || filters.status.includes(customerStatus)) &&
    (!filters.services.length ||
      filters.services.some((filterValue) => (filterValue === "si" ? hasServices : filterValue === "no" ? !hasServices : true)))
  );
}

function getCustomerSearchHaystack(customer, searchTerm = "") {
  const searchableEmail = getCustomerSearchEmailValue(customer.email, searchTerm);
  const values =
    customer.type === "Empresa"
      ? [
          customer.code,
          customer.company,
          customer.companyName,
          customer.businessName,
          customer.tradeName,
          customer.name,
          customer.taxId,
          customer.mainContact,
          customer.phone,
          searchableEmail,
        ]
      : [
          customer.code,
          customer.firstName,
          customer.lastName,
          customer.name,
          `${customer.firstName || ""} ${customer.lastName || ""}`,
          customer.phone,
          searchableEmail,
        ];

  return normalizeCustomerSearchText(values.filter(Boolean).join(" "));
}

function getCustomerSearchEmailValue(email, searchTerm) {
  const emailValue = String(email || "").trim();

  if (!emailValue) {
    return "";
  }

  return searchTerm.length < 3 ? emailValue.split("@")[0] || emailValue : emailValue;
}

function normalizeCustomerSearchText(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function normalizeCustomerStatus(status) {
  const normalizedStatus = normalizeCustomerSearchText(status);
  const statusByName = {
    nuevo: "Nuevo",
    activo: "Activo",
    bloqueado: "Bloqueado",
    pendiente: "Nuevo",
    suspendido: "Bloqueado",
    inactivo: "Bloqueado",
  };
  const definitiveStatus = statusByName[normalizedStatus];

  if (definitiveStatus) {
    return definitiveStatus;
  }

  reportUnexpectedCustomerStatus(status);
  return "Bloqueado";
}

function reportUnexpectedCustomerStatus(status) {
  const rawStatus = String(status || "").trim();

  if (!rawStatus || reportedUnexpectedCustomerStatuses.has(rawStatus) || window.ElaraDebugCustomers !== true) {
    return;
  }

  reportedUnexpectedCustomerStatuses.add(rawStatus);
  console.warn(`[ELARA Clientes] Estado de cliente no reconocido: ${rawStatus}`);
}

// =========================
// Modales
// =========================

function initCustomersModalControls() {
  const form = getElement("new-customer-form");
  const modal = getElement(NEW_CUSTOMER_MODAL_ID);

  if (form) {
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      createNewCustomer();
    });

    form.addEventListener("change", (event) => {
      const typeInput = event.target.closest("[data-new-customer-type]");

      if (typeInput) {
        clearNewCustomerDuplicateNotice();
        selectNewCustomerType(typeInput.value);
      }
    });

    form.addEventListener("input", (event) => {
      if (
        event.target &&
        ["new-customer-email", "new-customer-tax-id", "new-customer-company-email"].includes(event.target.id)
      ) {
        clearNewCustomerDuplicateNotice();
      }
    });
  }

  document.addEventListener("submit", (event) => {
    if (event.target && event.target.id === "customer-detail-edit-form") {
      event.preventDefault();
      saveCustomerDetailEdit();
    }
  });

  document.addEventListener("click", (event) => {
    const openButton = event.target.closest(`[data-modal-open="${NEW_CUSTOMER_MODAL_ID}"]`);
    const closeButton = event.target.closest("[data-modal-close]");
    const cancelTypeButton = event.target.closest("#new-customer-type-cancel");
    const acceptTypeButton = event.target.closest("#new-customer-type-accept");
    const duplicateCancelButton = event.target.closest("#new-customer-duplicate-cancel");
    const duplicateDetailButton = event.target.closest("#new-customer-duplicate-detail");
    const detailEditButton = event.target.closest("#customer-detail-edit-button");
    const detailCancelEditButton = event.target.closest("#customer-detail-cancel-edit");
    const lifecycleButton = event.target.closest("[data-customer-lifecycle-action]");
    const lifecycleCancelButton = event.target.closest("[data-customer-lifecycle-cancel]");
    const lifecycleConfirmButton = event.target.closest("[data-customer-lifecycle-confirm]");

    if (openButton) {
      resetNewCustomerForm();
      return;
    }

    if (detailEditButton) {
      enterCustomerEditMode();
      return;
    }

    if (detailCancelEditButton) {
      exitCustomerEditMode();
      return;
    }

    if (lifecycleButton) {
      openCustomerLifecycleConfirmation(lifecycleButton.dataset.customerLifecycleAction);
      return;
    }

    if (lifecycleCancelButton) {
      closeCustomerLifecycleConfirmation();
      return;
    }

    if (lifecycleConfirmButton) {
      confirmCustomerLifecycleAction();
      return;
    }

    if (cancelTypeButton) {
      cancelNewCustomerTypeChange();
      return;
    }

    if (acceptTypeButton) {
      confirmNewCustomerTypeChange();
      return;
    }

    if (duplicateCancelButton) {
      clearNewCustomerDuplicateNotice();
      return;
    }

    if (duplicateDetailButton) {
      openNewCustomerDuplicateDetail();
      return;
    }

    if ((closeButton && closeButton.closest(`#${NEW_CUSTOMER_MODAL_ID}`)) || event.target === modal) {
      resetNewCustomerForm();
      return;
    }

    if (closeButton && closeButton.closest(`#${CUSTOMER_DETAIL_MODAL_ID}`)) {
      closeCustomerDetailModal();
      return;
    }

    const historyButton = event.target.closest("[data-customer-history]");

    if (historyButton) {
      openCustomerHistoryModal(historyButton.dataset.customerHistory);
      return;
    }

    const receivablesButton = event.target.closest("[data-customer-receivables]");

    if (receivablesButton) {
      window.ElaraReceivables?.applyCustomerFilter?.(receivablesButton.dataset.customerReceivables);
      return;
    }

    const customerButton = event.target.closest("[data-customer-detail]");

    if (customerButton) {
      openCustomerDetailModal(customerButton.dataset.customerDetail);
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && modal && !modal.hidden) {
      resetNewCustomerForm();
    }
  });
}

function selectNewCustomerType(customerType) {
  if (!newCustomerTypes.includes(customerType) || customerType === selectedNewCustomerType) {
    updateNewCustomerTypeControls();
    return;
  }

  if (selectedNewCustomerType && hasNewCustomerFormData()) {
    pendingNewCustomerType = customerType;
    updateNewCustomerTypeControls();
    showNewCustomerTypeConfirmation(true);
    return;
  }

  activateNewCustomerType(customerType);
}

function activateNewCustomerType(customerType) {
  selectedNewCustomerType = customerType;
  pendingNewCustomerType = "";
  clearNewCustomerFields();
  clearNewCustomerValidation();
  clearNewCustomerDuplicateNotice();
  updateNewCustomerTypeControls();
  showNewCustomerTypeConfirmation(false);
}

function cancelNewCustomerTypeChange() {
  pendingNewCustomerType = "";
  updateNewCustomerTypeControls();
  showNewCustomerTypeConfirmation(false);
}

function confirmNewCustomerTypeChange() {
  const nextType = pendingNewCustomerType;

  if (!newCustomerTypes.includes(nextType)) {
    cancelNewCustomerTypeChange();
    return;
  }

  activateNewCustomerType(nextType);
}

function createNewCustomer() {
  return window.ElaraOperationalData.blocked();

  const customerData = getNewCustomerFormData();
  const validationMessage = validateNewCustomerForm(customerData);

  if (validationMessage) {
    notifyCustomersAction(validationMessage, "error");
    return;
  }

  const duplicateCustomer = findCustomerCreationDuplicate(customerData);

  if (duplicateCustomer) {
    showNewCustomerDuplicateNotice(duplicateCustomer);
    return;
  }

  addCustomerCreationRecord(buildNewCustomerRecord(customerData));
  closeNewCustomerModal();
  notifyCustomersAction(
    customerData.type === "Particular"
      ? "El cliente particular se creó correctamente."
      : "El cliente empresa se creó correctamente.",
    "success",
  );
}

function getNewCustomerFormData() {
  if (selectedNewCustomerType === "Particular") {
    return {
      type: "Particular",
      firstName: getCustomerInputValue("new-customer-first-name"),
      lastName: getCustomerInputValue("new-customer-last-name"),
      countryCode: getCustomerInputValue("new-customer-country-code"),
      phone: getCustomerInputValue("new-customer-phone"),
      email: getCustomerInputValue("new-customer-email"),
      status: "Nuevo",
      notes: getCustomerInputValue("new-customer-notes"),
      needs: getCustomerInputValue("new-customer-needs"),
    };
  }

  if (selectedNewCustomerType === "Empresa") {
    return {
      type: "Empresa",
      companyName: getCustomerInputValue("new-customer-company-name"),
      tradeName: getCustomerInputValue("new-customer-trade-name"),
      taxId: getCustomerInputValue("new-customer-tax-id"),
      mainContact: getCustomerInputValue("new-customer-main-contact"),
      status: "Nuevo",
      countryCode: getCustomerInputValue("new-customer-company-country-code"),
      phone: getCustomerInputValue("new-customer-company-phone"),
      email: getCustomerInputValue("new-customer-company-email"),
      billing: getCustomerInputValue("new-customer-billing"),
      notes: getCustomerInputValue("new-customer-company-notes"),
      needs: getCustomerInputValue("new-customer-company-needs"),
    };
  }

  return {
    type: "",
  };
}

function validateNewCustomerForm(customerData) {
  clearNewCustomerValidation();

  if (!newCustomerTypes.includes(customerData.type)) {
    return "Selecciona el tipo de cliente.";
  }

  const validationRules =
    customerData.type === "Particular"
      ? [
          {
            invalid: !customerData.firstName,
            fieldId: "new-customer-first-name",
            message: "Introduce el nombre del cliente.",
          },
          {
            invalid: !customerData.lastName,
            fieldId: "new-customer-last-name",
            message: "Introduce el apellido del cliente.",
          },
          {
            invalid: !customerData.countryCode,
            fieldId: "new-customer-country-code",
            message: "Introduce el código de país.",
          },
          {
            invalid: !customerData.phone,
            fieldId: "new-customer-phone",
            message: "Introduce el teléfono del cliente.",
          },
          {
            invalid: !customerData.email,
            fieldId: "new-customer-email",
            message: "Introduce el email del cliente.",
          },
          {
            invalid: Boolean(customerData.email) && !isNewCustomerEmailValid(customerData.email),
            fieldId: "new-customer-email",
            message: "Introduce un email válido.",
          },
        ]
      : [
          {
            invalid: !customerData.companyName,
            fieldId: "new-customer-company-name",
            message: "Introduce la razón social.",
          },
          {
            invalid: !customerData.taxId,
            fieldId: "new-customer-tax-id",
            message: "Introduce el NIF/CIF.",
          },
          {
            invalid: !customerData.countryCode,
            fieldId: "new-customer-company-country-code",
            message: "Introduce el código de país.",
          },
          {
            invalid: !customerData.phone,
            fieldId: "new-customer-company-phone",
            message: "Introduce el teléfono de la empresa.",
          },
          {
            invalid: !customerData.email,
            fieldId: "new-customer-company-email",
            message: "Introduce el email de la empresa.",
          },
          {
            invalid: Boolean(customerData.email) && !isNewCustomerEmailValid(customerData.email),
            fieldId: "new-customer-company-email",
            message: "Introduce un email válido.",
          },
        ];
  const failedRule = validationRules.find((rule) => rule.invalid);

  if (!failedRule) {
    return "";
  }

  markNewCustomerFieldInvalid(failedRule.fieldId);
  return failedRule.message;
}

function buildNewCustomerRecord(customerData) {
  const code = getNextCustomerCode(customerData.type);
  const commonRecord = {
    code,
    type: customerData.type,
    status: "Nuevo",
    rating: "Sin valoración",
    phone: `${customerData.countryCode} ${customerData.phone}`.trim(),
    email: customerData.email,
    totalServices: 0,
    lastService: null,
    nextService: null,
    preferences: {
      language: "",
      contact: "",
      notes: customerData.notes || "",
      needs: customerData.needs || "",
    },
    history: [],
    upcoming: [],
  };

  if (customerData.type === "Particular") {
    const firstName = normalizeNewCustomerName(customerData.firstName);
    const lastName = normalizeNewCustomerName(customerData.lastName);

    return {
      ...commonRecord,
      name: `${firstName} ${lastName}`.trim(),
      firstName,
      lastName,
      company: null,
      taxId: null,
      billing: null,
      mainContact: null,
    };
  }

  const companyName = normalizeNewCustomerName(customerData.companyName);
  const tradeName = customerData.tradeName ? normalizeNewCustomerName(customerData.tradeName) : "";

  return {
    ...commonRecord,
    name: tradeName || companyName,
    company: companyName,
    tradeName,
    taxId: customerData.taxId,
    billing: customerData.billing || null,
    mainContact: customerData.mainContact ? normalizeNewCustomerName(customerData.mainContact) : null,
  };
}

function getNextCustomerCode(customerType) {
  const prefix = customerType === "Empresa" ? "EMP" : "CL";
  const nextNumber =
    customersData.customers.reduce((highestNumber, customer) => {
      const match = String(customer.code || "").match(new RegExp(`^${prefix}-(\\d+)$`));
      const number = match ? Number(match[1]) : 0;

      return Math.max(highestNumber, number);
    }, 0) + 1;

  return `${prefix}-${String(nextNumber).padStart(4, "0")}`;
}

function addCustomerCreationRecord(customer) {
  if (customer) {
    customer.status = normalizeCustomerStatus(customer.status);
  }

  customersData.customers.push(customer);
  refreshCustomersSummaryData();
  renderCustomersSummary();
  renderCustomersList();

  return customer;
}

function getCustomerCreationStatuses() {
  return [...newCustomerStatuses];
}

function getCustomerCreationCustomers() {
  return customersData.customers;
}

function validateCustomerCreationData(customerData) {
  if (!newCustomerTypes.includes(customerData.type)) {
    return {
      field: "type",
      message: "Selecciona el tipo de cliente.",
    };
  }

  const validationRules =
    customerData.type === "Particular"
      ? [
          { invalid: !customerData.firstName, field: "firstName", message: "Introduce el nombre del cliente." },
          { invalid: !customerData.lastName, field: "lastName", message: "Introduce el apellido del cliente." },
          { invalid: !customerData.countryCode, field: "countryCode", message: "Introduce el código de país." },
          { invalid: !customerData.phone, field: "phone", message: "Introduce el teléfono del cliente." },
          { invalid: !customerData.email, field: "email", message: "Introduce el email del cliente." },
          {
            invalid: Boolean(customerData.email) && !isNewCustomerEmailValid(customerData.email),
            field: "email",
            message: "Introduce un email válido.",
          },
        ]
      : [
          { invalid: !customerData.companyName, field: "companyName", message: "Introduce la razón social." },
          { invalid: !customerData.taxId, field: "taxId", message: "Introduce el NIF/CIF." },
          { invalid: !customerData.countryCode, field: "countryCode", message: "Introduce el código de país." },
          { invalid: !customerData.phone, field: "phone", message: "Introduce el teléfono de la empresa." },
          { invalid: !customerData.email, field: "email", message: "Introduce el email de la empresa." },
          {
            invalid: Boolean(customerData.email) && !isNewCustomerEmailValid(customerData.email),
            field: "email",
            message: "Introduce un email válido.",
          },
        ];

  return validationRules.find((rule) => rule.invalid) || null;
}

function findCustomerCreationDuplicate(customerData) {
  if (customerData.type === "Particular") {
    const email = normalizeCustomerCreationEmail(customerData.email);

    if (!email) {
      return null;
    }

    return (
      customersData.customers.find(
        (customer) => customer.type === "Particular" && normalizeCustomerCreationEmail(customer.email) === email,
      ) || null
    );
  }

  if (customerData.type === "Empresa") {
    const taxId = normalizeCustomerCreationTaxId(customerData.taxId);

    if (!taxId) {
      return null;
    }

    return (
      customersData.customers.find(
        (customer) => customer.type === "Empresa" && normalizeCustomerCreationTaxId(customer.taxId) === taxId,
      ) || null
    );
  }

  return null;
}

function showNewCustomerDuplicateNotice(customer) {
  newCustomerDuplicateCustomer = customer;
  renderNewCustomerDuplicateNotice(customer);
  notifyCustomersAction("Este cliente ya está registrado.", "warning");
}

function clearNewCustomerDuplicateNotice() {
  newCustomerDuplicateCustomer = null;
  renderNewCustomerDuplicateNotice(null);
}

function renderNewCustomerDuplicateNotice(customer) {
  const container = getElement("new-customer-duplicate");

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
      <strong>Este cliente ya está registrado.</strong>
      <span>${escapeHtml(getCustomerDuplicateDisplayName(customer))}</span>
      <small>${escapeHtml(getCustomerDuplicateSecondaryInfo(customer))}</small>
    </div>
    <div class="new-customer-type-confirm__actions">
      <button class="button button--compact button--muted" id="new-customer-duplicate-cancel" type="button">Cancelar</button>
      <button class="button button--compact" id="new-customer-duplicate-detail" type="button">Ver cliente existente</button>
    </div>
  `;
}

function openNewCustomerDuplicateDetail() {
  if (!newCustomerDuplicateCustomer) {
    return;
  }

  const customerIndex = customersData.customers.indexOf(newCustomerDuplicateCustomer);

  if (customerIndex < 0) {
    clearNewCustomerDuplicateNotice();
    return;
  }

  closeNewCustomerModal();
  openCustomerDetailModal(customerIndex);
}

function getCustomerDuplicateDisplayName(customer) {
  return getCustomerDetailDisplayName(customer);
}

function getCustomerDuplicateSecondaryInfo(customer) {
  if (getCustomerDetailType(customer) === "Empresa") {
    return ["Empresa", customer.taxId ? `NIF/CIF: ${customer.taxId}` : "", customer.code].filter(Boolean).join(" / ");
  }

  return ["Particular", customer.email, customer.code].filter(Boolean).join(" / ");
}

function normalizeCustomerCreationEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function normalizeCustomerCreationTaxId(taxId) {
  return String(taxId || "").trim().replace(/\s+/g, "").toLowerCase();
}

function refreshCustomersSummaryData() {
  updateCustomersSummaryMetric("Total clientes", customersData.customers.length);
  updateCustomersSummaryMetric(
    "Particulares",
    customersData.customers.filter((customer) => customer.type === "Particular").length,
  );
  updateCustomersSummaryMetric(
    "Empresas",
    customersData.customers.filter((customer) => customer.type === "Empresa").length,
  );
  updateCustomersSummaryMetric(
    "Con servicios este mes",
    customersData.customers.filter((customer) => getCustomerServiceCount(customer) > 0).length,
  );
  updateCustomersSummaryMetric(
    "Nuevos este mes",
    customersData.customers.filter((customer) => normalizeCustomerStatus(customer.status) === "Nuevo").length,
  );
}

function openCustomerDetailModal(customerIndex) {
  const customer = customersData.customers[Number(customerIndex)];

  if (!customer) {
    return;
  }

  customerDetailCustomerIndex = Number(customerIndex);
  setCustomerDetailMode(false);
  renderCustomerDetailByType(customer);

  const modal = getElement("customer-detail-modal");

  if (modal) {
    modal.hidden = false;
  }
}

function openCustomerDetailByCode(customerCode) {
  const customerIndex = customersData.customers.findIndex((customer) => customer.code === customerCode);

  if (customerIndex >= 0) {
    openCustomerDetailModal(customerIndex);
  }
}

function renderCustomerDetailByType(customer) {
  const type = getCustomerDetailType(customer);
  const content = getElement("customer-detail-content");

  setText("customer-detail-modal-title", getCustomerDetailDisplayName(customer));
  setText(
    "customer-detail-description",
    type === "Empresa" ? "Cliente empresa y resumen operativo." : "Cliente particular y resumen operativo.",
  );

  if (!content) {
    return;
  }

  content.innerHTML =
    type === "Empresa" ? renderCompanyCustomerDetail(customer) : renderParticularCustomerDetail(customer);
}

function renderParticularCustomerDetail(customer) {
  const phoneParts = getCustomerDetailPhoneParts(customer);

  return [
    renderCustomerDetailSection("Datos personales", [
      ["Código de cliente", customer.code],
      ["Nombre/s", getCustomerDetailFirstName(customer)],
      ["Apellido/s", getCustomerDetailLastName(customer)],
      ["Código de país", phoneParts.countryCode],
      ["Teléfono", phoneParts.phone],
      ["Email", customer.email],
      ["Tipo de cliente", getCustomerDetailType(customer)],
      ["Estado", normalizeCustomerStatus(customer.status)],
      ["Valoración", getCustomerRatingLabel(customer)],
    ]),
    renderCustomerDetailSection("Observaciones", [
      ["Observaciones internas", getCustomerDetailNotes(customer)],
      ["Necesidades frecuentes", getCustomerDetailNeeds(customer)],
    ]),
    renderCustomerDetailSection("Resumen operativo", getCustomerOperationalSummaryFields(customer)),
    renderCustomerReceivablesSection(customer),
  ].join("");
}

function enterCustomerEditMode() {
  const customer = getCustomerDetailCustomer();

  if (!customer) {
    return;
  }

  clearCustomerEditValidation();
  renderCustomerEditForm(customer);
  setCustomerDetailMode(true, getCustomerDetailType(customer));
}

function exitCustomerEditMode() {
  const customer = getCustomerDetailCustomer();

  clearCustomerEditValidation();
  closeCustomerLifecycleConfirmation();

  if (customer) {
    renderCustomerDetailByType(customer);
  }

  setCustomerDetailMode(false);
}

function saveCustomerDetailEdit() {
  return window.ElaraOperationalData.blocked();

  const customer = getCustomerDetailCustomer();

  if (!customer) {
    notifyCustomersAction("No se encontró el cliente seleccionado.", "error");
    return;
  }

  const customerData = getCustomerEditFormData(customer);
  const validationMessage = validateCustomerEditForm(customerData);

  if (validationMessage) {
    notifyCustomersAction(validationMessage, "error");
    return;
  }

  updateCustomerFromEditForm(customer, customerData);
  refreshCustomersSummaryData();
  renderCustomersSummary();
  renderCustomersList();
  renderCustomerDetailByType(customer);
  setCustomerDetailMode(false);
  notifyCustomersAction("Los cambios del cliente se guardaron correctamente.", "success");
}

function renderCustomerEditForm(customer) {
  const type = getCustomerDetailType(customer);
  const content = getElement("customer-detail-content");

  setText("customer-detail-modal-title", type === "Empresa" ? "Editar cliente empresa" : "Editar cliente particular");
  setText(
    "customer-detail-description",
    type === "Empresa"
      ? "Actualiza los datos propios del cliente empresa."
      : "Actualiza los datos propios del cliente particular.",
  );

  if (!content) {
    return;
  }

  content.innerHTML = `
    <form class="customer-detail-edit-form" id="customer-detail-edit-form" novalidate>
      ${renderCustomerDetailSection("Datos no editables", [
        ["Código de cliente", customer.code],
        ["Tipo de cliente", type],
        ["Valoración", getCustomerRatingLabel(customer)],
      ])}
      ${type === "Empresa" ? renderCompanyCustomerEditFields(customer) : renderParticularCustomerEditFields(customer)}
      ${renderCustomerStatusManagement(customer)}
      ${renderCustomerDetailSection("Resumen operativo", getCustomerOperationalSummaryFields(customer))}
    </form>
  `;
}

function renderParticularCustomerEditFields(customer) {
  const phoneParts = getCustomerDetailPhoneParts(customer);

  return `
    <h3 class="modal__section-title">Datos editables</h3>
    <div class="form-grid form-grid--customer-two">
      ${renderCustomerTextInput("customer-edit-first-name", "Nombre/s *", getCustomerDetailFirstName(customer), "given-name")}
      ${renderCustomerTextInput("customer-edit-last-name", "Apellido/s *", getCustomerDetailLastName(customer), "family-name")}
    </div>
    <div class="form-grid form-grid--customer-contact">
      ${renderCustomerTextInput("customer-edit-country-code", "Código de país *", phoneParts.countryCode, "", "tel")}
      ${renderCustomerTextInput("customer-edit-phone", "Teléfono *", phoneParts.phone, "tel", "tel")}
      ${renderCustomerTextInput("customer-edit-email", "Email *", customer.email, "email", "email")}
    </div>
    <div class="form-grid form-grid--customer-two">
      ${renderCustomerTextarea("customer-edit-notes", "Observaciones internas", customer.preferences?.notes || "")}
      ${renderCustomerTextarea("customer-edit-needs", "Necesidades frecuentes", customer.preferences?.needs || "")}
    </div>
  `;
}

function renderCompanyCustomerEditFields(customer) {
  const phoneParts = getCustomerDetailPhoneParts(customer);

  return `
    <h3 class="modal__section-title">Datos editables</h3>
    <div class="form-grid form-grid--customer-two">
      ${renderCustomerTextInput("customer-edit-company-name", "Razón social *", getCustomerDetailCompanyName(customer))}
      ${renderCustomerTextInput("customer-edit-trade-name", "Nombre comercial", getCustomerDetailTradeName(customer), "", "text", true)}
    </div>
    <div class="form-grid form-grid--customer-three">
      ${renderCustomerTextInput("customer-edit-tax-id", "NIF/CIF *", customer.taxId || "")}
      ${renderCustomerTextInput("customer-edit-main-contact", "Contacto principal", customer.mainContact || "", "name", "text", true)}
    </div>
    <div class="form-grid form-grid--customer-contact">
      ${renderCustomerTextInput("customer-edit-country-code", "Código de país *", phoneParts.countryCode, "", "tel")}
      ${renderCustomerTextInput("customer-edit-phone", "Teléfono *", phoneParts.phone, "tel", "tel")}
      ${renderCustomerTextInput("customer-edit-email", "Email *", customer.email, "email", "email")}
    </div>
    ${renderCustomerTextarea("customer-edit-billing", "Datos de facturación", customer.billing || "", true)}
    <div class="form-grid form-grid--customer-two">
      ${renderCustomerTextarea("customer-edit-notes", "Observaciones internas", customer.preferences?.notes || "")}
      ${renderCustomerTextarea("customer-edit-needs", "Necesidades frecuentes", customer.preferences?.needs || "")}
    </div>
  `;
}

function renderCustomerTextInput(id, label, value, autocomplete = "", type = "text", isOptional = false) {
  const optionalClass = isOptional ? " field--optional" : "";
  const autocompleteAttribute = autocomplete ? ` autocomplete="${escapeHtml(autocomplete)}"` : "";

  return `
    <label class="field${optionalClass}">
      <span>${escapeHtml(label)}</span>
      <input id="${escapeHtml(id)}" type="${escapeHtml(type)}" value="${escapeHtml(value || "")}"${autocompleteAttribute} />
    </label>
  `;
}

function renderCustomerTextarea(id, label, value, isOptional = true) {
  const optionalClass = isOptional ? " field--optional" : "";

  return `
    <label class="field${optionalClass} field--compact-textarea">
      <span>${escapeHtml(label)}</span>
      <textarea id="${escapeHtml(id)}" rows="2">${escapeHtml(value || "")}</textarea>
    </label>
  `;
}

function renderCustomerStatusManagement(customer) {
  const status = normalizeCustomerStatus(customer.status);
  const isSuperadmin = isCurrentCustomerUserSuperadmin();
  const action = status === "Bloqueado" ? "unblock" : "block";
  const actionLabel = status === "Bloqueado" ? "Desbloquear cliente" : "Bloquear cliente";

  return `
    <h3 class="modal__section-title">Estado del cliente</h3>
    <dl class="modal__grid service-summary__list">
      <div class="modal__field ${getCustomerDetailStatusCardClass("Estado", status)}">
        <dt class="modal__field-label">Estado</dt>
        <dd class="modal__field-value">${escapeHtml(status)}</dd>
      </div>
    </dl>
    ${
      isSuperadmin
        ? `
          <div class="collaborator-form-actions">
            <button class="button button--compact button--muted" type="button" data-customer-lifecycle-action="${escapeHtml(action)}">${escapeHtml(actionLabel)}</button>
          </div>
          <div class="new-customer-type-confirm" id="customer-lifecycle-confirmation" hidden></div>
        `
        : '<p class="modal__section-note">El estado es solo lectura para este rol.</p>'
    }
  `;
}

function getCustomerEditFormData(customer) {
  const type = getCustomerDetailType(customer);

  if (type === "Empresa") {
    return {
      type,
      companyName: getCustomerInputValue("customer-edit-company-name"),
      tradeName: getCustomerInputValue("customer-edit-trade-name"),
      taxId: getCustomerInputValue("customer-edit-tax-id"),
      mainContact: getCustomerInputValue("customer-edit-main-contact"),
      countryCode: getCustomerInputValue("customer-edit-country-code"),
      phone: getCustomerInputValue("customer-edit-phone"),
      email: getCustomerInputValue("customer-edit-email"),
      billing: getCustomerInputValue("customer-edit-billing"),
      notes: getCustomerInputValue("customer-edit-notes"),
      needs: getCustomerInputValue("customer-edit-needs"),
    };
  }

  return {
    type,
    firstName: getCustomerInputValue("customer-edit-first-name"),
    lastName: getCustomerInputValue("customer-edit-last-name"),
    countryCode: getCustomerInputValue("customer-edit-country-code"),
    phone: getCustomerInputValue("customer-edit-phone"),
    email: getCustomerInputValue("customer-edit-email"),
    notes: getCustomerInputValue("customer-edit-notes"),
    needs: getCustomerInputValue("customer-edit-needs"),
  };
}

function validateCustomerEditForm(customerData) {
  clearCustomerEditValidation();

  if (!newCustomerTypes.includes(customerData.type)) {
    return "No se pudo validar el tipo de cliente.";
  }

  const validationRules =
    customerData.type === "Particular"
      ? [
          {
            invalid: !customerData.firstName,
            fieldId: "customer-edit-first-name",
            message: "Introduce el nombre del cliente.",
          },
          {
            invalid: !customerData.lastName,
            fieldId: "customer-edit-last-name",
            message: "Introduce el apellido del cliente.",
          },
          {
            invalid: !customerData.countryCode,
            fieldId: "customer-edit-country-code",
            message: "Introduce el código de país.",
          },
          {
            invalid: !customerData.phone,
            fieldId: "customer-edit-phone",
            message: "Introduce el teléfono del cliente.",
          },
          {
            invalid: !customerData.email,
            fieldId: "customer-edit-email",
            message: "Introduce el email del cliente.",
          },
          {
            invalid: Boolean(customerData.email) && !isNewCustomerEmailValid(customerData.email),
            fieldId: "customer-edit-email",
            message: "Introduce un email válido.",
          },
        ]
      : [
          {
            invalid: !customerData.companyName,
            fieldId: "customer-edit-company-name",
            message: "Introduce la razón social.",
          },
          {
            invalid: !customerData.taxId,
            fieldId: "customer-edit-tax-id",
            message: "Introduce el NIF/CIF.",
          },
          {
            invalid: !customerData.countryCode,
            fieldId: "customer-edit-country-code",
            message: "Introduce el código de país.",
          },
          {
            invalid: !customerData.phone,
            fieldId: "customer-edit-phone",
            message: "Introduce el teléfono de la empresa.",
          },
          {
            invalid: !customerData.email,
            fieldId: "customer-edit-email",
            message: "Introduce el email de la empresa.",
          },
          {
            invalid: Boolean(customerData.email) && !isNewCustomerEmailValid(customerData.email),
            fieldId: "customer-edit-email",
            message: "Introduce un email válido.",
          },
        ];
  const failedRule = validationRules.find((rule) => rule.invalid);

  if (!failedRule) {
    return "";
  }

  markCustomerEditFieldInvalid(failedRule.fieldId);
  return failedRule.message;
}

function updateCustomerFromEditForm(customer, customerData) {
  const phone = `${customerData.countryCode} ${customerData.phone}`.trim();

  customer.phone = phone;
  customer.email = customerData.email;
  customer.preferences = {
    ...(customer.preferences || {}),
    notes: customerData.notes || "",
    needs: customerData.needs || "",
  };

  if (Object.prototype.hasOwnProperty.call(customer, "countryCode")) {
    customer.countryCode = customerData.countryCode;
  }

  if (customerData.type === "Empresa") {
    const companyName = normalizeNewCustomerName(customerData.companyName);
    const tradeName = customerData.tradeName ? normalizeNewCustomerName(customerData.tradeName) : "";

    customer.company = companyName;
    customer.tradeName = tradeName;
    customer.taxId = customerData.taxId;
    customer.mainContact = customerData.mainContact ? normalizeNewCustomerName(customerData.mainContact) : null;
    customer.billing = customerData.billing || null;
    customer.name = tradeName || companyName || customer.name;
    return;
  }

  const firstName = normalizeNewCustomerName(customerData.firstName);
  const lastName = normalizeNewCustomerName(customerData.lastName);

  customer.firstName = firstName;
  customer.lastName = lastName;
  customer.name = `${firstName} ${lastName}`.trim();
}

function renderCompanyCustomerDetail(customer) {
  const phoneParts = getCustomerDetailPhoneParts(customer);

  return [
    renderCustomerDetailSection("Datos de la empresa", [
      ["Código de cliente", customer.code],
      ["Tipo de cliente", getCustomerDetailType(customer)],
      ["Razón social", getCustomerDetailCompanyName(customer)],
      ["Nombre comercial", getCustomerDetailOptionalValue(getCustomerDetailTradeName(customer), "No indicado")],
      ["NIF/CIF", getCustomerDetailOptionalValue(customer.taxId, "No indicado")],
      ["Estado", normalizeCustomerStatus(customer.status)],
      ["Valoración", getCustomerRatingLabel(customer)],
    ]),
    renderCustomerDetailSection("Contacto", [
      ["Código de país", phoneParts.countryCode],
      ["Teléfono", phoneParts.phone],
      ["Email", customer.email],
      ["Contacto principal", getCustomerDetailOptionalValue(customer.mainContact, "No indicado")],
    ]),
    renderCustomerDetailSection("Información adicional", [
      ["Datos de facturación", getCustomerDetailOptionalValue(customer.billing, "No indicados")],
      ["Observaciones internas", getCustomerDetailNotes(customer)],
      ["Necesidades frecuentes", getCustomerDetailNeeds(customer)],
    ]),
    renderCustomerDetailSection("Resumen operativo", getCustomerOperationalSummaryFields(customer)),
    renderCustomerReceivablesSection(customer),
  ].join("");
}

function renderCustomerDetailSection(title, fields) {
  return `
    <h3 class="modal__section-title">${escapeHtml(title)}</h3>
    <dl class="modal__grid service-summary__list">
      ${fields
        .map(
          ([label, value]) => `
            <div class="modal__field ${getCustomerDetailStatusCardClass(label, value)}">
              <dt class="modal__field-label">${escapeHtml(label)}</dt>
              <dd class="modal__field-value">${escapeHtml(getCustomerDetailOptionalValue(value, "No indicado"))}</dd>
            </div>
          `,
        )
        .join("")}
    </dl>
  `;
}

function renderCustomerReceivablesSection(customer) {
  if (!window.ElaraReceivablesCore?.getCustomerReceivableSummary) {
    return "";
  }

  window.ElaraReceivablesCore.reconcileReceivablesFromServices?.(getCurrentCustomerUser());

  const customerId = getCustomerReceivableId(customer);
  const summary = window.ElaraReceivablesCore.getCustomerReceivableSummary(customerId);
  const latestReceivables = window.ElaraReceivablesCore.getReceivablesForCustomer(customerId).slice(0, 5);

  return `
    <h3 class="modal__section-title">Cuentas por cobrar</h3>
    <dl class="modal__grid service-summary__list">
      <div class="modal__field">
        <dt class="modal__field-label">Pendiente</dt>
        <dd class="modal__field-value">${escapeHtml(formatCustomerReceivableMoney(summary.totalPendingAmount))}</dd>
      </div>
      <div class="modal__field">
        <dt class="modal__field-label">Servicios pendientes</dt>
        <dd class="modal__field-value">${escapeHtml(summary.pendingCount)}</dd>
      </div>
      <div class="modal__field">
        <dt class="modal__field-label">Cobrado</dt>
        <dd class="modal__field-value">${escapeHtml(formatCustomerReceivableMoney(summary.collectedAmount))}</dd>
      </div>
      <div class="modal__field">
        <dt class="modal__field-label">\u00daltimo cobro</dt>
        <dd class="modal__field-value">${escapeHtml(formatCustomerReceivableDate(summary.latestPaymentDate))}</dd>
      </div>
    </dl>
    <div class="customer-receivables-preview">
      ${
        latestReceivables.length
          ? latestReceivables
              .map(
                (receivable) => `
                  <article class="customer-receivables-preview__item">
                    <strong>${escapeHtml(receivable.id)} · ${escapeHtml(receivable.serviceId)}</strong>
                    <span>${escapeHtml(receivable.status)} · ${escapeHtml(formatCustomerReceivableMoney(receivable.pendingAmount || receivable.originalAmount))}</span>
                  </article>
                `,
              )
              .join("")
          : '<p class="modal__hint">Sin deuda ni cobros posteriores registrados.</p>'
      }
      <button class="button button--compact button--muted" type="button" data-customer-receivables="${escapeHtml(customerId)}">Ver todas</button>
    </div>
  `;
}

function getCustomerDetailStatusCardClass(label, status) {
  if (normalizeCustomerSearchText(label) !== "estado") {
    return "";
  }
  if (normalizeCustomerSearchText(status) === "inactivo") return "status-card--neutral";

  const statusClassByName = {
    activo: "status-card--success",
    nuevo: "status-card--warning",
    bloqueado: "status-card--danger",
  };

  return statusClassByName[normalizeCustomerSearchText(normalizeCustomerStatus(status))] || "status-card--danger";
}

function openCustomerLifecycleConfirmation(action) {
  const customer = getCustomerDetailCustomer();
  const confirmation = getElement("customer-lifecycle-confirmation");

  if (!customer || !confirmation || !isCurrentCustomerUserSuperadmin()) {
    return;
  }

  const status = normalizeCustomerStatus(customer.status);

  if (action === "block" && status === "Bloqueado") {
    return;
  }

  if (action === "unblock" && status !== "Bloqueado") {
    return;
  }

  pendingCustomerStatusAction = action;
  confirmation.hidden = false;
  confirmation.innerHTML =
    action === "block" ? renderCustomerBlockConfirmation() : renderCustomerUnblockConfirmation(customer);
}

function renderCustomerBlockConfirmation() {
  return `
    <p>Bloquear este cliente impedirá crear nuevos servicios para él. Los servicios existentes se conservarán.</p>
    <label class="field">
      <span>Motivo del bloqueo *</span>
      <input id="customer-block-reason" type="text" maxlength="120" />
    </label>
    <p class="field__error" id="customer-lifecycle-error" hidden></p>
    <div class="new-customer-type-confirm__actions">
      <button class="button button--compact button--muted" type="button" data-customer-lifecycle-cancel>Volver</button>
      <button class="button button--compact" type="button" data-customer-lifecycle-confirm>Confirmar bloqueo</button>
    </div>
  `;
}

function renderCustomerUnblockConfirmation(customer) {
  const finalizedCount = getCustomerFinalizedServicesCount(customer.code);
  const resultingStatus = getCustomerUnblockedStatus(customer.code);

  return `
    <p>Este cliente tiene ${escapeHtml(finalizedCount)} servicios finalizados. Al desbloquearlo quedará como <strong>${escapeHtml(resultingStatus)}</strong>.</p>
    <p class="field__error" id="customer-lifecycle-error" hidden></p>
    <div class="new-customer-type-confirm__actions">
      <button class="button button--compact button--muted" type="button" data-customer-lifecycle-cancel>Volver</button>
      <button class="button button--compact" type="button" data-customer-lifecycle-confirm>Confirmar desbloqueo</button>
    </div>
  `;
}

function closeCustomerLifecycleConfirmation() {
  const confirmation = getElement("customer-lifecycle-confirmation");

  pendingCustomerStatusAction = "";

  if (confirmation) {
    confirmation.hidden = true;
    confirmation.innerHTML = "";
  }
}

function confirmCustomerLifecycleAction() {
  return window.ElaraOperationalData.blocked();

  if (pendingCustomerStatusAction === "block") {
    blockCustomerFromDetail();
    return;
  }

  if (pendingCustomerStatusAction === "unblock") {
    unblockCustomerFromDetail();
  }
}

function blockCustomerFromDetail() {
  const customer = getCustomerDetailCustomer();
  const reason = getCustomerInputValue("customer-block-reason");

  if (!customer || !isCurrentCustomerUserSuperadmin()) {
    return;
  }

  if (!reason) {
    showCustomerLifecycleError("Introduce un motivo de bloqueo.");
    return;
  }

  const user = getCurrentCustomerUser();
  const blockedAt = new Date().toISOString();

  customer.status = "Bloqueado";
  customer.blockedAt = blockedAt;
  customer.blockedBy = user ? user.name || user.email || user.id : "Superadmin";
  customer.blockReason = reason;
  customer.blockHistory = Array.isArray(customer.blockHistory) ? customer.blockHistory : [];
  customer.blockHistory.push({
    blockedAt,
    blockedBy: customer.blockedBy,
    blockReason: reason,
  });

  refreshCustomerAfterLifecycleChange(customer);
  notifyCustomersAction("El cliente se bloqueó correctamente.", "success");
}

function unblockCustomerFromDetail() {
  const customer = getCustomerDetailCustomer();

  if (!customer || !isCurrentCustomerUserSuperadmin()) {
    return;
  }

  const user = getCurrentCustomerUser();
  const unblockedAt = new Date().toISOString();

  customer.status = getCustomerUnblockedStatus(customer.code);
  customer.unblockedAt = unblockedAt;
  customer.unblockedBy = user ? user.name || user.email || user.id : "Superadmin";
  customer.blockHistory = Array.isArray(customer.blockHistory) ? customer.blockHistory : [];

  const openBlock = [...customer.blockHistory].reverse().find((entry) => entry && !entry.unblockedAt);

  if (openBlock) {
    openBlock.unblockedAt = unblockedAt;
    openBlock.unblockedBy = customer.unblockedBy;
    openBlock.resultingStatus = customer.status;
  }

  refreshCustomerAfterLifecycleChange(customer);
  notifyCustomersAction("El cliente se desbloqueó correctamente.", "success");
}

function refreshCustomerAfterLifecycleChange(customer) {
  closeCustomerLifecycleConfirmation();
  refreshCustomersSummaryData();
  renderCustomersSummary();
  renderCustomersList();
  renderCustomerEditForm(customer);
  setCustomerDetailMode(true, getCustomerDetailType(customer));
}

function showCustomerLifecycleError(message) {
  const error = getElement("customer-lifecycle-error");

  if (error) {
    error.textContent = message;
    error.hidden = false;
  }
}

function getCustomerUnblockedStatus(customerCode) {
  return getCustomerFinalizedServicesCount(customerCode) >= 3 ? "Activo" : "Nuevo";
}

function updateCustomerLifecycleFromServices(customerCode, finalizedService = null) {
  const normalizedCustomerCode = normalizeCustomerIdentifier(customerCode);
  const customer = customersData.customers.find((candidate) =>
    getCustomerStableIdentifiers(candidate).includes(normalizedCustomerCode),
  );

  if (!customer || normalizeCustomerStatus(customer.status) !== "Nuevo") {
    return null;
  }

  if (getCustomerFinalizedServiceCount(customer, finalizedService) < 3) {
    return null;
  }

  customer.status = "Activo";
  customer.activatedAt = new Date().toISOString();
  refreshCustomersSummaryData();
  renderCustomersSummary();
  renderCustomersList();

  return customer;
}

function getCustomerFinalizedServicesCount(customerCode, finalizedService = null) {
  const normalizedCustomerCode = normalizeCustomerIdentifier(customerCode);
  const customer = customersData.customers.find((candidate) =>
    getCustomerStableIdentifiers(candidate).includes(normalizedCustomerCode),
  );
  const customerIdentifiers = customer ? getCustomerStableIdentifiers(customer) : [normalizedCustomerCode].filter(Boolean);

  return getCustomerFinalizedServicesCountByIdentifiers(customerIdentifiers, finalizedService);
}

function getCustomerFinalizedServiceCount(customer, finalizedService = null) {
  return getCustomerFinalizedServicesCountByIdentifiers(getCustomerStableIdentifiers(customer), finalizedService);
}

function getCustomerFinalizedServicesCountByIdentifiers(customerIdentifiers, finalizedService = null) {
  if (!customerIdentifiers.length) {
    return 0;
  }

  const services = getCustomerServicesSource().slice();
  const finalizedServiceId = finalizedService?.serviceId || "";

  if (finalizedService && !services.some((service) => service.serviceId === finalizedServiceId)) {
    services.push(finalizedService);
  }

  return services.filter((service) => isCustomerServiceRelatedToIdentifiers(service, customerIdentifiers) && isCustomerFinalizedService(service)).length;
}

function isCustomerBlockedForNewService(customer) {
  return normalizeCustomerStatus(customer?.status) === "Bloqueado";
}

function getCurrentCustomerUser() {
  return typeof window.ElaraAuth?.getCurrentUser === "function" ? window.ElaraAuth.getCurrentUser() : null;
}

function getCustomerReceivableId(customer) {
  return normalizeCustomerIdentifier(customer?.code || customer?.id);
}

function formatCustomerReceivableMoney(value) {
  if (window.ElaraCash && typeof window.ElaraCash.formatCashMoney === "function") {
    return window.ElaraCash.formatCashMoney(value);
  }

  return new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(Number(value) || 0);
}

function formatCustomerReceivableDate(value) {
  const text = String(value || "").trim();
  const isoMatch = text.match(/^(\d{4})-(\d{2})-(\d{2})/);

  if (!isoMatch) {
    return "Sin informaci\u00f3n";
  }

  return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`;
}

function isCurrentCustomerUserSuperadmin() {
  return getCurrentCustomerUser()?.role === "superadmin";
}

function getCustomerOperationalSummaryFields(customer) {
  return [
    ["Total de servicios", getCustomerDetailTotalServices(customer)],
    ["Último servicio", getCustomerDetailLastService(customer)],
    ["Próximo servicio", getCustomerDetailNextService(customer)],
  ];
}

function getCustomerDetailType(customer) {
  return customer.type === "Empresa" ? "Empresa" : "Particular";
}

function getCustomerDetailDisplayName(customer) {
  if (getCustomerDetailType(customer) === "Empresa") {
    return (
      getCustomerDetailTradeName(customer) ||
      getCustomerDetailCompanyName(customer) ||
      getCustomerDetailOptionalValue(customer.name, "Cliente")
    );
  }

  return `${getCustomerDetailFirstName(customer)} ${getCustomerDetailLastName(customer)}`.trim() || customer.name || "Cliente";
}

function getCustomerDetailFirstName(customer) {
  if (customer.firstName) {
    return customer.firstName;
  }

  const nameParts = getCustomerDetailNameParts(customer);
  return nameParts.firstName;
}

function getCustomerDetailLastName(customer) {
  if (customer.lastName) {
    return customer.lastName;
  }

  const nameParts = getCustomerDetailNameParts(customer);
  return nameParts.lastName;
}

function getCustomerDetailNameParts(customer) {
  const parts = String(customer.name || "").trim().split(/\s+/).filter(Boolean);

  if (!parts.length) {
    return {
      firstName: "No indicado",
      lastName: "No indicado",
    };
  }

  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(" ") || "No indicado",
  };
}

function getCustomerDetailCompanyName(customer) {
  return customer.company || customer.companyName || customer.businessName || customer.name || "";
}

function getCustomerDetailTradeName(customer) {
  if (customer.tradeName) {
    return customer.tradeName;
  }

  if (customer.company && customer.name && customer.name !== customer.company) {
    return customer.name;
  }

  return "";
}

function getCustomerDetailPhoneParts(customer) {
  const rawPhone = String(customer.phone || "").trim().replace(/\s+/g, " ");

  if (customer.countryCode) {
    return {
      countryCode: customer.countryCode,
      phone: rawPhone.replace(customer.countryCode, "").trim() || rawPhone || "No indicado",
    };
  }

  const parts = rawPhone.split(" ").filter(Boolean);

  if (parts[0] && parts[0].startsWith("+")) {
    return {
      countryCode: parts[0],
      phone: parts.slice(1).join(" ") || "No indicado",
    };
  }

  return {
    countryCode: "No indicado",
    phone: rawPhone || "No indicado",
  };
}

function getCustomerDetailNotes(customer) {
  return getCustomerDetailOptionalValue(customer.preferences?.notes, "Sin observaciones.");
}

function getCustomerDetailNeeds(customer) {
  return getCustomerDetailOptionalValue(customer.preferences?.needs, "No indicadas.");
}

function getCustomerDetailTotalServices(customer) {
  const totalServices = getCustomerHistoricalFinalizedServiceCount(customer);

  return formatCustomerServiceCountValue(totalServices);
}

function getCustomerHistoricalFinalizedServiceCount(customer) {
  const customerIdentifiers = getCustomerStableIdentifiers(customer);
  const countedServiceKeys = new Set();
  let total = 0;

  if (customerIdentifiers.length) {
    getCustomerServicesSource()
      .filter((service) => isCustomerServiceRelatedToIdentifiers(service, customerIdentifiers) && isCustomerFinalizedService(service))
      .forEach((service) => {
        countedServiceKeys.add(getCustomerCentralServiceCountKey(service));
        total += 1;
      });
  }

  (customer.history || []).forEach((item) => {
    if (!isCustomerFinalizedHistoryItem(item)) {
      return;
    }

    const centralService = getCustomerRelatedServiceForHistoryItem(item, customer);

    if (centralService) {
      return;
    }

    const legacyKey = getCustomerLegacyServiceCountKey(item);

    if (countedServiceKeys.has(legacyKey)) {
      return;
    }

    countedServiceKeys.add(legacyKey);
    total += 1;
  });

  return total;
}

function isCustomerFinalizedHistoryItem(item) {
  return getCustomerNormalizedServiceStatus(item?.status) === "Finalizado";
}

function getCustomerCentralServiceCountKey(service) {
  return normalizeCustomerIdentifier(service?.serviceId || service?.id) || getCustomerServiceFallbackCountKey(service);
}

function getCustomerLegacyServiceCountKey(item) {
  return normalizeCustomerIdentifier(item?.serviceId || item?.id || item?.number) || getCustomerLegacyServiceFallbackCountKey(item);
}

function getCustomerServiceFallbackCountKey(service) {
  return normalizeCustomerSearchText(
    [
      service?.date,
      service?.time,
      service?.type,
      service?.origin,
      service?.destination,
      service?.price || service?.amount,
    ].join("|"),
  );
}

function getCustomerLegacyServiceFallbackCountKey(item) {
  return normalizeCustomerSearchText([item?.date || item?.dateTime, item?.type, item?.route, item?.amount].join("|"));
}

function formatCustomerServiceCount(customer) {
  const totalServices = getCustomerServiceCount(customer);

  return formatCustomerServiceCountValue(totalServices);
}

function formatCustomerUpcomingServiceCount(customer) {
  return formatCustomerServiceCountValue(getCustomerUpcomingServiceCount(customer));
}

function formatCustomerServiceCountValue(count) {
  return `${count} ${count === 1 ? "servicio" : "servicios"}`;
}

function getCustomerServiceCount(customer) {
  const customerIdentifiers = getCustomerStableIdentifiers(customer);

  if (!customerIdentifiers.length) {
    return 0;
  }

  return getCustomerServicesSource().filter((service) => isCustomerServiceRelatedToIdentifiers(service, customerIdentifiers)).length;
}

function getCustomerUpcomingServiceCount(customer) {
  const customerIdentifiers = getCustomerStableIdentifiers(customer);

  if (!customerIdentifiers.length) {
    return 0;
  }

  return getCustomerServicesSource().filter((service) => isCustomerServiceRelatedToIdentifiers(service, customerIdentifiers) && isCustomerUpcomingService(service)).length;
}

function isCustomerServiceRelatedToIdentifiers(service, customerIdentifiers) {
  return getCustomerServiceStableIdentifiers(service).some((serviceIdentifier) => customerIdentifiers.includes(serviceIdentifier));
}

function isCustomerUpcomingService(service) {
  return (
    CUSTOMER_UPCOMING_SERVICE_STATUSES.includes(getCustomerNormalizedServiceStatus(service?.status)) &&
    isCustomerServiceScheduledInFuture(service)
  );
}

function isCustomerFinalizedService(service) {
  return getCustomerNormalizedServiceStatus(service?.status) === "Finalizado";
}

function getCustomerNormalizedServiceStatus(status) {
  const normalizedStatus = normalizeCustomerSearchText(status).replace(/-/g, " ");
  const statusesByName = {
    pendiente: "Pendiente",
    confirmado: "Confirmado",
    "en curso": "En curso",
    finalizado: "Finalizado",
    completado: "Finalizado",
    completed: "Finalizado",
    cancelado: "Cancelado",
    "no show": "No show",
    "no realizado": "No realizado",
  };

  return statusesByName[normalizedStatus] || String(status || "").trim();
}

function isCustomerServiceScheduledInFuture(service) {
  const serviceDateTime = getCustomerServiceDateTime(service);
  const referenceDate = getCustomerOperationalReferenceDate();

  return Boolean(serviceDateTime && serviceDateTime.getTime() > referenceDate.getTime());
}

function getCustomerOperationalReferenceDate() {
  return new Date();
}

function getCustomerServiceDateTime(service) {
  const rawDate = String(service?.date || "").trim();
  const rawTime = String(service?.time || "").trim();

  if (!rawDate) {
    return null;
  }

  const dateParts = rawDate.includes("/")
    ? rawDate.split("/").map((part) => Number(part))
    : rawDate.split("-").map((part) => Number(part));
  const [hours = 0, minutes = 0] = rawTime.split(":").map((part) => Number(part));
  const parsedDate = rawDate.includes("/")
    ? new Date(dateParts[2], dateParts[1] - 1, dateParts[0], hours, minutes)
    : new Date(dateParts[0], dateParts[1] - 1, dateParts[2], hours, minutes);

  return Number.isNaN(parsedDate.getTime()) ? null : parsedDate;
}

function getCustomerStableIdentifiers(customer) {
  return [customer?.code, customer?.customerCode, customer?.id].map(normalizeCustomerIdentifier).filter(Boolean);
}

function getCustomerServiceStableIdentifiers(service) {
  return [
    service?.customerCode,
    service?.customerId,
    service?.clientCode,
    service?.customer?.code,
    service?.customer?.customerCode,
    service?.customer?.id,
  ]
    .map(normalizeCustomerIdentifier)
    .filter(Boolean);
}

function getCustomerServicesSource() {
  if (window.ElaraServices && typeof window.ElaraServices.reconcileExpiredServices === "function") {
    window.ElaraServices.reconcileExpiredServices();
  }

  return window.ElaraServicesMock?.services || [];
}

function normalizeCustomerIdentifier(value) {
  return String(value || "").trim();
}

function getCustomerDetailLastService(customer) {
  return getCustomerDetailOptionalValue(customer.lastService, "Sin servicios realizados");
}

function getCustomerDetailNextService(customer) {
  const nextService = getCustomerNextServiceFromCentralSource(customer);

  if (nextService) {
    return formatCustomerNextServiceDetail(nextService);
  }

  if (!isCustomerCentralServicesSourceAvailable()) {
    warnCustomerNextServiceLegacyFallback();
    return getCustomerDetailOptionalValue(customer.nextService, "Sin servicios próximos");
  }

  return "Sin servicios próximos";
}

function getCustomerNextServiceFromCentralSource(customer) {
  if (!isCustomerCentralServicesSourceAvailable()) {
    return null;
  }

  const relatedServices = window.ElaraServicesMock.services.filter((service) => isCustomerServiceRelatedToCustomer(service, customer));
  const inProgressServices = relatedServices
    .filter((service) => getCustomerNormalizedServiceStatus(service?.status) === "En curso")
    .sort(compareCustomerServicesChronologically);

  if (inProgressServices.length) {
    return inProgressServices[0];
  }

  const referenceDate = getCustomerOperationalReferenceDate();

  return (
    relatedServices
      .filter((service) => isCustomerServiceEligibleAsNext(service, referenceDate))
      .sort(compareCustomerServicesChronologically)[0] || null
  );
}

function isCustomerServiceRelatedToCustomer(service, customer) {
  const customerId = normalizeCustomerIdentifier(customer?.id);
  const serviceCustomerId = normalizeCustomerIdentifier(service?.customerId);

  if (customerId && serviceCustomerId) {
    return customerId === serviceCustomerId;
  }

  return isCustomerServiceRelatedToIdentifiers(service, getCustomerStableIdentifiers(customer));
}

function isCustomerServiceEligibleAsNext(service, referenceDate) {
  const status = getCustomerNormalizedServiceStatus(service?.status);
  const serviceDateTime = getCustomerServiceDateTime(service);

  return (
    !CUSTOMER_NEXT_SERVICE_CLOSED_STATUSES.includes(status) &&
    serviceDateTime &&
    serviceDateTime.getTime() > referenceDate.getTime()
  );
}

function compareCustomerServicesChronologically(a, b) {
  const aTime = getCustomerServiceDateTime(a)?.getTime() ?? Number.MAX_SAFE_INTEGER;
  const bTime = getCustomerServiceDateTime(b)?.getTime() ?? Number.MAX_SAFE_INTEGER;

  if (aTime !== bTime) {
    return aTime - bTime;
  }

  return normalizeCustomerIdentifier(a?.serviceId || a?.id).localeCompare(normalizeCustomerIdentifier(b?.serviceId || b?.id));
}

function formatCustomerNextServiceDetail(service) {
  const serviceId = normalizeCustomerIdentifier(service?.serviceId || service?.id) || "Servicio sin ID";
  const date = getCustomerDetailOptionalValue(service?.date, "Sin fecha");
  const time = getCustomerDetailOptionalValue(service?.time, "Sin hora");
  const type = getCustomerDetailOptionalValue(service?.type, "Sin tipo");
  const route = formatCustomerNextServiceRoute(service);
  const displayStatus = getCustomerCentralServiceDisplayStatus(service);

  return [serviceId, `${date} ${time}`.trim(), type, route, displayStatus].filter(Boolean).join(" - ");
}

function formatCustomerNextServiceRoute(service) {
  const origin = String(service?.origin || "").trim();
  const destination = String(service?.destination || "").trim();

  if (origin && destination) {
    return `${origin} a ${destination}`;
  }

  return origin || destination || "Ruta no indicada";
}

function getCustomerCentralServiceDisplayStatus(service) {
  const getDisplayStatus = window.ElaraServices?.getServiceDisplayStatus;

  return typeof getDisplayStatus === "function" ? getDisplayStatus(service) : service?.status || "";
}

function isCustomerCentralServicesSourceAvailable() {
  return Array.isArray(window.ElaraServicesMock?.services);
}

function warnCustomerNextServiceLegacyFallback() {
  if (hasWarnedCustomerNextServiceLegacyFallback) {
    return;
  }

  console.warn("[ELARA] Clientes usa customer.nextService como fallback temporal porque la fuente central de servicios no esta disponible.");
  hasWarnedCustomerNextServiceLegacyFallback = true;
}

function getCustomerDetailOptionalValue(value, emptyText) {
  return value === null || value === undefined || String(value).trim() === "" ? emptyText : value;
}

function getCustomerListDisplayName(customer) {
  return getCustomerDetailDisplayName(customer);
}

function getCustomerDetailCustomer() {
  if (customerDetailCustomerIndex === null) {
    return null;
  }

  return customersData.customers[customerDetailCustomerIndex] || null;
}

function closeCustomerDetailModal() {
  const modal = getElement(CUSTOMER_DETAIL_MODAL_ID);

  if (modal) {
    modal.hidden = true;
  }

  customerDetailCustomerIndex = null;
  clearCustomerEditValidation();
  closeCustomerLifecycleConfirmation();
  setCustomerDetailMode(false);
}

function setCustomerDetailMode(isEditing, customerType = "") {
  const viewActions = getElement("customer-detail-view-actions");
  const editActions = getElement("customer-detail-edit-actions");

  if (viewActions) {
    viewActions.hidden = isEditing;
  }

  if (editActions) {
    editActions.hidden = !isEditing;
  }

  if (isEditing) {
    setText("customer-detail-modal-title", customerType === "Empresa" ? "Editar cliente empresa" : "Editar cliente particular");
    setText(
      "customer-detail-description",
      customerType === "Empresa"
        ? "Actualiza los datos propios del cliente empresa."
        : "Actualiza los datos propios del cliente particular.",
    );
  }
}

function isCustomerDetailEditing() {
  const editActions = getElement("customer-detail-edit-actions");

  return Boolean(editActions && !editActions.hidden);
}

function openCustomerHistoryModal(customerIndex) {
  const customer = customersData.customers[Number(customerIndex)];

  if (!customer) {
    return;
  }

  customerHistoryCustomerIndex = Number(customerIndex);
  renderCustomerHistoryModalContent(customer);

  const modal = getElement("customer-history-modal");

  if (modal) {
    modal.hidden = false;
  }
}

function renderCustomerHistoryModalContent(customer) {
  setText("history-customer-code", customer.code);
  setText("history-customer-name", customer.name);
  setText("history-customer-rating", getCustomerRatingLabel(customer));
  setText("history-customer-total", getCustomerDetailTotalServices(customer));

  const historyList = getElement("customer-history-list");
  const upcomingList = getElement("customer-upcoming-list");

  historyList.innerHTML = renderHistoryItems(customer.history, customer);
  upcomingList.innerHTML = renderUpcomingItems(customer.upcoming, customer);
}

// =========================
// Render de historial
// =========================

function renderHistoryItems(items, customer) {
  if (!items.length) {
    return '<li class="customer-history-item"><span>Sin servicios anteriores</span></li>';
  }

  return items
    .map(
      (item) => {
        const status = getCustomerServiceDisplayStatus(item, customer);

        return `
        <li class="customer-history-item">
          <time>${escapeHtml(item.date)}</time>
          <strong>${escapeHtml(item.type)}</strong>
          <span>${escapeHtml(item.route)}</span>
          <span>${escapeHtml(item.amount || "Sin importe")}</span>
          <small class="status-pill ${escapeHtml(getCustomerServiceDisplayStatusClass(status))}">${escapeHtml(status)}</small>
        </li>
      `;
      },
    )
    .join("");
}

function renderUpcomingItems(items, customer) {
  if (!items.length) {
    return '<li class="customer-history-item"><span>Sin servicios programados</span></li>';
  }

  return items
    .map(
      (item) => {
        const status = getCustomerServiceDisplayStatus(item, customer);

        return `
        <li class="customer-history-item">
          <time>${escapeHtml(item.dateTime)}</time>
          <strong>${escapeHtml(item.type)}</strong>
          <span>${escapeHtml(item.route)}</span>
          <small class="status-pill ${escapeHtml(getCustomerServiceDisplayStatusClass(status))}">${escapeHtml(status)}</small>
        </li>
      `;
      },
    )
    .join("");
}

function getCustomerServiceDisplayStatus(item, customer) {
  const service = getCustomerRelatedServiceForHistoryItem(item, customer);
  const getDisplayStatus = window.ElaraServices?.getServiceDisplayStatus;

  if (service && typeof getDisplayStatus === "function") {
    return getDisplayStatus(service);
  }

  return service?.status || getCustomerFallbackServiceDisplayStatus(item?.status);
}

function getCustomerFallbackServiceDisplayStatus(status) {
  return normalizeCustomerSearchText(status) === "pendiente" ? "Por asignar" : status || "";
}

function getCustomerServiceDisplayStatusClass(status) {
  const statusClassByName = {
    "Por asignar": "status--warning",
    "Por aceptar": "status--warning",
    Confirmado: "status--success",
    "En curso": "status--info",
    "Reasignaci\u00f3n requerida": "status--warning",
    Finalizado: "status--success",
    Cancelado: "status--danger",
    "No show": "status--warning",
    "No realizado": "status--neutral",
  };

  return statusClassByName[status] || "status--neutral";
}

function getCustomerRelatedServiceForHistoryItem(item, customer) {
  const customerIdentifiers = getCustomerStableIdentifiers(customer);

  if (!item || !customerIdentifiers.length) {
    return null;
  }

  const itemServiceId = normalizeCustomerIdentifier(item.serviceId || item.id || item.number);

  return (
    getCustomerServicesSource().find((service) => {
      if (!isCustomerServiceRelatedToIdentifiers(service, customerIdentifiers)) {
        return false;
      }

      if (itemServiceId) {
        return normalizeCustomerIdentifier(service.serviceId || service.id) === itemServiceId;
      }

      return isCustomerServiceMatchingHistoryItem(service, item);
    }) || null
  );
}

function isCustomerServiceMatchingHistoryItem(service, item) {
  return (
    normalizeCustomerSearchText(service.type) === normalizeCustomerSearchText(item.type) &&
    isCustomerServiceDateMatchingHistoryItem(service, item) &&
    isCustomerServiceRouteMatchingHistoryItem(service, item)
  );
}

function isCustomerServiceDateMatchingHistoryItem(service, item) {
  const serviceDateParts = getCustomerServiceDateParts(service.date);
  const itemDateParts = getCustomerServiceDateParts(item.dateTime || item.date);

  if (!serviceDateParts || !itemDateParts) {
    return false;
  }

  const sameDate =
    serviceDateParts.day === itemDateParts.day &&
    serviceDateParts.month === itemDateParts.month &&
    (!itemDateParts.year || serviceDateParts.year === itemDateParts.year);

  if (!sameDate) {
    return false;
  }

  const itemTime = getCustomerServiceTimeFromText(item.dateTime || item.time);

  return !itemTime || itemTime === String(service.time || "").trim();
}

function getCustomerServiceDateParts(value) {
  const text = String(value || "");
  const slashMatch = text.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/);
  const dashMatch = text.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);

  if (slashMatch) {
    return {
      day: Number(slashMatch[1]),
      month: Number(slashMatch[2]),
      year: slashMatch[3] ? Number(slashMatch[3]) : null,
    };
  }

  if (dashMatch) {
    return {
      day: Number(dashMatch[3]),
      month: Number(dashMatch[2]),
      year: Number(dashMatch[1]),
    };
  }

  return null;
}

function getCustomerServiceTimeFromText(value) {
  const match = String(value || "").match(/(\d{1,2}):(\d{2})/);

  return match ? `${match[1].padStart(2, "0")}:${match[2]}` : "";
}

function isCustomerServiceRouteMatchingHistoryItem(service, item) {
  const routeText = normalizeCustomerSearchText(item.route);

  if (!routeText) {
    return true;
  }

  return (
    routeText.includes(normalizeCustomerSearchText(service.origin)) &&
    routeText.includes(normalizeCustomerSearchText(service.destination))
  );
}

// =========================
// Utilidades internas
// =========================

function getElement(id) {
  return document.getElementById(id);
}

function closeNewCustomerModal() {
  const modal = getElement(NEW_CUSTOMER_MODAL_ID);

  if (modal) {
    modal.hidden = true;
  }

  resetNewCustomerForm();
}

function resetNewCustomerForm() {
  selectedNewCustomerType = "";
  pendingNewCustomerType = "";
  newCustomerDuplicateCustomer = null;
  clearNewCustomerFields();
  clearNewCustomerValidation();
  renderNewCustomerDuplicateNotice(null);
  updateNewCustomerTypeControls();
  showNewCustomerTypeConfirmation(false);
}

function clearNewCustomerFields() {
  const form = getElement("new-customer-form");

  if (!form) {
    return;
  }

  form.querySelectorAll("input[type='text'], input[type='tel'], input[type='email'], textarea").forEach((field) => {
    field.value = "";
  });
  form.querySelectorAll("select").forEach((select) => {
    select.value = "Activo";
  });

  const countryCode = getElement("new-customer-country-code");
  const companyCountryCode = getElement("new-customer-company-country-code");

  if (countryCode) {
    countryCode.value = "+34";
  }

  if (companyCountryCode) {
    companyCountryCode.value = "+34";
  }
}

function updateNewCustomerTypeControls() {
  document.querySelectorAll("[data-new-customer-type]").forEach((input) => {
    input.checked = input.value === selectedNewCustomerType;
  });
  document.querySelectorAll("[data-new-customer-section]").forEach((section) => {
    section.hidden = section.dataset.newCustomerSection !== selectedNewCustomerType;
  });

  const actions = getElement("new-customer-actions");
  const closeButton = getElement("new-customer-close-button");

  if (actions) {
    actions.hidden = !selectedNewCustomerType;
  }

  if (closeButton) {
    closeButton.hidden = Boolean(selectedNewCustomerType);
  }

  updateNewCustomerDescription();
}

function updateNewCustomerDescription() {
  const description = getElement("new-customer-description");

  if (!description) {
    return;
  }

  if (selectedNewCustomerType === "Particular") {
    description.textContent = "Completa los datos del cliente particular.";
    return;
  }

  if (selectedNewCustomerType === "Empresa") {
    description.textContent = "Completa los datos del cliente empresa.";
    return;
  }

  description.textContent = "Selecciona el tipo de cliente para continuar.";
}

function showNewCustomerTypeConfirmation(isVisible) {
  const confirmation = getElement("new-customer-type-confirm");

  if (confirmation) {
    confirmation.hidden = !isVisible;
  }
}

function hasNewCustomerFormData() {
  const section = document.querySelector(`[data-new-customer-section="${selectedNewCustomerType}"]`);

  if (!section) {
    return false;
  }

  return Array.from(section.querySelectorAll("input, textarea")).some((field) => {
    const value = field.value.trim();

    if (!value) {
      return false;
    }

    return !["new-customer-country-code", "new-customer-company-country-code"].includes(field.id) || value !== "+34";
  });
}

function getCustomerInputValue(id) {
  const element = getElement(id);

  return element ? element.value.trim() : "";
}

function clearNewCustomerValidation() {
  const form = getElement("new-customer-form");

  if (!form) {
    return;
  }

  form.querySelectorAll(".field--invalid").forEach((field) => {
    field.classList.remove("field--invalid");
  });
}

function markNewCustomerFieldInvalid(fieldId) {
  const field = getElement(fieldId)?.closest(".field");

  if (field) {
    field.classList.add("field--invalid");
  }
}

function clearCustomerEditValidation() {
  const form = getElement("customer-detail-edit-form");

  if (!form) {
    return;
  }

  form.querySelectorAll(".field--invalid").forEach((field) => {
    field.classList.remove("field--invalid");
  });
}

function markCustomerEditFieldInvalid(fieldId) {
  const field = getElement(fieldId)?.closest(".field");

  if (field) {
    field.classList.add("field--invalid");
  }
}

function isNewCustomerEmailValid(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function normalizeNewCustomerName(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/(^|[\s-])([^\s-])/g, (match, separator, character) => `${separator}${character.toUpperCase()}`);
}

function getCustomerRatingLabel(customer) {
  return typeof customer.rating === "number" ? `${customer.rating} / 100` : customer.rating || "Sin valoración";
}

function updateCustomersSummaryMetric(label, value) {
  const metric = customersData.summary.find((item) => item.label === label);

  if (metric) {
    metric.value = String(value);
  }
}

function notifyCustomersAction(message, type = "info") {
  if (window.ElaraNotifications && typeof window.ElaraNotifications.showToast === "function") {
    window.ElaraNotifications.showToast(message, type);
  } else if (typeof window.showToast === "function") {
    window.showToast(message, type);
  }
}

function initCustomersFilterControls() {
  const clearButton = document.querySelector("[data-customers-clear]");
  const filterMenu = clearButton?.closest(".customer-filter__menu");

  if (!clearButton || !filterMenu || filterMenu.dataset.customersFiltersReady) {
    return;
  }

  filterMenu.dataset.customersFiltersReady = "true";
  filterMenu.addEventListener("change", renderCustomersList);

  clearButton.addEventListener("click", () => {
    filterMenu.querySelectorAll('input[type="checkbox"]').forEach((input) => {
      input.checked = false;
    });
    renderCustomersList();
  });
}

function initCustomersSearchControls() {
  const searchInput = getElement("customers-search");

  if (!searchInput || searchInput.dataset.customersSearchReady) {
    return;
  }

  searchInput.dataset.customersSearchReady = "true";
  searchInput.addEventListener("input", renderCustomersList);
  searchInput.addEventListener("search", renderCustomersList);
}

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

window.ElaraCustomers = {
  initCustomers,
  showCustomers,
  openCustomerDetailByCode,
  getCustomerCreationStatuses,
  getCustomerCreationCustomers,
  validateCustomerCreationData,
  buildCustomerCreationRecord: buildNewCustomerRecord,
  addCustomerCreationRecord,
  findCustomerCreationDuplicate,
  getCustomerCreationDisplayName: getCustomerListDisplayName,
  normalizeCustomerStatus,
  isCustomerBlockedForNewService,
  updateCustomerLifecycleFromServices,
};

// Presentation only: identity, filtering, paging and detail guards remain owned by OperationalData.
let operationalCustomersElements;
let operationalCustomerCreateButton;
let operationalCustomerCreateObserver;
let operationalCustomerCreateCurrent = () => false;
function placeOperationalCustomerCreate(panel, isCurrent) {
  const view = document.getElementById('clientes');
  operationalCustomerCreateCurrent = isCurrent;
  operationalCustomerCreateButton ||= panel.querySelector('[data-catalog-action="customerCreate"]');
  const allowed = () => operationalCustomerCreateCurrent() && !view.hidden &&
    Boolean(window.ElaraAuth?.getCurrentUser?.()) &&
    ['administrativo','superadmin'].includes(window.ElaraAuth?.getActiveContext?.());
  document.querySelector('.header__actions').appendChild(operationalCustomerCreateButton);
  operationalCustomerCreateButton.hidden = !allowed();
  operationalCustomerCreateButton.onclick = () => {
    if (allowed()) return window.ElaraCatalogAdmin.open('customers', 'customerCreate');
  };
  if (!operationalCustomerCreateObserver && window.MutationObserver) {
    operationalCustomerCreateObserver = new window.MutationObserver(() => {
      operationalCustomerCreateButton.hidden = !allowed();
    });
    operationalCustomerCreateObserver.observe(view, {attributes:true, childList:true, subtree:true});
  }
}
let operationalCustomerDialog = null;
let operationalCustomerHistory = null;
let operationalCustomersRefreshRows = null;
let operationalCustomerSessionBound = false;
function bindOperationalCustomerSession() {
  if(operationalCustomerSessionBound)return;
  operationalCustomerSessionBound=true;
  window.addEventListener('elara:auth-session-updated',()=>{
    if(operationalCustomerDialog?.scope!==operationalCustomerScope())closeOperationalCustomerDetail(false);

  });
}
const operationalCustomerServiceLabels = {pending:'Pendiente',confirmed:'Confirmado',in_progress:'En curso',completed:'Finalizado',cancelled:'Cancelado',no_show:'No presentado',not_performed:'No realizado'};
const operationalCustomerDate = new Intl.DateTimeFormat('es-ES', {timeZone:'Europe/Madrid',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function operationalCustomerScope() {
  const user=window.ElaraAuth?.getCurrentUser?.();
  return JSON.stringify([user?.id,user?.supabaseUserId,user?.appSessionId,window.ElaraAuth?.getActiveContext?.()]);
}
async function openOperationalCustomerService(id, history) {
  const services=window.ElaraServices;
  if(!history.current()||!history.rows?.some(row=>row.id===id)||!services?.openOperationalDetail)return;
  history.service?.observer?.disconnect();
  const transition={scope:operationalCustomerScope(),scroll:document.getElementById('customer-history-content').scrollTop};
  history.service=transition;
  history.modal.hidden=true;
  const modal=document.getElementById('service-summary-modal');
  const current=()=>operationalCustomerHistory===history&&history.service===transition&&
    transition.scope===operationalCustomerScope()&&history.current();
  const resume=()=>{
    transition.observer?.disconnect();
    if(!current())return;
    history.modal.hidden=false;
    history.service=null;
    document.getElementById('customer-history-content').scrollTop=transition.scroll;
    history.modal.querySelector(`[data-customer-service-id="${id}"]`)?.focus?.({preventScroll:true});
  };
  transition.observer=new window.MutationObserver(()=>{
    if(!current()){
      transition.observer.disconnect();
      if(history.service===transition){history.service=null;services.closeOperationalDetail();}
      return;
    }
    if(modal.hidden&&!document.querySelector('.modal-backdrop:not([hidden])'))resume();
  });
  transition.observer.observe(document.body,{attributes:true,attributeFilter:['hidden'],childList:true,subtree:true});
  try {
    await services.openOperationalDetail(id,{viewId:'clientes',isCurrent:current,onClose:reason=>{
      if(['navigation','invalidated'].includes(reason)){
        transition.observer.disconnect();
        if(operationalCustomerHistory===history&&history.service===transition)closeOperationalCustomerDetail(false);
      } else if(reason==='close'&&current()&&!document.querySelector('.modal-backdrop:not([hidden])'))resume();
    }});
    if(current()&&modal.hidden&&!document.querySelector('.modal-backdrop:not([hidden])'))resume();
  } catch(_){
    if(current()){
      services.closeOperationalDetail();resume();
      document.getElementById('customer-history-status').textContent='No se pudo abrir el detalle del servicio. Puedes reintentar desde Detalle.';
    }
  }
}
function renderCustomerAuthorizedContacts(contacts, op) {
  return contacts.map(contact => {
    const person = op.getCollection('persons').find(p => p.id === contact.person_id);
    return renderCustomerDetailSection(person ? op.personName(person.id) : 'Contacto no disponible',
      [['Función',contact.role_label],['Estado',contact.status==='active'?'Activo':contact.status==='inactive'?'Inactivo':'No disponible'],['Principal',contact.status==='active'&&contact.is_primary?'Sí':'No'],
       ['Teléfono',person?.phone],['Correo electrónico',person?.contact_email]]);
  }).join('');
}
function closeOperationalCustomerHistory() {
  const state = operationalCustomerHistory;
  if (!state) return;
  operationalCustomerHistory = null;
  if(state.service){state.service.observer?.disconnect();state.service=null;window.ElaraServices?.closeOperationalDetail?.();}
  state.observer?.disconnect();
  state.modal.hidden = true;
  if (operationalCustomerDialog) operationalCustomerDialog.history = false;
  for (const id of ['customer-history-list','customer-upcoming-list','customer-unsuccessful-list','customer-history-status','history-customer-code','history-customer-name','history-customer-total']) document.getElementById(id).replaceChildren();
  delete state.modal.dataset.customerId;
}
async function openOperationalCustomerHistory(detail) {
  if (operationalCustomerDialog !== detail || !detail.isCurrent()) return;
  closeOperationalCustomerHistory();
  const modal = document.getElementById('customer-history-modal');
  const state = {modal, detail}; operationalCustomerHistory = state;
  detail.history = true; detail.modal.hidden = true; modal.hidden = false;
  modal.dataset.customerId = detail.row.id;
  const current = () => operationalCustomerHistory===state && operationalCustomerDialog===detail && (!modal.hidden || state.service) &&
    detail.isCurrent() && !document.getElementById('clientes').hidden;
  state.current = current;
  document.getElementById('history-customer-code').textContent = detail.row.human_code;
  document.getElementById('history-customer-name').textContent = window.ElaraOperationalData.customerName(detail.row);
  document.getElementById('customer-history-status').textContent = 'Cargando servicios vinculados…';
  const retry = modal.querySelector('[data-customer-history-retry]'); retry.hidden = true;
  modal.onclick = event => {
    if(modal.hidden)return;
    const service = event.target.closest('[data-customer-service-id]');
    if (service) { event.stopPropagation(); if(current()) openOperationalCustomerService(service.dataset.customerServiceId,state); }
    else if(event.target.closest('[data-customer-history-retry]')) { event.stopPropagation(); if(current()) void openOperationalCustomerHistory(detail); }
    else if(event.target.closest('[data-customer-history-back]')) {
      event.stopPropagation(); if(!current()) return;
      detail.modal.hidden = false; closeOperationalCustomerHistory(); detail.modal.querySelector('[data-modal-close]').focus?.({preventScroll:true});
    } else if(event.target===modal || event.target.closest('[data-modal-close]')) {
      event.stopPropagation(); closeOperationalCustomerDetail();
    }
  };
  modal.onkeydown = event => { if(event.key==='Escape'&&!modal.hidden&&!state.service){event.stopPropagation();closeOperationalCustomerDetail();} };
  if(window.MutationObserver){state.observer=new window.MutationObserver(()=>{
    if(operationalCustomerHistory===state&&!current())closeOperationalCustomerDetail(false);
  });state.observer.observe(modal,{attributes:true,attributeFilter:['hidden']});}
  try {
    const op=window.ElaraOperationalData;
    await op.loadIdentity({tables:['persons','companies','customers','drivers','vehicles','services']});
    if(!current())return;
    if(!op.getCollection('customers').some(c=>c.id===detail.row.id))throw Error('Cliente no accesible.');
    const rows=(await op.readAll('services','id',{column:'customer_id',values:[detail.row.id]}))
      .filter(r=>r.customer_id===detail.row.id&&!r.deleted_at&&op.isOperationalRecord(r));
    if(!current())return;
    const ids=rows.map(r=>r.id),locations=[];
    for(let i=0;i<ids.length;i+=100){locations.push(...await op.readAll('service_locations','id',{column:'service_id',values:ids.slice(i,i+100)}));if(!current())return;}
    op.indexRecords({locations});
    const groups={upcoming:[],previous:[],unsuccessful:[]},now=Date.now();
    for(const row of rows){
      const terminal=['completed','cancelled','no_show','not_performed'].includes(row.operational_status);
      const group=['cancelled','no_show','not_performed'].includes(row.operational_status)?'unsuccessful':
        row.operational_status==='in_progress'||(!terminal&&Date.parse(row.scheduled_start_at)>=now)?'upcoming':'previous';
      groups[group].push(row);
    }
    state.rows=rows;
    for(const [group,id] of [['upcoming','customer-upcoming-list'],['previous','customer-history-list'],['unsuccessful','customer-unsuccessful-list']]){
      groups[group].sort((a,b)=>{
        const difference=(Date.parse(a.scheduled_start_at)||0)-(Date.parse(b.scheduled_start_at)||0);
        return (group==='upcoming'?difference:-difference)||String(a.id).localeCompare(String(b.id));
      });
      document.getElementById(id).innerHTML=groups[group].length?groups[group].map(row=>{
        const route=type=>{const matches=locations.filter(l=>l.service_id===row.id&&l.location_type===type&&op.isOperationalRecord(l));return matches.length===1?(matches[0].label||matches[0].address||'No disponible'):'No disponible';};
        const date=Date.parse(row.scheduled_start_at);
        return `<li class="customer-history-item" data-customer-history-service="${escapeHtml(row.id)}"><div><strong>${escapeHtml(row.human_code||row.id)}</strong><p>${Number.isFinite(date)?escapeHtml(operationalCustomerDate.format(new Date(date))):'Fecha no disponible'} · ${escapeHtml(operationalCustomerServiceLabels[row.operational_status]||'Estado no disponible')}</p><p>${escapeHtml(route('origin'))} → ${escapeHtml(route('destination'))}</p></div><button type="button" class="button button--compact button--muted" data-customer-service-id="${escapeHtml(row.id)}">Detalle</button></li>`;
      }).join(''):'<li role="status">No hay servicios accesibles en este grupo.</li>';
    }
    document.getElementById('history-customer-total').textContent=String(rows.length);
    document.getElementById('customer-history-status').textContent=rows.length?'Servicios vinculados · Fechas en Europe/Madrid.':'No hay servicios vinculados accesibles.';
  } catch(_){if(current()){
    for(const id of ['customer-upcoming-list','customer-history-list','customer-unsuccessful-list'])document.getElementById(id).replaceChildren();
    document.getElementById('customer-history-status').textContent='No se pudo consultar el historial de servicios.';retry.hidden=false;
  }}finally{if(operationalCustomerHistory===state&&!current())closeOperationalCustomerDetail(false);}
}
function closeOperationalCustomerDetail(restoreFocus = true) {
  const state = operationalCustomerDialog;
  if (!state) return;
  operationalCustomerDialog = null;
  closeOperationalCustomerHistory();
  state.observer?.disconnect();
  state.modal.hidden = true;
  delete state.modal.dataset.customerId;
  state.modal.querySelector('#customer-detail-content').replaceChildren();
  state.modal.querySelector('#customer-detail-operational-actions').replaceChildren();
  state.modal.querySelector('#customer-detail-operational-actions').hidden=false;
  state.modal.querySelector('#customer-detail-modal-title').textContent = 'Cliente';
  state.modal.querySelector('#customer-detail-description').textContent = '';
  if (restoreFocus && state.previous?.isConnected) state.previous.focus?.({preventScroll:true});
}
async function openOperationalCustomerDetail(row, {isCurrent}) {
  if (!row || !isCurrent()) return;
  const previous = document.activeElement;
  closeOperationalCustomerDetail(false);
  const op = window.ElaraOperationalData;
  const modal = document.getElementById('customer-detail-modal');
  const body = modal.querySelector('#customer-detail-content');
  const actions = modal.querySelector('#customer-detail-operational-actions');
  const state = {modal, previous, row, isCurrent, scope:operationalCustomerScope()};
  bindOperationalCustomerSession();
  operationalCustomerDialog = state;
  const current = () => operationalCustomerDialog === state && (!modal.hidden || state.history) && isCurrent() && state.scope===operationalCustomerScope() &&
    !document.getElementById('clientes').hidden;
  modal.dataset.customerId = row.id;
  modal.querySelector('#customer-detail-modal-title').textContent = row.human_code || 'Cliente';
  modal.querySelector('#customer-detail-description').textContent = 'Cargando ficha de cliente…';
  body.innerHTML = '<p role="status">Cargando detalle real…</p>';
  body.scrollTop = 0;
  modal.hidden = false;
  // Assignment replaces handlers on every opening; no legacy initializer is enabled.
  modal.onclick = event => {
    if(modal.hidden)return;
    if(state.editor){event.stopPropagation();if(event.target===modal||event.target.closest('[data-modal-close]'))customerProfileClose(state,()=>closeOperationalCustomerDetail());return;}
    if(event.target.closest('[data-customer-profile-edit]')){event.stopPropagation();if(current()&&customerProfileEditAllowed(state))void openCustomerProfileEdit(state,current);return;}
    if (event.target.closest('[data-customer-operational-history]')) { event.stopPropagation(); void openOperationalCustomerHistory(state); return; }
    if (event.target.closest('[data-customer-detail-retry]')) { event.stopPropagation(); void openOperationalCustomerDetail(row, {isCurrent}); return; }
    if (event.target.closest('[data-customer-contacts]')) {
      event.stopPropagation();
      if(current())void window.ElaraCatalogAdmin.openContacts(row.id,{isCurrent:current,refreshDetail:()=>openOperationalCustomerDetail(row,{isCurrent})});
      return;
    }
    const action = event.target.closest('[data-catalog-action]');
    if (action) {
      event.stopPropagation();
      if (current() && action.dataset.catalogAction==='customerStatus') {
        const openStatus=()=>window.ElaraCatalogAdmin.openCustomerStatus(row.id,{container:body,isCurrent:current,
          refresh:async({uncertain,beforeOpen}={})=>{
            if(!current()||!operationalCustomersRefreshRows)throw Error('Contexto invalidado');
            await operationalCustomersRefreshRows(current);
            if(!current())throw Error('Contexto invalidado');
            const fresh=op.getCollection('customers').find(c=>c.id===row.id);if(!fresh)throw Error('Cliente no disponible');
            beforeOpen?.();
            await openOperationalCustomerDetail(fresh,{isCurrent:state.isCurrent});
            const next=operationalCustomerDialog;
            if(next?.row.id!==row.id||next.scope!==state.scope||!state.isCurrent())throw Error('Contexto invalidado');
            if(body.querySelector('[role="alert"]')){
              const warning=document.createElement('p');warning.setAttribute('role','status');warning.textContent=uncertain?'No se pudo completar la comprobación. Reintenta la lectura.':'Cambio confirmado; la ficha no pudo actualizarse. Reintenta solo la lectura.';body.prepend(warning);throw Error('Recarga de ficha pendiente');
            }
            const note=document.createElement('p');note.setAttribute('role','status');note.textContent=uncertain?'Estado actual comprobado. El envío anterior no se repetirá automáticamente.':'Cambio confirmado. Ficha, listado y contadores actualizados.';body.prepend(note);
            if(uncertain){const button=modal.querySelector('[data-catalog-action="customerStatus"]');if(button)await modal.onclick({target:button,stopPropagation(){}});}
          }});
        return openStatus();
      } else if (current()) void window.ElaraCatalogAdmin.open('customers', action.dataset.catalogAction, row.id);
    } else if (event.target === modal || event.target.closest('[data-modal-close]')) {
      event.stopPropagation();
      closeOperationalCustomerDetail();
    }
  };
  modal.onkeydown = event => {
    if(modal.hidden)return;
    if (event.key === 'Escape') { event.stopPropagation(); if(state.editor)customerProfileClose(state,()=>closeOperationalCustomerDetail());else closeOperationalCustomerDetail(); }
    if (event.key === 'Tab') {
      const buttons = [...modal.querySelectorAll('button:not([hidden]):not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled])')]
        .filter(button => !button.closest('[hidden]'));
      const first = buttons[0], last = buttons[buttons.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  };
  if (window.MutationObserver) {
    state.observer = new window.MutationObserver(() => {
      if (operationalCustomerDialog === state && !current()) closeOperationalCustomerDetail(false);
    });
    state.observer.observe(document.getElementById('clientes'), {attributes:true, childList:true, subtree:true});
    state.observer.observe(modal, {attributes:true, attributeFilter:['hidden']});
  }
  modal.querySelector('[data-modal-close]').focus?.({preventScroll:true});
  try {
    await op.loadIdentity({tables:['persons','companies','customers']});
    if (!current()) return;
    const customer = op.getCollection('customers').find(c => c.id === row.id);
    if (!customer || !op.isOperationalRecord(customer)) throw new Error('Cliente no disponible.');
    const entity = op.getCollection(customer.customer_type === 'company' ? 'companies' : 'persons')
      .find(c => c.id === (customer.company_id || customer.person_id)) || {};
    const contacts = customer.company_id ? await op.related('company_contacts', 'company_id', customer.company_id) : [];
    const actionHtml = await window.ElaraCatalogAdmin.detailActions('customers', customer);
    if (!current()) return;
    const source = document.createElement('div'); source.innerHTML = actionHtml;
    actions.replaceChildren(...source.querySelectorAll('[data-catalog-action]'));
    actions.insertAdjacentHTML('beforeend', '<button class="button button--compact button--muted" type="button" data-customer-operational-history>Historial de servicios</button>');
    if(['administrativo','superadmin'].includes(window.ElaraAuth?.getActiveContext?.()))actions.insertAdjacentHTML('beforeend','<button class="button button--secondary" type="button" data-customer-profile-edit disabled aria-describedby="customer-profile-capability">Editar</button>');
    const company = customer.customer_type === 'company';
    if(company||customer.status==='blocked')actions.insertAdjacentHTML('beforeend',`<p class="text-muted" role="note">${company?'El contrato actual no permite activar o inactivar clientes empresa.':'El contrato actual no permite cambiar el estado de clientes bloqueados.'}</p>`);
    if(company&&['new','active'].includes(customer.status)&&entity.status==='active'&&['administrativo','superadmin'].includes(window.ElaraAuth?.getActiveContext?.()))actions.insertAdjacentHTML('beforeend','<button class="button button--secondary" type="button" data-customer-contacts>Gestionar contactos</button>');
    const status = adaptOperationalCustomer(customer).state;
    body.innerHTML = renderCustomerDetailSection(company ? 'Datos de la empresa' : 'Datos personales',
      [['Código de cliente',customer.human_code],['UUID',customer.id],['Tipo de cliente',company?'Empresa':'Particular'],['Estado',status],
       ...(company ? [['Razón social',entity.legal_name],['Nombre comercial',entity.trade_name],['NIF/CIF',entity.tax_id],['Dirección de facturación',entity.billing_address]] :
         [['Nombre completo',op.customerName(customer)],['Nombre/s',entity.first_name],['Apellido/s',entity.last_name],['Código de país',entity.country_code]]),
       [company?'Teléfono de facturación':'Teléfono',company?entity.billing_phone:entity.phone],
       [company?'Correo de facturación':'Correo electrónico',company?entity.billing_email:entity.contact_email]]) +
      renderCustomerDetailSection('Observaciones', [['Notas',entity.notes],['Notas internas',customer.internal_notes],['Notas de facturación',customer.billing_notes]]) +
      (company ? '<h3 class="modal__section-title">Contactos autorizados</h3>' + (contacts.length ?
        renderCustomerAuthorizedContacts(contacts, op) : '<p role="status">No hay contactos empresariales accesibles.</p>') : '');
    modal.querySelector('#customer-detail-description').textContent = op.customerName(customer);
    if(window.ElaraCustomerCredit)void window.ElaraCustomerCredit.history(body,customer.id,current);

    if(actions.querySelector('[data-customer-profile-edit]')){
      body.insertAdjacentHTML('afterbegin','<p id="customer-profile-capability" role="status" data-customer-profile-capability>Comprobando disponibilidad de edición…</p>');
      await confirmCustomerProfileEdit(state,current,customer);
    }
  } catch (_) {
    if (current()) { actions.replaceChildren(); body.innerHTML = '<p role="alert">No se pudo cargar el detalle.</p><button type="button" class="button button--secondary" data-customer-detail-retry>Reintentar lectura</button>'; }
  } finally {
    if (operationalCustomerDialog === state && !current()) closeOperationalCustomerDetail(false);
  }
}
function adaptOperationalCustomer(row) {
  const op = window.ElaraOperationalData;
  const company = row.customer_type === 'company';
  const subject = op.getCollection(company ? 'companies' : 'persons')
    .find(entity => entity.id === (company ? row.company_id : row.person_id)) || {};
  return {
    code: row.human_code || 'Sin c\u00f3digo', name: op.customerName(row),
    type: company ? 'Empresa' : 'Particular',
    phone: (company ? subject.billing_phone : subject.phone) || 'Sin tel\u00e9fono',
    email: (company ? subject.billing_email : subject.contact_email) || 'Sin correo',
    searchNames: company ? [subject.legal_name, subject.trade_name].filter(Boolean).join(' ') : '',
    state: ({new:'Nuevo',active:'Activo',inactive:'Inactivo',blocked:'Bloqueado'})[row.status] || 'Estado no disponible',
    tone: ({new:'warning',active:'success',inactive:'neutral',blocked:'danger'})[row.status] || 'neutral',
  };
}
function mountOperationalCustomers(panel, {controls}) {
  if (!operationalCustomersElements) {
    const view = document.getElementById('clientes');
    operationalCustomersElements = {
      summary: view.querySelector('#customers-summary'),
      section: view.querySelector('.customers-panel'),
    };
  }
  const {summary, section} = operationalCustomersElements;
  // Move the original nodes, rather than cloning IDs or retaining a second visible list.
  panel.replaceChildren(summary, section);
  summary.hidden = section.hidden = false;
  summary.setAttribute('data-operational-summary', '');
  summary.setAttribute('aria-label', 'Resumen de clientes del filtro actual');
  const source = document.createElement('div');
  source.innerHTML = controls;
  const search = section.querySelector('#customers-search');
  search.setAttribute('data-operational-search', '');
  search.value = '';
  search.placeholder = 'C\u00f3digo, nombre, tel\u00e9fono o correo';
  const menu = section.querySelector('.customer-filter__menu');
  menu.replaceChildren(...source.querySelectorAll('select[data-operational-filter]').values());
  // Keep native selects inside the original filter menu; their handlers belong to OperationalData.
  for (const select of menu.querySelectorAll('select')) {
    const label = document.createElement('label');
    label.className = 'field';
    label.textContent = select.dataset.operationalFilter === '0' ? 'Tipo de cliente' : 'Estado';
    select.replaceWith(label); label.appendChild(select);
  }
  menu.insertAdjacentHTML('beforeend', '<button class="button button--compact button--muted" type="button" data-customers-clear>Limpiar</button>');
  const actions = section.querySelector('.customer-toolbar-actions');
  if (!actions.querySelector('[data-catalog-toolbar]')) actions.insertAdjacentHTML('afterbegin', '<div data-catalog-toolbar><button type="button" class="button button--primary" data-catalog-action="customerCreate">Nuevo cliente</button></div>');
  const legend = section.querySelector('.status-legend__group');
  if (!legend.querySelector('[data-customer-inactive-legend]')) legend.insertAdjacentHTML('beforeend', '<span data-customer-inactive-legend><i class="status-legend__mark"></i>Inactivo</span>');
  section.querySelector('.customers-list-header').innerHTML = '<span></span><span>C\u00f3digo / Cliente</span><span>Contacto</span><span>Tipo</span><span>Estado</span><span>Acciones</span>';
  section.querySelector('#customers-list').setAttribute('data-operational-results', '');
  section.querySelector('[data-customers-operational-footer]')?.remove();
  section.insertAdjacentHTML('beforeend', '<div data-customers-operational-footer><div class="cash-pagination"><p data-operational-page aria-live="polite"></p><button type="button" class="button button--secondary" data-operational-prev>Anterior</button><button type="button" class="button button--secondary" data-operational-next>Siguiente</button><button type="button" class="button button--secondary" data-operational-retry>Actualizar</button></div><div data-operational-detail-content aria-live="polite"></div></div>');
}
function renderOperationalCustomerCards(rows) {
  return rows.map((row, index) => {
    const c = adaptOperationalCustomer(row), esc = escapeHtml;
    return `<article class="customer-card customer-card--${c.tone}" data-operational-customer-id="${esc(row.id)}">
      <div class="customer-card__marker" aria-hidden="true"></div>
      <div class="customer-card__identity"><button type="button" class="customer-card__code" data-operational-detail="${index}" data-customer-id="${esc(row.id)}">${esc(c.code)}</button><button type="button" class="customer-card__name" data-operational-detail="${index}" data-customer-id="${esc(row.id)}">${esc(c.name)}</button></div>
      <div class="customer-card__contact"><span>${esc(c.phone)}</span><span>${esc(c.email)}</span></div>
      <span class="customer-type-pill">${c.type}</span><span class="status-pill">${esc(c.state)}</span>
      <div class="customer-card__actions"><button type="button" class="button button--compact button--muted" data-operational-detail="${index}" data-customer-id="${esc(row.id)}">Detalle</button></div></article>`;
  }).join('');
}
function renderOperationalCustomersSummary(rows) {
  const count = status => rows.filter(row => row.status === status).length;
  return [['Total filtrado',rows.length,'neutral'],['Activos',count('active'),'success'],['Nuevos',count('new'),'warning'],['Inactivos',count('inactive'),'neutral'],['Bloqueados',count('blocked'),'danger']]
    .map(([label,value,tone]) => `<article class="summary-card summary-card--${tone}"><span>${label}</span><strong>${value}</strong></article>`).join('');
}
// The old renderer stays unreachable: no mock initializers or historic writes are enabled.
async function showOperationalCustomers() {
  closeOperationalCustomerDetail(false);
  const op = window.ElaraOperationalData;
  if (!op) throw new Error('Lectura operativa no disponible.');
  await op.show('clientes', {title: 'Clientes', load: async () => [...op.getCollection('customers')].sort((a,b) => String(a.human_code || '').localeCompare(String(b.human_code || ''), 'es') || String(a.id).localeCompare(String(b.id))),
presentation: {panelClassName:'customers-operational-panel',mount:mountOperationalCustomers,rows:renderOperationalCustomerCards,summary:renderOperationalCustomersSummary,
  ready: (_rows,{panel,isCurrent,refreshRows}) => { operationalCustomersRefreshRows=refreshRows;placeOperationalCustomerCreate(panel, isCurrent); panel.querySelector('[data-customers-clear]').onclick = () => {
    for (const select of panel.querySelectorAll('[data-operational-filter]')) { select.value = ''; select.onchange(); }
    const input = panel.querySelector('[data-operational-search]'); input.value = ''; input.oninput({target:input});
  }; }},
defaultFilters:false,
filters:[{label:'Tipo de cliente',value:r=>r.customer_type,text:r=>adaptOperationalCustomer(r).type}, {label:'Estado',value:r=>r.status,text:r=>adaptOperationalCustomer(r).state}],
searchText:r=>{const c=adaptOperationalCustomer(r);return [c.code,c.name,c.searchNames,c.phone,c.email].join(' ');},
notice: 'Alta y edición limitada mediante contratos administrativos. El bloqueo y los datos fiscales no se editan aquí.',
columns: [['Código','human_code'],['Cliente',r=>op.customerName(r)],['Tipo','customer_type'],['Estado','status']],
openDetail: openOperationalCustomerDetail});
  return window.ElaraCatalogAdmin.attach('customers', showOperationalCustomers);
}

// 0075: reuse the operational detail shell; the legacy mock editor stays blocked.
const customerProfileFields=['first_name','last_name','phone','email','observations'];
const customerProfileMemory=new Map();
function customerProfileJournal(scope,value){
  const key='elara.customer-profile.0075:'+scope;
  if(value!==undefined){
    if(value===null){window.sessionStorage?.removeItem(key);customerProfileMemory.delete(key);}
    else {window.sessionStorage?.setItem(key,JSON.stringify(value));customerProfileMemory.set(key,value);}
    return value;
  }
  const stored=window.sessionStorage?.getItem(key);return stored?JSON.parse(stored):customerProfileMemory.get(key);
}
function customerProfileValues(form){return Object.fromEntries(customerProfileFields.map(key=>{let v=String(form.querySelector(`[name="${key}"]`).value).trim();if(key==='email')v=v.toLowerCase();return [key,v||null];}));}
function customerProfileMessage(error){
  return ({'PGRST202':'La edición todavía no está habilitada en este entorno. La ficha se conserva.','42883':'La edición todavía no está habilitada en este entorno. La ficha se conserva.',
    '40001':'La ficha ha cambiado. Cancela y vuelve a abrir Editar para revisar los datos actuales.',
    '42501':'No tienes autorización para editar esta ficha.','28000':'La sesión ya no es válida. Vuelve a entrar.',
    '23503':'El cliente ya no está disponible. Actualiza la lista.','23505':'Existe un conflicto de duplicidad o de solicitud. Revisa los datos antes de continuar.',
    '23514':'Esta ficha comparte su identidad con otro perfil o no admite esta edición. No se han aplicado cambios.',
    '22023':'Revisa los nombres, teléfono, correo y longitud de las observaciones. No se han aplicado cambios.'})[error?.code]||'No se pudo confirmar el resultado. Comprueba el cambio anterior antes de enviar otro.';
}
function customerProfileClose(state,close){
  const edit=state.editor;if(!edit)return close();if(edit.busy)return;
  if(!edit.form||edit.pending||edit.confirmed||!edit.dirty())return close();
  const box=edit.form.querySelector('[data-profile-discard]');box.hidden=false;
  box.querySelector('[data-profile-keep]').focus?.();
  box.querySelector('[data-profile-keep]').onclick=()=>{box.hidden=true;edit.form.querySelector('[name]').focus?.();};
  box.querySelector('[data-profile-discard-confirm]').onclick=close;
}
function customerProfileEditAllowed(state){
  const proof=state?.profileCapability,client=window.ElaraSupabase?.client;
  return Boolean(proof&&operationalCustomerDialog===state&&!state.modal.hidden&&state.isCurrent()&&proof.client===client&&proof.scope===operationalCustomerScope()+'|'+(client?.supabaseUrl||window.ElaraConfig?.supabase?.url||'')&&window.ElaraOperationalData?.customerProfileProjectionAvailable?.()&&['administrativo','superadmin'].includes(window.ElaraAuth?.getActiveContext?.())&&proof.context.customer_id===state.row.id&&proof.allowed);
}
async function confirmCustomerProfileEdit(state,isCurrent,customer){
  state.profileCapability=null;
  const button=state.modal.querySelector('[data-customer-profile-edit]'),note=state.modal.querySelector('[data-customer-profile-capability]');
  const unavailable=message=>{button.disabled=true;note.textContent=message;};
  if(customer.customer_type==='company'){unavailable('Esta edición de nombre y apellido corresponde a particulares. Los datos de empresa y fiscales se conservan.');return;}
  const op=window.ElaraOperationalData,client=window.ElaraSupabase?.client,scope=operationalCustomerScope()+'|'+(client?.supabaseUrl||window.ElaraConfig?.supabase?.url||'');
  if(!op.customerProfileProjectionAvailable?.()||!['administrativo','superadmin'].includes(window.ElaraAuth?.getActiveContext?.())){unavailable('La edición todavía no está habilitada. Puedes consultar y navegar por Clientes.');return;}
  try{
    const context=await op.shareRead('customer-profile-edit-context',{customerId:customer.id,endpoint:client?.supabaseUrl},async()=>{
      const response=await client.rpc('get_customer_profile_edit_context',{p_customer_id:customer.id});
      if(response?.error)throw response.error;return response?.data;
    });
    if(!isCurrent()||client!==window.ElaraSupabase?.client||scope!==operationalCustomerScope()+'|'+(client?.supabaseUrl||window.ElaraConfig?.supabase?.url||'')||!op.customerProfileProjectionAvailable?.())return;
    if(context?.customer_id!==customer.id||typeof context.editable!=='boolean')throw Error('Incomplete capability');
    if(!context.editable&&!context.values){unavailable(context.restriction==='company'?'Esta edición de nombre y apellido corresponde a particulares. Los datos de empresa y fiscales se conservan.':'Esta identidad está compartida con otro perfil. Requiere revisión específica para no modificar datos ajenos.');return;}
    if(!context.version||!context.values)throw Error('Incomplete capability');
    const pending=customerProfileJournal(scope),recoverOnly=!context.editable&&pending?.args.p_customer_id===customer.id;
    state.profileCapability={client,scope,context,allowed:context.editable||recoverOnly};
    button.disabled=!customerProfileEditAllowed(state);
    button.textContent=recoverOnly?'Comprobar cambio anterior':'Editar';
    note.textContent=context.editable?'Edición disponible para esta ficha.':recoverOnly?'Solo puedes comprobar el cambio anterior; esta identidad no admite nuevas ediciones.':'Esta identidad está compartida con otro perfil. Requiere revisión específica para no modificar datos ajenos.';
  }catch(_){if(isCurrent()){state.profileCapability=null;unavailable('No se pudo confirmar la autorización para editar. Puedes consultar la ficha y actualizarla para volver a comprobar.');}}
}
async function openCustomerProfileEdit(state,isCurrent){
  const client=window.ElaraSupabase?.client,endpoint=client?.supabaseUrl||window.ElaraConfig?.supabase?.url||'',scope=operationalCustomerScope()+'|'+endpoint;
  if(!isCurrent()||!customerProfileEditAllowed(state))return;
  const body=state.modal.querySelector('#customer-detail-content'),actions=state.modal.querySelector('#customer-detail-operational-actions');
  const edit={busy:false};state.editor=edit;actions.hidden=true;body.innerHTML='<p role="status">Cargando los datos actuales para editar…</p>';
  const current=()=>state.editor===edit&&isCurrent()&&client===window.ElaraSupabase?.client&&scope===operationalCustomerScope()+'|'+(client?.supabaseUrl||window.ElaraConfig?.supabase?.url||'');
  const back=()=>{if(current()){actions.hidden=false;state.editor=null;void openOperationalCustomerDetail(state.row,{isCurrent:state.isCurrent});}};
  const read=async(name,args)=>{const response=await client.rpc(name,args);if(!current())throw Error('Context invalidated');if(response?.error)throw {...response.error,editRejected:name==='admin_update_customer_profile'};return response?.data;};
  const restriction=message=>{body.innerHTML=`<p role="status">${escapeHtml(message)}</p><button type="button" class="button button--secondary" data-profile-back>Volver a la ficha</button>`;body.querySelector('[data-profile-back]').onclick=back;};
  try{
    const previousAttempt=customerProfileJournal(scope);
    const context=state.profileCapability.context;if(!current())return;
    if(context?.customer_id!==state.row.id)throw Error('Invalid context');
    if(!context.editable&&!(previousAttempt?.args.p_customer_id===state.row.id&&context.values)){restriction(context.restriction==='company'?'Esta edición de nombre y apellido corresponde a particulares. Los datos de empresa y fiscales se conservan.':'Esta identidad está compartida con otro perfil. Requiere revisión específica para no modificar datos ajenos.');return;}
    if(!context.version||!context.values)throw Error('Incomplete context');
    const fields=[['first_name','Nombre',200,'text'],['last_name','Apellido',200,'text'],['phone','Teléfono',50,'tel'],['email','Correo electrónico',254,'email'],['observations','Observaciones internas del cliente',10000,'textarea']];
    const initial=Object.fromEntries(customerProfileFields.map(k=>[k,context.values[k]??null]));
    body.innerHTML=`<form class="new-customer-form" data-customer-profile-form novalidate><h3 class="modal__section-title">Editar ficha vigente</h3><div class="modal__grid">${fields.map(([name,label,max,type])=>`<label class="field"><span>${label}</span>${type==='textarea'?`<textarea name="${name}" maxlength="${max}" rows="4">${escapeHtml(initial[name]||'')}</textarea>`:`<input name="${name}" type="${type}" maxlength="${max}" ${name==='first_name'||name==='last_name'?'required':''} value="${escapeHtml(initial[name]||'')}">`}</label>`).join('')}</div><p>Solo se actualiza la ficha vigente. Las notas de persona y de facturación son conceptos distintos y se conservan.</p><p role="status" aria-live="polite" data-profile-status></p><div data-profile-discard hidden role="group" aria-label="Cambios sin guardar"><p>Hay cambios sin guardar. ¿Quieres descartarlos?</p><button type="button" class="button button--secondary" data-profile-keep>Seguir editando</button><button type="button" class="button button--secondary" data-profile-discard-confirm>Descartar cambios</button></div><div class="modal__actions"><button type="submit" class="button button--primary">Guardar cambios</button><button type="button" class="button button--secondary" data-profile-cancel>Cancelar</button><button type="button" class="button button--secondary" data-profile-recover hidden>Comprobar cambio anterior</button></div></form>`;
    const form=body.querySelector('form'),status=form.querySelector('[data-profile-status]'),save=form.querySelector('[type=submit]'),recover=form.querySelector('[data-profile-recover]');edit.form=form;
    const patch=()=>Object.fromEntries(Object.entries(customerProfileValues(form)).filter(([k,v])=>form.querySelector(`[name="${k}"]`).value!==String(initial[k]??'')&&v!==initial[k]));
    edit.dirty=()=>Object.keys(patch()).length>0;
    edit.pending=previousAttempt;
    const sync=()=>{save.disabled=edit.busy||Boolean(edit.pending);recover.hidden=!edit.pending;recover.disabled=edit.busy;form.setAttribute('aria-busy',String(edit.busy));for(const e of form.querySelectorAll('input,textarea'))e.disabled=edit.busy||Boolean(edit.pending);form.querySelector('[data-profile-cancel]').disabled=edit.busy;};
    const refresh=async()=>{
      if(!current())return;await operationalCustomersRefreshRows(current);if(!current())return;
      const fresh=window.ElaraOperationalData.getCollection('customers').find(c=>c.id===state.row.id);if(!fresh)throw Error('Refresh missing');
      actions.hidden=false;state.editor=null;await openOperationalCustomerDetail(fresh,{isCurrent:state.isCurrent});
      if(operationalCustomerDialog?.row.id===fresh.id){const nextBody=operationalCustomerDialog.modal.querySelector('#customer-detail-content'),note=document.createElement('p');note.setAttribute('role','status');note.textContent=nextBody.querySelector('[role="alert"]')?'Cambio guardado; no se pudo consultar la ficha. Reintenta solo la lectura.':'Cambios guardados. Ficha y listado actualizados.';nextBody.prepend(note);}
    };
    const submit=async(retrying=false)=>{
      if(!current()||edit.busy||(!retrying&&edit.pending))return;
      if(edit.confirmed){try{await refresh();}catch{status.textContent='Cambio guardado; no se pudo actualizar la ficha. Reintenta solo la lectura.';}return;}
      if(!edit.pending){
        const values=customerProfileValues(form),p=patch();if(!Object.keys(p).length){status.textContent='No hay cambios para guardar.';return;}
        let invalid=customerProfileFields.find(k=>{if(!Object.hasOwn(p,k))return false;const el=form.querySelector(`[name="${k}"]`);return el.value.length>Number(el.getAttribute('maxlength'))||(['first_name','last_name'].includes(k)&&!values[k])||(k==='email'&&values[k]&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values[k]))||(k==='phone'&&values[k]&&(!/^\+?[0-9 ()/.-]+$/.test(values[k])||values[k].replace(/\D/g,'').length<3));});
        if(invalid){status.textContent='Revisa el campo indicado y su longitud.';form.querySelector(`[name="${invalid}"]`).focus?.();return;}
        const request=window.crypto?.randomUUID?.();if(!request){status.textContent='No se pudo preparar una solicitud segura. Vuelve a abrir la ficha.';return;}
        edit.pending={args:{p_request_id:request,p_customer_id:state.row.id,p_expected_version:context.version,p_patch:p}};
        try{customerProfileJournal(scope,edit.pending);}catch{edit.pending=null;status.textContent='No se pudo conservar la solicitud en esta pestaña. No se ha enviado el cambio.';return;}
      }
      if(edit.pending.args.p_customer_id!==state.row.id){status.textContent='Hay una edición sin confirmar en otra ficha. Abre esa ficha para comprobarla antes de guardar.';return;}
      edit.busy=true;sync();status.textContent='Comprobando y guardando…';
      try{
        let result=await read('get_customer_profile_edit_receipt',{p_request_id:edit.pending.args.p_request_id});
        if(!result)result=await read('admin_update_customer_profile',edit.pending.args);
        if(!result||result.customer_id!==state.row.id||!Array.isArray(result.changed_fields)||typeof result.version!=='string')throw Error('Uncertain response');
        edit.confirmed=true;customerProfileJournal(scope,null);edit.pending=null;
        try{await refresh();}catch{if(current()){status.textContent='Cambio guardado; no se pudo actualizar la ficha. Pulsa Actualizar ficha; no se repetirá la escritura.';save.textContent='Actualizar ficha';}}
      }catch(error){if(current()){
        status.textContent=customerProfileMessage(error);
        if(error?.code&&error.editRejected){customerProfileJournal(scope,null);edit.pending=null;if(['40001','23514','42501','28000'].includes(error.code)){save.dataset.blocked='true';}}
      }}finally{edit.busy=false;if(current()){sync();if(save.dataset.blocked)save.disabled=true;}}
    };
    form.onsubmit=e=>{e.preventDefault();void submit();};recover.onclick=()=>void submit(true);
    form.querySelector('[data-profile-cancel]').onclick=()=>customerProfileClose(state,back);
    if(edit.pending)status.textContent='Hay un cambio anterior sin confirmar. Compruébalo antes de enviar otro.';
    sync();form.querySelector('[name]')?.focus?.();
  }catch(error){if(current())restriction(error?.code?customerProfileMessage(error):'No se pudo cargar la edición. No se ha enviado ningún cambio. Vuelve a abrir la ficha.');}
}
window.addEventListener('beforeunload',event=>{const e=operationalCustomerDialog?.editor;if(e?.form&&(e.pending||e.dirty())){event.preventDefault();event.returnValue='';}});
