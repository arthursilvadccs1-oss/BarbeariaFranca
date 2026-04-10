const API_BASE = "";
const OPEN_MINUTES = 7 * 60;
const CLOSE_MINUTES = 18 * 60;
const SLOT_MINUTES = 30;
const LUNCH_START = 11 * 60 + 30;
const LUNCH_END = 12 * 60 + 30;

const state = {
  authenticated: false,
  bookings: [],
  editingId: "",
  loading: false
};

const loginPanel = document.querySelector("#loginPanel");
const dashboard = document.querySelector("#dashboard");
const loginForm = document.querySelector("#loginForm");
const loginButton = document.querySelector("#loginButton");
const adminPasswordInput = document.querySelector("#adminPassword");
const loginFeedback = document.querySelector("#loginFeedback");
const logoutButton = document.querySelector("#logoutButton");
const filtersForm = document.querySelector("#filtersForm");
const clearFiltersButton = document.querySelector("#clearFiltersButton");
const filterStatus = document.querySelector("#filterStatus");
const filterBarber = document.querySelector("#filterBarber");
const filterDate = document.querySelector("#filterDate");
const filterSearch = document.querySelector("#filterSearch");
const bookingsTableBody = document.querySelector("#bookingsTableBody");
const tableTitle = document.querySelector("#tableTitle");
const tableMeta = document.querySelector("#tableMeta");
const dashboardFeedback = document.querySelector("#dashboardFeedback");
const metricUpcoming = document.querySelector("#metricUpcoming");
const metricToday = document.querySelector("#metricToday");
const metricCancelled = document.querySelector("#metricCancelled");
const metricNext = document.querySelector("#metricNext");
const adminServerStatus = document.querySelector("#adminServerStatus");
const adminDatabasePath = document.querySelector("#adminDatabasePath");
const adminPasswordHint = document.querySelector("#adminPasswordHint");
const adminHealthNote = document.querySelector("#adminHealthNote");
const editModal = document.querySelector("#editModal");
const editModalBackdrop = document.querySelector("#editModalBackdrop");
const closeEditModalButton = document.querySelector("#closeEditModal");
const editBookingForm = document.querySelector("#editBookingForm");
const editClientName = document.querySelector("#editClientName");
const editClientPhone = document.querySelector("#editClientPhone");
const editService = document.querySelector("#editService");
const editBarber = document.querySelector("#editBarber");
const editDate = document.querySelector("#editDate");
const editSlot = document.querySelector("#editSlot");
const editNotes = document.querySelector("#editNotes");
const editFeedback = document.querySelector("#editFeedback");
const saveEditButton = document.querySelector("#saveEditButton");
const cancelStatusButton = document.querySelector("#cancelStatusButton");

init();

async function init() {
  buildSlotOptions();
  attachListeners();
  editDate.min = getTodayIso();
  await refreshHealth();
  await syncSession();
}

function attachListeners() {
  loginForm.addEventListener("submit", handleLoginSubmit);
  logoutButton.addEventListener("click", handleLogout);
  filtersForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void loadBookings();
  });

  clearFiltersButton.addEventListener("click", () => {
    filterStatus.value = "all";
    filterBarber.value = "";
    filterDate.value = "";
    filterSearch.value = "";
    void loadBookings();
  });

  editModalBackdrop.addEventListener("click", closeEditModal);
  closeEditModalButton.addEventListener("click", closeEditModal);
  cancelStatusButton.addEventListener("click", handleToggleStatusFromModal);

  editClientPhone.addEventListener("input", () => {
    editClientPhone.value = formatPhone(editClientPhone.value);
  });

  editBookingForm.addEventListener("submit", handleEditSubmit);
}

async function refreshHealth() {
  setAdminServerStatus("Conectando ao servidor", "pending");

  try {
    const health = await fetchJson("/api/health");
    setAdminServerStatus("Servidor online", "online");
    adminDatabasePath.textContent = health.dbLocation || "Banco conectado";
    adminPasswordHint.textContent = health.adminConfigured
      ? "Senha definida por variavel ADMIN_PASSWORD"
      : "Modo local com senha padrao. Troque antes do deploy.";
    adminHealthNote.textContent = health.dbProvider === "postgres"
      ? "Painel pronto para funcionar entre varios aparelhos usando PostgreSQL centralizado."
      : "Voce esta em modo local com SQLite. Para VertraCloud, configure DATABASE_URL com PostgreSQL.";
  } catch (error) {
    setAdminServerStatus("Servidor offline", "offline");
    adminDatabasePath.textContent = "Sem conexao";
    adminPasswordHint.textContent = "Servidor indisponivel";
    adminHealthNote.textContent =
      "Inicie com node server.js para usar o painel localmente ou publique o projeto para acesso online.";
  }
}

