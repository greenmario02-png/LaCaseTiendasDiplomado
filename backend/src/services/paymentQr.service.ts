import crypto from 'crypto';
import fs from 'fs';

import jsQR from 'jsqr';
import multer from 'multer';
import sharp from 'sharp';

import { ApiError } from '../utils/errors';
import { SAFE_IMAGE_EXT, paymentQrName, sniffImage, stripImageMetadata } from '../utils/imageSafety';
import { localUploadPath, uploadNamedBuffer } from '../utils/storage';

/**
 * Dominios de acortadores/redirectores de URL conocidos. Un QR de pago boliviano (banco o
 * billetera) nunca es un enlace: es una cadena de datos (monto, cuenta, titular, entidad). Si el
 * contenido decodificado es una URL o pasa por uno de estos servicios, es casi con certeza un QR
 * de phishing o de un tercero ajeno al pago, nunca un QR bancario legítimo.
 */
const URL_SHORTENERS = [
  'bit.ly', 'tinyurl.com', 'cutt.ly', 'rebrand.ly', 'is.gd', 't.co', 'shorturl.at', 'goo.gl',
  'ow.ly', 'buff.ly', 'lnkd.in', 'rb.gy', 'shorte.st', 'tiny.cc', 's.id', 'acortaurl.com', 'n9.cl',
  'bl.ink', 'v.gd', 'qr.ae', 'rotf.lol', 'clck.ru',
];
// Cualquier esquema de URI (http, https, intent, market, whatsapp, etc.) indica un redireccionador,
// no datos de pago bancarios.
const URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;

/** true si el texto decodificado del QR parece un enlace/redirector en vez de datos de pago. */
export function qrLooksLikeRedirect(text: string): boolean {
  const trimmed = text.trim();
  if (URI_SCHEME_RE.test(trimmed)) return true;
  const lower = trimmed.toLowerCase();
  return URL_SHORTENERS.some((domain) => lower.includes(domain));
}

/**
 * Decodifica el contenido de un QR dentro de una imagen (vía sharp para obtener los píxeles en
 * crudo + jsQR para leer la matriz). Devuelve `null` si no se detecta ningún QR en la imagen.
 */
export async function decodeQrText(buf: Buffer): Promise<string | null> {
  try {
    const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const result = jsQR(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), info.width, info.height);
    return result?.data ?? null;
  } catch {
    return null;
  }
}

/**
 * QR de cobro de la tienda. El QR es público (lo ve el comprador para pagar), pero el archivo se valida igual: solo
 * JPEG/PNG/WebP por firma real, máx. 2 MB, sin EXIF/GPS, nombre aleatorio con el id del dueño como prefijo.
 * NUNCA se acepta una URL externa: la tienda solo puede apuntar a un archivo subido por su propio dueño.
 */
export const PAYMENT_QR_MAX_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'];
const MIME_OF: Record<string, string> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

export const paymentQrUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: PAYMENT_QR_MAX_BYTES, files: 1, fields: 4 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME.includes(file.mimetype)) return cb(new ApiError(400, 'IMAGE_TYPE_NOT_ALLOWED', 'Formato no permitido: usa una imagen JPG, PNG o WebP'));
    cb(null, true);
  },
});

export async function savePaymentQr(ownerId: number, buf: Buffer | undefined) {
  if (!buf || buf.length === 0) throw new ApiError(400, 'NO_FILE', 'No se recibió ninguna imagen');
  if (buf.length > PAYMENT_QR_MAX_BYTES) throw new ApiError(400, 'IMAGE_TOO_LARGE', 'La imagen pesa demasiado (máximo 2 MB)');
  const type = sniffImage(buf);
  if (!type) throw new ApiError(400, 'IMAGE_TYPE_NOT_ALLOWED', 'El archivo no es una imagen JPG, PNG o WebP válida');
  const clean = stripImageMetadata(buf, type);
  // Contenido del QR: debe existir y no ser un enlace/redirector (ver `decodeQrText`/`qrLooksLikeRedirect`).
  // Esto se valida ANTES de subir el archivo: nunca llega a existir una URL pública de un QR malicioso.
  const qrText = await decodeQrText(clean);
  if (!qrText) {
    throw new ApiError(400, 'QR_NOT_DETECTED', 'No se detectó ningún código QR en la imagen. Sube una foto clara y enfocada del QR que te dio tu banco o billetera.');
  }
  if (qrLooksLikeRedirect(qrText)) {
    throw new ApiError(
      400,
      'QR_LOOKS_LIKE_LINK',
      'Este QR apunta a un enlace web, no a datos de pago bancarios. Por seguridad no se aceptan QR que redirijan a páginas, apps o acortadores de enlaces: solo QR de cobro de tu banco o billetera.',
    );
  }
  const name = `q${ownerId}-${crypto.randomBytes(16).toString('hex')}.${SAFE_IMAGE_EXT[type]}`;
  const url = await uploadNamedBuffer(clean, 'payment-qr', name, MIME_OF[type]);
  return { url, size: clean.length, type, qrText };
}

/**
 * Valida que `url` sea un QR subido por `ownerId` (y, en disco local, que el archivo exista). Lanza 400 en cualquier otro
 * caso (p. ej. una URL https ajena o el QR de otra tienda).
 */
export function assertOwnPaymentQr(url: unknown, ownerId: number): string {
  const q = paymentQrName(url);
  if (!q || q.ownerId !== ownerId) {
    throw new ApiError(400, 'PAYMENT_QR_UPLOAD_REQUIRED', 'Sube la imagen del QR con el botón «Subir imagen»: no se aceptan enlaces.');
  }
  if (!q.remote && !fs.existsSync(localUploadPath('payment-qr', q.name))) {
    throw new ApiError(400, 'PAYMENT_QR_UPLOAD_REQUIRED', 'No encontramos la imagen del QR. Vuelve a subirla.');
  }
  return url as string;
}

/**
 * Vuelve a leer el texto decodificado de un QR ya subido (para guardarlo junto al cambio
 * pendiente, de referencia para quien lo apruebe). Es solo informativo: la validación de
 * contenido real ya ocurrió en `savePaymentQr` antes de que este archivo existiera. Si no se
 * puede leer (por ejemplo, un fetch remoto que falla), devuelve `null` sin romper el flujo.
 */
export async function rereadPaymentQrText(url: string): Promise<string | null> {
  try {
    const q = paymentQrName(url);
    if (!q) return null;
    if (!q.remote) return decodeQrText(fs.readFileSync(localUploadPath('payment-qr', q.name)));
    const res = await fetch(url);
    if (!res.ok) return null;
    return decodeQrText(Buffer.from(await res.arrayBuffer()));
  } catch {
    return null;
  }
}
