import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Certifications & Company Policies",
  description: "2A Construction's accreditations and company policies: health & safety, environmental, quality, anti-bribery, modern slavery and more.",
  alternates: { canonical: "/certifications" },
};

export default function CertificationsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
