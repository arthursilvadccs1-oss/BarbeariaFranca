const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { URL } = require("node:url");
const { randomUUID } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const HOST = "0.0.0.0";
const PORT = Number(process.env.PORT || 3000);
const ROOT_DIR = __dirname;
const SQLITE_PATH = process.env.DB_PATH || path.join(ROOT_DIR, "barbershop.sqlite");
const DATABASE_URL = typeof process.env.DATABASE_URL === "string" ? process.env.DATABASE_URL.trim() : "";
const ADMIN_PASSWORD = resolveAdminPassword();
const SESSION_COOKIE_NAME = "monarca_admin_session";
const SESSION_TTL_MS = 1000 * 60 * 60 * 12;

const OPEN_MINUTES = 7 * 60;
const CLOSE_MINUTES = 18 * 60;
const SLOT_MINUTES = 30;
const LUNCH_START = 11 * 60 + 30;
const LUNCH_END = 12 * 60 + 30;
const VALID_STATUSES = new Set(["active", "cancelled"]);

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon"
};

const sessions = new Map();

let database;

start().catch((error) => {
  console.error(error);
  process.exit(1);
});

async function start() {
  database = await createDatabaseAdapter();

  const server = http.createServer(async (request, response) => {
    try {
      const requestUrl = new URL(request.url, `http://${request.headers.host || `localhost:${PORT}`}`);
      const route = getApiRouteParts(requestUrl.pathname);

      if (requestUrl.pathname === "/api/health") {
        return sendJson(response, 200, {
          ok: true,
          dbProvider: database.provider,
          dbLocation: database.location,
          adminConfigured: Boolean(process.env.ADMIN_PASSWORD)
        });
      }

      if (requestUrl.pathname === "/api/bookings" && request.method === "GET") {
        return handlePublicGetBookings(requestUrl, response);
      }

      if (requestUrl.pathname === "/api/bookings" && request.method === "POST") {
        const payload = await readJsonBody(request);
        return handlePublicCreateBooking(payload, response);
      }

      if (route && route.section === "admin") {
        return await handleAdminRoutes(route, request, response, requestUrl);
      }

      if (request.method === "GET") {
        return serveStaticFile(requestUrl.pathname, response);
      }

      return sendJson(response, 405, { error: "Metodo nao permitido." });
    } catch (error) {
      if (error instanceof BadRequestError) {
        return sendJson(response, 400, { error: error.message });
      }

      if (error instanceof UnauthorizedError) {
        return sendJson(response, 401, { error: error.message });
      }

      if (error instanceof NotFoundError) {
        return sendJson(response, 404, { error: error.message });
      }

      if (isUniqueConstraintError(error)) {
        return sendJson(response, 409, { error: "Esse horario ja esta reservado para esse profissional." });
      }

      console.error(error);
      return sendJson(response, 500, { error: "Erro interno no servidor." });
    }
  });

  server.listen(PORT, HOST, () => {
    console.log(`BARBEARIA FRANÇA online em http://localhost:${PORT}`);
    console.log(`Banco ativo: ${database.provider} (${database.location})`);
  });
}

async function createDatabaseAdapter() {
  if (!DATABASE_URL && isOnlineEnvironment()) {
    throw new Error("DATABASE_URL e obrigatoria em ambiente online.");
  }

  if (DATABASE_URL) {
    return createPostgresAdapter();
  }

  return createSqliteAdapter();
}

