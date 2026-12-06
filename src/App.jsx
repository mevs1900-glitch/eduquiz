import { useState, useEffect, useRef } from "react";
import { leerArchivo, abrirPdf, leerPaginasPdf, tipoDeArchivo, ACEPTA, MAX_CHARS, MAX_PAGINAS_FOTO, MAX_PAGINAS_TEXTO } from "./archivos.js";
import { initializeApp } from "firebase/app";
import { getAuth, signInWithPopup, signInWithRedirect, getRedirectResult, GoogleAuthProvider, signOut, onAuthStateChanged } from "firebase/auth";
import { iniciarBase, obtenerPerfil, listarUsuarios, cambiarEstado, CORREO_ADMIN } from "./acceso.js";

// EduQuiz IA — diseño "Prueba corregida": hoja blanca, tinta negra y un solo rojo de lápiz corrector.
// El resultado se entrega como nota chilena de 1,0 a 7,0 (escala con 60 % de exigencia).

const firebaseConfig = {
  apiKey: "AIzaSyAOSc1f0ZH9BvjHIiy40syoIuIJq6ot7U0",
  // En producción el login de Google pasa por el mismo dominio de la app (ver rewrite en vercel.json).
  // Así funciona en iPhone/Safari, que bloquea el almacenamiento entre dominios ("missing initial state").
  authDomain: typeof window !== "undefined" && window.location.hostname === "eduquiz-six.vercel.app" ? "eduquiz-six.vercel.app" : "eduquizproia.firebaseapp.com",
  projectId: "eduquizproia",
  storageBucket: "eduquizproia.firebasestorage.app",
  messagingSenderId: "555236721804",
  appId: "1:555236721804:web:86b955e642738cfcfb27a9"
};

const firebaseApp = initializeApp(firebaseConfig);
const auth = getAuth(firebaseApp);
iniciarBase(firebaseApp);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

// Navegadores internos de WhatsApp, Instagram, Facebook, etc.: Google no permite iniciar sesión ahí.
const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
const enAppInterna = /WhatsApp|Instagram|FBAN|FBAV|FB_IAB|Line\/|MicroMessenger|TikTok|Snapchat|; wv\)/i.test(ua);
// iPhone/iPad (y Safari en general): mejor redirección que ventana emergente.
const usarRedireccion = /iPhone|iPad|iPod/i.test(ua) || (/Safari/i.test(ua) && !/Chrome|CriOS|Android|Edg/i.test(ua));

// ---------- Datos locales (historial en este navegador) ----------
const LS = {
  get: k => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } },
};
const getResultsForUser = uid => LS.get("eq:results:" + uid) || [];
const addResultForUser = (uid, r) => LS.set("eq:results:" + uid, [r, ...getResultsForUser(uid)].slice(0, 100));

