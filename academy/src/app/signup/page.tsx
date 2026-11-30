import type { Metadata } from "next";
import { AuthForm } from "@/components/AuthForm";
import { safeNext } from "@/lib/safe-next";

export const metadata: Metadata = { title: "Sign up" };

export default function SignupPage({ searchParams }: { searchParams: { next?: string } }) {
  return <AuthForm mode="signup" nextPath={safeNext(searchParams.next)} />;
}