async function createPostgresAdapter() {
  let Pool;

  try {
    ({ Pool } = require("pg"));
  } catch (error) {
    throw new Error("Dependencia 'pg' nao encontrada. Rode npm install antes de usar PostgreSQL.");
  }

  const pool = new Pool({
    connectionString: DATABASE_URL,
    ssl: shouldUsePostgresSsl(DATABASE_URL) ? { rejectUnauthorized: false } : false
  });

  await pool.query(`
    CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY,
      client_name TEXT NOT NULL,
      client_phone TEXT NOT NULL,
      service TEXT NOT NULL,
      barber TEXT NOT NULL,
      date TEXT NOT NULL,
      slot TEXT NOT NULL,
      notes TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS bookings_active_slot_idx
      ON bookings(date, slot, barber)
      WHERE status = 'active';
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS bookings_lookup_idx
      ON bookings(status, date, barber, slot);
  `);

  return {
    provider: "postgres",
    location: getPostgresLocation(DATABASE_URL),
    async listPublicBookings(filters) {
      const values = [];
      let query = `
        SELECT
          id,
          client_name AS "clientName",
          client_phone AS "clientPhone",
          service,
          barber,
          date,
          slot,
          notes,
          status,
          created_at AS "createdAt",
          updated_at AS "updatedAt"
        FROM bookings
        WHERE status = 'active'
      `;

      if (filters.barber) {
        values.push(filters.barber);
        query += ` AND barber = $${values.length}`;
      }

      if (filters.date) {
        values.push(filters.date);
        query += ` AND date = $${values.length}`;
      }

      query += " ORDER BY date ASC, slot ASC, barber ASC";
      const result = await pool.query(query, values);
      return result.rows;
    },
    async listAdminBookings(filters) {
      const values = [];
      let query = `
        SELECT
          id,
          client_name AS "clientName",
          client_phone AS "clientPhone",
          service,
          barber,
          date,
          slot,
          notes,
          status,
          created_at AS "createdAt",
          updated_at AS "updatedAt"
        FROM bookings
        WHERE 1 = 1
      `;

      if (filters.status !== "all") {
        values.push(filters.status);
        query += ` AND status = $${values.length}`;
      }

      if (filters.barber) {
        values.push(filters.barber);
        query += ` AND barber = $${values.length}`;
      }

      if (filters.date) {
        values.push(filters.date);
        query += ` AND date = $${values.length}`;
      }

      if (filters.search) {
        values.push(`%${filters.search}%`);
        query += `
          AND (
            client_name ILIKE $${values.length}
            OR client_phone ILIKE $${values.length}
            OR service ILIKE $${values.length}
            OR barber ILIKE $${values.length}
          )
        `;
      }

      query += `
        ORDER BY
          CASE status WHEN 'active' THEN 0 ELSE 1 END,
          date ASC,
          slot ASC,
          barber ASC
      `;

      const result = await pool.query(query, values);
      return result.rows;
    },
    async getBookingById(id) {
      const result = await pool.query(`
        SELECT
          id,
          client_name AS "clientName",
          client_phone AS "clientPhone",
          service,
          barber,
          date,
          slot,
          notes,
          status,
          created_at AS "createdAt",
          updated_at AS "updatedAt"
        FROM bookings
        WHERE id = $1
        LIMIT 1
      `, [id]);

      return result.rows[0] || null;
    },
    async insertBooking(record) {
      await pool.query(`
        INSERT INTO bookings (
          id,
          client_name,
          client_phone,
          service,
          barber,
          date,
          slot,
          notes,
          status,
          created_at,
          updated_at
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11
        )
      `, [
        record.id,
        record.clientName,
        record.clientPhone,
        record.service,
        record.barber,
        record.date,
        record.slot,
        record.notes,
        record.status,
        record.createdAt,
        record.updatedAt
      ]);
    },
    async updateBookingRecord(record) {
      await pool.query(`
        UPDATE bookings
        SET
          client_name = $2,
          client_phone = $3,
          service = $4,
          barber = $5,
          date = $6,
          slot = $7,
          notes = $8,
          updated_at = $9
        WHERE id = $1
      `, [
        record.id,
        record.clientName,
        record.clientPhone,
        record.service,
        record.barber,
        record.date,
        record.slot,
        record.notes,
        record.updatedAt
      ]);
    },
    async updateBookingStatus(record) {
      await pool.query(`
        UPDATE bookings
        SET
          status = $2,
          updated_at = $3
        WHERE id = $1
      `, [
        record.id,
        record.status,
        record.updatedAt
      ]);
    },
    async deleteBooking(id) {
      await pool.query("DELETE FROM bookings WHERE id = $1", [id]);
    }
  };
}