// ---------- IA: única puerta, la función /api/ia del servidor ----------
async function llamarIA(tarea, datos) {
  const u = auth.currentUser;
  if (!u) throw new Error("Tu sesión expiró. Vuelve a entrar.");
  const token = await u.getIdToken();
  const r = await fetch("/api/ia", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify({ tarea, ...datos }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || "No pudimos conectar con la IA. Intenta de nuevo.");
  return data;
}

// ---------- Nota chilena ----------
// 60 % de logro = 4,0. Bajo eso sube de 1,0 a 4,0; sobre eso de 4,0 a 7,0.
function notaChilena(pct) {
  const p = Math.max(0, Math.min(100, pct));
  const n = p < 60 ? 1 + (p / 60) * 3 : 4 + ((p - 60) / 40) * 3;
  return Math.round(n * 10) / 10;
}
const fmtNota = n => n.toFixed(1).replace(".", ",");
const fmtFecha = ts => new Date(ts).toLocaleDateString("es-CL", { day: "numeric", month: "short", year: "numeric" });
const limpiar = t => (t || "").replace(/[#*`_~]/g, "").trim();
const LETRAS = ["A", "B", "C", "D"];

// Cantidad sugerida según el largo del texto (para que la IA no tenga que inventar).
const sugerencia = chars => Math.max(3, Math.min(30, Math.floor(chars / 90)));

// ---------- Piezas pequeñas ----------
function Marca() {
  return <span className="eq-marca">EduQuiz<span className="eq-marca-tick" aria-hidden="true">✓</span></span>;
}

function Nota({ valor, tam = "grande" }) {
  return <span className={"eq-nota eq-nota-" + tam} aria-label={"Nota " + fmtNota(valor)}>{fmtNota(valor)}</span>;
}

function Pie() {
  return (
    <footer className="eq-pie eq-wrap">
      <p className="eq-pie-nombre">EduQuiz</p>
      <p className="eq-suave">Pruebas hechas con IA a partir de tu propia materia. Creado por Manu en Chile, © 2026.</p>
    </footer>
  );
}

function useToast() {
  const [t, setT] = useState(null);
  const show = (msg, tipo = "ok") => { setT({ msg, tipo }); setTimeout(() => setT(null), 3500); };
  const Toast = t ? <div className={"eq-toast" + (t.tipo === "err" ? " eq-toast-err" : "")} role="status">{t.msg}</div> : null;
  return { Toast, show };
}

// ---------- Entrada ----------
function Auth() {
  const [cargando, setCargando] = useState("");
  const [error, setError] = useState("");

  const conGoogle = async () => {
    setCargando("google"); setError("");
    try {
      if (usarRedireccion) { await signInWithRedirect(auth, googleProvider); return; }
      await signInWithPopup(auth, googleProvider);
    } catch (e) {
      if (e?.code === "auth/popup-blocked") { await signInWithRedirect(auth, googleProvider); return; }
      if (e?.code !== "auth/popup-closed-by-user" && e?.code !== "auth/cancelled-popup-request") setError("No se pudo entrar con Google. Intenta de nuevo.");
    }
    setCargando("");
  };
  const copiarEnlace = async () => {
    try { await navigator.clipboard.writeText("https://eduquiz-six.vercel.app"); setError("Enlace copiado. Pégalo en Safari o Chrome."); }
    catch { setError("Copia esta dirección y ábrela en Safari o Chrome: eduquiz-six.vercel.app"); }
  };
  return (
    <div className="eq-entrada">
      <header className="eq-wrap eq-nav"><Marca /></header>
      <main className="eq-wrap eq-entrada-grid">
        <div className="eq-entrada-texto eq-aparece">
          <h1 className="eq-h1">De tu materia a una prueba.</h1>
          <p className="eq-lead">Sube la guía, el libro o una foto del cuaderno, o escribe solo el tema. EduQuiz arma la prueba, la corrige y te pone nota de 1,0 a 7,0.</p>
          {enAppInterna && (
            <div className="eq-aviso-app" role="note">
              <p><strong>Estás dentro de WhatsApp u otra app.</strong> Para entrar con Google, abre EduQuiz en Safari o Chrome: toca los tres puntos o el ícono de compartir y elige "Abrir en el navegador".</p>
              <button className="eq-link" onClick={copiarEnlace}>Copiar el enlace</button>
            </div>
          )}
          <div className="eq-acciones">
            <button className="eq-btn eq-btn-google" onClick={conGoogle} disabled={!!cargando || enAppInterna}>
              <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
              </svg>
              {cargando === "google" ? "Entrando…" : "Entrar con Google"}
            </button>
          </div>
          <p className="eq-chico eq-suave">Entra con tu cuenta de Google. La primera vez, el administrador debe aprobar tu acceso antes de que puedas crear pruebas.</p>
          {error && <p className="eq-error" role="alert">{error}</p>}
        </div>

        {/* Fragmento real de la interfaz: así se ve una pregunta corregida */}
        <figure className="eq-muestra eq-aparece eq-aparece-2" aria-label="Ejemplo de una pregunta corregida">
          <div className="eq-muestra-cabeza">
            <span className="eq-chico eq-suave">Ciencias Naturales · Fotosíntesis</span>
            <Nota valor={6.4} tam="media" />
          </div>
          <p className="eq-muestra-preg">¿En qué organelo de la célula vegetal ocurre la fotosíntesis?</p>
          <ul className="eq-muestra-ops">
            {["Mitocondria", "Cloroplasto", "Núcleo", "Ribosoma"].map((o, i) => (
              <li key={o} className={"eq-op" + (i === 1 ? " eq-op-ok" : "")} data-estado={i === 1 ? "correcta" : ""}>
                <span className="eq-burbuja">{LETRAS[i]}</span>
                <span className="eq-op-texto">{o}</span>
                {i === 1 && <span className="eq-tick" aria-hidden="true">✓</span>}
              </li>
            ))}
          </ul>
          <figcaption className="eq-chico eq-suave">Cada respuesta viene con su explicación, sacada de tu propio texto.</figcaption>
        </figure>
      </main>
      <Pie />
    </div>
  );
}

// ---------- Barra superior ----------
function Barra({ user, perfil, pendientes, onNav, onLogout, actual }) {
  return (
    <header className="eq-barra">
      <div className="eq-wrap eq-nav">
        <button className="eq-marca-btn" onClick={() => onNav("home")} aria-label="Ir al inicio"><Marca /></button>
        <nav className="eq-nav-links" aria-label="Principal">
          <button className="eq-link" aria-current={actual === "quiz" ? "page" : undefined} onClick={() => onNav("quiz")}>Nueva prueba</button>
          <button className="eq-link" aria-current={actual === "history" ? "page" : undefined} onClick={() => onNav("history")}>Mis notas</button>
          {perfil?.rol === "admin" && <button className="eq-link" aria-current={actual === "usuarios" ? "page" : undefined} onClick={() => onNav("usuarios")}>Usuarios{pendientes > 0 ? ` (${pendientes})` : ""}</button>}
        </nav>
        <div className="eq-usuario">
          {user.photo
            ? <img src={user.photo} alt="" className="eq-avatar" referrerPolicy="no-referrer" />
            : <span className="eq-avatar eq-avatar-letra" aria-hidden="true">{user.name.charAt(0).toUpperCase()}</span>}
          <button className="eq-link" onClick={onLogout}>Salir</button>
        </div>
      </div>
    </header>
  );
}

// ---------- Inicio ----------
function Home({ user, onNav }) {
  const resultados = getResultsForUser(user.uid);
  const notas = resultados.map(r => notaChilena(r.pct));
  const promedio = notas.length ? notas.reduce((a, b) => a + b, 0) / notas.length : null;
  const mejor = notas.length ? Math.max(...notas) : null;
  const h = new Date().getHours();
  const saludo = h < 12 ? "Buenos días" : h < 20 ? "Buenas tardes" : "Buenas noches";
  const nombre = ", " + user.name.split(" ")[0];

  return (
    <main className="eq-wrap eq-pagina">
      <section className="eq-inicio eq-aparece">
        <div>
          <h1 className="eq-h1">{saludo}{nombre}.</h1>
          <p className="eq-lead">Sube tu guía, una foto del cuaderno o pega la materia, y haz una prueba en pocos minutos.</p>
          <button className="eq-btn" onClick={() => onNav("quiz")}>Crear una prueba nueva</button>
        </div>
        <div className="eq-hoja eq-resumen" aria-label="Resumen de tus notas">
          {resultados.length === 0 ? (
            <>
              <p className="eq-h3">Aún no tienes notas.</p>
              <p className="eq-suave">Cuando termines tu primera prueba, aquí verás tu promedio y tu mejor nota.</p>
            </>
          ) : (
            <dl className="eq-cifras">
              <div><dt>Promedio</dt><dd><Nota valor={promedio} tam="grande" /></dd></div>
              <div><dt>Mejor nota</dt><dd><Nota valor={mejor} tam="media" /></dd></div>
              <div><dt>Pruebas hechas</dt><dd className="eq-cifra">{resultados.length}</dd></div>
            </dl>
          )}
        </div>
      </section>

      {resultados.length > 0 && (
        <section className="eq-seccion">
          <div className="eq-titulo-fila">
            <h2 className="eq-h2">Últimas pruebas</h2>
            <button className="eq-link" onClick={() => onNav("history")}>Ver todas</button>
          </div>
          <ListaNotas resultados={resultados.slice(0, 3)} />
        </section>
      )}
    </main>
  );
}

function ListaNotas({ resultados }) {
  return (
    <ul className="eq-lista">
      {resultados.map((r, i) => (
        <li key={r.ts + "-" + i} className="eq-lista-fila">
          <div className="eq-lista-texto">
            <p className="eq-lista-tema">{r.topic}</p>
            <p className="eq-chico eq-suave">{fmtFecha(r.ts)} · {Number(r.correct).toLocaleString("es-CL")} de {r.total} puntos · {r.pct}% de logro</p>
          </div>
          <Nota valor={notaChilena(r.pct)} tam="media" />
        </li>
      ))}
    </ul>
  );
}

// ---------- Crear prueba ----------
function Contador({ etiqueta, ayuda, valor, setValor, max }) {
  return (
    <div className="eq-contador">
      <div>
        <p className="eq-contador-etiqueta">{etiqueta}</p>
        <p className="eq-chico eq-suave">{ayuda}</p>
      </div>
      <div className="eq-contador-control">
        <button className="eq-paso" onClick={() => setValor(Math.max(0, valor - 1))} disabled={valor <= 0} aria-label={"Quitar una de " + etiqueta}>−</button>
        <output className="eq-cifra" aria-live="polite">{valor}</output>
        <button className="eq-paso" onClick={() => setValor(Math.min(max, valor + 1))} disabled={valor >= max} aria-label={"Agregar una de " + etiqueta}>+</button>
      </div>
    </div>
  );
}

const esCelular = () => typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;

function SubirMaterial({ onTexto, ocupado, setOcupado }) {
  const archivoRef = useRef(null);
  const camaraRef = useRef(null);
  const [estado, setEstado] = useState(null); // { tipo: "info" | "ok" | "error", msg }
  const [arrastrando, setArrastrando] = useState(false);
  const [pdf, setPdf] = useState(null);       // PDF largo esperando que elijan páginas
  const [rango, setRango] = useState({ desde: 1, hasta: 1 });
  const cola = useRef([]);

  const limpiarInputs = () => {
    if (archivoRef.current) archivoRef.current.value = "";
    if (camaraRef.current) camaraRef.current.value = "";
  };

  // Procesa los archivos uno por uno; si un PDF es largo, se detiene para que elijan las páginas.
  const siguiente = async () => {
    const f = cola.current.shift();
    if (!f) { setOcupado(false); limpiarInputs(); return; }
    try {
      setEstado({ tipo: "info", msg: `Abriendo ${f.name}…` });
      if (tipoDeArchivo(f) === "pdf") {
        const info = await abrirPdf(f);
        const max = info.escaneado ? MAX_PAGINAS_FOTO : MAX_PAGINAS_TEXTO;
        if (info.paginas > max || info.paginas > 20) {
          setPdf(info);
          setRango({ desde: 1, hasta: Math.min(info.paginas, max) });
          setEstado(null);
          return; // espera a que el usuario elija
        }
        const r = await leerPaginasPdf(info, 1, info.paginas, m => setEstado({ tipo: "info", msg: m }));
        terminar(f.name, r.texto);
      } else {
        const texto = await leerArchivo(f, m => setEstado({ tipo: "info", msg: m }));
        terminar(f.name, texto);
      }
    } catch (e) {
      setEstado({ tipo: "error", msg: `${f.name}: ${e.message || "No se pudo leer el archivo."}` });
      cola.current = [];
      setOcupado(false); limpiarInputs();
      return;
    }
    await siguiente();
  };

  const terminar = (nombre, texto) => {
    if (!texto || texto.length < 20) throw new Error("No encontramos texto en el archivo.");
    onTexto(texto, nombre);
    setEstado({ tipo: "ok", msg: `Listo: agregamos el texto de ${nombre}. Revísalo y corrige lo que haga falta.` });
  };

  const procesar = lista => {
    const archivos = Array.from(lista || []);
    if (!archivos.length || ocupado) return;
    cola.current = archivos;
    setOcupado(true);
    siguiente();
  };

  const usarPaginas = async () => {
    const info = pdf; setPdf(null);
    try {
      const r = await leerPaginasPdf(info, rango.desde, rango.hasta, m => setEstado({ tipo: "info", msg: m }));
      terminar(`${info.nombre}, páginas ${r.desde} a ${r.hasta}`, r.texto);
    } catch (e) {
      setEstado({ tipo: "error", msg: `${info.nombre}: ${e.message}` });
      cola.current = [];
      setOcupado(false); limpiarInputs();
      return;
    }
    await siguiente();
  };
  const cancelarPdf = () => { setPdf(null); setEstado(null); siguiente(); };

  const maxRango = pdf ? (pdf.escaneado ? MAX_PAGINAS_FOTO : MAX_PAGINAS_TEXTO) : 0;
  const totalRango = rango.hasta - rango.desde + 1;
  const setNum = (campo, v) => {
    const n = Math.max(1, Math.min(pdf.paginas, parseInt(v, 10) || 1));
    setRango(r => {
      const nuevo = { ...r, [campo]: n };
      if (campo === "desde" && nuevo.hasta < n) nuevo.hasta = Math.min(pdf.paginas, n + maxRango - 1);
      if (campo === "hasta" && nuevo.desde > n) nuevo.desde = n;
      return nuevo;
    });
  };

  return (
    <div
      className={"eq-subir" + (arrastrando ? " eq-subir-encima" : "")}
      onDragOver={e => { e.preventDefault(); setArrastrando(true); }}
      onDragLeave={() => setArrastrando(false)}
      onDrop={e => { e.preventDefault(); setArrastrando(false); procesar(e.dataTransfer.files); }}
    >
      {!pdf && (
        <div className="eq-subir-botones">
          <button type="button" className="eq-btn eq-btn-oscuro" onClick={() => archivoRef.current?.click()} disabled={ocupado}>Subir archivo</button>
          {esCelular() && <button type="button" className="eq-btn eq-btn-sec" onClick={() => camaraRef.current?.click()} disabled={ocupado}>Tomar foto</button>}
          <p className="eq-chico eq-suave">PDF (también libros), Word (.docx), TXT o fotos JPG y PNG{esCelular() ? "" : ". También puedes arrastrarlos aquí"}.</p>
        </div>
      )}

      {pdf && (
        <div className="eq-rango" role="group" aria-label="Elegir páginas del PDF">
          <p className="eq-rango-titulo">{pdf.nombre} tiene {pdf.paginas} páginas{pdf.escaneado ? " escaneadas" : ""}.</p>
          <p className="eq-chico eq-suave">
            {pdf.escaneado
              ? `Es un PDF de fotos: se leen hasta ${MAX_PAGINAS_FOTO} páginas por vez.`
              : `Elige las páginas del capítulo que estás estudiando. Puedes usar hasta ${MAX_PAGINAS_TEXTO} páginas por prueba.`}
          </p>
          <div className="eq-rango-campos">
            <label>Desde la página <input type="number" inputMode="numeric" min={1} max={pdf.paginas} value={rango.desde} onChange={e => setNum("desde", e.target.value)} /></label>
            <label>hasta la <input type="number" inputMode="numeric" min={1} max={pdf.paginas} value={rango.hasta} onChange={e => setNum("hasta", e.target.value)} /></label>
          </div>
          {totalRango > maxRango && <p className="eq-chico eq-aviso-linea">Son {totalRango} páginas: se usarán las primeras {maxRango} (de la {rango.desde} a la {rango.desde + maxRango - 1}).</p>}
          <div className="eq-acciones eq-acciones-chicas">
            <button type="button" className="eq-btn" onClick={usarPaginas}>Usar estas páginas</button>
            <button type="button" className="eq-btn eq-btn-sec" onClick={cancelarPdf}>Cancelar</button>
          </div>
        </div>
      )}

      <input ref={archivoRef} type="file" accept={ACEPTA} multiple hidden onChange={e => procesar(e.target.files)} />
      <input ref={camaraRef} type="file" accept="image/*" capture="environment" hidden onChange={e => procesar(e.target.files)} />
      {estado && <p className={"eq-subir-estado eq-subir-" + estado.tipo} role={estado.tipo === "error" ? "alert" : "status"}>{estado.msg}</p>}
      <p className="eq-chico eq-suave eq-subir-privacidad">Los archivos y fotos se leen en tu propio dispositivo: no se suben a ningún lado. A la IA solo llega el texto que ves abajo. Las fotos funcionan mejor con letra impresa y buena luz.</p>
    </div>
  );
}

const CURSOS = ["1° básico", "2° básico", "3° básico", "4° básico", "5° básico", "6° básico", "7° básico", "8° básico", "1° medio", "2° medio", "3° medio", "4° medio", "Universitario o adulto"];
const LARGO_TEMA = 300; // con menos caracteres, se trata como un tema

function QuizInput({ onGenerate }) {
  const [texto, setTexto] = useState("");
  const [numMC, setNumMC] = useState(8);
  const [numDev, setNumDev] = useState(2);
  const [curso, setCurso] = useState("");
  const [leyendo, setLeyendo] = useState(false);
  const total = numMC + numDev;
  const largo = texto.trim().length;
  const esTema = largo >= 3 && largo < LARGO_TEMA;
  const sug = sugerencia(largo);
  const listo = total > 0 && !leyendo && (esTema ? !!curso : largo >= LARGO_TEMA);
  const agregar = (nuevo, origen) => setTexto(t => ((t.trim() ? t.trim() + "\n\n" : "") + `[${origen}]\n` + nuevo.trim()).slice(0, MAX_CHARS));

  return (
    <main className="eq-wrap eq-pagina">
      <div className="eq-crear">
        <div className="eq-crear-texto eq-aparece">
          <h1 className="eq-h2">Nueva prueba</h1>
          <p className="eq-lead">Sube la guía, el libro o una foto del cuaderno, pega la materia o escribe solo el tema.</p>
          <SubirMaterial onTexto={agregar} ocupado={leyendo} setOcupado={setLeyendo} />
          <label htmlFor="materia" className="eq-etiqueta-area">Texto o tema de la prueba</label>
          <textarea id="materia" className="eq-area" rows={12} value={texto} onChange={e => setTexto(e.target.value)} placeholder="Pega aquí la materia, o escribe solo el tema. Por ejemplo: «La Revolución Francesa» o «Fracciones y decimales»." maxLength={MAX_CHARS} disabled={leyendo} />
          <p className="eq-chico eq-suave eq-area-info">
            {largo.toLocaleString("es-CL")} de {MAX_CHARS.toLocaleString("es-CL")} caracteres
            {!esTema && largo >= LARGO_TEMA && total > sug && <span className="eq-aviso-linea"> · Para este texto recomendamos hasta {sug} preguntas, así la IA no tiene que rellenar.</span>}
            {largo > 0 && !leyendo && <> · <button type="button" className="eq-link eq-link-chico" onClick={() => setTexto("")}>Borrar texto</button></>}
          </p>
          {esTema && (
            <div className="eq-tema" role="note">
              <p><strong>Escribiste un tema, no un texto.</strong> EduQuiz armará la prueba con lo que la IA sabe de ese tema, según el currículum chileno. Puede equivocarse en fechas o datos: revisa las respuestas con tu cuaderno o libro.</p>
              <label className="eq-tema-curso">¿Para qué curso?
                <select value={curso} onChange={e => setCurso(e.target.value)}>
                  <option value="">Elige el curso</option>
                  {CURSOS.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
            </div>
          )}
        </div>

        <aside className="eq-hoja eq-crear-panel eq-aparece eq-aparece-2" aria-label="Configurar la prueba">
          <h2 className="eq-h3">Tu prueba tendrá</h2>
          <Contador etiqueta="Alternativas" ayuda="Cuatro opciones" valor={numMC} setValor={setNumMC} max={30} />
          <Contador etiqueta="Desarrollo" ayuda="Corregida por IA" valor={numDev} setValor={setNumDev} max={10} />
          <p className="eq-total"><span className="eq-cifra">{total}</span> preguntas en total</p>
          <button className="eq-btn eq-btn-ancho" disabled={!listo} onClick={() => onGenerate({ text: texto, numMC, numDev, modo: esTema ? "tema" : "texto", curso })}>Crear prueba</button>
          {!listo && <p className="eq-chico eq-suave">{leyendo ? "Esperando que termine de leer el archivo…" : total === 0 ? "Elige al menos una pregunta." : esTema ? "Elige el curso para crear la prueba sobre este tema." : "Sube un archivo, pega la materia o escribe un tema."}</p>}
        </aside>
      </div>
    </main>
  );
}

function Loading() {
  const pasos = ["Leyendo tu materia", "Escribiendo las preguntas", "Revisando las alternativas"];
  const [i, setI] = useState(0);
  useEffect(() => { const t = setInterval(() => setI(x => Math.min(x + 1, pasos.length - 1)), 4000); return () => clearInterval(t); }, [pasos.length]);
  return (
    <main className="eq-wrap eq-pagina eq-cargando" aria-live="polite">
      <h1 className="eq-h2">Preparando tu prueba…</h1>
      <p className="eq-lead">{pasos[i]}. Suele tomar entre 10 y 40 segundos; con libros largos, un poco más.</p>
      <div className="eq-barra-carga" aria-hidden="true"><span /></div>
    </main>
  );
}

// ---------- Responder ----------
function Retro({ fb, q }) {
  if (!fb) return null;
  if (q.type === "multiple") {
    return (
      <div className={"eq-retro " + (fb.correct ? "eq-retro-ok" : "eq-retro-mal")} role="status">
        <p className="eq-retro-titulo">{fb.correct ? "Correcta." : `Incorrecta. La respuesta era la ${LETRAS[q.answer]}.`}</p>
        {q.explanation && <p>{limpiar(q.explanation)}</p>}
      </div>
    );
  }
  const p = fb.parsed || {};
  return (
    <div className="eq-retro eq-retro-dev" role="status">
      {typeof p.score === "number" && (
        <p className="eq-retro-puntaje"><span className="eq-nota eq-nota-media">{p.score}/5</span><span>{p.level || ""}</span></p>
      )}
      {p.strengths?.length > 0 && <div><p className="eq-retro-titulo">Lo que está bien</p><ul>{p.strengths.map((s, i) => <li key={i}>{limpiar(s)}</li>)}</ul></div>}
      {p.improve?.length > 0 && <div><p className="eq-retro-titulo">Para mejorar</p><ul>{p.improve.map((s, i) => <li key={i}>{limpiar(s)}</li>)}</ul></div>}
      {p.recommendation && <div><p className="eq-retro-titulo">Qué estudiar</p><p>{limpiar(p.recommendation)}</p></div>}
      {(p.expected || q.answer) && <div><p className="eq-retro-titulo">Respuesta esperada</p><p>{limpiar(p.expected || q.answer)}</p></div>}
    </div>
  );
}

function Quiz({ quiz, onFinish, onRestart, show, modoTema }) {
  const [cur, setCur] = useState(0);
  const [answers, setAnswers] = useState({});
  const [feedback, setFeedback] = useState({});
  const [devText, setDevText] = useState("");
  const [revisando, setRevisando] = useState(false);
  const q = quiz[cur];
  const respondida = feedback[cur] !== undefined;
  const fb = feedback[cur];
  const esUltima = cur === quiz.length - 1;
  const avance = Math.round((Object.keys(feedback).length / quiz.length) * 100);

  const elegir = idx => {
    if (respondida) return;
    setAnswers(a => ({ ...a, [cur]: idx }));
    setFeedback(f => ({ ...f, [cur]: { correct: idx === q.answer } }));
  };
  const revisar = async () => {
    if (!devText.trim() || revisando) return;
    setRevisando(true);
    setAnswers(a => ({ ...a, [cur]: devText }));
    try {
      const r = await llamarIA("evaluar", { pregunta: q.question, respuesta: devText, esperada: q.answer || q.explanation || "" });
      setFeedback(f => ({ ...f, [cur]: { correct: null, parsed: r.resultado || {} } }));
    } catch (e) {
      show(e.message, "err");
      setAnswers(a => { const c = { ...a }; delete c[cur]; return c; });
    }
    setRevisando(false);
  };
  const ir = n => { setCur(n); setDevText(typeof answers[n] === "string" ? answers[n] : ""); window.scrollTo({ top: 0, behavior: "smooth" }); };

  return (
    <main className="eq-wrap eq-pagina eq-responder">
      <div className="eq-progreso">
        <p><strong>Pregunta {cur + 1}</strong> <span className="eq-suave">de {quiz.length}</span></p>
        <button className="eq-link" onClick={() => { if (window.confirm("¿Salir de la prueba? Se perderán tus respuestas.")) onRestart(); }}>Salir de la prueba</button>
      </div>
      <div className="eq-barra-avance" role="progressbar" aria-valuenow={avance} aria-valuemin={0} aria-valuemax={100} aria-label="Avance de la prueba"><span style={{ width: avance + "%" }} /></div>

      <article className="eq-hoja eq-pregunta" key={cur}>
        <p className="eq-chico eq-suave">{q.type === "multiple" ? "Alternativas" : "Desarrollo"}{q.topic ? " · " + q.topic : ""}{q.pagina ? " · página " + q.pagina : ""}</p>
        <h1 className="eq-pregunta-texto">{q.question}</h1>

        {q.type === "multiple" && (
          <div className="eq-ops" role="group" aria-label="Alternativas">
            {q.options.map((op, i) => {
              const elegida = answers[cur] === i;
              const estado = !fb ? (elegida ? "elegida" : "") : i === q.answer ? "correcta" : elegida ? "incorrecta" : "";
              return (
                <button key={i} className="eq-op" data-estado={estado} onClick={() => elegir(i)} disabled={respondida}>
                  <span className="eq-burbuja">{LETRAS[i]}</span>
                  <span className="eq-op-texto">{op}</span>
                  {estado === "correcta" && <span className="eq-tick" aria-label="correcta">✓</span>}
                  {estado === "incorrecta" && <span className="eq-tick" aria-label="incorrecta">✗</span>}
                </button>
              );
            })}
          </div>
        )}

        {q.type === "development" && (
          <div className="eq-dev">
            <label htmlFor="resp" className="eq-sr">Tu respuesta</label>
            <textarea id="resp" className="eq-area" rows={6} value={devText} onChange={e => setDevText(e.target.value)} disabled={respondida || revisando} placeholder="Escribe tu respuesta con tus palabras…" maxLength={3000} />
            {!respondida && (
              <button className="eq-btn" onClick={revisar} disabled={!devText.trim() || revisando}>{revisando ? "Revisando…" : "Revisar mi respuesta"}</button>
            )}
          </div>
        )}

        <Retro fb={fb} q={q} />
        {fb && <p className="eq-chico eq-suave eq-base">{modoTema ? "Pregunta generada por IA a partir del tema, no de tu material. Revísala con tu cuaderno o libro." : "Pregunta generada con IA a partir de tu texto. Si algo no calza, revísalo con tu material de estudio."}</p>}
      </article>

      <div className="eq-pasos">
        <button className="eq-btn eq-btn-sec" onClick={() => ir(cur - 1)} disabled={cur === 0}>Anterior</button>
        {!esUltima
          ? <button className="eq-btn" onClick={() => ir(cur + 1)} disabled={!respondida}>Siguiente</button>
          : <button className="eq-btn" onClick={() => onFinish({ feedback })} disabled={!respondida}>Ver mi nota</button>}
      </div>
    </main>
  );
}

// ---------- Puntaje ----------
// Alternativas: 1 punto si es correcta. Desarrollo: puntaje de 0 a 5 convertido a 0–1 punto.
function calcularPuntos(quiz, feedback) {
  return quiz.reduce((a, q, i) => {
    const f = feedback[i];
    if (!f) return a;
    if (q.type === "multiple") return a + (f.correct ? 1 : 0);
    const s = Number(f.parsed?.score);
    return a + (Number.isFinite(s) ? Math.max(0, Math.min(5, s)) / 5 : 0);
  }, 0);
}

function Results({ quiz, result, onRestart, onHome }) {
  const total = quiz.length;
  const puntos = Math.round(result.puntos * 10) / 10;
  const pct = Math.round((result.puntos / total) * 100);
  const nota = notaChilena(pct);
  const aprobada = nota >= 4;
  const titular = nota >= 6 ? "Dominas esta materia." : nota >= 5 ? "Buen trabajo." : nota >= 4 ? "Aprobaste, justo." : "Todavía no.";
  const consejo = nota >= 6 ? "Puedes subir la dificultad con un texto más largo." : nota >= 5 ? "Repasa las que fallaste y vuelve a intentarlo." : nota >= 4 ? "Hay temas que conviene reforzar antes de la prueba de verdad." : "Revisa las explicaciones y haz otra prueba con el mismo texto.";
  const temasMal = [...new Set(quiz.filter((q, i) => esMala(q, result.feedback[i])).map(q => q.topic).filter(Boolean))].slice(0, 4);
  const temasBien = [...new Set(quiz.filter((q, i) => !esMala(q, result.feedback[i])).map(q => q.topic).filter(Boolean))].filter(t => !temasMal.includes(t)).slice(0, 4);

  return (
    <main className="eq-wrap eq-pagina">
      <section className="eq-resultado">
        <div className="eq-resultado-nota eq-aparece">
          <p className="eq-suave">Tu nota</p>
          <Nota valor={nota} tam="gigante" />
          <p className={"eq-estado " + (aprobada ? "eq-estado-ok" : "eq-estado-mal")}>{aprobada ? "Aprobada" : "Reprobada"}</p>
        </div>
        <div className="eq-resultado-texto eq-aparece eq-aparece-2">
          <h1 className="eq-h2">{titular}</h1>
          <p className="eq-lead">{consejo} Lograste {puntos.toLocaleString("es-CL")} de {total} puntos ({pct}%). La escala es con 60% de exigencia: el 4,0 se alcanza con el 60%.</p>
          <div className="eq-acciones">
            <button className="eq-btn" onClick={onRestart}>Hacer otra prueba</button>
            <button className="eq-btn eq-btn-sec" onClick={onHome}>Volver al inicio</button>
          </div>
          {(temasBien.length > 0 || temasMal.length > 0) && (
            <div className="eq-temas">
              {temasBien.length > 0 && <div><p className="eq-retro-titulo">Lo que dominas</p><p>{temasBien.join(", ")}</p></div>}
              {temasMal.length > 0 && <div><p className="eq-retro-titulo">Para reforzar</p><p>{temasMal.join(", ")}</p></div>}
            </div>
          )}
        </div>
      </section>

      <section className="eq-seccion">
        <h2 className="eq-h2">Revisión pregunta por pregunta</h2>
        <ol className="eq-revision">
          {quiz.map((q, i) => {
            const f = result.feedback[i];
            const mala = esMala(q, f);
            const dev = q.type === "development";
            return (
              <li key={i}>
                <details className="eq-det">
                  <summary>
                    <span className="eq-tick eq-tick-chico" aria-label={mala ? "incorrecta" : "correcta"}>{dev ? `${f?.parsed?.score ?? "–"}/5` : mala ? "✗" : "✓"}</span>
                    <span className="eq-det-preg">{q.question}</span>
                  </summary>
                  <div className="eq-det-cuerpo">
                    {!dev && <p><strong>Respuesta correcta:</strong> {LETRAS[q.answer]}) {q.options[q.answer]}</p>}
                    {q.pagina && <p className="eq-chico eq-suave">Sale de la página {q.pagina} de tu material.</p>}
                    {q.explanation && <p className="eq-suave">{limpiar(q.explanation)}</p>}
                    {dev && f?.parsed?.expected && <p className="eq-suave">{limpiar(f.parsed.expected)}</p>}
                  </div>
                </details>
              </li>
            );
          })}
        </ol>
      </section>
    </main>
  );
}
function esMala(q, f) {
  if (!f) return true;
  if (q.type === "multiple") return !f.correct;
  return !(Number(f.parsed?.score) >= 3);
}

// ---------- Historial ----------
function History({ user, onNav }) {
  const resultados = getResultsForUser(user.uid);
  return (
    <main className="eq-wrap eq-pagina">
      <div className="eq-titulo-fila">
        <h1 className="eq-h2">Mis notas</h1>
        <button className="eq-link" onClick={() => onNav("home")}>Volver al inicio</button>
      </div>
      {resultados.length === 0 ? (
        <div className="eq-hoja">
          <p className="eq-h3">Aún no tienes notas.</p>
          <p className="eq-suave">Haz tu primera prueba y aparecerá aquí.</p>
          <button className="eq-btn" onClick={() => onNav("quiz")}>Crear una prueba</button>
        </div>
      ) : <ListaNotas resultados={resultados} />}
      <p className="eq-chico eq-suave eq-nota-local">Tus notas se guardan solo en este navegador.</p>
    </main>
  );
}

// ---------- Acceso: en revisión, rechazado, error ----------
function PantallaAcceso({ user, perfil, error, onReintentar, onLogout }) {
  const pendiente = perfil?.estado === "pendiente";
  const titulo = error ? "No pudimos revisar tu acceso." : pendiente ? "Tu acceso está en revisión." : "No tienes acceso a EduQuiz.";
  const texto = error
    ? "Puede ser un problema de conexión. Intenta de nuevo en un momento."
    : pendiente
      ? `Le avisamos al administrador que ${user.email} quiere usar EduQuiz. Cuando apruebe tu cuenta, entra de nuevo o toca "Revisar de nuevo".`
      : "El administrador no aprobó esta cuenta. Si crees que es un error, escríbele.";
  return (
    <div className="eq-app">
      <header className="eq-wrap eq-nav"><Marca /><div className="eq-usuario"><button className="eq-link" onClick={onLogout}>Salir</button></div></header>
      <main className="eq-wrap eq-pagina eq-acceso">
        <h1 className="eq-h2">{titulo}</h1>
        <p className="eq-lead">{texto}</p>
        <div className="eq-acciones">
          {(pendiente || error) && <button className="eq-btn" onClick={onReintentar}>Revisar de nuevo</button>}
          {!pendiente && !error && <a className="eq-btn" href={`mailto:${CORREO_ADMIN}?subject=${encodeURIComponent("Acceso a EduQuiz")}&body=${encodeURIComponent(`Hola, quiero usar EduQuiz con la cuenta ${user.email}.`)}`}>Escribir al administrador</a>}
          <button className="eq-btn eq-btn-sec" onClick={onLogout}>Entrar con otra cuenta</button>
        </div>
      </main>
      <Pie />
    </div>
  );
}

const PESTANAS = [["pendiente", "Pendientes"], ["aprobado", "Aprobados"], ["rechazado", "Rechazados"]];

function Usuarios({ user, onCambio, show }) {
  const [lista, setLista] = useState(null);
  const [pestana, setPestana] = useState("pendiente");
  const [ocupado, setOcupado] = useState("");
  const cargar = async () => {
    try { const l = await listarUsuarios(); setLista(l); onCambio(l.filter(u => u.estado === "pendiente").length); }
    catch { setLista([]); show("No se pudo cargar la lista de usuarios.", "err"); }
  };
  useEffect(() => { Promise.resolve().then(cargar); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const cambiar = async (u, estado) => {
    setOcupado(u.id);
    try { await cambiarEstado(u.id, estado, user.email); await cargar(); show(estado === "aprobado" ? `${u.nombre} ya puede usar EduQuiz.` : `${u.nombre} quedó sin acceso.`); }
    catch { show("No se pudo guardar el cambio.", "err"); }
    setOcupado("");
  };
  const filtrados = (lista || []).filter(u => u.estado === pestana);
  return (
    <main className="eq-wrap eq-pagina">
      <div className="eq-titulo-fila">
        <h1 className="eq-h2">Usuarios</h1>
        <button className="eq-link" onClick={cargar}>Actualizar</button>
      </div>
      <div className="eq-pestanas" role="group" aria-label="Filtrar por estado">
        {PESTANAS.map(([k, t]) => {
          const n = (lista || []).filter(u => u.estado === k).length;
          return <button key={k} className="eq-pestana" aria-pressed={pestana === k} onClick={() => setPestana(k)}>{t} ({n})</button>;
        })}
      </div>
      {lista === null ? <p className="eq-lead">Cargando…</p> : filtrados.length === 0 ? (
        <div className="eq-hoja eq-vacio"><p className="eq-suave">{pestana === "pendiente" ? "No hay solicitudes esperando." : "No hay usuarios en esta lista."}</p></div>
      ) : (
        <ul className="eq-lista">
          {filtrados.map(u => {
            const esAdmin = u.rol === "admin" || u.email === CORREO_ADMIN;
            return (
              <li key={u.id} className="eq-lista-fila eq-usuario-fila">
                {u.foto ? <img src={u.foto} alt="" className="eq-avatar" referrerPolicy="no-referrer" /> : <span className="eq-avatar eq-avatar-letra" aria-hidden="true">{(u.nombre || "?").charAt(0).toUpperCase()}</span>}
                <div className="eq-lista-texto">
                  <p className="eq-lista-tema">{u.nombre}{esAdmin ? " · administrador" : ""}</p>
                  <p className="eq-chico eq-suave">{u.email}{u.creadoEn?.toDate ? ` · pidió acceso el ${fmtFecha(u.creadoEn.toDate())}` : ""}</p>
                </div>
                {!esAdmin && (
                  <div className="eq-usuario-acciones">
                    {u.estado !== "aprobado" && <button className="eq-btn eq-btn-chico" disabled={ocupado === u.id} onClick={() => cambiar(u, "aprobado")}>{u.estado === "rechazado" ? "Restaurar" : "Aprobar"}</button>}
                    {u.estado !== "rechazado" && <button className="eq-btn eq-btn-sec eq-btn-chico" disabled={ocupado === u.id} onClick={() => cambiar(u, "rechazado")}>{u.estado === "aprobado" ? "Quitar acceso" : "Rechazar"}</button>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="eq-chico eq-suave eq-nota-local">Solo las cuentas aprobadas pueden crear pruebas y usar la IA. Quitar el acceso bloquea a la persona al instante.</p>
    </main>
  );
}

// ---------- App ----------
const SCREEN = { AUTH: 0, HOME: 1, QUIZ_INPUT: 2, QUIZ_LOADING: 3, QUIZ_ACTIVE: 4, RESULTS: 5, HISTORY: 6, USUARIOS: 7 };

export default function App() {
  const [user, setUser] = useState(null);
  const [perfil, setPerfil] = useState(null);
  const [errorAcceso, setErrorAcceso] = useState(false);
  const [pendientes, setPendientes] = useState(0);
  const [screen, setScreen] = useState(SCREEN.AUTH);
  const [loading, setLoading] = useState(true);
  const [quiz, setQuiz] = useState(null);
  const [result, setResult] = useState(null);
  const [topic, setTopic] = useState("");
  const [modoTema, setModoTema] = useState(false);
  const { Toast, show } = useToast();

  useEffect(() => {
    getRedirectResult(auth).catch(e => { if (e?.code) show("No se pudo entrar con Google. Intenta de nuevo.", "err"); });
    const unsub = onAuthStateChanged(auth, async u => {
      if (u?.isAnonymous) { await signOut(auth); return; } // el modo invitado ya no existe
      if (u) {
        setUser({ name: u.displayName || "Usuario", email: u.email, photo: u.photoURL, uid: u.uid });
        await revisarAcceso(u);
        setScreen(s => (s === SCREEN.AUTH ? SCREEN.HOME : s));
      } else {
        setUser(null); setPerfil(null);
        setScreen(SCREEN.AUTH);
      }
      setLoading(false);
    });
    return () => unsub();
  }, []);

  async function revisarAcceso(u = auth.currentUser) {
    if (!u) return;
    setErrorAcceso(false);
    try {
      const p = await obtenerPerfil(u);
      setPerfil(p);
      if (p.rol === "admin") listarUsuarios().then(l => setPendientes(l.filter(x => x.estado === "pendiente").length)).catch(() => {});
    } catch { setPerfil(null); setErrorAcceso(true); }
  }
  const handleLogout = async () => { await signOut(auth); setUser(null); setPerfil(null); setScreen(SCREEN.AUTH); };
  const nav = p => {
    if (p === "home") setScreen(SCREEN.HOME);
    else if (p === "quiz") setScreen(SCREEN.QUIZ_INPUT);
    else if (p === "history") setScreen(SCREEN.HISTORY);
    else if (p === "usuarios") setScreen(SCREEN.USUARIOS);
    window.scrollTo({ top: 0 });
  };

  const handleGenerate = async ({ text, numMC, numDev, modo, curso }) => {
    setScreen(SCREEN.QUIZ_LOADING);
    try {
      const parsed = (await llamarIA("generar", { contenido: text, numMC, numDev, modo, curso })).resultado;
      if (!parsed?.questions?.length) throw new Error("No se pudieron crear preguntas con ese texto.");
      setTopic(parsed.topic || "Prueba");
      setModoTema(modo === "tema");
      setQuiz(parsed.questions);
      setScreen(SCREEN.QUIZ_ACTIVE);
    } catch (e) {
      show(e.message || "No se pudo crear la prueba. Intenta de nuevo.", "err");
      setScreen(SCREEN.QUIZ_INPUT);
    }
  };

  const handleFinish = ({ feedback }) => {
    const puntos = calcularPuntos(quiz, feedback);
    setResult({ feedback, puntos });
    addResultForUser(user.uid, { ts: Date.now(), topic, pct: Math.round((puntos / quiz.length) * 100), correct: Math.round(puntos * 10) / 10, total: quiz.length });
    setScreen(SCREEN.RESULTS);
    window.scrollTo({ top: 0 });
  };

  const resetQuiz = () => { setScreen(SCREEN.QUIZ_INPUT); setQuiz(null); setResult(null); window.scrollTo({ top: 0 }); };

  if (loading) return <div className="eq-cargando-app"><Marca /></div>;

  const actual = screen === SCREEN.USUARIOS ? "usuarios" : screen === SCREEN.HISTORY ? "history" : [SCREEN.QUIZ_INPUT, SCREEN.QUIZ_LOADING, SCREEN.QUIZ_ACTIVE, SCREEN.RESULTS].includes(screen) ? "quiz" : "home";

  return (
    <>
      {screen === SCREEN.AUTH && <Auth />}
      {user && screen !== SCREEN.AUTH && (errorAcceso || perfil?.estado !== "aprobado") && (
        <PantallaAcceso user={user} perfil={perfil} error={errorAcceso} onReintentar={() => revisarAcceso()} onLogout={handleLogout} />
      )}
      {user && screen !== SCREEN.AUTH && !errorAcceso && perfil?.estado === "aprobado" && (
        <div className="eq-app">
          <Barra user={user} perfil={perfil} pendientes={pendientes} onNav={nav} onLogout={handleLogout} actual={actual} />
          {screen === SCREEN.HOME && <Home user={user} onNav={nav} />}
          {screen === SCREEN.QUIZ_INPUT && <QuizInput onGenerate={handleGenerate} />}
          {screen === SCREEN.QUIZ_LOADING && <Loading />}
          {screen === SCREEN.QUIZ_ACTIVE && quiz && <Quiz quiz={quiz} onFinish={handleFinish} onRestart={resetQuiz} show={show} modoTema={modoTema} />}
          {screen === SCREEN.RESULTS && quiz && result && <Results quiz={quiz} result={result} onRestart={resetQuiz} onHome={() => nav("home")} />}
          {screen === SCREEN.HISTORY && <History user={user} onNav={nav} />}
          {screen === SCREEN.USUARIOS && perfil?.rol === "admin" && <Usuarios user={user} onCambio={setPendientes} show={show} />}
          <Pie />
        </div>
      )}
      {Toast}
    </>
  );
}