async function syncSession() {
  try {
    const data = await fetchJson("/api/admin/session");
    if (data.authenticated) {
      setAuthenticated(true);
      await loadBookings();
      return;
    }
  } catch (error) {
    setLoginFeedback("Servidor ainda nao respondeu ao painel.", "danger");
  }

  setAuthenticated(false);
}

async function handleLoginSubmit(event) {
  event.preventDefault();

  const password = adminPasswordInput.value.trim();
  if (!password) {
    setLoginFeedback("Informe a senha administrativa para continuar.", "danger");
    return;
  }

  loginButton.disabled = true;
  loginButton.textContent = "Entrando...";

  try {
    await fetchJson("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password })
    });

    adminPasswordInput.value = "";
    setLoginFeedback("Login aprovado. Carregando painel...", "success");
    setAuthenticated(true);
    await loadBookings();
  } catch (error) {
    setAuthenticated(false);
    setLoginFeedback(error.message || "Nao foi possivel entrar no painel.", "danger");
  } finally {
    loginButton.disabled = false;
    loginButton.textContent = "Entrar no painel";
  }
}

async function handleLogout() {
  logoutButton.disabled = true;

  try {
    await fetchJson("/api/admin/logout", { method: "POST" });
  } catch (error) {
    // Ignora erro de logout para forcar a saida visual.
  } finally {
    logoutButton.disabled = false;
    closeEditModal();
    setAuthenticated(false);
    setLoginFeedback("Sessao encerrada. Faca login novamente para ver a agenda.", "success");
  }
}

async function loadBookings() {
  if (!state.authenticated) {
    return;
  }

  state.loading = true;
  dashboardFeedback.textContent = "Atualizando dados do banco...";
  tableTitle.textContent = "Carregando reservas";
  tableMeta.textContent = "Buscando registros no servidor.";
  bookingsTableBody.innerHTML = `
    <tr>
      <td colspan="7" class="admin-table-empty">Carregando agendamentos...</td>
    </tr>
  `;

  try {
    const query = new URLSearchParams();

    if (filterStatus.value) {
      query.set("status", filterStatus.value);
    }

    if (filterBarber.value) {
      query.set("barber", filterBarber.value);
    }

    if (filterDate.value) {
      query.set("date", filterDate.value);
    }

    if (filterSearch.value.trim()) {
      query.set("search", filterSearch.value.trim());
    }

    const suffix = query.toString() ? `?${query.toString()}` : "";
    const data = await fetchJson(`/api/admin/bookings${suffix}`);
    state.bookings = Array.isArray(data.bookings) ? data.bookings : [];

    renderMetrics();
    renderBookingsTable();
    dashboardFeedback.textContent =
      "Edicoes, cancelamentos e reativacoes sao aplicados imediatamente no banco central.";
  } catch (error) {
    handleAdminError(error, "Nao foi possivel carregar os agendamentos.");
  } finally {
    state.loading = false;
  }
}

function renderMetrics() {
  const now = new Date();
  const todayIso = getTodayIso();
  const active = state.bookings.filter((booking) => booking.status === "active");
  const cancelled = state.bookings.filter((booking) => booking.status === "cancelled");
  const upcoming = active.filter((booking) => getBookingDateTime(booking) >= now);
  const today = active.filter((booking) => booking.date === todayIso);
  const next = upcoming.sort((first, second) => getBookingDateTime(first) - getBookingDateTime(second))[0];

  metricUpcoming.textContent = String(upcoming.length);
  metricToday.textContent = String(today.length);
  metricCancelled.textContent = String(cancelled.length);
  metricNext.textContent = next ? `${formatDateShort(next.date)} ${next.slot}` : "--";
}

function renderBookingsTable() {
  const total = state.bookings.length;

  tableTitle.textContent = total === 1 ? "1 reserva encontrada" : `${total} reservas encontradas`;
  tableMeta.textContent = buildFilterMeta(total);
  bookingsTableBody.innerHTML = "";

  if (total === 0) {
    bookingsTableBody.innerHTML = `
      <tr>
        <td colspan="7" class="admin-table-empty">Nenhum agendamento encontrado com os filtros atuais.</td>
      </tr>
    `;
    return;
  }

  const rows = state.bookings.map((booking) => createBookingRow(booking));
  rows.forEach((row) => bookingsTableBody.appendChild(row));
}

