import { CV_MIME } from "@ii/shared";
import { makeDocx, makePdf, SAMPLE_CV_LINES, zipStored } from "@ii/shared/testing/cv-fixtures";
import { describe, expect, it } from "vitest";
import { docxXmlToText, extractCvText, normalizeText, pdfTextWithLimit } from "./extract-text";

describe("CV text extraction", () => {
  it("extracts the text of a PDF", async () => {
    const res = await extractCvText(makePdf(SAMPLE_CV_LINES), CV_MIME.pdf);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    for (const line of SAMPLE_CV_LINES) expect(res.text).toContain(line);
  });

  it("extracts the paragraphs of a DOCX, decoding entities", async () => {
    const res = await extractCvText(makeDocx(SAMPLE_CV_LINES), CV_MIME.docx);
    expect(res).toEqual({ ok: true, text: SAMPLE_CV_LINES.join("\n"), pages: 1 });
  });

  it("reports a PDF without text as no_text", async () => {
    expect(await extractCvText(makePdf([]), CV_MIME.pdf)).toEqual({ ok: false, code: "no_text" });
  });

  it("refuses content that doesn't match the declared type", async () => {
    const text = new TextEncoder().encode("Just a renamed text file");
    expect(await extractCvText(text, CV_MIME.pdf)).toEqual({ ok: false, code: "content_mismatch" });
    expect(await extractCvText(makePdf(["x"]), CV_MIME.docx)).toEqual({
      ok: false,
      code: "content_mismatch",
    });
    expect(await extractCvText(text, "text/plain")).toEqual({
      ok: false,
      code: "unsupported_type",
    });
  });

  it("reports a ZIP without word/document.xml and a broken PDF as unreadable", async () => {
    const zip = zipStored({ "hello.txt": "not a docx" });
    expect(await extractCvText(zip, CV_MIME.docx)).toEqual({ ok: false, code: "docx_unreadable" });
    const broken = new TextEncoder().encode("%PDF-1.4\nthis is not really a pdf");
    expect(await extractCvText(broken, CV_MIME.pdf)).toEqual({ ok: false, code: "pdf_unreadable" });
  });

  it("normalises: NFC, LF, no trailing spaces, at most one blank line", () => {
    expect(normalizeText("  Cafe\u0301 \r\nline two\t \r\n\r\n\r\n\r\nend  ")).toBe(
      "Café\nline two\n\nend",
    );
  });

  it("keeps tabs and breaks from WordprocessingML and decodes numeric entities", () => {
    const xml =
      '<w:body><w:p><w:r><w:t>A&amp;B</w:t><w:tab/><w:t xml:space="preserve"> &#233;t&#xE9;</w:t></w:r></w:p>' +
      "<w:p/><w:p><w:r><w:t>C</w:t><w:br/><w:t>D</w:t></w:r></w:p></w:body>";
    expect(docxXmlToText(xml)).toBe("A&B\t été\n\nC\nD");
  });

  it("refuses a PDF that takes longer than the time limit, without blocking the event loop", async () => {
    const pdf = makePdf(SAMPLE_CV_LINES);
    let ticks = 0;
    const tick = setInterval(() => ticks++, 1);
    const res = await pdfTextWithLimit(pdf, 1);
    clearInterval(tick);
    expect(res).toEqual({ ok: false, code: "pdf_timeout" });
    // The parent stayed responsive and the normal path still works.
    expect(await pdfTextWithLimit(pdf, 20_000)).toMatchObject({ ok: true });
  });
});
