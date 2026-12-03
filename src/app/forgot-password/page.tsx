import type { Metadata } from "next";
import { BrandLogo } from "@/components/brand-mark";
import { ForgotPasswordForm } from "./forgot-password-form";

export const metadata: Metadata = { title: "Recuperar contraseña | TrazFlow" };

export default function ForgotPasswordPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-stone-50 px-5 py-12 sm:px-8">
      <div className="w-full max-w-md space-y-8">
        <div className="text-center">
          <div className="mb-5 flex justify-center"><BrandLogo /></div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-950">Recuperar contraseña</h1>
        </div>
        <div className="surface p-6 sm:p-8"><ForgotPasswordForm /></div>
      </div>
    </main>
  );
}
