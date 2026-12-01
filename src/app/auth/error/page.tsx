import Link from "next/link";
import { LogoutButton } from "@/components/logout-button";

export default async function AuthErrorPage({ searchParams }: { searchParams: Promise<{ logout?: string }> }) {
  const logoutFailed = (await searchParams).logout === "1";
  return <main className="flex min-h-dvh items-center justify-center bg-stone-50 px-5"><section className="surface w-full max-w-md space-y-4 p-6"><h1 className="text-xl font-bold">{logoutFailed ? "No pudimos confirmar el cierre de sesión" : "No pudimos verificar tu sesión"}</h1><p>Revisá tu conexión y volvé a intentarlo.</p><Link className="button-primary" href="/complete-registration">Reintentar</Link><LogoutButton /></section></main>;
}
