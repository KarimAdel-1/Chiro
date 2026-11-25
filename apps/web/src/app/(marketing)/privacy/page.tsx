import type { Metadata } from "next";
import { LegalDoc } from "@/components/marketing/legal-doc";

export const metadata: Metadata = {
  title: "Privacy policy",
  description: "How Kiviro handles personal data.",
};

export default function PrivacyPage() {
  return (
    <LegalDoc
      title="Privacy policy"
      updated="10 November 2026"
      notice="Draft for early access. This summary will be replaced by a full policy reviewed by legal counsel before general availability."
      sections={[
        {
          id: "who",
          title: "Who this covers",
          body: (
            <p>
              <strong>Customers and their team members</strong> who use Kiviro, and{" "}
              <strong>candidates</strong> whose information our customers process with it. For
              candidate data, our customer is the controller and we act as their processor.
            </p>
          ),
        },
        {
          id: "what",
          title: "What we process",
          body: (
            <ul>
              <li>Account data: name, email address and sign-in information.</li>
              <li>Workspace data: roles, rubrics, team membership and audit records.</li>
              <li>
                Candidate data uploaded or created by customers: CVs, interview recordings,
                transcripts, ratings and reports.
              </li>
              <li>
                Technical data needed to run the service securely, such as request logs without
                content.
              </li>
            </ul>
          ),
        },
        {
          id: "use",
          title: "How we use it",
          body: (
            <ul>
              <li>To provide the service our customers ask for, and to keep it secure.</li>
              <li>
                We never sell personal data, and we never use candidate data to train AI models.
              </li>
              <li>
                AI processing is done by sub-processors under agreements that prohibit training on
                the data.
              </li>
            </ul>
          ),
        },
        {
          id: "retention",
          title: "Retention and deletion",
          body: (
            <p>
              Customers set retention periods for recordings and candidate data. Deleted data is
              removed from active systems promptly and from backups on their regular cycle.
            </p>
          ),
        },
        {
          id: "rights",
          title: "Your rights",
          body: (
            <p>
              Candidates should contact the organisation that interviewed them, which controls their
              data; we&apos;ll help that organisation respond. Account holders can contact us
              through the contact page.
            </p>
          ),
        },
      ]}
    />
  );
}