function createBookingRow(booking) {
  const row = document.createElement("tr");
  const isPast = getBookingDateTime(booking) < new Date();
  const toggleLabel = booking.status === "active" ? "Cancelar" : "Reativar";
  const toggleClass = booking.status === "active" ? "is-danger" : "is-success";
  const notesHtml = booking.notes
    ? `<small>Obs: ${escapeHtml(booking.notes)}</small>`
    : `<small>Sem observacoes</small>`;

  row.innerHTML = `
    <td class="admin-client">
      <strong>${escapeHtml(booking.clientName)}</strong>
      ${notesHtml}
    </td>
    <td class="admin-contact">
      <span>${escapeHtml(formatPhone(booking.clientPhone))}</span>
    </td>
    <td class="admin-service">
      <span>${escapeHtml(booking.service)}</span>
    </td>
    <td class="admin-service">
      <span>${escapeHtml(booking.barber)}</span>
    </td>
    <td class="admin-datetime">
      <strong>${escapeHtml(formatDateLong(booking.date))}</strong>
      <small>${escapeHtml(booking.slot)}</small>
    </td>
    <td>
      <span class="status-pill ${booking.status === "active" ? "is-active" : "is-cancelled"}">
        ${booking.status === "active" ? "Ativo" : "Cancelado"}
      </span>
    </td>
    <td>
      <div class="admin-row-actions">
        <button class="btn btn-secondary admin-table-action" type="button" data-action="edit">
          Editar
        </button>
        <button class="btn admin-table-action ${toggleClass}" type="button" data-action="toggle" ${booking.status === "cancelled" && isPast ? "disabled" : ""}>
          ${toggleLabel}
        </button>
      </div>
    </td>
  `;

  const editButton = row.querySelector('[data-action="edit"]');
  const toggleButton = row.querySelector('[data-action="toggle"]');

  editButton.addEventListener("click", () => openEditModal(booking.id));
  toggleButton.addEventListener("click", () => {
    const nextStatus = booking.status === "active" ? "cancelled" : "active";
    void updateBookingStatus(booking.id, nextStatus);
  });

  return row;
}

function buildFilterMeta(total) {
  const parts = [];
  if (filterStatus.value && filterStatus.value !== "all") {
    parts.push(filterStatus.value === "active" ? "somente ativos" : "somente cancelados");
  }

  if (filterBarber.value) {
    parts.push(`barbeiro ${filterBarber.value}`);
  }

  if (filterDate.value) {
    parts.push(`data ${formatDateShort(filterDate.value)}`);
  }

  if (filterSearch.value.trim()) {
    parts.push(`busca por "${filterSearch.value.trim()}"`);
  }

  if (parts.length === 0) {
    return total === 1 ? "Mostrando todos os registros retornados pelo banco." : "Mostrando todos os registros retornados pelo banco.";
  }

  return `Filtros ativos: ${parts.join(" | ")}.`;
}

function openEditModal(bookingId) {
  const booking = state.bookings.find((item) => item.id === bookingId);
  if (!booking) {
    return;
  }

  const isPast = getBookingDateTime(booking) < new Date();
  state.editingId = booking.id;
  editClientName.value = booking.clientName;
  editClientPhone.value = formatPhone(booking.clientPhone);
  editService.value = booking.service;
  editBarber.value = booking.barber;
  editDate.value = booking.date;
  editSlot.value = booking.slot;
  editNotes.value = booking.notes || "";
  cancelStatusButton.textContent = booking.status === "active" ? "Cancelar agendamento" : "Reativar agendamento";
  cancelStatusButton.dataset.nextStatus = booking.status === "active" ? "cancelled" : "active";
  cancelStatusButton.disabled = booking.status === "cancelled" && isPast;
  editFeedback.textContent = "Ajuste os dados e salve para atualizar o banco imediatamente.";
  editFeedback.dataset.tone = "";
  editModal.hidden = false;
}

function closeEditModal() {
  state.editingId = "";
  editModal.hidden = true;
  cancelStatusButton.disabled = false;
  editBookingForm.reset();
  buildSlotOptions();
}

