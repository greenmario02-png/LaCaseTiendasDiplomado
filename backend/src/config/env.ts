import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL es obligatoria'),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET debe tener al menos 16 caracteres'),
  JWT_REFRESH_SECRET: z.string().min(16, 'JWT_REFRESH_SECRET debe tener al menos 16 caracteres'),
  JWT_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  // URL pública de este mismo backend — usada por el seed para construir URLs absolutas de
  // las imágenes locales en prisma/seed-assets/ (ver GET /seed-assets en app.ts).
  BACKEND_URL: z.string().default('http://localhost:3000'),
  CURRENCY_REFRESH_MIN_MINUTES: z.coerce.number().positive().default(8),
  CURRENCY_REFRESH_MAX_MINUTES: z.coerce.number().positive().default(14),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  // En producción fallamos rápido; en desarrollo mostramos los errores claramente
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  console.error('Configuración de entorno inválida:\n' + issues);
  process.exit(1);
}

export const env = parsed.data;

// Validación extra: en producción no permitir secrets por defecto
if (env.NODE_ENV === 'production') {
  if (env.JWT_SECRET.startsWith('dev-') || env.JWT_REFRESH_SECRET.startsWith('dev-')) {
    throw new Error('En producción debes definir JWT_SECRET y JWT_REFRESH_SECRET seguros');
  }
  // Sin almacenamiento remoto (Supabase Storage), las imágenes subidas (QR de cobro, logo/portada
  // de tienda, fotos de producto) caen a disco local — en Render (y la mayoría de hosting) ese
  // disco es efímero: se borra en cada redeploy/restart. Sin avisar, eso se ve como "el QR era
  // válido pero dejó de cargar" o "no pude cambiar el logo". Mejor fallar al arrancar.
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error(
      'En producción debes configurar SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY (almacenamiento remoto). ' +
        'Sin ellas, las imágenes subidas (QR de cobro, logo/portada de tienda, fotos de producto) se guardan ' +
        'en disco local, que se borra en cada redeploy y provoca errores de "imagen no encontrada" más tarde.'
    );
  }
}
