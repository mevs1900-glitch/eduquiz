/* global process */
// api/ia.js — Única puerta hacia la IA de EduQuiz.
// Las claves viven SOLO aquí (variables de Vercel sin VITE_). El navegador nunca las ve.
//
// Variables en Vercel (Settings → Environment Variables):
//   ANTHROPIC_API_KEY   clave de console.anthropic.com        (opcional: respaldo)
//   OPENROUTER_API_KEY  clave de openrouter.ai                 (opcional)
//   DEEPSEEK_API_KEY    clave de platform.deepseek.com         (principal)
// Opcionales para cambiar modelos u orden sin tocar código:
//   MODELO_ANTHROPIC_RAPIDO, MODELO_ANTHROPIC_EXPERTO, MODELO_OPENROUTER_RAPIDO,
//   MODELO_OPENROUTER_EXPERTO, MODELO_DEEPSEEK, ORDEN_GENERAR, ORDEN_EVALUAR,
//   LIMITE_POR_HORA

const env = (k, d) => (process.env[k] || d || "").trim();

// Sonnet 4 (claude-sonnet-4-20250514) fue retirado el 15-06-2026: por eso fallaba la corrección de desarrollo.
const MODELOS = {
  anthropic: { rapido: env("MODELO_ANTHROPIC_RAPIDO", "claude-haiku-4-5-20251001"), experto: env("MODELO_ANTHROPIC_EXPERTO", "claude-sonnet-5-5") },
  openrouter: { rapido: env("MODELO_OPENROUTER_RAPIDO", "deepseek/deepseek-chat"), experto: env("MODELO_OPENROUTER_EXPERTO", "anthropic/claude-sonnet-5.5") },
  deepseek: { rapido: env("MODELO_DEEPSEEK", "deepseek-flash"), experto: env("MODELO_DEEPSEEK", "deepseek-flash") },
};

// Orden de respaldo por tarea: usa solo los proveedores que tengan clave en Vercel.
// Este servidor solo recibe texto: las fotos y archivos se leen en el dispositivo del usuario (src/archivos.js).
const lista = (k, d) => env(k, d).split(",").map(s => s.trim()).filter(Boolean);
const ORDEN = {
  generar: lista("ORDEN_GENERAR", "deepseek,openrouter,anthropic"),
  evaluar: lista("ORDEN_EVALUAR", "deepseek,anthropic,openrouter"),
};
const NIVEL = { generar: "rapido", evaluar: "experto" };

const CLAVE = { anthropic: "ANTHROPIC_API_KEY", openrouter: "OPENROUTER_API_KEY", deepseek: "DEEPSEEK_API_KEY" };

// ---------- Prompts (fijos en el servidor: el navegador solo manda datos) ----------
const SISTEMA = {
  tema: "Eres un profesor chileno experto en el currículum nacional (Mineduc). Creas preguntas sobre el tema indicado, al nivel del curso indicado, usando solo conocimiento escolar ampliamente aceptado y verificable. Si no estás seguro de un dato (fecha, cifra, nombre), no lo uses en la pregunta. Si el tema no es educativo o es inapropiado para estudiantes, responde {\"topic\":\"\",\"questions\":[]}. Escribe en español de Chile con tildes correctas. Responde SOLO con JSON válido.",
  generar: "Eres un asistente académico especializado en educación chilena (básica y media). Creas preguntas SOLO a partir del contenido entregado por el docente o estudiante. No agregues datos, fechas ni cifras que no estén en ese contenido. Si el contenido no alcanza para todas las preguntas pedidas, genera menos antes que inventar. Escribe en español de Chile con tildes correctas. Responde SOLO con JSON válido.",
  evaluar: "Eres un profesor evaluador experto. Evalúas con criterio pedagógico justo y retroalimentación breve y amable para estudiantes. Escribe en español de Chile con tildes correctas. Responde SOLO con JSON válido.",
};

const FORMATO = `Devuelve SOLO un JSON con esta estructura:
{
  "topic": "tema principal",
  "questions": [
    { "type": "multiple", "question": "pregunta clara con una sola respuesta correcta", "options": ["A", "B", "C", "D"], "answer": 0, "explanation": "explicación breve", "topic": "subtema", "pagina": null },
    { "type": "development", "question": "pregunta abierta", "answer": "respuesta esperada", "explanation": "qué debe incluir una buena respuesta", "topic": "subtema", "pagina": null }
  ]
}`;

