import type { Metadata } from "next";
import { LegalDoc } from "@/components/marketing/legal-doc";

export const metadata: Metadata = {
  title: "Terms of service",
  description: "The terms for using Kiviro during early access.",
};

export default function TermsPage() {
  return (
    <LegalDoc
      title="Terms of service"
      updated="10 November 2026"
      notice="Draft for early access. Final terms will be reviewed by legal counsel before general availability."
      sections={[
        {
          id: "early-access",
          title: "Early access",
          body: (
            <p>
              The service is provided free during early access, may change as we build it, and is
              offered without a service-level commitment.
            </p>
          ),
        },
        {
          id: "responsibilities",
          title: "Your responsibilities",
          body: (
            <ul>
              <li>
                Inform candidates and obtain consent before recording or transcribing an interview.
              </li>
              <li>
                Use the service in line with employment, anti-discrimination and data-protection
                law.
              </li>
              <li>
                Make hiring decisions yourself. AI suggestions and proposed ratings are aids, not
                decisions.
              </li>
              <li>
                Keep your sign-in credentials secure and invite only people who should have access.
              </li>
            </ul>
          ),
        },
        {
          id: "data",
          title: "Your data",
          body: (
            <p>
              You own the data you put into the service. We process it only to provide the service,
              as described in our privacy policy.
            </p>
          ),
        },
        {
          id: "acceptable-use",
          title: "Acceptable use",
          body: (
            <p>
              Don&apos;t use the service to infer protected characteristics, monitor people without
              their knowledge, or attempt to access other customers&apos; data.
            </p>
          ),
        },
      ]}
    />
  );
}
