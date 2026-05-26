const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { URL } = require("url");

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "moov-db.json");
const PUBLIC_DIR = path.join(__dirname, "public");
const JWT_SECRET = process.env.JWT_SECRET || "moov-dev-secret-change-me";
const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7;

const emptyTenantData = {
  alumnos: [],
  instructores: [],
  clases: [],
  reservas: [],
  pagos: [],
  settings: {
    estudio: "Moov",
    zona_horaria: "America/Mexico_City",
    tipos_clase: ["tela", "aro", "pole", "flexibilidad", "acondicionamiento"],
    niveles: ["principiante", "intermedio", "avanzado"]
  }
};

const defaultUserSettings = {
  theme: "light",
  fontScale: 100,
  brightness: 100,
  motion: true
};

const initialDb = {
  users: [],
  user_data: {}
};

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg"
};

let storage;

start().catch((error) => {
  console.error("No se pudo iniciar Moov:", error);
  process.exit(1);
});

async function start() {
  storage = await createStorage();
  await seedAdminUser();

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host}`);

      if (url.pathname.startsWith("/api/")) {
        await handleApi(req, res, url);
        return;
      }

      serveStatic(res, url.pathname);
    } catch (error) {
      sendJson(res, error.status || 500, {
        error: error.status ? error.message : "Error interno del servidor",
        detalle: error.status ? undefined : error.message
      });
    }
  });

  server.listen(PORT, () => {
    console.log(`Moov sistema corriendo en http://localhost:${PORT}`);
  });
}

async function seedAdminUser() {
  const email = clean(process.env.ADMIN_EMAIL || "paulina@moov.local").toLowerCase();
  const password = process.env.ADMIN_PASSWORD || "";
  if (!password) return;

  const existing = await storage.getUserByEmail(email);
  if (existing) return;

  await storage.createUser({
    nombre: clean(process.env.ADMIN_NAME || "paulina"),
    email,
    password_hash: hashPassword(password),
    role: "admin",
    settings: defaultUserSettings
  });
  console.log(`Usuario admin inicial creado: ${email}`);
}

async function handleApi(req, res, url) {
  const method = req.method;
  const segments = url.pathname.split("/").filter(Boolean);
  const resource = segments[1];
  const action = segments[2];
  const id = Number(segments[2]);

  if (resource === "health") {
    sendJson(res, 200, { ok: true, database: storage.type });
    return;
  }

  if (resource === "auth") {
    await handleAuth(req, res, action);
    return;
  }

  const user = await requireUser(req);

  if (resource === "settings") {
    await handleSettings(req, res, user);
    return;
  }

  const db = await storage.loadTenantData(user.id);

  if (method === "GET" && resource === "dashboard") {
    sendJson(res, 200, buildDashboard(db));
    return;
  }

  if (method === "GET" && resource === "catalogos") {
    sendJson(res, 200, {
      settings: db.settings,
      instructores: db.instructores,
      alumnos: db.alumnos.filter((alumno) => alumno.activo !== false)
    });
    return;
  }

  if (["alumnos", "instructores", "clases", "reservas", "pagos"].includes(resource)) {
    await handleCrud(req, res, db, resource, id, user.id);
    return;
  }

  sendJson(res, 404, { error: "Ruta no encontrada" });
}

async function handleAuth(req, res, action) {
  if (req.method === "POST" && action === "register") {
    const body = await readBody(req);
    required(body, ["nombre", "email", "password"]);
    if (String(body.password).length < 8) throw httpError(400, "La contrasena debe tener al menos 8 caracteres");

    const email = clean(body.email).toLowerCase();
    const existing = await storage.getUserByEmail(email);
    if (existing) throw httpError(409, "Ya existe un usuario con ese correo");

    const user = await storage.createUser({
      nombre: clean(body.nombre),
      email,
      password_hash: hashPassword(body.password),
      role: "owner",
      settings: defaultUserSettings
    });

    sendJson(res, 201, sessionPayload(user));
    return;
  }

  if (req.method === "POST" && action === "login") {
    const body = await readBody(req);
    required(body, ["email", "password"]);
    const user = await storage.getUserByEmail(clean(body.email).toLowerCase());
    if (!user || !verifyPassword(body.password, user.password_hash)) {
      throw httpError(401, "Correo o contrasena incorrectos");
    }
    sendJson(res, 200, sessionPayload(user));
    return;
  }

  if (req.method === "GET" && action === "me") {
    const user = await requireUser(req);
    sendJson(res, 200, { user: publicUser(user) });
    return;
  }

  sendJson(res, 404, { error: "Ruta de auth no encontrada" });
}

