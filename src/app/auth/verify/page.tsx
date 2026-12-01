import { redirect } from "next/navigation";
import { BrandLogo } from "@/components/brand-mark";
import { LogoutButton } from "@/components/logout-button";
import { getAuthState } from "@/lib/auth/session";
import { safeDestination } from "@/lib/auth/mfa";
import { VerifyForm } from "./verify-form";

export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const destination = safeDestination((await searchParams).next);
  let state;
  try { state = await getAuthState(); } catch { redirect("/auth/error"); }
  if (!state) redirect("/login");
  if (!state.requiresMfa) redirect(destination);
  return <main className="flex min-h-dvh items-center justify-center bg-stone-50 px-5 py-12">
    <section className="surface w-full max-w-md space-y-6 p-6 sm:p-8">
      <BrandLogo />
      <div><h1 className="text-2xl font-bold">Verificá tu ingreso</h1><p className="mt-2 text-sm text-stone-600">Ingresá el código de seis dígitos de tu aplicación autenticadora.</p></div>
      <VerifyForm destination={destination} />
      <LogoutButton>Cancelar y cerrar sesión</LogoutButton>
    </section>
  </main>;
}
