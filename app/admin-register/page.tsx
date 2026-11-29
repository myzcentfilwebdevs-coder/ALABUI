import type { Metadata } from "next";
import Link from "next/link";
import AuthShell from "@/components/auth/AuthShell";
import RegisterForm from "@/components/auth/RegisterForm";
import { CrownIcon } from "@/components/icons";

export const metadata: Metadata = {
  title: "Admin Registration | ALAB Football Club",
  description: "Register an ALAB Football Club Administrator account.",
};

export default function AdminRegisterPage() {
  return (
    <AuthShell
      title="Admin Registration"
      subtitle="Create an ALAB FC Administrator account"
      icon={<CrownIcon className="h-7 w-7 text-amber-300" />}
      allowAuthenticated
      headerAccent="gold"
      footer={
        <>
          Already have an Admin account?{" "}
          <Link href="/login" className="font-semibold text-blue-600 hover:underline">
            Login here
          </Link>
        </>
      }
    >
      <RegisterForm mode="admin" />
    </AuthShell>
  );
}