async function handleSettings(req, res, user) {
  if (req.method === "GET") {
    sendJson(res, 200, user.settings || defaultUserSettings);
    return;
  }

  if (req.method === "PATCH") {
    const body = await readBody(req);
    const settings = {
      ...defaultUserSettings,
      ...(user.settings || {}),
      theme: ["light", "dark"].includes(body.theme) ? body.theme : user.settings?.theme || defaultUserSettings.theme,
      fontScale: clamp(Number(body.fontScale || user.settings?.fontScale || 100), 90, 120),
      brightness: clamp(Number(body.brightness || user.settings?.brightness || 100), 80, 115),
      motion: body.motion === undefined ? user.settings?.motion !== false : body.motion === true
    };
    await storage.updateUserSettings(user.id, settings);
    sendJson(res, 200, settings);
    return;
  }

  sendJson(res, 405, { error: "Metodo no permitido" });
}

async function handleCrud(req, res, db, resource, id, userId) {
  if (req.method === "GET") {
    let items = db[resource];
    if (resource === "clases") items = items.map((clase) => decorateClase(db, clase));
    if (resource === "reservas") items = items.map((reserva) => decorateReserva(db, reserva));
    if (resource === "pagos") items = items.map((pago) => decoratePago(db, pago));
    sendJson(res, 200, id ? items.find((item) => item.id === id) || null : items);
    return;
  }

  if (req.method === "POST") {
    const body = await readBody(req);
    const created = createResource(db, resource, body);
    await storage.saveTenantData(userId, db);
    sendJson(res, 201, created);
    return;
  }

  if (req.method === "PATCH" && id) {
    const body = await readBody(req);
    const updated = updateResource(db, resource, id, body);
    await storage.saveTenantData(userId, db);
    sendJson(res, 200, updated);
    return;
  }

  if (req.method === "DELETE" && id) {
    const deleted = deleteResource(db, resource, id);
    await storage.saveTenantData(userId, db);
    sendJson(res, 200, deleted);
    return;
  }

  sendJson(res, 405, { error: "Metodo no permitido" });
}

function createResource(db, resource, body) {
  const validators = {
    alumnos: validateAlumno,
    instructores: validateInstructor,
    clases: (payload) => validateClase(db, payload),
    reservas: (payload) => validateReserva(db, payload),
    pagos: (payload) => validatePago(db, payload)
  };

  const data = validators[resource](body);
  const record = { id: nextId(db[resource]), ...data };

  if (resource === "reservas") {
    consumeClassCredit(db, record.alumno_id);
    record.fecha_reserva = todayISO();
  }

  db[resource].push(record);
  return decorateByResource(db, resource, record);
}

function updateResource(db, resource, id, body) {
  const record = db[resource].find((item) => item.id === id);
  if (!record) throw httpError(404, "Registro no encontrado");

  if (resource === "reservas" && body.estado === "cancelado" && record.estado !== "cancelado") {
    restoreClassCredit(db, record.alumno_id);
  }

  if (resource === "reservas" && body.estado === "reservado" && record.estado === "cancelado") {
    consumeClassCredit(db, Number(body.alumno_id || record.alumno_id));
  }

  Object.assign(record, sanitizeUpdate(resource, body));
  return decorateByResource(db, resource, record);
}