async function handleEditSubmit(event) {
  event.preventDefault();

  if (!state.editingId) {
    return;
  }

  saveEditButton.disabled = true;
  saveEditButton.textContent = "Salvando...";

  try {
    await fetchJson(`/api/admin/bookings/${state.editingId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        clientName: editClientName.value.trim(),
        clientPhone: editClientPhone.value.trim(),
        service: editService.value,
        barber: editBarber.value,
        date: editDate.value,
        slot: editSlot.value,
        notes: editNotes.value.trim()
      })
    });

    editFeedback.textContent = "Reserva atualizada com sucesso.";
    editFeedback.dataset.tone = "success";
    await loadBookings();
    closeEditModal();
  } catch (error) {
    editFeedback.textContent = error.message || "Nao foi possivel salvar as alteracoes.";
    editFeedback.dataset.tone = "danger";
  } finally {
    saveEditButton.disabled = false;
    saveEditButton.textContent = "Salvar alteracoes";
  }
}

async function handleToggleStatusFromModal() {
  if (!state.editingId) {
    return;
  }

  const nextStatus = cancelStatusButton.dataset.nextStatus || "cancelled";
  await updateBookingStatus(state.editingId, nextStatus, true);
}

async function updateBookingStatus(bookingId, status, closeModalAfter = false) {
  try {
    await fetchJson(`/api/admin/bookings/${bookingId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status })
    });

    await loadBookings();

    if (closeModalAfter) {
      closeEditModal();
    }

    dashboardFeedback.textContent =
      status === "cancelled"
        ? "Agendamento cancelado com sucesso."
        : "Agendamento reativado com sucesso.";
  } catch (error) {
    if (closeModalAfter) {
      editFeedback.textContent = error.message || "Nao foi possivel alterar o status.";
      editFeedback.dataset.tone = "danger";
    } else {
      dashboardFeedback.textContent = error.message || "Nao foi possivel alterar o status.";
    }
  }
}

function setAuthenticated(authenticated) {
  state.authenticated = authenticated;
  loginPanel.hidden = authenticated;
  dashboard.hidden = !authenticated;
  logoutButton.hidden = !authenticated;
}

function setLoginFeedback(message, tone) {
  loginFeedback.textContent = message;
  loginFeedback.dataset.tone = tone;
}

function setAdminServerStatus(text, tone) {
  adminServerStatus.textContent = text;
  adminServerStatus.dataset.tone = tone;
}

function handleAdminError(error, fallbackMessage) {
  if (error.statusCode === 401) {
    setAuthenticated(false);
    setLoginFeedback("Sessao expirada. Faca login novamente.", "danger");
    return;
  }

  dashboardFeedback.textContent = error.message || fallbackMessage;
  tableTitle.textContent = "Falha ao carregar";
  tableMeta.textContent = "Confira a conexao do servidor e tente novamente.";
  bookingsTableBody.innerHTML = `
    <tr>
      <td colspan="7" class="admin-table-empty">${escapeHtml(error.message || fallbackMessage)}</td>
    </tr>
  `;
}

function buildSlotOptions() {
  const slots = buildDailySlots().filter((slot) => !isLunchSlot(slot));
  editSlot.innerHTML = slots.map((slot) => `<option value="${slot}">${slot}</option>`).join("");
}

function buildDailySlots() {
  const generated = [];
  for (let minutes = OPEN_MINUTES; minutes < CLOSE_MINUTES; minutes += SLOT_MINUTES) {
    generated.push(minutesToTime(minutes));
  }
  return generated;
}

function isLunchSlot(slot) {
  const minutes = timeToMinutes(slot);
  return minutes >= LUNCH_START && minutes < LUNCH_END;
}

function formatPhone(value) {
  const digits = value.replace(/\D/g, "").slice(0, 11);

  if (digits.length <= 2) {
    return digits ? `(${digits}` : "";
  }

  if (digits.length <= 7) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  }

  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }

  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

function formatDateLong(dateIso) {
  const formatted = new Intl.DateTimeFormat("pt-BR", {
    weekday: "long",
    day: "2-digit",
    month: "long"
  }).format(parseDate(dateIso));

  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

function formatDateShort(dateIso) {
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit"
  }).format(parseDate(dateIso));
}

function getBookingDateTime(booking) {
  return new Date(`${booking.date}T${booking.slot}:00`);
}

function parseDate(dateIso) {
  return new Date(`${dateIso}T00:00:00`);
}

function getTodayIso() {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function minutesToTime(totalMinutes) {
  const hours = String(Math.floor(totalMinutes / 60)).padStart(2, "0");
  const minutes = String(totalMinutes % 60).padStart(2, "0");
  return `${hours}:${minutes}`;
}

function timeToMinutes(time) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function fetchJson(path, options = {}) {
  let response;

  try {
    response = await fetch(`${API_BASE}${path}`, options);
  } catch (error) {
    const networkError = new Error("Servidor indisponivel no momento.");
    networkError.statusCode = 0;
    throw networkError;
  }

  let payload = {};

  try {
    payload = await response.json();
  } catch (error) {
    payload = {};
  }

  if (!response.ok) {
    const requestError = new Error(payload.error || "Erro ao comunicar com o servidor.");
    requestError.statusCode = response.status;
    throw requestError;
  }

  return payload;
}
