const TOKEN_KEY = "moov_token";

const state = {
  user: null,
  alumnos: [],
  instructores: [],
  clases: [],
  reservas: [],
  pagos: [],
  dashboard: null
};

const resources = {
  "alumno-form": { endpoint: "/api/alumnos", singular: "alumno" },
  "instructor-form": { endpoint: "/api/instructores", singular: "instructor" },
  "clase-form": { endpoint: "/api/clases", singular: "clase" },
  "pago-form": { endpoint: "/api/pagos", singular: "pago" },
  "reserva-form": { endpoint: "/api/reservas", singular: "reserva" }
};

const titles = {
  dashboard: "Dashboard",
  alumnos: "Alumnos",
  clases: "Clases",
  instructores: "Instructores",
  pagos: "Pagos / Membresias",
  reservas: "Reservas",
  reportes: "Reportes",
  configuracion: "Configuracion"
};

document.addEventListener("DOMContentLoaded", () => {
  wireAuth();
  wireNavigation();
  wireForms();
  wireActions();
  wireSettings();
  setDefaultDates();
  bootSession();
});

function wireAuth() {
  document.querySelectorAll("[data-auth-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      document.querySelectorAll(".auth-tab").forEach((tab) => tab.classList.remove("active"));
      document.querySelectorAll(".auth-form").forEach((form) => form.classList.remove("active"));
      button.classList.add("active");
      document.getElementById(`${button.dataset.authTab}-form`).classList.add("active");
    });
  });

  document.getElementById("login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    await authenticate("/api/auth/login", event.currentTarget);
  });

  document.getElementById("register-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    await authenticate("/api/auth/register", event.currentTarget);
  });

  document.getElementById("logout-button").addEventListener("click", logout);
}

async function authenticate(endpoint, form) {
  try {
    const session = await api(endpoint, {
      method: "POST",
      body: JSON.stringify(Object.fromEntries(new FormData(form).entries())),
      auth: false
    });
    localStorage.setItem(TOKEN_KEY, session.token);
    state.user = session.user;
    applyUserSettings(session.user.settings);
    showApp();
    await refreshAll();
    showAlert("Sesion iniciada", "ok");
  } catch (error) {
    showAuth();
    showAuthMessage(error.message);
  }
}

async function bootSession() {
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) {
    showAuth();
    return;
  }

  try {
    const session = await api("/api/auth/me");
    state.user = session.user;
    applyUserSettings(session.user.settings);
    showApp();
    await refreshAll();
  } catch {
    logout();
  }
}

function logout() {
  localStorage.removeItem(TOKEN_KEY);
  state.user = null;
  showAuth();
}

function showApp() {
  document.getElementById("auth-screen").classList.add("hidden");
  document.getElementById("sidebar").classList.remove("hidden");
  document.getElementById("app-shell").classList.remove("hidden");
}

function showAuth() {
  document.getElementById("auth-screen").classList.remove("hidden");
  document.getElementById("sidebar").classList.add("hidden");
  document.getElementById("app-shell").classList.add("hidden");
}

function showAuthMessage(message) {
  const card = document.querySelector(".auth-card");
  let messageNode = card.querySelector(".auth-message");
  if (!messageNode) {
    messageNode = document.createElement("p");
    messageNode.className = "auth-message";
    card.appendChild(messageNode);
  }
  messageNode.textContent = message;
}

function wireNavigation() {
  document.querySelectorAll(".nav-item").forEach((button) => {
    button.addEventListener("click", () => activateView(button.dataset.view));
  });
}

function wireForms() {
  Object.keys(resources).forEach((formId) => {
    document.getElementById(formId).addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const id = form.elements.id.value;
      const resource = resources[formId];
      const endpoint = id ? `${resource.endpoint}/${id}` : resource.endpoint;

      try {
        await api(endpoint, {
          method: id ? "PATCH" : "POST",
          body: JSON.stringify(formPayload(form))
        });
        resetForm(formId);
        showAlert(id ? "Registro actualizado" : "Registro guardado", "ok");
        await refreshAll();
      } catch (error) {
        showAlert(error.message);
      }
    });
  });

  document.getElementById("pago-tipo").addEventListener("change", (event) => {
    const values = { clase: 1, paquete: 8, mensualidad: 12 };
    document.querySelector("#pago-form [name='clases_disponibles']").value = values[event.target.value] || 1;
  });

  document.querySelectorAll("[data-cancel-edit]").forEach((button) => {
    button.addEventListener("click", () => resetForm(button.dataset.cancelEdit));
  });
}

