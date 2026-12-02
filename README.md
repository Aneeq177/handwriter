# Handwriter

Turn typed text into handwriting, on blank paper or **on top of a document you provide**. Everything runs in your browser; nothing is uploaded.

```
npm install
npm run dev      # http://localhost:5173
npm run build    # static site in dist/
```

## Using on a tablet

Open the site in Safari (iPad) or Chrome (Android), then use *Share → Add to Home Screen* (or *Install app*) to run it full-screen like an app.

- **Pen tool:** only a stylus (or a mouse) draws. Fingers never draw; they scroll and pinch-zoom the page, so a resting palm cannot leave marks.
- **Erase tools:** tap a word or letter with a finger to erase it. Dragging a finger scrolls instead. Dragging with a stylus or mouse erases continuously. Once a stylus has been used in the session, finger taps no longer erase either (palm rejection).
- **Answer areas (Select / Draw region):** move and resize them with a finger or the stylus; scrolling works everywhere else on the page.
- Buttons, sliders and the toolbar get larger tap targets on touch screens, and the side panel narrows on tablet-width screens (it stacks above the pages below ~760 px).
- Everything runs in the browser. Your AI key, your handwriting fonts and your drawn symbols (IndexedDB) stay in that browser on that device, so they are not shared between your laptop and tablet.

## Hosting

`npm run build` writes a static site to `dist/` (relative paths, so it works under any sub-path). Deploy it anywhere static:

- **GitHub Pages:** push to `main`; `.github/workflows/deploy.yml` builds and publishes it (repo *Settings → Pages → Source: GitHub Actions*), or publish the `gh-pages` branch.
- **Netlify:** connect the repo (`netlify.toml` is included) or drag the `dist` folder onto app.netlify.com/drop.
- **Vercel:** import the repo (`vercel.json` is included) or run `vercel --prod`.

The site is public once deployed, but nothing you type or upload is ever sent to the host.

## What it does

1. **Text → handwriting.** Pick a handwriting font (12 built in, or load your own `.ttf/.otf/.woff`), ink colour, size, slant, spacing, pen thickness and "messiness". Every letter gets its own tiny rotation, size, baseline and spacing variation, and each line drifts and waves slightly.
2. **Blank page mode.** Lined / blank / grid / dot-grid paper, A4 or Letter. Text flows onto as many pages as it needs; on lined paper the handwriting sits on the ruled lines.
   - Already have your answers typed up? **Upload a typed document** (`.docx`, PDF, `.txt`, `.md`) in Blank page mode and its text is loaded into the box and handwritten on the lined or blank paper. Markdown symbols are dropped, headings are underlined, and wrapped PDF lines are rejoined into paragraphs. You can edit the text before saving. No AI is involved.
   - **✨ Tidy with AI** (below the text box, uses the same AI settings as smart fill): write instructions such as "only the question number and the working, no headings or extra details" (presets provided), optionally attach your question sheet (`.docx` / PDF / `.txt`) as context, and the AI rewrites the text in the box accordingly. It only selects and tidies what you typed, never solves or adds anything, and the question sheet is never copied onto the page unless you ask. *Undo* restores your original text. The instructions, your text and the question sheet are sent to your chosen provider.
3. **Document mode.** Upload a PDF (or an image). For PDFs the app reads the text layer, finds the numbered questions (`1.`, `1)`, `(1)`, `Q1`, `Question 1:`, `Problem 2:` …) and sub-parts (`(a)`, `(b)`), and measures the empty space under each question. Your answer for question N is written into the space under question N.
   - Paste all answers at once (`1. …`, `2. …`, `3a) …`, `3b) …`) and they are split per question, or type them per question.
   - If a question is followed by an `Answer:` label, writing starts right after the label.
   - If the space runs out at the bottom of a page, the answer continues in the free space on the next page.
   - No answer space after a question (questions packed tightly together)? The app offers to **add blank pages to the end of the document** and write those answers there, each headed by its question number. Pick lined, blank or grid paper; in the saved PDF the original pages stay untouched and the new pages follow them.
   - Too long for its space? It is shrunk (down to ~55%) to fit, or flagged in red when it still doesn't.
   - Blue boxes on the pages show each answer area. **Drag** to move, drag the corner dot to resize, `+ area` to add an extra area to a question, **Draw region** to mark any area by hand (needed for scans, photos and unusual layouts).
4. **Save.** pick a format and download: **PDF** (for an uploaded PDF the original pages are kept untouched and the handwriting is layered on top), **Word (.docx)** (each page is a full-page picture, so it looks exactly like the preview but the text is not editable in Word), **JPG/JPEG**, **PNG** or **WebP** (several pages are bundled in a ZIP; the button above each page saves just that page). Resolution (144/216/288 dpi) and JPG/WebP quality are adjustable.

