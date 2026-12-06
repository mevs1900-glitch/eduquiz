# EduQuiz IA

Pruebas hechas con IA a partir de tu propia materia: sube una guía, un libro (hasta 100 páginas por prueba), una foto del cuaderno, o escribe solo el tema. EduQuiz arma preguntas de alternativas y de desarrollo, las corrige y pone nota chilena de 1,0 a 7,0.

Publicada en: https://eduquiz-six.vercel.app · Creada por Manu.

## Cómo funciona
- **Entrada:** solo con Google. Cada cuenta nueva queda "en revisión" hasta que el administrador (mevs1900@gmail.com) la aprueba en el menú **Usuarios**.
- **IA:** la función `api/ia.js` (servidor de Vercel) guarda las claves y solo responde a cuentas aprobadas. Proveedor principal: DeepSeek; respaldo opcional: OpenRouter o Anthropic si tienen clave.
- **Archivos:** PDF, Word (.docx), TXT y fotos se leen en el dispositivo del usuario (`src/archivos.js`). A la IA solo llega el texto.
- **Notas:** se guardan en el navegador de cada persona.

## Qué archivo editar
| Quiero cambiar… | Archivo |
|---|---|
| Textos, pantallas y botones | `src/App.jsx` |
| Colores, letras y espacios | `src/index.css` (variables al inicio) |
| Preguntas que pide la IA, límites, modelos | `api/ia.js` |
| Lectura de PDF, Word y fotos | `src/archivos.js` |
| Correo del administrador | `src/acceso.js`, `api/ia.js` y `firestore.rules` (los tres) |
| Reglas de seguridad de la base de datos | `firestore.rules` (se pegan en Firebase → Firestore → Reglas) |

## Variables en Vercel (Settings → Environment Variables), sin prefijo VITE_
| Variable | Uso |
|---|---|
| `DEEPSEEK_API_KEY` | Obligatoria. Clave de platform.deepseek.com (cuenta mevs1900). |
| `OPENROUTER_API_KEY` / `ANTHROPIC_API_KEY` | Opcionales, solo como respaldo. |
| `MODELO_DEEPSEEK`, `LIMITE_POR_HORA` | Opcionales (por defecto: deepseek-flash y 40 consultas por hora por persona). |

## Cuentas (sin contraseñas)
GitHub y Vercel: mevs1900-glitch · Firebase/Google Cloud: proyecto eduquizproIA (mevs1900@gmail.com) · DeepSeek: mevs1900@gmail.com.

## Para trabajar en el computador
```
npm install
npm run dev
```
