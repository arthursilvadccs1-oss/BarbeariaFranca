const API_BASE = "";
const SHOP_WHATSAPP = "44991028437";
const SLOT_MINUTES = 30;
const OPEN_MINUTES = 7 * 60;
const CLOSE_MINUTES = 18 * 60;
const LUNCH_START = 11 * 60 + 30;
const LUNCH_END = 12 * 60 + 30;
const PREVIEW_DAYS = 6;
const UPCOMING_BOOKINGS_LIMIT = 5;

const slots = buildDailySlots();

const state = {
  bookings: [],
  selectedDate: "",
  selectedSlot: "",
  apiReady: false,
  submitting: false
};

const bookingForm = document.querySelector("#bookingForm");
const clientNameInput = document.querySelector("#clientName");
const clientPhoneInput = document.querySelector("#clientPhone");
const serviceSelect = document.querySelector("#serviceSelect");
const barberSelect = document.querySelector("#barberSelect");
const bookingDateInput = document.querySelector("#bookingDate");
const bookingNotesInput = document.querySelector("#bookingNotes");
const quickDaysContainer = document.querySelector("#quickDays");
const timeSlotsContainer = document.querySelector("#timeSlots");
const dateFeedback = document.querySelector("#dateFeedback");
const slotsTitle = document.querySelector("#slotsTitle");
const availabilityMeta = document.querySelector("#availabilityMeta");
const summaryDate = document.querySelector("#summaryDate");
const summaryTime = document.querySelector("#summaryTime");
const summaryService = document.querySelector("#summaryService");
const summaryBarber = document.querySelector("#summaryBarber");
const freeCount = document.querySelector("#freeCount");
const firstAvailable = document.querySelector("#firstAvailable");
const bookingList = document.querySelector("#bookingList");
const successCard = document.querySelector("#successCard");
const successMessage = document.querySelector("#successMessage");
const whatsAppLink = document.querySelector("#whatsAppLink");
const shopWhatsappDisplay = document.querySelector("#shopWhatsappDisplay");
const databaseStatus = document.querySelector("#databaseStatus");
const submitButton = document.querySelector(".btn-submit");
const heroNextLabel = document.querySelector("#heroNextLabel");
const experienceNextSlot = document.querySelector("#experienceNextSlot");
const heroSlotList = document.querySelector("#heroSlotList");

void init();

async function init() {
  bookingDateInput.min = getTodayIso();
  state.selectedDate = getDefaultBusinessDate();
  bookingDateInput.value = state.selectedDate;
  shopWhatsappDisplay.textContent = formatDisplayPhone(SHOP_WHATSAPP);

  attachListeners();
  renderQuickDays();
  renderSlots();
  renderBookingList();
  updateSummary();
  updateNextAvailableHighlights();

  await bootstrapDatabase();
}

function attachListeners() {
  barberSelect.addEventListener("change", () => {
    state.selectedSlot = "";
    successCard.hidden = true;
    renderSlots();
    renderBookingList();
    updateSummary();
  });

  serviceSelect.addEventListener("change", () => {
    successCard.hidden = true;
    updateSummary();
  });

  bookingDateInput.addEventListener("change", (event) => {
    successCard.hidden = true;
    setSelectedDate(event.target.value);
  });

  clientPhoneInput.addEventListener("input", () => {
    clientPhoneInput.value = formatPhone(clientPhoneInput.value);
  });

  bookingForm.addEventListener("submit", handleBookingSubmit);
}

async function bootstrapDatabase() {
  setDatabaseStatus("Conectando ao servidor", "pending");

  try {
    const health = await fetchJson("/api/health");
    state.apiReady = true;
    const providerLabel = health.dbProvider === "postgres" ? "PostgreSQL online" : "SQLite local";
    setDatabaseStatus(providerLabel, "online");
    await refreshBookings();
  } catch (error) {
    state.apiReady = false;
    setDatabaseStatus("Servidor offline", "offline");
    availabilityMeta.textContent =
      "Servidor offline. Inicie com node server.js e abra o site em http://localhost:3000.";
    renderBookingList();
  }
}