function promptGenerar({ contenido, numMC, numDev }) {
  const conPaginas = /\[p\. \d+\]/.test(contenido);
  return `Genera ${numMC} preguntas de selección múltiple y ${numDev} preguntas de desarrollo sobre este contenido.

Contenido:
"""
${contenido}
"""

${FORMATO}

Reglas:
1. Todo debe poder responderse con el contenido entregado.
2. "answer" en selección múltiple es el índice (0 a 3) de la opción correcta; varía su posición entre preguntas.
3. Sin preguntas repetidas ni ambiguas.
4. Reparte las preguntas por TODO el contenido, de principio a fin, no solo el comienzo.
5. ${conPaginas ? 'El contenido trae marcas como [p. 45]: en "pagina" pon el número de la página de donde sale cada pregunta.' : '"pagina" siempre null.'}`;
}

function promptTema({ contenido, numMC, numDev, curso }) {
  return `Genera ${numMC} preguntas de selección múltiple y ${numDev} preguntas de desarrollo sobre este tema, para estudiantes de ${curso} en Chile.

Tema: """${contenido}"""

${FORMATO}

Reglas:
1. Nivel adecuado a ${curso}, según el currículum chileno.
2. Solo datos seguros y ampliamente aceptados; si dudas de un dato, no lo uses.
3. "answer" en selección múltiple es el índice (0 a 3) de la opción correcta; varía su posición.
4. Sin preguntas repetidas ni ambiguas. "pagina" siempre null.`;
}

function promptEvaluar({ pregunta, respuesta, esperada }) {
  return `Pregunta: """${pregunta}"""
Respuesta del estudiante: """${respuesta}"""
Respuesta esperada: """${esperada}"""

Evalúa con escala 0-5: 0=incorrecta, 1=muy incompleta, 2=parcialmente correcta, 3=correcta básica, 4=correcta y explicada, 5=excelente.
Devuelve SOLO JSON:
{"score":0,"level":"Insuficiente","strengths":["..."],"improve":["..."],"expected":"...","recommendation":"..."}
Niveles: 0-1=Insuficiente, 2=Básico, 3-4=Bueno, 5=Excelente. Máximo 2 ítems por lista.`;
}

// ---------- Validación de entrada ----------
const LIM = { contenido: 200000, texto: 3000 }; // ~100 páginas de libro
const CURSOS = ["1° básico", "2° básico", "3° básico", "4° básico", "5° básico", "6° básico", "7° básico", "8° básico", "1° medio", "2° medio", "3° medio", "4° medio", "Universitario o adulto"];

function validar(tarea, d) {
  const s = v => (typeof v === "string" ? v.trim() : "");
  if (tarea === "generar") {
    const contenido = s(d.contenido);
    const numMC = Math.max(0, Math.min(30, parseInt(d.numMC, 10) || 0));
    const numDev = Math.max(0, Math.min(10, parseInt(d.numDev, 10) || 0));
    const modo = d.modo === "tema" ? "tema" : "texto";
    const curso = s(d.curso);
    if (modo === "tema") {
      if (contenido.length < 3 || contenido.length > 300) return { error: "Escribe un tema corto, por ejemplo: La Revolución Francesa." };
      if (!CURSOS.includes(curso)) return { error: "Elige el curso." };
    } else if (contenido.length < 20) return { error: "El contenido es muy corto (mínimo 20 caracteres)." };
    if (contenido.length > LIM.contenido) return { error: `El contenido es muy largo (máximo ${LIM.contenido.toLocaleString("es-CL")} caracteres).` };
    if (numMC + numDev < 1) return { error: "Elige al menos 1 pregunta." };
    return { ok: { contenido, numMC, numDev, modo, curso } };
  }
  if (tarea === "evaluar") {
    const pregunta = s(d.pregunta), respuesta = s(d.respuesta), esperada = s(d.esperada);
    if (!pregunta || !respuesta) return { error: "Falta la pregunta o la respuesta." };
    if ([pregunta, respuesta, esperada].some(x => x.length > LIM.texto)) return { error: "La respuesta es demasiado larga." };
    return { ok: { pregunta, respuesta, esperada } };
  }
  return { error: "Tarea desconocida." };
}

// ---------- Llamadas a cada proveedor ----------
async function conTiempo(url, opciones, ms, fetchFn) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try { return await fetchFn(url, { ...opciones, signal: ctrl.signal }); }
  finally { clearTimeout(t); }
}