function deleteResource(db, resource, id) {
  const index = db[resource].findIndex((item) => item.id === id);
  if (index === -1) throw httpError(404, "Registro no encontrado");
  const [deleted] = db[resource].splice(index, 1);

  if (resource === "alumnos") {
    db.reservas = db.reservas.filter((reserva) => reserva.alumno_id !== id);
    db.pagos = db.pagos.filter((pago) => pago.alumno_id !== id);
  }

  if (resource === "instructores") {
    const classIds = db.clases.filter((clase) => clase.instructor_id === id).map((clase) => clase.id);
    db.reservas
      .filter((reserva) => classIds.includes(reserva.clase_id) && reserva.estado !== "cancelado")
      .forEach((reserva) => restoreClassCredit(db, reserva.alumno_id));
    db.clases = db.clases.filter((clase) => clase.instructor_id !== id);
    db.reservas = db.reservas.filter((reserva) => !classIds.includes(reserva.clase_id));
  }

  if (resource === "clases") {
    db.reservas
      .filter((reserva) => reserva.clase_id === id && reserva.estado !== "cancelado")
      .forEach((reserva) => restoreClassCredit(db, reserva.alumno_id));
    db.reservas = db.reservas.filter((reserva) => reserva.clase_id !== id);
  }

  if (resource === "reservas" && deleted.estado !== "cancelado") {
    restoreClassCredit(db, deleted.alumno_id);
  }

  return deleted;
}

function sanitizeUpdate(resource, body) {
  const allowed = {
    alumnos: ["nombre", "telefono", "nivel", "activo"],
    instructores: ["nombre", "especialidad"],
    clases: ["nombre", "tipo", "fecha", "hora", "duracion_minutos", "instructor_id", "cupo_maximo", "estado"],
    reservas: ["alumno_id", "clase_id", "estado"],
    pagos: ["alumno_id", "tipo", "monto", "clases_iniciales", "clases_disponibles", "fecha", "estado"]
  };
  const output = {};
  for (const key of allowed[resource]) {
    if (body[key] !== undefined) output[key] = body[key];
  }
  return output;
}

function validateAlumno(body) {
  required(body, ["nombre", "telefono", "nivel"]);
  return {
    nombre: clean(body.nombre),
    telefono: clean(body.telefono),
    nivel: clean(body.nivel).toLowerCase(),
    activo: body.activo !== false
  };
}

function validateInstructor(body) {
  required(body, ["nombre", "especialidad"]);
  return {
    nombre: clean(body.nombre),
    especialidad: clean(body.especialidad)
  };
}

function validateClase(db, body) {
  required(body, ["nombre", "tipo", "fecha", "hora", "instructor_id", "cupo_maximo"]);
  const instructor = db.instructores.find((item) => item.id === Number(body.instructor_id));
  if (!instructor) throw httpError(400, "Instructor no encontrado");

  return {
    nombre: clean(body.nombre),
    tipo: clean(body.tipo).toLowerCase(),
    fecha: clean(body.fecha),
    hora: clean(body.hora),
    duracion_minutos: Number(body.duracion_minutos || 60),
    instructor_id: Number(body.instructor_id),
    cupo_maximo: Number(body.cupo_maximo),
    estado: body.estado || "programada"
  };
}

function validateReserva(db, body) {
  required(body, ["alumno_id", "clase_id"]);
  const alumnoId = Number(body.alumno_id);
  const claseId = Number(body.clase_id);
  const alumno = db.alumnos.find((item) => item.id === alumnoId && item.activo !== false);
  const clase = db.clases.find((item) => item.id === claseId);

  if (!alumno) throw httpError(400, "Alumno no encontrado o inactivo");
  if (!clase) throw httpError(400, "Clase no encontrada");
  if (clase.estado !== "programada") throw httpError(400, "La clase no esta disponible para reservar");
  if (hasActiveReservation(db, alumnoId, claseId)) throw httpError(409, "El alumno ya tiene reserva en esta clase");
  if (reservedCount(db, claseId) >= Number(clase.cupo_maximo)) throw httpError(409, "Cupo lleno");
  if (!hasClassCredit(db, alumnoId)) throw httpError(402, "El alumno no tiene clases disponibles");

  return {
    alumno_id: alumnoId,
    clase_id: claseId,
    estado: body.estado || "reservado"
  };
}