async function refreshBookings() {
  const data = await fetchJson("/api/bookings");
  state.bookings = Array.isArray(data.bookings) ? data.bookings : [];
  renderSlots();
  renderBookingList();
  updateSummary();
  updateNextAvailableHighlights();
}

async function handleBookingSubmit(event) {
  event.preventDefault();

  const clientName = clientNameInput.value.trim();
  const clientPhone = clientPhoneInput.value.trim();
  const service = serviceSelect.value;
  const barber = barberSelect.value;
  const date = state.selectedDate;
  const slot = state.selectedSlot;
  const notes = bookingNotesInput.value.trim();

  if (!clientName || !clientPhone || !service || !barber || !date || !slot) {
    showTemporaryFeedback("Preencha os campos obrigatorios e selecione um horario disponivel.");
    return;
  }

  if (!isBusinessDay(date)) {
    showTemporaryFeedback("A barbearia atende apenas de segunda a sabado.");
    return;
  }

  if (!state.apiReady) {
    showTemporaryFeedback("O banco de dados esta offline. Inicie o servidor com node server.js.");
    return;
  }

  if (!isFutureOrToday(date) || isLunchSlot(slot) || isPastSlot(date, slot) || isBooked(date, slot, barber)) {
    showTemporaryFeedback("Esse horario nao esta mais disponivel. Escolha outro bloco.");
    state.selectedSlot = "";
    renderSlots();
    updateSummary();
    return;
  }

  const payload = {
    clientName,
    clientPhone,
    service,
    barber,
    date,
    slot,
    notes
  };

  const popup = window.open("about:blank", "_blank");

  try {
    setSubmitting(true);

    const data = await fetchJson("/api/bookings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });

    const booking = data.booking;
    await refreshBookings();

    successCard.hidden = false;
    successMessage.textContent =
      `${booking.clientName}, seu horario para ${booking.service} com ${booking.barber} foi reservado para ${formatDateLong(booking.date)} as ${booking.slot}.`;

    const whatsAppUrl = buildWhatsAppUrl(booking);
    whatsAppLink.href = whatsAppUrl;

    if (popup) {
      popup.location.replace(whatsAppUrl);
    }

    bookingNotesInput.value = "";
    state.selectedSlot = "";
    renderSlots();
    updateSummary();
  } catch (error) {
    if (popup) {
      popup.close();
    }

    showTemporaryFeedback(error.message || "Nao foi possivel concluir o agendamento.");
    state.selectedSlot = "";

    if (state.apiReady) {
      await safeRefreshBookings();
    } else {
      renderSlots();
      updateSummary();
    }
  } finally {
    setSubmitting(false);
  }
}

async function safeRefreshBookings() {
  try {
    await refreshBookings();
  } catch (error) {
    state.apiReady = false;
    setDatabaseStatus("Servidor offline", "offline");
    renderSlots();
    renderBookingList();
    updateNextAvailableHighlights();
  }
}

function setSelectedDate(dateIso) {
  state.selectedDate = dateIso;
  state.selectedSlot = "";
  bookingDateInput.value = dateIso;
  renderQuickDays();
  renderSlots();
  updateSummary();
}

function renderQuickDays() {
  const nextDates = getNextBusinessDates(PREVIEW_DAYS, getScheduleDisplayStart());

  quickDaysContainer.innerHTML = "";

  nextDates.forEach((dateIso) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "quick-day";

    if (dateIso === state.selectedDate) {
      button.classList.add("is-active");
    }

    const date = parseDate(dateIso);
    const weekday = new Intl.DateTimeFormat("pt-BR", { weekday: "short" }).format(date).replace(".", "");
    const day = new Intl.DateTimeFormat("pt-BR", { day: "2-digit" }).format(date);
    const month = new Intl.DateTimeFormat("pt-BR", { month: "short" }).format(date).replace(".", "");

    button.innerHTML = `<span>${weekday}</span><strong>${day}</strong><span>${month}</span>`;
    button.addEventListener("click", () => {
      successCard.hidden = true;
      setSelectedDate(dateIso);
    });

    quickDaysContainer.appendChild(button);
  });
}