## Editing the handwriting

The toolbar above the pages lets you correct the result by hand:

- **Erase word / Erase letter**: hover to preview what will go, click (or drag, for letters) to erase it. The gap stays where it was.
- **Pen**: write in the gap with a mouse or stylus (pressure-sensitive pens are supported; fingers scroll). Thickness is adjustable and the ink uses your chosen pen colour.
- **Rub out pen** removes your own strokes, **Undo** (Ctrl+Z) steps back through everything, **Restore erased** brings back all erased text, **Clear pen** removes all pen strokes.

Erasures and pen strokes are included in every export format. If you edit the typed text, erasures for that text are reset (pen strokes stay).


## Smart fill from your typed answers (AI)

In **My document**, the *✨ Fill from my typed answers* panel takes your typed answer sheet (paste it, or upload `.docx` / `.pdf` / `.txt` / `.md`) however it is organised (title, headings, "Problem 1", restated questions, bullets, notes…). A language model reads the worksheet's questions and your document, finds *your response to each question*, and returns only what belongs in the answer space: the answer and the working, with titles, headings, question numbers, "Answer:" labels, restated questions, name/date headers, markdown and unrelated text removed. It matches by meaning, so different numbering or ordering is fine, and it follows instructions in the question itself ("show your working", "one word", "final answer only").

- It must not solve, correct, or rewrite anything: it uses your wording. If your document has no answer for a question, that question is left empty and flagged instead of invented.
- Each filled answer shows how sure the model was and a short note. Everything stays editable, answers that don't fit are shrunk/flagged as before, and **Undo** restores what was there before.
- **Setup:** open *AI settings*, choose a provider (Anthropic Claude, any OpenAI-compatible service such as OpenAI / OpenRouter / a local Ollama or LM Studio server, or Google Gemini), paste your API key, and use *Test connection / list models* to pick a model. The key stays in your browser (optionally remembered in localStorage) and is sent only to that provider, straight from the page. The worksheet's question text and your typed answers are sent to it; the worksheet file and your handwriting font are not.
- For hand-drawn regions (scans/photos) type the question into the box on the region's card so the AI knows what it is matching.

## Your own handwriting as a font

**Handwriting → ✍ Make a font from my handwriting…**

1. Download the 2-page template PDF (a box for every letter, digit and symbol, with a baseline and x-height guide).
2. Fill it in (print + pen, or write on it with a stylus) and send it back as a PDF, or as scans/photos of the pages.
3. The app finds the four black corner squares to straighten the page (rotated or slightly skewed photos are fine), cuts out each box, and shows what it found. Adjust *Ink sensitivity* if the guide lines show up or faint strokes are missing.
4. *Create font* traces every character into vector outlines and builds a real OpenType font. It is selected immediately, stored in your browser (IndexedDB) so it is still there next visit, and can be downloaded as `.otf` to use anywhere else.

Characters you leave empty fall back to a default handwriting font. Because it is a font, each letter has the same shape every time; the natural look comes from the per-letter position, size, rotation and baseline variation.

## Maths & science writing

Switch on *Maths & science writing* (default) and everything you write, including AI output, understands scientific notation. Use the **∑ Symbols** palette (click a symbol to drop it into the answer box you were typing in) or type it:

- **Symbols drawn as pen strokes**, not typed fonts, so they match the ink, thickness, messiness and slant, and also work with fonts made from your own handwriting: Greek letters (α β γ δ ε η θ κ λ μ ν π ρ σ τ φ χ ψ ω, Γ Δ Θ Λ Π Σ Φ Ψ Ω), ± ∓ ≤ ≥ ≠ ≈ ≡ ∞ ∑ ∏ ∫ ∂ ∇ √ ∴ ∵ ∠ ⊥ ∥ ° ′ ″ ∈ ∉ ⊂ ⊆ ∪ ∩ ∅ ∀ ∃ and arrows → ← ↔ ⇒ ⇔ ⇌ ↑ ↓. Other symbols fall back to the handwriting font, unless you draw them yourself (next section).
- **Brackets and bars:** `|x|` (modulus), `‖v‖` (norm), `⟨a, b⟩`, `⌊x⌋`, `⌈x⌉` are drawn as pen strokes too (LaTeX names `\vert` `\Vert` `\langle` `\rangle` `\lfloor` `\rfloor` `\lceil` `\rceil` work).
- **Structure:** `x^2`, `x^{n+1}`, `x_1`, `x_{10}`, `e^(-t)`, `10^-3`, stacked fractions `\frac{a}{b}` (and plain `1/2`), roots with a roof `\sqrt{x+1}` or `sqrt(x+1)`, vector arrows `\vec{F}`, bars `\bar{x}`, hats `\hat{n}`, underline `\U…\E`.
- **LaTeX-style names:** `\alpha`, `\Delta`, `\pm`, `\leq`, `\infty`, `\sum`, `\int`, `\rightarrow`, `\rightleftharpoons`, `\cdot`, `\circ` … (a `$…$` wrapper is ignored).
- **Shortcuts:** `<=` `>=` `!=` `+-` `~=` `->` `=>` `<=>` (⇌); Unicode `x²`, `H₂O`, `µ`, `√2` are converted too.
- **Chemistry:** formulas such as `H2O`, `CO2`, `Ca(OH)2`, `C6H12O6` get subscripts (only real element symbols, so `Q2`, `A4`, `V1` are left alone), ions like `Fe^3+`, `SO4^2-`, `Ca2+` get superscript charges, and `2H2 + O2 -> 2H2O` becomes a real equation.
- Both the chemistry formatting and the 1/2 fraction stacking can be switched off under *Handwriting*.
- The AI features are told to write answers in this notation.

