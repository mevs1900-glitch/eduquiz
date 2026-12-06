// Control de acceso: perfiles en Firestore (colección "usuarios").
// La seguridad real está en firestore.rules (nadie puede aprobarse solo ni hacerse admin)
// y en /api/ia (la IA solo responde a cuentas aprobadas). Esto es solo la interfaz.
import { getFirestore, doc, getDoc, setDoc, updateDoc, collection, getDocs, serverTimestamp } from "firebase/firestore";

export const CORREO_ADMIN = "mevs1900@gmail.com";

let db;
export function iniciarBase(app) { db = getFirestore(app); }

export const esDueno = u => !!u && u.email === CORREO_ADMIN && u.emailVerified;

// Lee el perfil; si no existe lo crea: el dueño queda aprobado como admin, el resto en revisión.
export async function obtenerPerfil(u) {
  const ref = doc(db, "usuarios", u.uid);
  const snap = await getDoc(ref);
  if (snap.exists()) return { id: u.uid, ...snap.data() };
  const dueno = esDueno(u);
  const nuevo = {
    nombre: u.displayName || u.email,
    email: u.email,
    foto: u.photoURL || "",
    estado: dueno ? "aprobado" : "pendiente",
    rol: dueno ? "admin" : "usuario",
    creadoEn: serverTimestamp(),
  };
  await setDoc(ref, nuevo);
  return { id: u.uid, ...nuevo, creadoEn: null };
}

export async function listarUsuarios() {
  const snap = await getDocs(collection(db, "usuarios"));
  return snap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.creadoEn?.toMillis?.() || 0) - (a.creadoEn?.toMillis?.() || 0));
}

export async function cambiarEstado(uid, estado, correoAdmin) {
  await updateDoc(doc(db, "usuarios", uid), { estado, actualizadoEn: serverTimestamp(), actualizadoPor: correoAdmin });
}
