import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { readAuthState, safeDestination } from "@/lib/auth/mfa";

/**
 * Proxy (antes `middleware`, renombrado en Next.js 16).
 *
 * Corre antes de renderizar cualquier ruta y cumple dos funciones:
 * 1. Refrescar el token de sesión de Supabase y reescribir las cookies.
 * 2. Chequeo optimista de sesión para redirigir a /login sin llegar a renderizar.
 *
 * OJO: esto NO reemplaza la verificación de sesión dentro de cada Server
 * Component / Server Action (ver `requireUser` en src/lib/auth/session.ts).
 */
export async function proxy(request: NextRequest) {
  // Respuesta base: arranca copiando el request para poder mutar sus cookies.
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          const previousCookies = response.cookies.getAll();
          const previousHeaders = new Headers(response.headers);
          for (const { name, value } of cookiesToSet) {
            request.cookies.set(name, value);
          }
          response = NextResponse.next({ request });
          for (const cookie of previousCookies) response.cookies.set(cookie);
          for (const [key, value] of previousHeaders) {
            if (key !== "set-cookie" && !key.startsWith("x-middleware-")) response.headers.set(key, value);
          }
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
          // Headers de no-cache: una respuesta que setea cookies de sesión no
          // debe cachearse, o un CDN podría servirle la sesión a otro usuario.
          for (const [key, headerValue] of Object.entries(headers)) {
            response.headers.set(key, headerValue);
          }
        },
      },
    },
  );

  const { pathname } = request.nextUrl;
  const privatePath = pathname === "/dashboard" || pathname.startsWith("/dashboard/") || pathname === "/complete-registration" || pathname === "/access-status";
  const needsState = privatePath || pathname === "/" || pathname === "/login" || pathname === "/register" || pathname === "/auth/verify";
  let state: Awaited<ReturnType<typeof readAuthState>> = null;
  if (needsState) {
    try { state = await readAuthState(supabase); }
    catch {
      if (privatePath || pathname === "/auth/verify") return redirected("/auth/error");
    }
  }

  function redirected(path: string) {
    const result = NextResponse.redirect(new URL(path, request.url));
    for (const cookie of response.cookies.getAll()) result.cookies.set(cookie);
    for (const [key, value] of response.headers) {
      if (key !== "set-cookie" && !key.startsWith("x-middleware-")) result.headers.set(key, value);
    }
    return result;
  }

  // Ruta raíz: no tiene contenido propio, solo decide a dónde mandar
  // según haya o no sesión activa.
  if (pathname === "/") {
    return redirected(state ? "/complete-registration" : "/login");
  }

  // Sin sesión y pidiendo una ruta privada -> al login.
  if (!state && privatePath) {
    const next = safeDestination(pathname + request.nextUrl.search);
    return redirected(`/login?next=${encodeURIComponent(next)}`);
  }

  if (state?.requiresMfa && privatePath) {
    const next = safeDestination(pathname + request.nextUrl.search);
    return redirected(`/auth/verify?next=${encodeURIComponent(next)}`);
  }

  // Con sesión y parado en el login -> al dashboard.
  // Salvo que venga con ?error=..., que es justamente el caso de una sesión
  // válida que no puede entrar (ej: perfil sin dar de alta en `users`).
  // Sin esta excepción se armaría un loop de redirects con requireUserProfile().
if (state && (pathname === "/login" || pathname === "/register") && !request.nextUrl.searchParams.has("error")) {
  const next = safeDestination(request.nextUrl.searchParams.get("next"));
  return redirected(state.requiresMfa ? `/auth/verify?next=${encodeURIComponent(next)}` : next);
}

  return response;
}

export const config = {
  matcher: [
    // Todas las rutas menos los estáticos, la optimización de imágenes, los assets y los cron (TRZ-104):
    // /api/cron/* no tiene sesión (se autentica con CRON_SECRET en el Route Handler) y no debe pasar por acá.
    "/((?!_next/static|_next/image|favicon.ico|api/cron/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