function wireActions() {
  document.addEventListener("click", async (event) => {
    const editButton = event.target.closest("[data-edit]");
    const deleteButton = event.target.closest("[data-delete]");
    const cancelButton = event.target.closest("[data-cancel-reserva]");

    if (editButton) startEdit(editButton.dataset.edit, Number(editButton.dataset.id));
    if (deleteButton) await deleteRecord(deleteButton.dataset.delete, Number(deleteButton.dataset.id));
    if (cancelButton) await updateReservationStatus(Number(cancelButton.dataset.cancelReserva), "cancelado");
  });
}

function wireSettings() {
  document.getElementById("settings-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const payload = formPayload(event.currentTarget);
    payload.motion = payload.motion === "true";

    try {
      const settings = await api("/api/settings", {
        method: "PATCH",
        body: JSON.stringify(payload)
      });
      state.user.settings = settings;
      applyUserSettings(settings);
      showAlert("Configuracion guardada", "ok");
    } catch (error) {
      showAlert(error.message);
    }
  });
}

function activateView(view) {
  document.querySelectorAll(".nav-item").forEach((item) => item.classList.remove("active"));
  document.querySelectorAll(".view").forEach((section) => section.classList.remove("active"));
  document.querySelector(`[data-view="${view}"]`).classList.add("active");
  document.getElementById(view).classList.add("active");
  document.getElementById("view-title").textContent = titles[view];
}

function setDefaultDates() {
  const today = localISODate();
  document.querySelectorAll("input[type='date']").forEach((input) => {
    if (!input.value) input.value = today;
  });
}

async function refreshAll() {
  try {
    const [dashboard, alumnos, instructores, clases, reservas, pagos] = await Promise.all([
      api("/api/dashboard"),
      api("/api/alumnos"),
      api("/api/instructores"),
      api("/api/clases"),
      api("/api/reservas"),
      api("/api/pagos")
    ]);

    Object.assign(state, { dashboard, alumnos, instructores, clases, reservas, pagos });
    document.getElementById("connection-status").textContent = `Sistema activo | ${state.user?.nombre || "Moov"}`;
    render();
  } catch (error) {
    document.getElementById("connection-status").textContent = "Sin conexion";
    showAlert(error.message);
  }
}

function render() {
  renderDashboard();
  renderCatalogs();
  renderTables();
  renderClasses();
  renderSettings();
}

function renderDashboard() {
  const dashboard = state.dashboard || {
    clases_hoy: [],
    cupos_llenos: [],
    ingresos_mes: 0,
    alumnos_activos: 0
  };

  document.getElementById("metric-clases").textContent = dashboard.clases_hoy.length;
  document.getElementById("metric-cupos").textContent = dashboard.cupos_llenos.length;
  document.getElementById("metric-ingresos").textContent = money(dashboard.ingresos_mes);
  document.getElementById("metric-alumnos").textContent = dashboard.alumnos_activos;
  document.getElementById("today-classes").innerHTML = dashboard.clases_hoy.map(classCard).join("") || empty("Agenda vacia por ahora.");
}

function renderCatalogs() {
  fillSelect("clase-instructor", state.instructores, "Selecciona instructor");
  fillSelect("pago-alumno", state.alumnos, "Selecciona alumno");
  fillSelect("reserva-alumno", state.alumnos, "Selecciona alumno");

  const claseSelect = document.getElementById("reserva-clase");
  const current = claseSelect.value;
  claseSelect.innerHTML = `<option value="">Selecciona clase</option>${state.clases
    .map((clase) => `<option value="${clase.id}">${escapeHtml(clase.nombre)} | ${clase.fecha} ${clase.hora} | ${clase.cupo_disponible} lugares</option>`)
    .join("")}`;
  if (current) claseSelect.value = current;
}