## Your own handwritten maths symbols

Fonts made from a handwriting sample cover letters and digits but rarely maths symbols. You can draw those yourself and the page will use your drawings instead of the built-in ones.

**Handwriting → ∑ Draw my own maths symbols…** (or *Draw these symbols in my own handwriting…* under the Symbols palette)

1. Pick a symbol from the groups (Greek, Operators, Brackets, Sets & logic, Arrows) or type any other character into *Any other symbol or letter* (for example `ℝ`). A faint copy of the default drawing is shown as a size guide, along with the baseline, x-height and capital-height lines.
2. Draw it in the box with a mouse, finger or stylus (multi-stroke symbols are fine, a single tap makes a dot), then press **Save this version**. *Undo stroke* and *Clear* work before saving.
3. Save up to 8 versions of the same symbol, each drawn slightly differently. When the text contains that symbol, the writing engine picks one of your versions for every occurrence (never the same one twice in a row when there is a choice, and the same text with the same seed always gives the same result). Your drawings use the normal ink colour, pen thickness, slant, messiness and size, work in every export format, and also on top of handwriting fonts made from your own sample.
4. Symbols you have drawn show a blue highlight in the palette. *Use the default again* removes one symbol's versions; *Delete all* removes everything.

**Storage and backup.** Symbols are kept in your browser's IndexedDB (database `handwriter`, store `symbols`; the existing `fonts` store is untouched), so they are still there next visit on the same device and browser. To back them up or move them to another device use **Export JSON** (`my-handwriting-symbols.json`) and **Import JSON**. Importing merges into what you already have, skips versions that are already present, and rejects files that are not a Handwriter symbols file. The file holds your pen strokes as plain coordinates (`{"format": "handwriter-symbols", "version": 1, "symbols": [{"ch": "α", "samples": [{"id", "w", "strokes": [[[x, y], ...]]}]}]}`, in em units, y pointing down, baseline at 0).

## Layout

```
src/lib/handwriting.ts   layout + per-glyph "human" variation + drawing
src/lib/questions.ts     question / answer-space detection, answer text splitting
src/lib/sourceDoc.ts     PDF (pdf.js) and image loading, text-line extraction
src/lib/paper.ts         blank paper templates
src/lib/exporter.ts      PDF, Word, JPG/PNG/WebP and ZIP export
src/lib/pen.ts            freehand pen strokes
src/lib/fontmaker/       handwriting sample -> font: template.ts, extract.ts (registration + cell cutting), trace.ts (outlines + OTF)
src/lib/fontStore.ts     keeps your fonts and hand-drawn symbols in IndexedDB
src/lib/strokes.ts       built-in hand-drawn symbol set (Greek, operators, brackets, arrows ...)
src/lib/customSymbols.ts your own symbol samples: smoothing, variant picking, JSON export / import
src/components/SymbolMaker.tsx   the "draw my own symbols" window
src/lib/ai/              providers.ts (Anthropic / OpenAI-compatible / Gemini), fill.ts (prompt + reply parsing), readDoc.ts (docx/pdf/txt -> text)
src/components/AiPanel.tsx   AI settings + "Fill the worksheet" UI
src/components/PageView.tsx   page preview with editable answer areas
src/App.tsx              UI / state
pkg/                     earlier Python prototype (glyph extraction from a handwriting sample)
```

## Limits

- Question detection needs a PDF with a real text layer and single-column layout. Scanned PDFs and photos open fine but need regions drawn by hand.
- It does not look at figures or tables when measuring free space; adjust the box if an answer area overlaps one.
- Handwriting comes from fonts with randomised placement, so a given letter always has the same shape (see above). Connected/cursive writing is captured letter by letter, not as joined strokes.