function validatePago(db, body) {
  required(body, ["alumno_id", "tipo", "monto"]);
  const alumnoId = Number(body.alumno_id);
  const tipo = clean(body.tipo).toLowerCase();
  const alumno = db.alumnos.find((item) => item.id === alumnoId);
  if (!alumno) throw httpError(400, "Alumno no encontrado");

  const clases = tipo === "clase" ? 1 : Number(body.clases_disponibles || (tipo === "paquete" ? 8 : 12));

  return {
    alumno_id: alumnoId,
    tipo,
    monto: Number(body.monto),
    clases_iniciales: clases,
    clases_disponibles: clases,
    fecha: body.fecha || todayISO(),
    estado: body.estado || "activo"
  };
}

function consumeClassCredit(db, alumnoId) {
  const pago = db.pagos
    .filter((item) => item.alumno_id === alumnoId && item.estado === "activo" && item.clases_disponibles > 0)
    .sort((a, b) => new Date(a.fecha) - new Date(b.fecha))[0];

  if (!pago) throw httpError(402, "El alumno no tiene clases disponibles");
  pago.clases_disponibles -= 1;
  if (pago.clases_disponibles === 0) pago.estado = "agotado";
}

function restoreClassCredit(db, alumnoId) {
  const pago = db.pagos
    .filter((item) => item.alumno_id === alumnoId)
    .sort((a, b) => new Date(b.fecha) - new Date(a.fecha))[0];

  if (!pago) return;
  pago.clases_disponibles += 1;
  if (pago.clases_disponibles > 0) pago.estado = "activo";
}

function buildDashboard(db) {
  const hoy = todayISO();
  const clasesHoy = db.clases.filter((clase) => clase.fecha === hoy).map((clase) => decorateClase(db, clase));
  const ingresosMes = db.pagos
    .filter((pago) => pago.fecha.slice(0, 7) === hoy.slice(0, 7))
    .reduce((sum, pago) => sum + Number(pago.monto || 0), 0);

  return {
    clases_hoy: clasesHoy,
    cupos_llenos: clasesHoy.filter((clase) => clase.cupo_disponible === 0),
    ingresos_mes: ingresosMes,
    alumnos_activos: db.alumnos.filter((alumno) => alumno.activo !== false).length,
    reservas_activas: db.reservas.filter((reserva) => reserva.estado === "reservado").length
  };
}

function decorateByResource(db, resource, record) {
  if (resource === "clases") return decorateClase(db, record);
  if (resource === "reservas") return decorateReserva(db, record);
  if (resource === "pagos") return decoratePago(db, record);
  return record;
}

function decorateClase(db, clase) {
  const instructor = db.instructores.find((item) => item.id === clase.instructor_id);
  const reservas = db.reservas.filter((reserva) => reserva.clase_id === clase.id && reserva.estado !== "cancelado");
  return {
    ...clase,
    instructor_nombre: instructor ? instructor.nombre : "Sin instructor",
    reservas_count: reservas.length,
    cupo_disponible: Math.max(Number(clase.cupo_maximo) - reservas.length, 0)
  };
}

function decorateReserva(db, reserva) {
  const alumno = db.alumnos.find((item) => item.id === reserva.alumno_id);
  const clase = db.clases.find((item) => item.id === reserva.clase_id);
  return {
    ...reserva,
    alumno_nombre: alumno ? alumno.nombre : "Alumno eliminado",
    clase_nombre: clase ? clase.nombre : "Clase eliminada",
    clase_fecha: clase ? clase.fecha : null,
    clase_hora: clase ? clase.hora : null
  };
}

function decoratePago(db, pago) {
  const alumno = db.alumnos.find((item) => item.id === pago.alumno_id);
  return {
    ...pago,
    alumno_nombre: alumno ? alumno.nombre : "Alumno eliminado"
  };
}

function hasClassCredit(db, alumnoId) {
  return db.pagos.some((pago) => pago.alumno_id === alumnoId && pago.estado === "activo" && pago.clases_disponibles > 0);
}

function hasActiveReservation(db, alumnoId, claseId) {
  return db.reservas.some(
    (reserva) => reserva.alumno_id === alumnoId && reserva.clase_id === claseId && reserva.estado !== "cancelado"
  );
}

function reservedCount(db, claseId) {
  return db.reservas.filter((reserva) => reserva.clase_id === claseId && reserva.estado !== "cancelado").length;
}