function createSqliteAdapter() {
  ensureDirectory(path.dirname(SQLITE_PATH));
  const db = new DatabaseSync(SQLITE_PATH);
  initializeSqliteDatabase(db);

  return {
    provider: "sqlite",
    location: SQLITE_PATH,
    listPublicBookings(filters) {
      let query = `
        SELECT
          id,
          client_name AS clientName,
          client_phone AS clientPhone,
          service,
          barber,
          date,
          slot,
          notes,
          status,
          created_at AS createdAt,
          updated_at AS updatedAt
        FROM bookings
        WHERE status = 'active'
      `;

      const params = {};

      if (filters.barber) {
        query += " AND barber = :barber";
        params.barber = filters.barber;
      }

      if (filters.date) {
        query += " AND date = :date";
        params.date = filters.date;
      }

      query += " ORDER BY date ASC, slot ASC, barber ASC";
      return db.prepare(query).all(params);
    },
    listAdminBookings(filters) {
      let query = `
        SELECT
          id,
          client_name AS clientName,
          client_phone AS clientPhone,
          service,
          barber,
          date,
          slot,
          notes,
          status,
          created_at AS createdAt,
          updated_at AS updatedAt
        FROM bookings
        WHERE 1 = 1
      `;

      const params = {};

      if (filters.status !== "all") {
        query += " AND status = :status";
        params.status = filters.status;
      }

      if (filters.barber) {
        query += " AND barber = :barber";
        params.barber = filters.barber;
      }

      if (filters.date) {
        query += " AND date = :date";
        params.date = filters.date;
      }

      if (filters.search) {
        query += `
          AND (
            client_name LIKE :search
            OR client_phone LIKE :search
            OR service LIKE :search
            OR barber LIKE :search
          )
        `;
        params.search = `%${filters.search}%`;
      }

      query += `
        ORDER BY
          CASE status WHEN 'active' THEN 0 ELSE 1 END,
          date ASC,
          slot ASC,
          barber ASC
      `;

      return db.prepare(query).all(params);
    },
    getBookingById(id) {
      return db.prepare(`
        SELECT
          id,
          client_name AS clientName,
          client_phone AS clientPhone,
          service,
          barber,
          date,
          slot,
          notes,
          status,
          created_at AS createdAt,
          updated_at AS updatedAt
        FROM bookings
        WHERE id = ?
      `).get(id) || null;
    },
    insertBooking(record) {
      db.prepare(`
        INSERT INTO bookings (
          id,
          client_name,
          client_phone,
          service,
          barber,
          date,
          slot,
          notes,
          status,
          created_at,
          updated_at
        ) VALUES (
          :id,
          :clientName,
          :clientPhone,
          :service,
          :barber,
          :date,
          :slot,
          :notes,
          :status,
          :createdAt,
          :updatedAt
        )
      `).run(record);
    },
    updateBookingRecord(record) {
      db.prepare(`
        UPDATE bookings
        SET
          client_name = :clientName,
          client_phone = :clientPhone,
          service = :service,
          barber = :barber,
          date = :date,
          slot = :slot,
          notes = :notes,
          updated_at = :updatedAt
        WHERE id = :id
      `).run({
        id: record.id,
        clientName: record.clientName,
        clientPhone: record.clientPhone,
        service: record.service,
        barber: record.barber,
        date: record.date,
        slot: record.slot,
        notes: record.notes,
        updatedAt: record.updatedAt
      });
    },
    updateBookingStatus(record) {
      db.prepare(`
        UPDATE bookings
        SET
          status = :status,
          updated_at = :updatedAt
        WHERE id = :id
      `).run({
        id: record.id,
        status: record.status,
        updatedAt: record.updatedAt
      });
    },
    deleteBooking(id) {
      db.prepare("DELETE FROM bookings WHERE id = ?").run(id);
    }
  };
}

