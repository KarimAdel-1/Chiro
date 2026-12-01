import "server-only";
import {
  Defs,
  Document,
  Font,
  Image,
  LinearGradient,
  Page,
  Rect,
  renderToBuffer,
  Stop,
  StyleSheet,
  Svg,
  Text,
  View,
} from "@react-pdf/renderer";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReportPdfModel } from "@/lib/report-pdf-model";

/**
 * The interview report PDF in Chiro's design (spec 03 D16): Geist, the ribbon mark, the aurora
 * strip, cards on the canvas tone and the accent violet (tokens from packages/ui/src/theme.css).
 * Content follows the hiring team's report template section by section.
 */

const ASSETS = join(process.cwd(), "src", "server", "pdf", "assets");
/**
 * ADR-029: a paragraph whose first strong letter is Arabic is laid out right to left (react-pdf
 * runs the Unicode bidi algorithm with that base direction and aligns it right), so Arabic text
 * with English words in it keeps its order.
 */
const ARABIC = /[؀-ۿݐ-ݿࢠ-ࣿ]/;
const FIRST_STRONG = /[A-Za-zÀ-ɏ؀-ۿݐ-ݿࢠ-ࣿ]/;
type PdfStyle = Parameters<typeof StyleSheet.create>[0][string];
export function textDir(text: string | null | undefined): PdfStyle {
  const c = text?.match(FIRST_STRONG)?.[0];
  // `direction` is read by react-pdf's layout but missing from its style type.
  return c && ARABIC.test(c) ? ({ direction: "rtl", textAlign: "right" } as PdfStyle) : {};
}

let fontsReady = false;
function registerFonts() {
  if (fontsReady) return;
  Font.register({
    family: "Geist",
    fonts: [
      { src: join(ASSETS, "Geist-Regular.ttf"), fontWeight: 400 },
      { src: join(ASSETS, "Geist-Medium.ttf"), fontWeight: 500 },
      { src: join(ASSETS, "Geist-SemiBold.ttf"), fontWeight: 600 },
    ],
  });
  // ADR-029: Arabic reports. Geist has no Arabic letters; text falls back to IBM Plex Sans Arabic
  // (OFL, licence in assets), which also shapes the joined letter forms.
  Font.register({
    family: "PlexArabic",
    fonts: [
      { src: join(ASSETS, "IBMPlexSansArabic-Regular.ttf"), fontWeight: 400 },
      { src: join(ASSETS, "IBMPlexSansArabic-Medium.ttf"), fontWeight: 500 },
      { src: join(ASSETS, "IBMPlexSansArabic-SemiBold.ttf"), fontWeight: 600 },
    ],
  });
  // Words stay whole: the default hyphenation splits names and tool names.
  Font.registerHyphenationCallback((word) => [word]);
  fontsReady = true;
}
const mark = () => readFileSync(join(process.cwd(), "src", "assets", "chiro-mark-128.png"));

const C = {
  canvas: "#f4f4f1",
  surface: "#f7f7f5",
  ink: "#0d0d10",
  muted: "#545862",
  subtle: "#676b74",
  line: "#e6e6e2",
  accent: "#6236e8",
  accentSoft: "#f0ebff",
  accentStrong: "#4c22c9",
  success: "#11743d",
  warning: "#8a5300",
  danger: "#b42318",
  dangerSoft: "#fdecea",
};