async function createStorage() {
  if (process.env.DATABASE_URL) return createPostgresStorage();
  ensureLocalDb();
  return createJsonStorage();
}

async function createPostgresStorage() {
  let Pool;
  try {
    Pool = require("pg").Pool;
  } catch {
    throw new Error("Falta instalar la dependencia 'pg'. Ejecuta npm install antes de usar PostgreSQL.");
  }

  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.PGSSLMODE === "require" ? { rejectUnauthorized: false } : undefined
  });

  await pool.query(`
    create table if not exists users (
      id serial primary key,
      nombre text not null,
      email text not null unique,
      password_hash text not null,
      role text not null default 'owner',
      settings jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now()
    );

    create table if not exists user_data (
      user_id integer primary key references users(id) on delete cascade,
      data jsonb not null default '{}'::jsonb,
      updated_at timestamptz not null default now()
    );
  `);

  return {
    type: "postgres",
    async getUserByEmail(email) {
      const result = await pool.query("select * from users where lower(email) = lower($1)", [email]);
      return normalizeUser(result.rows[0]);
    },
    async getUserById(id) {
      const result = await pool.query("select * from users where id = $1", [id]);
      return normalizeUser(result.rows[0]);
    },
    async createUser(user) {
      const result = await pool.query(
        "insert into users (nombre, email, password_hash, role, settings) values ($1, $2, $3, $4, $5::jsonb) returning *",
        [user.nombre, user.email, user.password_hash, user.role, JSON.stringify(user.settings)]
      );
      const created = normalizeUser(result.rows[0]);
      await pool.query("insert into user_data (user_id, data) values ($1, $2::jsonb)", [
        created.id,
        JSON.stringify(emptyTenantData)
      ]);
      return created;
    },
    async updateUserSettings(id, settings) {
      const result = await pool.query("update users set settings = $2::jsonb where id = $1 returning *", [
        id,
        JSON.stringify(settings)
      ]);
      return normalizeUser(result.rows[0]);
    },
    async loadTenantData(userId) {
      const result = await pool.query("select data from user_data where user_id = $1", [userId]);
      if (!result.rows[0]) {
        await pool.query("insert into user_data (user_id, data) values ($1, $2::jsonb)", [
          userId,
          JSON.stringify(emptyTenantData)
        ]);
        return clone(emptyTenantData);
      }
      return normalizeTenantData(result.rows[0].data);
    },
    async saveTenantData(userId, data) {
      await pool.query(
        `insert into user_data (user_id, data, updated_at)
         values ($1, $2::jsonb, now())
         on conflict (user_id) do update set data = excluded.data, updated_at = now()`,
        [userId, JSON.stringify(normalizeTenantData(data))]
      );
    }
  };
}

function createJsonStorage() {
  return {
    type: "json",
    async getUserByEmail(email) {
      const db = readLocalDb();
      return normalizeUser(db.users.find((user) => user.email.toLowerCase() === email.toLowerCase()));
    },
    async getUserById(id) {
      const db = readLocalDb();
      return normalizeUser(db.users.find((user) => user.id === Number(id)));
    },
    async createUser(user) {
      const db = readLocalDb();
      const created = { id: nextId(db.users), created_at: new Date().toISOString(), ...user };
      db.users.push(created);
      db.user_data[String(created.id)] = clone(emptyTenantData);
      writeLocalDb(db);
      return normalizeUser(created);
    },
    async updateUserSettings(id, settings) {
      const db = readLocalDb();
      const user = db.users.find((item) => item.id === Number(id));
      if (!user) throw httpError(404, "Usuario no encontrado");
      user.settings = settings;
      writeLocalDb(db);
      return normalizeUser(user);
    },
    async loadTenantData(userId) {
      const db = readLocalDb();
      const key = String(userId);
      if (!db.user_data[key]) {
        db.user_data[key] = clone(emptyTenantData);
        writeLocalDb(db);
      }
      return normalizeTenantData(db.user_data[key]);
    },
    async saveTenantData(userId, data) {
      const db = readLocalDb();
      db.user_data[String(userId)] = normalizeTenantData(data);
      writeLocalDb(db);
    }
  };
}

