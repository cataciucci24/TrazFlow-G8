"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { InlineAlert } from "@/components/ui/design-system";
import { createClient } from "@/lib/supabase/client";
import { readAuthState, safeDestination } from "@/lib/auth/mfa";

/** Con `onVerified` avisa en lugar de navegar (recuperación de contraseña, TRZ-31). */
export function VerifyForm({ destination, onVerified }: { destination: string; onVerified?: () => void }) {
  const router = useRouter();
  const locked = useRef(false);
  const [factors, setFactors] = useState<{ id: string; friendly_name?: string }[]>([]);
  const [factorId, setFactorId] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    let active = true;
    createClient().auth.mfa.listFactors().then(({ data, error }) => {
      if (!active) return;
      if (error || !data) { setError("No pudimos consultar tus métodos. Volvé a iniciar sesión."); setLoading(false); return; }
      const list = data.totp.map(f => ({ id: f.id, friendly_name: f.friendly_name }));
      setFactors(list); setFactorId(list[0]?.id ?? "");
      if (!list.length) setError("No hay una aplicación autenticadora disponible. Cerrá sesión y volvé a intentarlo.");
      setLoading(false);
    }).catch(() => { if (active) { setError("No pudimos consultar tus métodos. Intentá nuevamente."); setLoading(false); } });
    return () => { active = false; };
  }, []);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current || !/^\d{6}$/.test(code) || !factorId) return;
    locked.current = true; setPending(true); setError(null);
    try {
      const client = createClient();
      const challenge = await client.auth.mfa.challenge({ factorId });
      if (challenge.error) throw challenge.error;
      const result = await client.auth.mfa.verify({ factorId, challengeId: challenge.data.id, code });
      if (result.error) throw result.error;
      const state = await readAuthState(client);
      if (!state || state.requiresMfa || state.aal !== "aal2") throw new Error("No se pudo confirmar la sesión");
      if (onVerified) { onVerified(); return; }
      router.replace(safeDestination(destination)); router.refresh();
    } catch { setError("No pudimos verificar el código. Revisalo o volvé a iniciar sesión si venció tu sesión."); locked.current = false; setPending(false); }
  }
  return <form onSubmit={submit} className="space-y-4" aria-busy={pending || loading}>
    {factors.length > 1 && <div><label htmlFor="factor" className="text-sm font-semibold">Aplicación autenticadora</label><select id="factor" className="form-control mt-1" value={factorId} onChange={e => setFactorId(e.target.value)} disabled={pending}>{factors.map((f, i) => <option key={f.id} value={f.id}>{f.friendly_name || `Autenticador ${i + 1}`}</option>)}</select></div>}
    <div><label htmlFor="mfa-code" className="text-sm font-semibold">Código de verificación</label><input id="mfa-code" className="form-control mt-1" value={code} onChange={e => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required disabled={pending || loading} /></div>
    {error && <InlineAlert variant="danger">{error}</InlineAlert>}
    <button className="button-primary w-full" disabled={loading || pending || !factorId || code.length !== 6}>{pending ? "Verificando…" : "Verificar"}</button>
  </form>;
}
