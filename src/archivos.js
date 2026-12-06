// Lectura de material subido, dentro del navegador.
// PDF con texto, Word (.docx) y .txt: el texto se saca aquí y el archivo nunca sale del dispositivo.
// Fotos (JPG/PNG/WebP) y PDF escaneados: se leen con OCR (Tesseract) también aquí. Nada sale del dispositivo;
// solo se descarga una vez el motor de lectura y el idioma español (~6 MB) desde cdn.jsdelivr.net.

export const ACEPTA = ".pdf,.docx,.txt,.jpg,.jpeg,.png,.webp,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,image/jpeg,image/png,image/webp";
export const MAX_MB = 25;
export const MAX_PAGINAS_FOTO = 5; // tope de páginas escaneadas por archivo (el OCR toma unos segundos por página)
const MAX_CHARS = 30000;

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

// Abre una imagen (archivo) y la deja en un canvas de máx. 2000 px, con fondo blanco.
async function aCanvas(origen, max = 2000) {
  let fuente = origen, ancho, alto;
  if (!(origen instanceof HTMLCanvasElement)) {
    const url = URL.createObjectURL(origen);
    try {
      fuente = await new Promise((ok, mal) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => mal(new Error("No se pudo abrir la imagen. Prueba con una foto JPG o PNG.")); i.src = url; });
    } finally { setTimeout(() => URL.revokeObjectURL(url), 0); }
  }
  ancho = fuente.naturalWidth || fuente.width; alto = fuente.naturalHeight || fuente.height;
  const k = Math.min(1, max / Math.max(ancho, alto));
  const c = document.createElement("canvas");
  c.width = Math.round(ancho * k); c.height = Math.round(alto * k);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(fuente, 0, 0, c.width, c.height);
  return c;
}

// Lee el texto de varias imágenes con un solo motor OCR en español.
async function ocr(canvases, avisar) {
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
      texto += data.text + "\n\n";
    }
    return limpiarTexto(texto);
  } finally { await worker.terminate(); }
}

function revisarOcr(texto) {
  const letras = (texto.match(/[a-záéíóúñü]/gi) || []).length;
  if (letras < 30) throw new Error("No pudimos leer texto en la imagen. Funciona mejor con letra impresa (guías, pruebas, libros) y buena luz. La letra a mano a veces no se reconoce: en ese caso escribe o pega el contenido.");
  return texto.slice(0, MAX_CHARS);
}

async function leerPdf(file, avisar) {
  const pdfjs = await import("pdfjs-dist");
  const worker = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  let texto = "";
  for (let n = 1; n <= doc.numPages && texto.length < MAX_CHARS; n++) {
    avisar?.(`Leyendo página ${n} de ${doc.numPages}…`);
    const pag = await doc.getPage(n);
    const c = await pag.getTextContent();
    texto += c.items.map(i => i.str + (i.hasEOL ? "\n" : " ")).join("") + "\n\n";
  }
  texto = limpiarTexto(texto);
  // Si casi no hay texto por página, es un PDF escaneado: se convierte en imágenes.
  if (texto.length >= 40 * Math.min(doc.numPages, 3)) return { tipo: "texto", texto: texto.slice(0, MAX_CHARS), paginas: doc.numPages };
  const paginas = [];
  const total = Math.min(doc.numPages, MAX_PAGINAS_FOTO);
  for (let n = 1; n <= total; n++) {
    avisar?.(`Preparando página escaneada ${n} de ${total}…`);
    const pag = await doc.getPage(n);
    const base = pag.getViewport({ scale: 1 });
    const viewport = pag.getViewport({ scale: Math.min(3, 2000 / Math.max(base.width, base.height)) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
    await pag.render({ canvasContext: canvas.getContext("2d"), canvas, viewport }).promise;
    paginas.push(canvas);
  }
  return { tipo: "texto", texto: revisarOcr(await ocr(paginas, avisar)), escaneado: true, recortado: doc.numPages > total };
}

async function leerDocx(file) {
  const mammoth = (await import("mammoth/mammoth.browser.js")).default;
  const r = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  return { tipo: "texto", texto: limpiarTexto(r.value).slice(0, MAX_CHARS) };
}

// Devuelve { tipo: "texto", texto, escaneado?, recortado? }.
export async function leerArchivo(file, avisar) {
  if (file.size > MAX_MB * 1024 * 1024) throw new Error(`El archivo pesa más de ${MAX_MB} MB. Prueba con uno más liviano.`);
  const t = tipoDeArchivo(file);
  if (t === "pdf") return leerPdf(file, avisar);
  if (t === "docx") return leerDocx(file);
  if (t === "txt") return { tipo: "texto", texto: limpiarTexto(await file.text()).slice(0, MAX_CHARS) };
  if (t === "imagen") return { tipo: "texto", texto: revisarOcr(await ocr([await aCanvas(file)], avisar)), escaneado: true };
  if (t === "doc") throw new Error("Los Word antiguos (.doc) no se pueden leer. Ábrelo en Word y guárdalo como .docx.");
  throw new Error("Ese tipo de archivo no se puede leer. Usa PDF, Word (.docx), TXT o una foto JPG/PNG.");
}