function renderSlots() {
  const selectedBarber = barberSelect.value;
  const dateIso = state.selectedDate;

  timeSlotsContainer.innerHTML = "";

  if (!dateIso) {
    renderSlotPlaceholder("Selecione uma data para visualizar os horarios.");
    updateAvailabilitySidebar(null);
    return;
  }

  if (!isFutureOrToday(dateIso)) {
    dateFeedback.textContent = "Selecione uma data de hoje em diante.";
    slotsTitle.textContent = "Data invalida";
    availabilityMeta.textContent = "Os horarios so podem ser reservados para datas atuais ou futuras.";
    renderSlotPlaceholder("Esta data nao esta disponivel para reserva.");
    updateAvailabilitySidebar(null);
    updateSummary();
    return;
  }

  if (!isBusinessDay(dateIso)) {
    dateFeedback.textContent = "Domingos estao indisponiveis para atendimento.";
    slotsTitle.textContent = formatDateLong(dateIso);
    availabilityMeta.textContent = "A agenda funciona de segunda a sabado.";
    renderSlotPlaceholder("Domingo sem expediente. Escolha outro dia util.");
    updateAvailabilitySidebar(null);
    updateSummary();
    return;
  }

  dateFeedback.textContent = "A agenda atualiza em tempo real conforme o profissional escolhido.";
  slotsTitle.textContent = `Horarios para ${formatDateLong(dateIso)}`;

  if (!selectedBarber) {
    availabilityMeta.textContent = "Selecione o profissional para liberar a leitura completa da agenda.";
    renderSlotPlaceholder("Selecione o profissional para ver os horarios livres.");
    updateAvailabilitySidebar(null);
    updateSummary();
    return;
  }

  const availableSlots = getAvailableSlots(dateIso, selectedBarber);
  if (!availableSlots.includes(state.selectedSlot)) {
    state.selectedSlot = "";
  }

  if (state.apiReady) {
    availabilityMeta.textContent =
      availableSlots.length > 0
        ? `${availableSlots.length} horario(s) livre(s) para ${selectedBarber}.`
        : `Nenhum horario livre restante para ${selectedBarber} nesta data.`;
  } else {
    availabilityMeta.textContent =
      "Servidor offline. A visualizacao abaixo nao esta sincronizada com o banco de dados.";
  }

  slots.forEach((slot) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "slot-button";

    const lunch = isLunchSlot(slot);
    const past = isPastSlot(dateIso, slot);
    const booked = isBooked(dateIso, slot, selectedBarber);
    const blocked = lunch || past || booked;

    if (blocked) {
      button.classList.add("is-blocked");
      button.disabled = true;
    } else {
      button.classList.add("is-available");
      button.addEventListener("click", () => {
        successCard.hidden = true;
        state.selectedSlot = slot;
        renderSlots();
        updateSummary();
      });
    }

    if (lunch) {
      button.classList.add("is-lunch");
      button.innerHTML = `<strong>${slot}</strong><span>Almoco</span>`;
    } else if (booked) {
      button.innerHTML = `<strong>${slot}</strong><span>Reservado</span>`;
    } else if (past) {
      button.innerHTML = `<strong>${slot}</strong><span>Encerrado</span>`;
    } else {
      button.innerHTML = `<strong>${slot}</strong><span>Disponivel</span>`;
    }

    if (slot === state.selectedSlot) {
      button.classList.add("is-selected");
    }

    timeSlotsContainer.appendChild(button);
  });

  updateAvailabilitySidebar({
    freeTotal: availableSlots.length,
    firstSlot: availableSlots[0] || "Sem vagas"
  });
  updateSummary();
}

function renderSlotPlaceholder(message) {
  const placeholder = document.createElement("div");
  placeholder.className = "slot-placeholder";
  placeholder.textContent = message;
  timeSlotsContainer.appendChild(placeholder);
}