function initializeSqliteDatabase(db) {
  const tableExists = db.prepare(`
    SELECT name
    FROM sqlite_master
    WHERE type = 'table' AND name = 'bookings'
  `).get();

  if (!tableExists) {
    createSqliteTable(db);
    createSqliteIndexes(db);
    return;
  }

  const columns = db.prepare("PRAGMA table_info(bookings)").all();
  const hasStatus = columns.some((column) => column.name === "status");
  const hasUpdatedAt = columns.some((column) => column.name === "updated_at");

  if (!hasStatus || !hasUpdatedAt) {
    db.exec(`
      BEGIN;

      CREATE TABLE bookings_new (
        id TEXT PRIMARY KEY,
        client_name TEXT NOT NULL,
        client_phone TEXT NOT NULL,
        service TEXT NOT NULL,
        barber TEXT NOT NULL,
        date TEXT NOT NULL,
        slot TEXT NOT NULL,
        notes TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      INSERT INTO bookings_new (
        id,
        client_name,
        client_phone,
        service,
        barber,
        date,
        slot,
        notes,
        status,
        created_at,
        updated_at
      )
      SELECT
        id,
        client_name,
        client_phone,
        service,
        barber,
        date,
        slot,
        COALESCE(notes, ''),
        'active',
        created_at,
        created_at
      FROM bookings;

      DROP TABLE bookings;
      ALTER TABLE bookings_new RENAME TO bookings;

      COMMIT;
    `);
  }

  createSqliteIndexes(db);
}

function createSqliteTable(db) {
  db.exec(`
    CREATE TABLE bookings (
      id TEXT PRIMARY KEY,
      client_name TEXT NOT NULL,
      client_phone TEXT NOT NULL,
      service TEXT NOT NULL,
      barber TEXT NOT NULL,
      date TEXT NOT NULL,
      slot TEXT NOT NULL,
      notes TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
}

function createSqliteIndexes(db) {
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS bookings_active_slot_idx
      ON bookings(date, slot, barber)
      WHERE status = 'active';

    CREATE INDEX IF NOT EXISTS bookings_lookup_idx
      ON bookings(status, date, barber, slot);
  `);
}

async function handlePublicGetBookings(requestUrl, response) {
  const barber = sanitizeOptionalText(requestUrl.searchParams.get("barber"));
  const date = sanitizeOptionalText(requestUrl.searchParams.get("date"));
  const bookings = await database.listPublicBookings({ barber, date });
  return sendJson(response, 200, { bookings });
}

async function handlePublicCreateBooking(payload, response) {
  const booking = validateBookingFields(payload);
  const timestamp = new Date().toISOString();

  const record = {
    id: randomUUID(),
    clientName: booking.clientName,
    clientPhone: booking.clientPhone,
    service: booking.service,
    barber: booking.barber,
    date: booking.date,
    slot: booking.slot,
    notes: booking.notes,
    status: "active",
    createdAt: timestamp,
    updatedAt: timestamp
  };

  await database.insertBooking(record);
  return sendJson(response, 201, { booking: record });
}

async function handleAdminRoutes(route, request, response, requestUrl) {
  if (route.resource === "login" && request.method === "POST") {
    const payload = await readJsonBody(request);
    return handleAdminLogin(payload, response);
  }

  if (route.resource === "logout" && request.method === "POST") {
    return handleAdminLogout(request, response);
  }

  if (route.resource === "session" && request.method === "GET") {
    return handleAdminSession(request, response);
  }

  requireAdmin(request);

  if (route.resource === "bookings" && route.id === null && request.method === "GET") {
    return handleAdminGetBookings(requestUrl, response);
  }

  if (route.resource === "bookings" && route.id && request.method === "PUT") {
    const payload = await readJsonBody(request);
    return handleAdminUpdateBooking(route.id, payload, response);
  }

  if (route.resource === "bookings" && route.id && route.action === "status" && request.method === "PATCH") {
    const payload = await readJsonBody(request);
    return handleAdminUpdateStatus(route.id, payload, response);
  }

  if (route.resource === "bookings" && route.id && request.method === "DELETE") {
    return handleAdminHardDelete(route.id, response);
  }

  return sendJson(response, 405, { error: "Metodo nao permitido." });
}