function renderTables() {
  document.getElementById("alumnos-table").innerHTML =
    state.alumnos
      .map(
        (alumno) => `<tr>
          <td>${escapeHtml(alumno.nombre)}</td>
          <td>${escapeHtml(alumno.telefono)}</td>
          <td>${escapeHtml(alumno.nivel)}</td>
          <td>${alumno.activo ? "Activo" : "Inactivo"}</td>
          <td>${rowActions("alumnos", alumno.id)}</td>
        </tr>`
      )
      .join("") || tableEmpty(5, "Sin alumnos registrados.");

  document.getElementById("instructores-table").innerHTML =
    state.instructores
      .map(
        (instructor) => `<tr>
          <td>${escapeHtml(instructor.nombre)}</td>
          <td>${escapeHtml(instructor.especialidad)}</td>
          <td>${rowActions("instructores", instructor.id)}</td>
        </tr>`
      )
      .join("") || tableEmpty(3, "Sin instructores registrados.");

  document.getElementById("pagos-table").innerHTML =
    state.pagos
      .map(
        (pago) => `<tr>
          <td>${escapeHtml(pago.alumno_nombre)}</td>
          <td>${escapeHtml(pago.tipo)}</td>
          <td>${money(pago.monto)}</td>
          <td>${pago.clases_disponibles}/${pago.clases_iniciales}</td>
          <td>${escapeHtml(pago.estado)}</td>
          <td>${rowActions("pagos", pago.id)}</td>
        </tr>`
      )
      .join("") || tableEmpty(6, "Sin pagos registrados.");

  document.getElementById("reservas-table").innerHTML =
    state.reservas
      .map(
        (reserva) => `<tr>
          <td>${escapeHtml(reserva.alumno_nombre)}</td>
          <td>${escapeHtml(reserva.clase_nombre)}</td>
          <td>${reserva.clase_fecha || ""} ${reserva.clase_hora || ""}</td>
          <td>${escapeHtml(reserva.estado)}</td>
          <td>
            <div class="inline-actions">
              ${reserva.estado !== "cancelado" ? `<button class="ghost-button" data-cancel-reserva="${reserva.id}">Cancelar</button>` : ""}
              ${rowActions("reservas", reserva.id)}
            </div>
          </td>
        </tr>`
      )
      .join("") || tableEmpty(5, "Sin reservas registradas.");
}

function renderClasses() {
  document.getElementById("classes-list").innerHTML = state.clases.map(classCard).join("") || empty("Crea la primera clase.");
}

function renderSettings() {
  if (!state.user?.settings) return;
  const form = document.getElementById("settings-form");
  form.elements.theme.value = state.user.settings.theme || "light";
  form.elements.brightness.value = state.user.settings.brightness || 100;
  form.elements.fontScale.value = state.user.settings.fontScale || 100;
  form.elements.motion.value = String(state.user.settings.motion !== false);
}

function classCard(clase) {
  const isFull = clase.cupo_disponible === 0 && clase.cupo_maximo > 0;
  return `<article class="class-card">
    <div class="card-topline">
      <span class="tag ${isFull ? "full" : ""}">${isFull ? "Cupo lleno" : `${clase.cupo_disponible} lugares`}</span>
      <span class="soft-label">${escapeHtml(clase.estado)}</span>
    </div>
    <h3>${escapeHtml(clase.nombre)}</h3>
    <p>${escapeHtml(clase.tipo)} | ${clase.fecha} ${clase.hora}</p>
    <p>Instructor: ${escapeHtml(clase.instructor_nombre)}</p>
    <p>Reservas: ${clase.reservas_count}/${clase.cupo_maximo}</p>
    <div class="inline-actions class-actions">${rowActions("clases", clase.id)}</div>
  </article>`;
}

function rowActions(resource, id) {
  return `<div class="inline-actions">
    <button class="ghost-button" data-edit="${resource}" data-id="${id}">Editar</button>
    <button class="danger-button" data-delete="${resource}" data-id="${id}">Eliminar</button>
  </div>`;
}

