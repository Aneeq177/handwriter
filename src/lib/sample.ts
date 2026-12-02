import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

/** Builds a small two-page worksheet in memory so the document flow can be tried without a file. */
export async function makeSampleWorksheet(): Promise<File> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 612;
  const H = 792;

  const page1 = pdf.addPage([W, H]);
  const page2 = pdf.addPage([W, H]);
  const text = (p: typeof page1, s: string, x: number, yTop: number, f = font, size = 12) =>
    p.drawText(s, { x, y: H - yTop, size, font: f, color: rgb(0.1, 0.1, 0.1) });

  text(page1, 'Sample Worksheet: Graph Theory', 72, 80, bold, 18);
  text(page1, 'Name: ______________________        Date: ______________', 72, 110);

  text(page1, '1. How many edges does a tree with 10 vertices have? Explain why.', 72, 160);
  // (about 110pt of empty space)

  text(page1, '2. State the handshaking theorem and use it to show that the number of', 72, 300);
  text(page1, '    vertices of odd degree in any graph is even.', 72, 316);

  text(page1, '3. Let G be a connected planar graph with 6 vertices and 12 edges.', 72, 450);
  text(page1, '    (a) How many regions does a planar drawing of G have?', 72, 470);
  text(page1, '    (b) Is the graph K3,3 planar? Justify your answer.', 72, 560);

  text(page1, 'Page 1', 290, 760, font, 10);

  text(page2, '4. Define the chromatic number of a graph.', 72, 90);
  text(page2, 'Answer:', 72, 125, bold);

  text(page2, '5. Prove that every planar graph can be colored with at most six colors.', 72, 330);

  text(page2, 'Page 2', 290, 760, font, 10);

  const bytes = await pdf.save();
  return new File([bytes as BlobPart], 'sample-worksheet.pdf', { type: 'application/pdf' });
}

export const SAMPLE_ANSWERS = `1. A tree with n vertices has n - 1 edges, so a tree with 10 vertices has 9 edges. This follows by induction: removing a leaf gives a tree with one fewer vertex and one fewer edge.
2. The handshaking theorem says that the sum of all degrees equals 2e. The even-degree vertices contribute an even sum, so the odd-degree vertices must also sum to an even number, which forces their count to be even.
3a) By Euler's formula, r = e - v + 2 = 12 - 6 + 2 = 8 regions.
3b) K_{3,3} has v = 6 and e = 9 but no circuits of length three, so a planar drawing would need e ≤ 2v - 4 = 8. Since 9 > 8, K_{3,3} is not planar.
4. The chromatic number χ(G) is the smallest number of colors needed to color the vertices so that no two adjacent vertices share a color.
5. Induct on the number of vertices. Every planar graph has a vertex v of degree at most 5. Remove v, color the rest with six colors by the I.H., then give v a color not used by its at most five neighbours.`;