const s = StyleSheet.create({
  page: {
    fontFamily: ["Geist", "PlexArabic"],
    fontSize: 10,
    color: C.ink,
    paddingTop: 36,
    paddingBottom: 56,
    paddingHorizontal: 40,
    lineHeight: 1.45,
  },
  brand: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  brandLeft: { flexDirection: "row", alignItems: "center", gap: 6 },
  wordmark: { fontSize: 14, fontWeight: 600, letterSpacing: -0.4 },
  pill: {
    fontSize: 8,
    color: C.accentStrong,
    backgroundColor: C.accentSoft,
    borderRadius: 999,
    paddingVertical: 3,
    paddingHorizontal: 8,
  },
  hero: { marginTop: 14, borderRadius: 16, backgroundColor: C.canvas, padding: 18 },
  title: { fontSize: 20, fontWeight: 500, letterSpacing: -0.6, lineHeight: 1.2 },
  meta: { flexDirection: "row", marginTop: 14, gap: 10 },
  metaCell: { flex: 1, backgroundColor: "#ffffff", borderRadius: 10, padding: 9 },
  metaLabel: { fontSize: 7.5, color: C.subtle, textTransform: "uppercase", letterSpacing: 0.6 },
  metaValue: { fontSize: 10.5, fontWeight: 500, marginTop: 2 },
  section: { marginTop: 18 },
  h2Row: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 6 },
  num: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: C.ink,
    color: "#ffffff",
    fontSize: 8.5,
    fontWeight: 600,
    textAlign: "center",
    paddingTop: 3.5,
  },
  h2: { fontSize: 12.5, fontWeight: 600, letterSpacing: -0.2 },
  body: { color: C.muted },
  bullet: { flexDirection: "row", gap: 7, marginTop: 3 },
  dot: { width: 5, height: 5, borderRadius: 3, marginTop: 4.5 },
  table: { borderRadius: 12, borderWidth: 1, borderColor: C.line, overflow: "hidden" },
  th: {
    flexDirection: "row",
    backgroundColor: C.canvas,
    paddingVertical: 7,
    paddingHorizontal: 10,
    fontSize: 8,
    color: C.subtle,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  tr: {
    flexDirection: "row",
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderTopWidth: 1,
    borderTopColor: C.line,
    alignItems: "center",
  },
  cArea: { width: "34%", fontWeight: 500 },
  cScore: { width: "16%", alignItems: "center" },
  cComment: { width: "50%", color: C.muted },
  chip: {
    fontSize: 9.5,
    fontWeight: 600,
    color: C.accentStrong,
    backgroundColor: C.accentSoft,
    borderRadius: 999,
    paddingVertical: 2,
    paddingHorizontal: 9,
  },
  verdict: { borderRadius: 16, backgroundColor: C.accentSoft, padding: 16 },
  overallRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  overall: {
    fontSize: 26,
    fontWeight: 600,
    letterSpacing: -1,
    color: C.accentStrong,
    lineHeight: 1,
  },
  overallLabel: { fontSize: 9, color: C.accentStrong, marginBottom: 3 },
  recLabel: {
    marginTop: 12,
    fontSize: 8,
    color: C.subtle,
    textTransform: "uppercase",
    letterSpacing: 0.6,
  },
  rec: { marginTop: 3, color: C.ink },
  flag: {
    marginTop: 10,
    fontSize: 9,
    color: C.danger,
    backgroundColor: C.dangerSoft,
    borderRadius: 8,
    padding: 7,
  },
  footerLine: {
    position: "absolute",
    bottom: 40,
    left: 40,
    right: 40,
    height: 1,
    backgroundColor: C.line,
  },
  footerText: {
    position: "absolute",
    bottom: 24,
    left: 40,
    right: 40,
    fontSize: 7.5,
    color: C.subtle,
  },
});

function Heading({ n, children }: { n: number; children: string }) {
  return (
    <View style={s.h2Row} minPresenceAhead={40}>
      <Text style={s.num}>{n}</Text>
      <Text style={s.h2}>{children}</Text>
    </View>
  );
}

function Bullets({ items, color, empty }: { items: string[]; color: string; empty: string }) {
  if (!items.length) return <Text style={s.body}>{empty}</Text>;
  return (
    <View>
      {items.map((t, i) => (
        <View key={i} style={s.bullet} wrap={false}>
          <View style={[s.dot, { backgroundColor: color }]} />
          <Text style={[s.body, { flex: 1 }, textDir(t)]}>{t}</Text>
        </View>
      ))}
    </View>
  );
}

/** The aurora strip from the product's backgrounds, as a thin band. */
function Aurora() {
  return (
    <Svg width="100%" height={4} viewBox="0 0 515 4" preserveAspectRatio="none">
      <Defs>
        <LinearGradient id="aurora" x1="0" y1="0" x2="1" y2="0">
          <Stop offset="0" stopColor="#ffc15e" />
          <Stop offset="0.3" stopColor="#f77fbe" />
          <Stop offset="0.6" stopColor="#9a86ff" />
          <Stop offset="1" stopColor="#a9bcff" />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="515" height="4" rx="2" fill="url(#aurora)" />
    </Svg>
  );
}