function handleAdminLogin(payload, response) {
  const password = sanitizeRequiredText(payload && payload.password, "Informe a senha do painel.");

  if (password !== ADMIN_PASSWORD) {
    throw new UnauthorizedError("Senha administrativa incorreta.");
  }

  const sessionId = createSession();
  return sendJson(
    response,
    200,
    {
      authenticated: true,
      expiresInHours: SESSION_TTL_MS / (1000 * 60 * 60)
    },
    {
      "Set-Cookie": createSessionCookie(sessionId)
    }
  );
}

function handleAdminLogout(request, response) {
  const sessionId = getSessionIdFromRequest(request);

  if (sessionId) {
    sessions.delete(sessionId);
  }

  return sendJson(
    response,
    200,
    { authenticated: false },
    {
      "Set-Cookie": clearSessionCookie()
    }
  );
}

function handleAdminSession(request, response) {
  const authenticated = isAdminAuthenticated(request);
  return sendJson(response, 200, { authenticated });
}

async function handleAdminGetBookings(requestUrl, response) {
  const barber = sanitizeOptionalText(requestUrl.searchParams.get("barber"));
  const date = sanitizeOptionalText(requestUrl.searchParams.get("date"));
  const search = sanitizeOptionalText(requestUrl.searchParams.get("search"), 120);
  const status = normalizeStatusFilter(requestUrl.searchParams.get("status"));

  const bookings = await database.listAdminBookings({ barber, date, search, status });
  return sendJson(response, 200, { bookings });
}

async function handleAdminUpdateBooking(bookingId, payload, response) {
  const existing = await database.getBookingById(bookingId);
  if (!existing) {
    throw new NotFoundError("Agendamento nao encontrado.");
  }

  const booking = validateBookingFields(payload, { allowPast: false });
  const updatedRecord = {
    id: existing.id,
    clientName: booking.clientName,
    clientPhone: booking.clientPhone,
    service: booking.service,
    barber: booking.barber,
    date: booking.date,
    slot: booking.slot,
    notes: booking.notes,
    status: existing.status,
    createdAt: existing.createdAt,
    updatedAt: new Date().toISOString()
  };

  await database.updateBookingRecord(updatedRecord);
  return sendJson(response, 200, { booking: updatedRecord });
}

async function handleAdminUpdateStatus(bookingId, payload, response) {
  const existing = await database.getBookingById(bookingId);
  if (!existing) {
    throw new NotFoundError("Agendamento nao encontrado.");
  }

  const nextStatus = sanitizeRequiredText(payload && payload.status, "Informe o novo status.");
  if (!VALID_STATUSES.has(nextStatus)) {
    throw new BadRequestError("Status invalido.");
  }

  if (nextStatus === "active") {
    validateBookingFields(existing, { allowPast: false });
  }

  const updatedRecord = {
    ...existing,
    status: nextStatus,
    updatedAt: new Date().toISOString()
  };

  await database.updateBookingStatus(updatedRecord);
  return sendJson(response, 200, { booking: updatedRecord });
}

async function handleAdminHardDelete(bookingId, response) {
  const existing = await database.getBookingById(bookingId);
  if (!existing) {
    throw new NotFoundError("Agendamento nao encontrado.");
  }

  await database.deleteBooking(bookingId);
  return sendJson(response, 200, { deleted: true, id: bookingId });
}

