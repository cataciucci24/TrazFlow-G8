"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { VerifyForm } from "@/app/auth/verify/verify-form";
import { InlineAlert } from "@/components/ui/design-system";
import { readAuthState } from "@/lib/auth/mfa";
import {
  CODE_NETWORK_MESSAGE, PASSWORD_UNCERTAIN_MESSAGE, RECOVERY_NETWORK_MESSAGE, RECOVERY_SENT_MESSAGE, SESSION_LOST_MESSAGE,
  closeSessionsResult, passwordUpdateError, recoveryCodeError, recoveryRequestError, validateNewPassword,
} from "@/lib/auth/password-recovery";
import { createClient } from "@/lib/supabase/client";

type Step = "email" | "code" | "mfa" | "password" | "sessions";

const linkButton = "w-full text-sm font-semibold underline underline-offset-2";
const unexpectedMessage = "Algo salió mal. Revisá tu conexión e intentá nuevamente.";

/**
 * Los pasos viven en memoria: al recargar se vuelve a empezar. Así, una sesión
 * cualquiera abierta en el navegador nunca alcanza para llegar al cambio de contraseña.
 */
export function ForgotPasswordForm() {
  const locked = useRef(false);
  /** Cuenta que verificó el código: otra pestaña puede cambiar la sesión compartida. */
  const userId = useRef<string | null>(null);
  /** Contraseña enviada cuyo resultado no llegó a conocerse. */
  const uncertainPassword = useRef<string | null>(null);
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [repeated, setRepeated] = useState("");
  const [hasSession, setHasSession] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    createClient().auth.getSession()
      .then(({ data }) => { if (active) setHasSession(Boolean(data.session)); })
      .catch(() => { /* El aviso es informativo. */ });
    return () => { active = false; };
  }, []);

  /** Bloquea el doble envío y garantiza que el formulario vuelva a quedar disponible. */
  async function run(failure: string, task: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true; setPending(true); setError(null); setMessage(null);
    try { await task(); }
    catch { setError(failure); }
    finally { locked.current = false; setPending(false); }
  }

  function restart(reason: string) {
    userId.current = null; uncertainPassword.current = null;
    setCode(""); setPassword(""); setRepeated(""); setStep("email"); setError(reason);
  }

  const sendCode = () => run(RECOVERY_NETWORK_MESSAGE, async () => {
    const result = await createClient().auth.resetPasswordForEmail(email.trim());
    const failure = recoveryRequestError(result.error);
    if (failure) { setError(failure); return; }
    setCode(""); setStep("code"); setMessage(RECOVERY_SENT_MESSAGE);
  });

  const verifyCode = () => run(CODE_NETWORK_MESSAGE, async () => {
    if (!/^\d{6}$/.test(code)) return;
    const client = createClient();
    const result = await client.auth.verifyOtp({ email: email.trim(), token: code, type: "recovery" });
    if (result.error) { setError(recoveryCodeError(result.error)); return; }
    // Desde acá el código ya se usó: cualquier falla exige pedir otro.
    const state = await readAuthState(client).catch(() => null);
    if (!state || state.user.id !== result.data.user?.id) { restart(SESSION_LOST_MESSAGE); return; }
    userId.current = state.user.id;
    setCode(""); setStep(state.requiresMfa ? "mfa" : "password");
  });

  const changePassword = () => run(PASSWORD_UNCERTAIN_MESSAGE, async () => {
    const invalid = validateNewPassword(password, repeated);
    if (invalid) { setError(invalid); return; }
    const client = createClient();
    let state;
    try { state = await readAuthState(client); }
    catch { setError("No pudimos comprobar tu sesión. Revisá tu conexión e intentá nuevamente o pedí un código nuevo."); return; }
    if (!state || state.user.id !== userId.current) { restart(SESSION_LOST_MESSAGE); return; }
    if (state.requiresMfa) { setStep("mfa"); return; }

    const result = await client.auth.updateUser({ password });
    if (result.error) {
      // Si un intento previo se cortó, "igual a la anterior" significa que esta ya es la contraseña.
      const alreadySaved = result.error.code === "same_password" && uncertainPassword.current === password;
      if (!alreadySaved) {
        const failure = passwordUpdateError(result.error);
        if (failure.uncertain) uncertainPassword.current = password;
        if (failure.restart) { restart(failure.message); return; }
        if (failure.needsMfa) setStep("mfa");
        setError(failure.message);
        return;
      }
    }
    uncertainPassword.current = null;
    setPassword(""); setRepeated(""); setStep("sessions");
    await closeSessions();
  });

  async function closeSessions() {
    const client = createClient();
    let outcome;
    try {
      const { data, error: sessionError } = await client.auth.getSession();
      if (sessionError) outcome = closeSessionsResult(sessionError);
      else if (!data.session || data.session.user.id !== userId.current) outcome = "unconfirmed" as const;
      // auth.signOut() ignora 401/403/404 y borra la sesión aunque falle: un reintento
      // parecería exitoso. Esta llamada usa el token propio e informa el resultado real.
      else outcome = closeSessionsResult((await client.auth.admin.signOut(data.session.access_token, "global")).error);
    } catch { outcome = "retry" as const; }
    if (outcome === "retry") { setError("No pudimos cerrar las sesiones abiertas. Intentá nuevamente."); return; }
    await leave(outcome === "closed" ? "/login?password-reset=1" : "/login?password-reset=partial");
  }

  /** Borra la sesión de este navegador y recarga: el proxy no deja ver /login con sesión. */
  async function leave(path: string) {
    const client = createClient();
    const current = (await client.auth.getSession()).data.session;
    // No cerrar una cuenta distinta que se haya abierto en otra pestaña.
    if (current && current.user.id === userId.current) await client.auth.signOut({ scope: "local" });
    if ((await client.auth.getSession()).data.session && current?.user.id === userId.current) {
      setError("No pudimos cerrar la sesión de este navegador. Intentá nuevamente.");
      return;
    }
    window.location.replace(path);
  }

  const cancel = () => run(unexpectedMessage, () => leave("/login"));
  const feedback = <>
    {message && <InlineAlert variant="success">{message}</InlineAlert>}
    {error && <InlineAlert variant="danger">{error}</InlineAlert>}
  </>;

  if (step === "mfa") return <div className="space-y-6">
    <p className="text-sm text-stone-600">Tu cuenta usa verificación en dos pasos. Ingresá el código de seis dígitos de tu aplicación autenticadora.</p>
    {feedback}
    <VerifyForm destination="/forgot-password" onVerified={() => { setError(null); setStep("password"); }} />
    <button type="button" className={linkButton} disabled={pending} onClick={cancel}>Cancelar</button>
  </div>;

  if (step === "sessions") return <div className="space-y-6" aria-busy={pending}>
    <InlineAlert variant={error ? "warning" : "info"}>{error ? "Tu contraseña se cambió, pero puede haber sesiones abiertas en otros dispositivos." : "Contraseña cambiada. Cerrando las sesiones abiertas…"}</InlineAlert>
    {error && <>
      <InlineAlert variant="danger">{error}</InlineAlert>
      <button type="button" className={linkButton} disabled={pending} onClick={() => run(unexpectedMessage, () => leave("/login?password-reset=partial"))}>Volver al ingreso sin cerrar las demás</button>
    </>}
    <button type="button" className="button-primary w-full" disabled={pending} onClick={() => run(unexpectedMessage, closeSessions)}>{pending ? "Procesando…" : "Reintentar cierre de sesiones"}</button>
  </div>;

  if (step === "password") return <form action={changePassword} className="space-y-6" aria-busy={pending}>
    <p className="text-sm text-stone-600">Elegí una contraseña nueva. Al guardarla se van a cerrar todas tus sesiones.</p>
    <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
    <div>
      <label htmlFor="new-password" className="block text-sm font-semibold text-stone-600">Contraseña nueva</label>
      <input id="new-password" type="password" autoComplete="new-password" placeholder="Mínimo 8 caracteres" required disabled={pending} value={password} onChange={event => setPassword(event.target.value)} className="form-control mt-1" />
    </div>
    <div>
      <label htmlFor="repeat-password" className="block text-sm font-semibold text-stone-600">Repetí la contraseña</label>
      <input id="repeat-password" type="password" autoComplete="new-password" required disabled={pending} value={repeated} onChange={event => setRepeated(event.target.value)} className="form-control mt-1" />
    </div>
    {feedback}
    <button type="submit" className="button-primary w-full" disabled={pending}>{pending ? "Procesando…" : "Cambiar contraseña"}</button>
    <button type="button" className={linkButton} disabled={pending} onClick={cancel}>Cancelar</button>
  </form>;

  const sent = step === "code";
  return <form action={sent ? verifyCode : sendCode} className="space-y-6" aria-busy={pending}>
    {!sent && <p className="text-sm text-stone-600">Escribí tu email y te mandamos un código de seis dígitos.</p>}
    {!sent && hasSession && <InlineAlert variant="info">Ya hay una sesión abierta en este navegador. Para cambiar la contraseña necesitás un código; al usarlo, se reemplaza esa sesión.</InlineAlert>}
    <div>
      <label htmlFor="recovery-email" className="block text-sm font-semibold text-stone-600">Email</label>
      <input id="recovery-email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} required disabled={pending || sent} value={email} onChange={event => setEmail(event.target.value)} placeholder="nombre@empresa.com" className="form-control mt-1" />
    </div>
    {sent && <div>
      <label htmlFor="recovery-code" className="block text-sm font-semibold text-stone-600">Código de recuperación</label>
      <input id="recovery-code" value={code} onChange={event => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required disabled={pending} className="form-control mt-1" />
    </div>}
    {feedback}
    <button type="submit" className="button-primary w-full" disabled={pending || (sent && code.length !== 6)}>{pending ? "Procesando…" : sent ? "Continuar" : "Enviar código"}</button>
    {sent && <>
      <button type="button" className={linkButton} disabled={pending} onClick={sendCode}>Pedir otro código</button>
      <button type="button" className={linkButton} disabled={pending} onClick={() => { setStep("email"); setCode(""); setMessage(null); setError(null); }}>Cambiar email</button>
    </>}
    <Link href={hasSession ? "/" : "/login"} prefetch={false} className={`${linkButton} block text-center`}>{hasSession ? "Volver a TrazFlow" : "Volver al ingreso"}</Link>
  </form>;
}