function startEdit(resource, id) {
  const map = {
    alumnos: ["alumno-form", state.alumnos],
    instructores: ["instructor-form", state.instructores],
    clases: ["clase-form", state.clases],
    pagos: ["pago-form", state.pagos],
    reservas: ["reserva-form", state.reservas]
  };
  const [formId, collection] = map[resource];
  const record = collection.find((item) => item.id === id);
  if (!record) return;

  const form = document.getElementById(formId);
  Object.entries(record).forEach(([key, value]) => {
    if (form.elements[key]) form.elements[key].value = String(value);
  });

  if (form.elements.activo) form.elements.activo.value = String(record.activo !== false);
  setFormMode(formId, true);
  activateView(resource);
  form.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function deleteRecord(resource, id) {
  if (!window.confirm("Eliminar este registro?")) return;

  try {
    await api(`/api/${resource}/${id}`, { method: "DELETE" });
    showAlert("Registro eliminado", "ok");
    await refreshAll();
  } catch (error) {
    showAlert(error.message);
  }
}

async function updateReservationStatus(id, estado) {
  try {
    await api(`/api/reservas/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ estado })
    });
    showAlert("Reserva actualizada", "ok");
    await refreshAll();
  } catch (error) {
    showAlert(error.message);
  }
}

function resetForm(formId) {
  const form = document.getElementById(formId);
  form.reset();
  form.elements.id.value = "";
  setFormMode(formId, false);
  setDefaultDates();
}

function setFormMode(formId, editing) {
  const form = document.getElementById(formId);
  const submit = form.querySelector("button[type='submit']");
  const cancel = form.querySelector("[data-cancel-edit]");
  const title = form.querySelector("h2");
  const resource = resources[formId].singular;

  submit.dataset.defaultText = submit.dataset.defaultText || submit.textContent;
  title.dataset.defaultTitle = title.dataset.defaultTitle || title.textContent;
  submit.textContent = editing ? "Guardar cambios" : submit.dataset.defaultText;
  cancel.classList.toggle("hidden", !editing);
  title.textContent = editing ? `Editar ${resource}` : title.dataset.defaultTitle;
}

function fillSelect(id, items, placeholder) {
  const select = document.getElementById(id);
  const current = select.value;
  select.innerHTML = `<option value="">${placeholder}</option>${items
    .map((item) => `<option value="${item.id}">${escapeHtml(item.nombre)}</option>`)
    .join("")}`;
  if (current) select.value = current;
}

function formPayload(form) {
  const data = Object.fromEntries(new FormData(form).entries());
  delete data.id;

  for (const key of Object.keys(data)) {
    if (key.endsWith("_id") || ["cupo_maximo", "monto", "clases_disponibles", "brightness", "fontScale"].includes(key)) {
      data[key] = Number(data[key]);
    }
  }

  if (data.activo !== undefined) data.activo = data.activo === "true";
  if (data.clases_disponibles !== undefined) data.clases_iniciales = Number(data.clases_disponibles);
  return data;
}

async function api(endpoint, options = {}) {
  const headers = { "Content-Type": "application/json" };
  const token = localStorage.getItem(TOKEN_KEY);
  if (options.auth !== false && token) headers.Authorization = `Bearer ${token}`;
  delete options.auth;

  const response = await fetch(endpoint, {
    headers,
    ...options
  });
  const payload = await response.json();
  if (response.status === 401) {
    localStorage.removeItem(TOKEN_KEY);
    showAuth();
  }
  if (!response.ok) throw new Error(payload.error || "No se pudo completar la solicitud");
  return payload;
}

function applyUserSettings(settings = {}) {
  const merged = { theme: "light", fontScale: 100, brightness: 100, motion: true, ...settings };
  document.body.dataset.theme = merged.theme;
  document.body.dataset.motion = merged.motion === false ? "reduced" : "full";
  document.documentElement.style.setProperty("--font-scale", `${merged.fontScale / 100}`);
  document.documentElement.style.setProperty("--brightness", `${merged.brightness / 100}`);
}

function showAlert(message, type = "error") {
  const alert = document.getElementById("alert");
  alert.textContent = message;
  alert.classList.remove("hidden");
  alert.style.background = type === "ok" ? "#efe8ff" : "#fff4f1";
  alert.style.color = type === "ok" ? "#3a155f" : "#7a2419";
  alert.style.borderColor = type === "ok" ? "#d8c5ff" : "#f2c2b8";
  window.clearTimeout(showAlert.timer);
  showAlert.timer = window.setTimeout(() => alert.classList.add("hidden"), 3500);
}

function money(value) {
  return new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" }).format(Number(value || 0));
}

function empty(message) {
  return `<div class="empty-state"><p>${escapeHtml(message)}</p></div>`;
}

function tableEmpty(columns, message) {
  return `<tr><td colspan="${columns}" class="table-empty">${escapeHtml(message)}</td></tr>`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function localISODate() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());

  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}