function validateBookingFields(payload, options = {}) {
  if (!payload || typeof payload !== "object") {
    throw new BadRequestError("Dados de agendamento invalidos.");
  }

  const clientName = sanitizeRequiredText(payload.clientName, "Informe o nome completo.").slice(0, 120);
  const clientPhone = sanitizeRequiredText(payload.clientPhone, "Informe o WhatsApp.").slice(0, 30);
  const service = sanitizeRequiredText(payload.service, "Informe o servico.").slice(0, 120);
  const barber = sanitizeRequiredText(payload.barber, "Informe o profissional.").slice(0, 120);
  const date = sanitizeRequiredText(payload.date, "Informe a data.");
  const slot = sanitizeRequiredText(payload.slot, "Informe o horario.");
  const notes = sanitizeOptionalText(payload.notes, 500);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new BadRequestError("Data invalida.");
  }

  if (!/^\d{2}:\d{2}$/.test(slot)) {
    throw new BadRequestError("Horario invalido.");
  }

  if (!isBusinessDay(date)) {
    throw new BadRequestError("A barbearia atende apenas de segunda a sabado.");
  }

  const slotMinutes = timeToMinutes(slot);
  const isValidGrid =
    slotMinutes >= OPEN_MINUTES &&
    slotMinutes < CLOSE_MINUTES &&
    slotMinutes % SLOT_MINUTES === 0;

  if (!isValidGrid) {
    throw new BadRequestError("Horario fora da grade da agenda.");
  }

  if (isLunchSlot(slot)) {
    throw new BadRequestError("Esse horario faz parte do intervalo de almoco.");
  }

  if (options.allowPast === false && isPastSlot(date, slot)) {
    throw new BadRequestError("Nao e possivel reservar ou reativar horarios passados.");
  }

  return { clientName, clientPhone, service, barber, date, slot, notes };
}

function serveStaticFile(requestPath, response) {
  let normalizedPath = requestPath;

  if (requestPath === "/") {
    normalizedPath = "/index.html";
  } else if (requestPath === "/admin") {
    normalizedPath = "/admin.html";
  }

  const safePath = path.normalize(normalizedPath).replace(/^(\.\.[/\\])+/, "");
  const filePath = path.join(ROOT_DIR, safePath);

  if (!filePath.startsWith(ROOT_DIR)) {
    return sendText(response, 403, "Acesso negado.");
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    return sendText(response, 404, "Arquivo nao encontrado.");
  }

  const extension = path.extname(filePath).toLowerCase();
  const contentType = CONTENT_TYPES[extension] || "application/octet-stream";
  const file = fs.readFileSync(filePath);

  response.writeHead(200, { "Content-Type": contentType });
  response.end(file);
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];

    request.on("data", (chunk) => {
      chunks.push(chunk);
    });

    request.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch (error) {
        reject(new BadRequestError("JSON invalido."));
      }
    });

    request.on("error", reject);
  });
}

function sendJson(response, statusCode, body, extraHeaders = {}) {
  const payload = JSON.stringify(body);
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    ...extraHeaders
  });
  response.end(payload);
}

function sendText(response, statusCode, text) {
  response.writeHead(statusCode, { "Content-Type": "text/plain; charset=utf-8" });
  response.end(text);
}

function normalizeStatusFilter(value) {
  if (value === "active" || value === "cancelled") {
    return value;
  }

  return "all";
}

function sanitizeRequiredText(value, message) {
  if (typeof value !== "string" || !value.trim()) {
    throw new BadRequestError(message);
  }

  return value.trim();
}

function sanitizeOptionalText(value, maxLength = 120) {
  if (typeof value !== "string") {
    return "";
  }

  return value.trim().slice(0, maxLength);
}

function createSession() {
  pruneExpiredSessions();
  const sessionId = randomUUID();
  sessions.set(sessionId, Date.now() + SESSION_TTL_MS);
  return sessionId;
}