export function InterviewReportPdf({ m }: { m: ReportPdfModel }) {
  return (
    <Document
      title={`${m.candidateName}: ${m.title}`}
      author="Chiro"
      subject={m.roleTitle}
      creator="Chiro"
      producer="Chiro"
    >
      <Page size="A4" style={s.page}>
        <View style={s.brand}>
          <View style={s.brandLeft}>
            <Image src={{ data: mark(), format: "png" }} style={{ width: 20, height: 20 }} />
            <Text style={s.wordmark}>Chiro</Text>
          </View>
          <Text style={s.pill}>Interview report</Text>
        </View>
        <View style={{ marginTop: 10 }}>
          <Aurora />
        </View>

        <View style={s.hero}>
          <Text style={s.title}>{m.title}</Text>
          <View style={s.meta}>
            <View style={s.metaCell}>
              <Text style={s.metaLabel}>Candidate</Text>
              <Text style={s.metaValue}>{m.candidateName}</Text>
            </View>
            <View style={s.metaCell}>
              <Text style={s.metaLabel}>Job role</Text>
              <Text style={s.metaValue}>{m.roleTitle}</Text>
            </View>
            <View style={[s.metaCell, { flex: 0.6 }]}>
              <Text style={s.metaLabel}>Date</Text>
              <Text style={s.metaValue}>{m.date}</Text>
            </View>
          </View>
        </View>

        <View style={s.section}>
          <Heading n={1}>Overview</Heading>
          <Text style={[s.body, textDir(m.overview)]}>{m.overview}</Text>
        </View>

        <View style={s.section}>
          <Heading n={2}>Assessment Summary</Heading>
          <Text style={[s.body, textDir(m.summary)]}>{m.summary || "No summary."}</Text>
        </View>

        <View style={s.section}>
          <Heading n={3}>Strengths</Heading>
          <Bullets items={m.strengths} color={C.success} empty="None recorded." />
        </View>

        <View style={s.section}>
          <Heading n={4}>Areas of Improvement</Heading>
          <Bullets items={m.improvements} color={C.warning} empty="None recorded." />
        </View>

        <View style={s.section}>
          <Heading n={5}>Scoring Criteria</Heading>
          <View style={s.table}>
            <View style={s.th} fixed>
              <Text style={{ width: "34%" }}>Area</Text>
              <Text style={{ width: "16%", textAlign: "center" }}>Score /10</Text>
              <Text style={{ width: "50%" }}>Comments</Text>
            </View>
            {m.scores.map((r, i) => (
              <View key={i} style={s.tr} wrap={false}>
                <Text style={s.cArea}>{r.area}</Text>
                <View style={s.cScore}>
                  <Text style={s.chip}>{r.score}</Text>
                </View>
                <Text style={[s.cComment, textDir(r.comment)]}>{r.comment}</Text>
              </View>
            ))}
          </View>
        </View>

        <View style={s.section} wrap={false}>
          <Heading n={6}>Final Verdict</Heading>
          <View style={s.verdict}>
            <View style={s.overallRow}>
              <Text style={s.overall}>{m.overall}</Text>
              <Text style={s.overallLabel}>Overall score</Text>
            </View>
            <Text style={s.recLabel}>Recommendation</Text>
            <Text style={[s.rec, textDir(m.verdict)]}>
              {m.verdict ?? "The evidence was too thin for a recommendation."}
            </Text>
            {m.flags.map((f) => (
              <Text key={f} style={s.flag}>
                Knock-out not met: {f}. A flag for review; nobody is rejected automatically.
              </Text>
            ))}
          </View>
        </View>

        <View style={s.footerLine} fixed />
        <Text style={s.footerText} fixed>
          {m.approvedBy
            ? `Approved by ${m.approvedBy} · `
            : "AI report, not reviewed by a person yet · "}
          Report version {m.version} · Written by AI from the interview; ratings confirmed by the
          interviewer
        </Text>
      </Page>
    </Document>
  );
}

export async function renderInterviewReportPdf(m: ReportPdfModel): Promise<Buffer> {
  registerFonts();
  return renderToBuffer(<InterviewReportPdf m={m} />);
}