function updateAvailabilitySidebar(data) {
  if (!data) {
    freeCount.textContent = "--";
    firstAvailable.textContent = "--";
    return;
  }

  freeCount.textContent = String(data.freeTotal);
  firstAvailable.textContent = data.firstSlot;
}

function updateSummary() {
  summaryDate.textContent = state.selectedDate && isBusinessDay(state.selectedDate)
    ? formatDateLong(state.selectedDate)
    : "Aguardando selecao";
  summaryTime.textContent = state.selectedSlot || "Escolha um horario";
  summaryService.textContent = serviceSelect.value || "Selecione o servico";
  summaryBarber.textContent = barberSelect.value || "Lucas França";
}

function renderBookingList() {
  const selectedBarber = barberSelect.value;
  const now = new Date();

  bookingList.innerHTML = "";

  if (!state.apiReady) {
    const offline = document.createElement("p");
    offline.className = "empty-state";
    offline.textContent = "Servidor offline. Ligue o backend para ler a agenda real do banco.";
    bookingList.appendChild(offline);
    return;
  }

  const upcoming = [...state.bookings]
    .filter((booking) => getBookingDateTime(booking) >= now)
    .filter((booking) => !selectedBarber || booking.barber === selectedBarber)
    .sort((first, second) => getBookingDateTime(first) - getBookingDateTime(second))
    .slice(0, UPCOMING_BOOKINGS_LIMIT);

  if (upcoming.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = selectedBarber
      ? `Nenhum horario reservado ainda para ${selectedBarber}.`
      : "Nenhum horario reservado ainda no banco de dados.";
    bookingList.appendChild(empty);
    return;
  }

  upcoming.forEach((booking) => {
    const item = document.createElement("article");
    item.className = "booking-entry";
    item.innerHTML = `
      <strong>${formatDateLong(booking.date)} • ${booking.slot}</strong>
      <span>${booking.clientName}</span>
      <span>${booking.service}</span>
      <span>${booking.barber}</span>
    `;
    bookingList.appendChild(item);
  });
}

function updateNextAvailableHighlights() {
  const next = findNextAvailableAcrossTeam(14);

  if (!next) {
    heroNextLabel.textContent = "Agenda lotada nos proximos dias";
    experienceNextSlot.textContent = "Sem janelas livres no periodo analisado";
    heroSlotList.innerHTML = "<li>Agenda cheia</li>";
    return;
  }

  heroNextLabel.textContent = `${formatHeroDate(next.date)} as ${next.slot}`;
  experienceNextSlot.textContent = `${formatDateLong(next.date)} as ${next.slot} com ${next.barber}`;

  const previewSlots = getAvailableSlots(next.date, next.barber).slice(0, 6);
  heroSlotList.innerHTML = previewSlots.map((slot) => `<li>${slot}</li>`).join("");
}

function setSubmitting(submitting) {
  state.submitting = submitting;
  submitButton.disabled = submitting;
  submitButton.textContent = submitting ? "Confirmando agendamento..." : "Confirmar agendamento";
}

function setDatabaseStatus(text, tone) {
  databaseStatus.textContent = text;
  databaseStatus.dataset.tone = tone;
}

function findNextAvailableAcrossTeam(daysToScan) {
  const barbers = getBarbers();
  const dates = getNextBusinessDates(daysToScan, getTodayStart());

  for (const date of dates) {
    for (const slot of slots) {
      if (isLunchSlot(slot) || isPastSlot(date, slot)) {
        continue;
      }

      for (const barber of barbers) {
        if (!isBooked(date, slot, barber)) {
          return { date, slot, barber };
        }
      }
    }
  }

  return null;
}

function getAvailableSlots(dateIso, barber) {
  return slots.filter((slot) => {
    return !isLunchSlot(slot) && !isPastSlot(dateIso, slot) && !isBooked(dateIso, slot, barber);
  });
}

function isBooked(dateIso, slot, barber) {
  return state.bookings.some((booking) => {
    return booking.date === dateIso && booking.slot === slot && booking.barber === barber;
  });
}