class ErrorProveedor extends Error {
  constructor(status, detalle) { super(`HTTP ${status}`); this.status = status; this.detalle = detalle; }
}

async function llamarAnthropic({ clave, modelo, sistema, texto, maxTokens, fetchFn }) {
  const content = texto;
  const r = await conTiempo("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": clave, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: modelo, max_tokens: maxTokens, system: sistema, messages: [{ role: "user", content }] }),
  }, 50000, fetchFn);
  if (!r.ok) throw new ErrorProveedor(r.status, (await r.text()).slice(0, 300));
  const data = await r.json();
  if (data.stop_reason === "max_tokens") throw new ErrorProveedor(502, "respuesta cortada (max_tokens)");
  return (data.content || []).filter(b => b.type === "text").map(b => b.text).join("\n");
}

// OpenRouter y DeepSeek usan el mismo formato (compatible con OpenAI).
async function llamarCompatible({ url, clave, modelo, sistema, texto, maxTokens, fetchFn, extra = {} }) {
  const content = texto;
  const r = await conTiempo(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${clave}`, ...extra },
    body: JSON.stringify({ model: modelo, max_tokens: maxTokens, temperature: 0.4, messages: [{ role: "system", content: sistema }, { role: "user", content }] }),
  }, 50000, fetchFn);
  if (!r.ok) throw new ErrorProveedor(r.status, (await r.text()).slice(0, 300));
  const data = await r.json();
  const choice = data.choices?.[0];
  if (choice?.finish_reason === "length") throw new ErrorProveedor(502, "respuesta cortada (length)");
  return choice?.message?.content || "";
}

function llamar(proveedor, args) {
  if (proveedor === "anthropic") return llamarAnthropic(args);
  if (proveedor === "openrouter") return llamarCompatible({ ...args, url: "https://openrouter.ai/api/v1/chat/completions", extra: { "HTTP-Referer": "https://eduquiz-six.vercel.app", "X-Title": "EduQuiz IA" } });
  if (proveedor === "deepseek") return llamarCompatible({ ...args, url: "https://api.deepseek.com/chat/completions" });
  throw new Error("Proveedor desconocido");
}

// Pausa por proveedor cuando falla (vive mientras la función siga "tibia" en Vercel).
const pausas = new Map();
function pausar(p, status) {
  const seg = status === 401 || status === 403 || status === 402 ? 1800 : status === 429 ? 120 : 60;
  pausas.set(p, Date.now() + seg * 1000);
}

// ---------- Utilidades de respuesta ----------
export function extraerJSON(raw) {
  if (!raw) return null;
  const limpio = raw.replace(/```json|```/g, "").trim();
  try { return JSON.parse(limpio); } catch { /* sigue */ }
  const a = limpio.indexOf("{"), b = limpio.lastIndexOf("}");
  if (a >= 0 && b > a) { try { return JSON.parse(limpio.slice(a, b + 1)); } catch { /* nada */ } }
  return null;
}

const pag = v => { const n = parseInt(v, 10); return Number.isInteger(n) && n > 0 && n < 100000 ? n : null; };

function normalizarCuestionario(obj) {
  if (!obj || !Array.isArray(obj.questions)) return null;
  const questions = obj.questions.filter(q => q && typeof q.question === "string" && q.question.trim()).map(q => {
    if (q.type === "multiple") {
      const options = Array.isArray(q.options) ? q.options.map(String).slice(0, 4) : [];
      const answer = Number.isInteger(q.answer) ? q.answer : parseInt(q.answer, 10);
      if (options.length !== 4 || !(answer >= 0 && answer <= 3)) return null;
      return { type: "multiple", question: q.question, options, answer, explanation: String(q.explanation || ""), topic: String(q.topic || ""), pagina: pag(q.pagina) };
    }
    return { type: "development", question: q.question, answer: String(q.answer || q.explanation || ""), explanation: String(q.explanation || q.answer || ""), topic: String(q.topic || ""), pagina: pag(q.pagina) };
  }).filter(Boolean);
  return questions.length ? { topic: String(obj.topic || "Cuestionario"), questions } : null;
}

// ---------- Seguridad: quién llama y cuánto ----------
const PROYECTO = "eduquizproia";
const CORREO_ADMIN = "mevs1900@gmail.com";

// 1) Verifica el token de Google/Firebase. 2) Exige cuenta con correo (sin invitados).
// 3) Lee el perfil en Firestore CON el token del usuario y exige estado "aprobado".
async function verificarUsuario(req, fetchFn) {
  const h = req.headers?.authorization || req.headers?.Authorization || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : "";
  const apiKey = env("FIREBASE_API_KEY", FIREBASE_WEB_KEY);
  if (!token || !apiKey) return { error: 401 };
  const r = await conTiempo(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken: token }),
  }, 8000, fetchFn);
  if (!r.ok) return { error: 401 };
  const u = (await r.json()).users?.[0];
  if (!u?.localId) return { error: 401 };
  if (!u.email) return { error: 403 }; // cuentas anónimas: ya no tienen acceso
  if (u.email === CORREO_ADMIN && u.emailVerified) return { uid: u.localId };
  const p = await conTiempo(`https://firestore.googleapis.com/v1/projects/${PROYECTO}/databases/(default)/documents/usuarios/${encodeURIComponent(u.localId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  }, 8000, fetchFn);
  if (!p.ok) return { error: 403 };
  const estado = (await p.json()).fields?.estado?.stringValue;
  return estado === "aprobado" ? { uid: u.localId } : { error: 403 };
}

// apiKey web de Firebase: es pública por diseño (también está en App.jsx); la seguridad la da el token.
const FIREBASE_WEB_KEY = "AIzaSyAOSc1f0ZH9BvjHIiy40syoIuIJq6ot7U0";

const usos = new Map(); // uid -> [marcas de tiempo]
function dentroDelLimite(uid) {
  const tope = parseInt(env("LIMITE_POR_HORA", "40"), 10) || 40;
  const ahora = Date.now();
  const recientes = (usos.get(uid) || []).filter(t => ahora - t < 3600_000);
  if (recientes.length >= tope) return false;
  recientes.push(ahora); usos.set(uid, recientes);
  return true;
}

// ---------- Lógica principal (exportada para poder probarla sin internet) ----------
export async function procesar(req, res, deps = {}) {
  const fetchFn = deps.fetch || fetch;
  const json = (status, cuerpo) => res.status(status).json(cuerpo);

  if (req.method !== "POST") return json(405, { error: "Método no permitido." });

  const usuario = await verificarUsuario(req, fetchFn).catch(() => ({ error: 401 }));
  if (usuario.error === 401) return json(401, { error: "Tu sesión expiró. Vuelve a entrar." });
  if (usuario.error) return json(403, { error: "Tu cuenta todavía no está aprobada por el administrador." });
  if (!dentroDelLimite(usuario.uid)) return json(429, { error: "Llegaste al límite de cuestionarios por hora. Intenta más tarde." });

  const cuerpo = typeof req.body === "string" ? (() => { try { return JSON.parse(req.body); } catch { return {}; } })() : (req.body || {});
  const tarea = cuerpo.tarea;
  const v = validar(tarea, cuerpo);
  if (v.error) return json(400, { error: v.error });
  const d = v.ok;

  const esTema = tarea === "generar" && d.modo === "tema";
  const texto = tarea === "generar" ? (esTema ? promptTema(d) : promptGenerar(d)) : promptEvaluar(d);
  const maxTokens = tarea === "generar" ? 8000 : 1200;

  const candidatos = ORDEN[tarea].filter(p => env(CLAVE[p]) && !((pausas.get(p) || 0) > Date.now()));
  if (!candidatos.length) return json(503, { error: "La IA no está disponible en este momento. Intenta en unos minutos." });

  const intentos = [];
  for (const p of candidatos) {
    const modelo = MODELOS[p][NIVEL[tarea]];
    try {
      const raw = await llamar(p, { clave: env(CLAVE[p]), modelo, sistema: SISTEMA[esTema ? "tema" : tarea], texto, maxTokens, fetchFn });
      const obj = extraerJSON(raw);
      const final = tarea === "generar" ? normalizarCuestionario(obj) : obj;
      if (!final) { intentos.push(`${p}: JSON inválido`); continue; }
      return json(200, { resultado: final, proveedor: p, modelo });
    } catch (e) {
      const status = e.status || (e.name === "AbortError" ? 504 : 500);
      intentos.push(`${p}/${modelo}: ${status} ${e.detalle || e.message}`);
      if (status !== 502) pausar(p, status);
    }
  }
  console.error("[ia] todos los proveedores fallaron:", intentos.join(" | "));
  return json(502, { error: "No pudimos generar la respuesta. Intenta de nuevo en un momento." });
}

export default function handler(req, res) {
  return procesar(req, res);
}