function normalizeUser(user) {
  if (!user) return null;
  return {
    ...user,
    id: Number(user.id),
    settings: { ...defaultUserSettings, ...(user.settings || {}) }
  };
}

function normalizeTenantData(data) {
  return {
    ...clone(emptyTenantData),
    ...(data || {}),
    settings: { ...clone(emptyTenantData.settings), ...((data && data.settings) || {}) },
    alumnos: Array.isArray(data?.alumnos) ? data.alumnos : [],
    instructores: Array.isArray(data?.instructores) ? data.instructores : [],
    clases: Array.isArray(data?.clases) ? data.clases : [],
    reservas: Array.isArray(data?.reservas) ? data.reservas : [],
    pagos: Array.isArray(data?.pagos) ? data.pagos : []
  };
}

function ensureLocalDb() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) {
    writeLocalDb(initialDb);
    return;
  }

  const current = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  if (!current.users || !current.user_data) {
    writeLocalDb(initialDb);
  }
}

function readLocalDb() {
  return JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
}

function writeLocalDb(db) {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

async function requireUser(req) {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) throw httpError(401, "Inicia sesion para continuar");

  const payload = verifyJwt(token);
  const user = await storage.getUserById(payload.sub);
  if (!user) throw httpError(401, "Sesion no valida");
  return user;
}

function sessionPayload(user) {
  return {
    token: signJwt({ sub: user.id, email: user.email, role: user.role }),
    user: publicUser(user)
  };
}

function publicUser(user) {
  return {
    id: user.id,
    nombre: user.nombre,
    email: user.email,
    role: user.role,
    settings: user.settings || defaultUserSettings
  };
}

function signJwt(payload) {
  const header = { alg: "HS256", typ: "JWT" };
  const exp = Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS;
  const body = { ...payload, exp };
  const data = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(body))}`;
  const signature = crypto.createHmac("sha256", JWT_SECRET).update(data).digest("base64url");
  return `${data}.${signature}`;
}

function verifyJwt(token) {
  const parts = token.split(".");
  if (parts.length !== 3) throw httpError(401, "Token no valido");
  const [header, payload, signature] = parts;
  const expected = crypto.createHmac("sha256", JWT_SECRET).update(`${header}.${payload}`).digest("base64url");
  if (signature.length !== expected.length) throw httpError(401, "Token no valido");
  if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) throw httpError(401, "Token no valido");
  const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  if (decoded.exp && decoded.exp < Math.floor(Date.now() / 1000)) throw httpError(401, "Sesion expirada");
  return decoded;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("base64url");
  const hash = crypto.pbkdf2Sync(String(password), salt, 210000, 32, "sha256").toString("base64url");
  return `pbkdf2$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
  const [method, salt, hash] = String(stored || "").split("$");
  if (method !== "pbkdf2" || !salt || !hash) return false;
  const test = crypto.pbkdf2Sync(String(password), salt, 210000, 32, "sha256").toString("base64url");
  return crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(test));
}

function base64url(value) {
  return Buffer.from(value).toString("base64url");
}

function required(body, fields) {
  for (const field of fields) {
    if (body[field] === undefined || body[field] === null || body[field] === "") {
      throw httpError(400, `Campo requerido: ${field}`);
    }
  }
}

function clean(value) {
  return String(value || "").trim();
}

function nextId(items) {
  return items.reduce((max, item) => Math.max(max, Number(item.id || 0)), 0) + 1;
}

function todayISO() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());

  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) reject(httpError(413, "Solicitud demasiado grande"));
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(httpError(400, "JSON invalido"));
      }
    });
  });
}

function serveStatic(res, pathname) {
  const safePath = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.normalize(path.join(PUBLIC_DIR, safePath));

  if (!filePath.startsWith(PUBLIC_DIR)) {
    sendJson(res, 403, { error: "Acceso denegado" });
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    sendFile(res, path.join(PUBLIC_DIR, "index.html"));
    return;
  }

  sendFile(res, filePath);
}

function sendFile(res, filePath) {
  const ext = path.extname(filePath);
  res.writeHead(200, { "Content-Type": mimeTypes[ext] || "application/octet-stream" });
  fs.createReadStream(filePath).pipe(res);
}

function sendJson(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}
