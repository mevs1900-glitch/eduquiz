// Lectura de material subido, dentro del navegador.
// PDF con texto, Word (.docx) y .txt: el texto se saca aquí y el archivo nunca sale del dispositivo.
// Fotos (JPG/PNG/WebP) y PDF escaneados: se leen con OCR (Tesseract) también aquí. Nada sale del dispositivo;
// solo se descarga una vez el motor de lectura y el idioma español (~6 MB) desde cdn.jsdelivr.net.

export const ACEPTA = ".pdf,.docx,.txt,.jpg,.jpeg,.png,.webp,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,image/jpeg,image/png,image/webp";
export const MAX_MB = 60;
export const MAX_CHARS = 200000;        // ~100 páginas de libro
export const MAX_PAGINAS_TEXTO = 100;   // páginas de PDF con texto por prueba
export const MAX_PAGINAS_FOTO = 5;      // páginas escaneadas por vez (el OCR toma unos segundos por página)

const ext = nombre => (nombre.split(".").pop() || "").toLowerCase();

export function tipoDeArchivo(file) {
  const e = ext(file.name);
  if (file.type === "application/pdf" || e === "pdf") return "pdf";
  if (e === "docx") return "docx";
  if (e === "doc") return "doc";
  if (file.type === "text/plain" || e === "txt") return "txt";
  if (/^image\//.test(file.type) || ["jpg", "jpeg", "png", "webp", "heic"].includes(e)) return "imagen";
  return "otro";
}

const limpiarTexto = t => t.split(String.fromCharCode(0)).join("").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

function revisarTamano(file) {
  if (file.size > MAX_MB * 1024 * 1024) throw new Error(`El archivo pesa más de ${MAX_MB} MB. Prueba con uno más liviano o divide el libro.`);
}

// ---------- Imágenes y OCR ----------
async function aCanvas(origen, max = 2000) {
  let fuente = origen;
  if (!(origen instanceof HTMLCanvasElement)) {
    const url = URL.createObjectURL(origen);
    try {
      fuente = await new Promise((ok, mal) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => mal(new Error("No se pudo abrir la imagen. Prueba con una foto JPG o PNG.")); i.src = url; });
    } finally { setTimeout(() => URL.revokeObjectURL(url), 0); }
  }
  const ancho = fuente.naturalWidth || fuente.width, alto = fuente.naturalHeight || fuente.height;
  const k = Math.min(1, max / Math.max(ancho, alto));
  const c = document.createElement("canvas");
  c.width = Math.round(ancho * k); c.height = Math.round(alto * k);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(fuente, 0, 0, c.width, c.height);
  return c;
}

async function ocr(canvases, avisar, etiquetas = []) {
  const { createWorker } = await import("tesseract.js");
  avisar?.("Preparando la lectura de imágenes (la primera vez tarda un poco más)…");
  let actual = 0;
  const worker = await createWorker("spa", 1, {
    logger: m => { if (m.status === "recognizing text") avisar?.(`Leyendo imagen ${actual + 1} de ${canvases.length}… ${Math.round(m.progress * 100)}%`); },
  });
  try {
    let texto = "";
    for (actual = 0; actual < canvases.length; actual++) {
      const { data } = await worker.recognize(canvases[actual]);
      texto += (etiquetas[actual] ? `[${etiquetas[actual]}]\n` : "") + data.text + "\n\n";
    }
    return limpiarTexto(texto);
  } finally { await worker.terminate(); }
}

function revisarOcr(texto) {
  const letras = (texto.match(/[a-záéíóúñü]/gi) || []).length;
  if (letras < 30) throw new Error("No pudimos leer texto en la imagen. Funciona mejor con letra impresa (guías, pruebas, libros) y buena luz. La letra a mano a veces no se reconoce: en ese caso escribe o pega el contenido.");
  return texto.slice(0, MAX_CHARS);
}

// ---------- PDF en dos pasos: abrir y luego leer el rango elegido ----------
export async function abrirPdf(file) {
  revisarTamano(file);
  const pdfjs = await import("pdfjs-dist");
  const worker = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  // ¿Tiene texto seleccionable? Se revisan hasta 3 páginas de muestra.
  let muestra = "";
  const revisar = [1, Math.ceil(doc.numPages / 2), doc.numPages].filter((n, i, a) => a.indexOf(n) === i);
  for (const n of revisar) {
    const c = await (await doc.getPage(n)).getTextContent();
    muestra += c.items.map(i => i.str).join(" ");
  }
  const escaneado = muestra.replace(/\s/g, "").length < 40 * revisar.length;
  return { doc, paginas: doc.numPages, escaneado, nombre: file.name };
}

export async function leerPaginasPdf({ doc, escaneado }, desde, hasta, avisar) {
  const max = escaneado ? MAX_PAGINAS_FOTO : MAX_PAGINAS_TEXTO;
  desde = Math.max(1, Math.min(desde, doc.numPages));
  hasta = Math.max(desde, Math.min(hasta, doc.numPages, desde + max - 1));
  if (!escaneado) {
    let texto = "";
    for (let n = desde; n <= hasta && texto.length < MAX_CHARS; n++) {
      if (n % 5 === 0 || n === desde) avisar?.(`Leyendo página ${n} (de ${desde} a ${hasta})…`);
      const c = await (await doc.getPage(n)).getTextContent();
      const t = c.items.map(i => i.str + (i.hasEOL ? "\n" : " ")).join("").trim();
      if (t) texto += `[p. ${n}]\n${t}\n\n`;
    }
    return { texto: limpiarTexto(texto).slice(0, MAX_CHARS), desde, hasta, recortado: texto.length >= MAX_CHARS };
  }
  const canvases = [], etiquetas = [];
  for (let n = desde; n <= hasta; n++) {
    avisar?.(`Preparando página escaneada ${n}…`);
    const pag = await doc.getPage(n);
    const base = pag.getViewport({ scale: 1 });
    const viewport = pag.getViewport({ scale: Math.min(3, 2000 / Math.max(base.width, base.height)) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
    await pag.render({ canvasContext: canvas.getContext("2d"), canvas, viewport }).promise;
    canvases.push(canvas); etiquetas.push(`p. ${n}`);
  }
  return { texto: revisarOcr(await ocr(canvases, avisar, etiquetas)), desde, hasta };
}

async function leerDocx(file) {
  const mammoth = (await import("mammoth/mammoth.browser.js")).default;
  const r = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  return limpiarTexto(r.value).slice(0, MAX_CHARS);
}

// Archivos que no son PDF: devuelve el texto directamente.
export async function leerArchivo(file, avisar) {
  revisarTamano(file);
  const t = tipoDeArchivo(file);
  if (t === "docx") return leerDocx(file);
  if (t === "txt") return limpiarTexto(await file.text()).slice(0, MAX_CHARS);
  if (t === "imagen") return revisarOcr(await ocr([await aCanvas(file)], avisar));
  if (t === "doc") throw new Error("Los Word antiguos (.doc) no se pueden leer. Ábrelo en Word y guárdalo como .docx.");
  throw new Error("Ese tipo de archivo no se puede leer. Usa PDF, Word (.docx), TXT o una foto JPG/PNG.");
}
