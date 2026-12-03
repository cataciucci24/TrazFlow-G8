"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { InlineAlert } from "@/components/ui/design-system";
import { readAuthState, safeDestination } from "@/lib/auth/mfa";
import { createClient } from "@/lib/supabase/client";

const sentMessage = "Si existe una cuenta para ese correo, recibirás un código de acceso.";

export function EmailOtpForm({ next, onBack }: { next?: string; onBack: () => void }) {
  const router = useRouter();
  const locked = useRef(false);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function sendCode() {
    if (locked.current) return;
    locked.current = true; setPending(true); setError(null); setMessage(null);
    try {
      const result = await createClient().auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: false } });
      // Auth can report an unknown address when user creation is disabled. Keep
      // the response indistinguishable from the successful request in the UI.
      if (result.error && !["otp_disabled", "signup_disabled", "user_not_found"].includes(result.error.code ?? "")) {
        setError(result.error.status === 429 ? "Se alcanzó un límite de solicitudes. Esperá un momento antes de intentarlo nuevamente." : "No pudimos enviar el código. Revisá tu conexión e intentá nuevamente.");
      } else { setSent(true); setCode(""); setMessage(sentMessage); }
    } catch { setError("No pudimos enviar el código. Revisá tu conexión e intentá nuevamente."); }
    finally { locked.current = false; setPending(false); }
  }

  async function verifyCode() {
    if (locked.current || !/^\d{6}$/.test(code)) return;
    locked.current = true; setPending(true); setError(null); setMessage(null);
    try {
      const client = createClient();
      const result = await client.auth.verifyOtp({ email: email.trim(), token: code, type: "email" });
      if (result.error) {
        setError(result.error.status === 429 ? "Demasiados intentos. Esperá e intentá nuevamente." : !result.error.status || result.error.status >= 500 ? "No pudimos verificar el código. Revisá tu conexión e intentá nuevamente." : "No pudimos verificar el código. Revisalo o solicitá uno nuevo si venció.");
        return;
      }
      const state = await readAuthState(client);
      if (!state) throw new Error("Sesión no disponible");
      const destination = safeDestination(next);
      router.replace(state.requiresMfa ? `/auth/verify?next=${encodeURIComponent(destination)}` : destination);
      router.refresh();
    } catch { setError("No pudimos verificar el código. Revisá tu conexión e intentá nuevamente."); }
    finally { locked.current = false; setPending(false); }
  }

  return <form action={sent ? verifyCode : sendCode} className="space-y-6" aria-busy={pending}>
    <div>
      <label htmlFor="otp-email" className="block text-sm font-semibold text-stone-600">Email</label>
      <input id="otp-email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} required disabled={pending || sent} value={email} onChange={event => setEmail(event.target.value)} placeholder="nombre@empresa.com" className="form-control mt-1" />
    </div>
    {sent && <div>
      <label htmlFor="email-code" className="block text-sm font-semibold text-stone-600">Código de acceso</label>
      <input id="email-code" value={code} onChange={event => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required disabled={pending} className="form-control mt-1" />
    </div>}
    {message && <InlineAlert variant="success">{message}</InlineAlert>}
    {error && <InlineAlert variant="danger">{error}</InlineAlert>}
    <button type="submit" className="button-primary w-full" disabled={pending || (sent && code.length !== 6)}>{pending ? "Procesando…" : sent ? "Ingresar con código" : "Enviar código"}</button>
    {sent && <button type="button" className="w-full text-sm font-semibold underline underline-offset-2" disabled={pending} onClick={sendCode}>Reenviar código</button>}
    <button type="button" className="w-full text-sm font-semibold underline underline-offset-2" disabled={pending} onClick={onBack}>Volver al ingreso con contraseña</button>
  </form>;
}