function isBusinessDay(dateIso) {
  return parseDate(dateIso).getDay() !== 0;
}

function isFutureOrToday(dateIso) {
  return parseDate(dateIso) >= getTodayStart();
}

function isPastSlot(dateIso, slot) {
  const todayIso = getTodayIso();

  if (dateIso !== todayIso) {
    return parseDate(dateIso) < getTodayStart();
  }

  return timeToMinutes(slot) <= getCurrentMinutes();
}

function isLunchSlot(slot) {
  const minutes = timeToMinutes(slot);
  return minutes >= LUNCH_START && minutes < LUNCH_END;
}

function buildDailySlots() {
  const generated = [];

  for (let minutes = OPEN_MINUTES; minutes < CLOSE_MINUTES; minutes += SLOT_MINUTES) {
    generated.push(minutesToTime(minutes));
  }

  return generated;
}

function getNextBusinessDates(total, startDate = getTodayStart()) {
  const dates = [];
  let cursor = startDate;

  while (dates.length < total) {
    const iso = toIsoDate(cursor);
    if (isBusinessDay(iso)) {
      dates.push(iso);
    }
    cursor = addDays(cursor, 1);
  }

  return dates;
}

function getDefaultBusinessDate() {
  return getNextBusinessDates(1, getScheduleDisplayStart())[0];
}

function getScheduleDisplayStart() {
  const today = getTodayStart();
  const todayIso = getTodayIso();

  if (slots.some((slot) => !isLunchSlot(slot) && !isPastSlot(todayIso, slot))) {
    return today;
  }

  return addDays(today, 1);
}

function getBarbers() {
  return Array.from(barberSelect.options)
    .map((option) => option.value)
    .filter(Boolean);
}

function getBookingDateTime(booking) {
  return new Date(`${booking.date}T${booking.slot}:00`);
}

function formatDateLong(dateIso) {
  const formatted = new Intl.DateTimeFormat("pt-BR", {
    weekday: "long",
    day: "2-digit",
    month: "long"
  }).format(parseDate(dateIso));

  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

function formatHeroDate(dateIso) {
  if (dateIso === getTodayIso()) {
    return "Hoje";
  }

  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "short"
  }).format(parseDate(dateIso));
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

function buildWhatsAppUrl(booking) {
  const phone = normalizeWhatsappNumber(SHOP_WHATSAPP);
  const message = buildWhatsAppMessage(booking);
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}

function buildWhatsAppMessage(booking) {
  const lines = [
    "Novo agendamento - BARBEARIA FRANÇA",
    "",
    `Cliente: ${booking.clientName}`,
    `WhatsApp do cliente: ${booking.clientPhone}`,
    `Servico: ${booking.service}`,
    `Profissional: ${booking.barber}`,
    `Data: ${formatDateLong(booking.date)}`,
    `Horario: ${booking.slot}`
  ];

  if (booking.notes) {
    lines.push(`Observacoes: ${booking.notes}`);
  }

  return lines.join("\n");
}

function normalizeWhatsappNumber(value) {
  const digits = value.replace(/\D/g, "");
  if (digits.startsWith("55")) {
    return digits;
  }

  return `55${digits}`;
}

function formatDisplayPhone(value) {
  return formatPhone(value);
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

function parseDate(dateIso) {
  return new Date(`${dateIso}T00:00:00`);
}

function toIsoDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addDays(date, amount) {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + amount);
  return copy;
}

function getTodayIso() {
  return toIsoDate(new Date());
}

function getTodayStart() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return today;
}

function getCurrentMinutes() {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

function showTemporaryFeedback(message) {
  availabilityMeta.textContent = message;
}

async function fetchJson(path, options = {}) {
  let response;

  try {
    response = await fetch(`${API_BASE}${path}`, options);
  } catch (error) {
    throw new Error("Servidor indisponivel no momento.");
  }

  let payload = {};

  try {
    payload = await response.json();
  } catch (error) {
    payload = {};
  }

  if (!response.ok) {
    throw new Error(payload.error || "Erro ao comunicar com o servidor.");
  }

  return payload;
}