function requireAdmin(request) {
  const sessionId = getSessionIdFromRequest(request);
  const expiresAt = sessionId ? sessions.get(sessionId) : null;

  if (!sessionId || !expiresAt || expiresAt < Date.now()) {
    if (sessionId) {
      sessions.delete(sessionId);
    }
    throw new UnauthorizedError("Sessao administrativa expirada. Faca login novamente.");
  }

  sessions.set(sessionId, Date.now() + SESSION_TTL_MS);
  return sessionId;
}

function isAdminAuthenticated(request) {
  try {
    requireAdmin(request);
    return true;
  } catch (error) {
    return false;
  }
}

function getSessionIdFromRequest(request) {
  const cookies = parseCookies(request.headers.cookie || "");
  return cookies[SESSION_COOKIE_NAME] || "";
}

function createSessionCookie(sessionId) {
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  return `${SESSION_COOKIE_NAME}=${sessionId}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}`;
}

function clearSessionCookie() {
  return `${SESSION_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`;
}

function parseCookies(cookieHeader) {
  return cookieHeader
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .reduce((cookies, part) => {
      const separatorIndex = part.indexOf("=");
      if (separatorIndex === -1) {
        return cookies;
      }

      const key = part.slice(0, separatorIndex).trim();
      const value = part.slice(separatorIndex + 1).trim();
      cookies[key] = decodeURIComponent(value);
      return cookies;
    }, {});
}

function pruneExpiredSessions() {
  const now = Date.now();
  for (const [sessionId, expiresAt] of sessions.entries()) {
    if (expiresAt < now) {
      sessions.delete(sessionId);
    }
  }
}

function getApiRouteParts(pathname) {
  const parts = pathname.split("/").filter(Boolean);

  if (parts[0] !== "api" || parts[1] !== "admin") {
    return null;
  }

  return {
    section: "admin",
    resource: parts[2] || "",
    id: parts[3] || null,
    action: parts[4] || null
  };
}

function ensureDirectory(directoryPath) {
  fs.mkdirSync(directoryPath, { recursive: true });
}

function shouldUsePostgresSsl(connectionString) {
  try {
    const parsed = new URL(connectionString);
    return !["localhost", "127.0.0.1"].includes(parsed.hostname);
  } catch (error) {
    return true;
  }
}

function getPostgresLocation(connectionString) {
  try {
    const parsed = new URL(connectionString);
    return parsed.host;
  } catch (error) {
    return "DATABASE_URL configurada";
  }
}

function isUniqueConstraintError(error) {
  return Boolean(
    error && (error.code === "23505" || error.code === "SQLITE_CONSTRAINT_UNIQUE")
  );
}

function isBusinessDay(dateIso) {
  return parseDate(dateIso).getDay() !== 0;
}

function isPastSlot(dateIso, slot) {
  if (dateIso !== getTodayIso()) {
    return parseDate(dateIso) < getTodayStart();
  }

  return timeToMinutes(slot) <= getCurrentMinutes();
}

function isLunchSlot(slot) {
  const minutes = timeToMinutes(slot);
  return minutes >= LUNCH_START && minutes < LUNCH_END;
}

function parseDate(dateIso) {
  return new Date(`${dateIso}T00:00:00`);
}

function getTodayIso() {
  return toIsoDate(new Date());
}

function getTodayStart() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return today;
}

function toIsoDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function timeToMinutes(time) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

function getCurrentMinutes() {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

function resolveAdminPassword() {
  const password = typeof process.env.ADMIN_PASSWORD === "string"
    ? process.env.ADMIN_PASSWORD.trim()
    : "";

  if (password) {
    return password;
  }

  if (isOnlineEnvironment()) {
    throw new Error("ADMIN_PASSWORD e obrigatoria em ambiente online.");
  }

  return "monarca123";
}

function isOnlineEnvironment() {
  return process.env.NODE_ENV === "production" || process.env.RENDER === "true";
}

class BadRequestError extends Error {}
class UnauthorizedError extends Error {}
class NotFoundError extends Error {}
