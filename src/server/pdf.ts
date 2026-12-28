import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";

const RED = rgb(0.643, 0, 0);
const INK = rgb(0.09, 0.08, 0.082);
const GREY = rgb(0.45, 0.43, 0.43);
/** Standard PDF fonts cover Latin-1 only: the naira sign becomes "NGN" and other characters are simplified. */
const clean = (s: string) => s.replace(/₦/g, "NGN ").replace(/[–—]/g, "-").replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/•/g, "-").normalize("NFKD").replace(/[^\x20-\x7e\xa0-\xff]/g, "");

export class PdfWriter {
  private page!: PDFPage;
  private y = 0;
  private constructor(private doc: PDFDocument, private body: PDFFont, private bold: PDFFont, private size: [number, number], private footer: string) { this.addPage(); }
  static async create(title: string, footer: string, landscape = false): Promise<PdfWriter> {
    const doc = await PDFDocument.create();
    doc.setTitle(title);
    doc.setAuthor("Paratus");
    return new PdfWriter(doc, await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold), landscape ? [842, 595] : [595, 842], clean(footer));
  }
  private addPage() {
    this.page = this.doc.addPage(this.size);
    this.page.drawText("PARATUS", { x: 48, y: this.size[1] - 44, size: 11, font: this.bold, color: RED });
    this.page.drawText(this.footer.slice(0, 120), { x: 48, y: 28, size: 7.5, font: this.body, color: GREY });
    this.y = this.size[1] - 74;
  }
  private room(h: number) { if (this.y - h < 50) this.addPage(); }
  private wrap(text: string, font: PDFFont, size: number, width: number): string[] {
    const out: string[] = [];
    for (const para of clean(text).split("\n")) {
      let line = "";
      for (const word of para.split(" ")) {
        const next = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(next, size) > width && line) { out.push(line); line = word; } else line = next;
      }
      out.push(line);
    }
    return out;
  }
  text(s: string, o: { size?: number; bold?: boolean; gap?: number; color?: "ink" | "grey" | "red" } = {}): this {
    const { size = 9.5, bold = false, gap = 6, color = "ink" } = o;
    const font = bold ? this.bold : this.body;
    for (const line of this.wrap(s.replace(/\n/g, " \n"), font, size, this.size[0] - 96)) {
      this.room(size * 1.4);
      this.page.drawText(line, { x: 48, y: this.y - size, size, font, color: { ink: INK, grey: GREY, red: RED }[color] });
      this.y -= size * 1.42;
    }
    this.y -= gap;
    return this;
  }
  heading(s: string): this { this.room(40); this.y -= 6; return this.text(s, { size: 12, bold: true, gap: 4, color: "red" }); }
  table(head: string[], rows: string[][], widths?: number[]): this {
    const total = this.size[0] - 96;
    const w = (widths ?? head.map(() => 1)).map((x, _, a) => (x / a.reduce((p, q) => p + q, 0)) * total);
    const row = (cells: string[], font: PDFFont, line: boolean) => {
      const wrapped = cells.map((c, i) => this.wrap(c, font, 8, w[i] - 8).slice(0, 4));
      const h = Math.max(...wrapped.map((x) => x.length)) * 10.5 + 6;
      this.room(h);
      let x = 48;
      wrapped.forEach((lines, i) => { lines.forEach((l, j) => this.page.drawText(l, { x: x + 2, y: this.y - 10 - j * 10.5, size: 8, font, color: INK })); x += w[i]; });
      this.y -= h;
      if (line) this.page.drawLine({ start: { x: 48, y: this.y }, end: { x: 48 + total, y: this.y }, thickness: 0.4, color: rgb(0.86, 0.84, 0.84) });
    };
    row(head, this.bold, true);
    rows.forEach((r) => row(r, this.body, true));
    this.y -= 10;
    return this;
  }
  async bytes(): Promise<Buffer> { return Buffer.from(await this.doc.save()); }
}
