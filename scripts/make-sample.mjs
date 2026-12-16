// Builds public/sample.pdf (a short astronomy preprint) and the annotation anchors used by the demo/hero screenshot.
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const W = 612;
const H = 792;
const INK = rgb(0.075, 0.09, 0.12);
const GRAY = rgb(0.42, 0.46, 0.52);
const RULE = rgb(0.78, 0.81, 0.85);
const ACCENT = rgb(0.184, 0.357, 0.878);

const doc = await PDFDocument.create();
doc.setTitle("The Long Return of Comet Halley");
doc.setAuthor("M. A. Lindqvist, R. Okafor, and T. Sato");
doc.setSubject("Orbital mechanics, observation windows, and the 2061 perihelion");
doc.setCreator("oort sample generator");

const times = await doc.embedFont(StandardFonts.TimesRoman);
const timesBold = await doc.embedFont(StandardFonts.TimesRomanBold);
const timesItalic = await doc.embedFont(StandardFonts.TimesRomanItalic);
const helv = await doc.embedFont(StandardFonts.Helvetica);
const helvBold = await doc.embedFont(StandardFonts.HelveticaBold);
const mono = await doc.embedFont(StandardFonts.Courier);

function wrap(text, font, size, maxWidth) {
  const lines = [];
  for (const para of text.split("\n")) {
    if (!para.trim()) {
      lines.push("");
      continue;
    }
    let line = "";
    for (const word of para.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= maxWidth) line = next;
      else {
        if (line) lines.push(line);
        line = word;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

function runningHead(page, pageNumber) {
  page.drawText("OORT OBSERVATORY  ·  PREPRINT SERIES", { x: 66, y: 752, size: 7.5, font: helv, color: GRAY });
  const right = `2026  ·  No. 14`;
  page.drawText(right, { x: W - 66 - helv.widthOfTextAtSize(right, 7.5), y: 752, size: 7.5, font: helv, color: GRAY });
  page.drawLine({ start: { x: 66, y: 744 }, end: { x: W - 66, y: 744 }, thickness: 0.6, color: RULE });
  page.drawLine({ start: { x: 66, y: 58 }, end: { x: W - 66, y: 58 }, thickness: 0.6, color: RULE });
  page.drawText("oort observatory · preprint", { x: 66, y: 46, size: 7.5, font: mono, color: GRAY });
  const num = String(pageNumber);
  page.drawText(num, { x: W - 66 - mono.widthOfTextAtSize(num, 9), y: 46, size: 9, font: mono, color: INK });
}

// ---------------- Page 1 ----------------
const p1 = doc.addPage([W, H]);
runningHead(p1, 1);
p1.drawText("The Long Return of Comet Halley", { x: 66, y: 698, size: 27, font: timesBold, color: INK });
p1.drawText("Orbital mechanics, observation windows, and the 2061 perihelion", { x: 66, y: 672, size: 14.5, font: timesItalic, color: GRAY });
p1.drawText("M. A. Lindqvist, R. Okafor, and T. Sato", { x: 66, y: 638, size: 10.5, font: helv, color: INK });
p1.drawText("Institute for Orbital Studies, Reykjavik  ·  oort-observatory.example", { x: 66, y: 622, size: 9, font: timesItalic, color: GRAY });
p1.drawLine({ start: { x: 66, y: 606 }, end: { x: W - 66, y: 606 }, thickness: 0.8, color: RULE });
p1.drawText("ABSTRACT", { x: 66, y: 582, size: 8.5, font: helvBold, color: ACCENT });

const abstract =
  "Comet 1P/Halley returns to the inner Solar System roughly every seventy-six years. We combine archival astrometry with a revised outgassing model to narrow the predicted perihelion window for 2061 to within nine hours. The result tightens the observation plan for the next apparition and revises the secular deceleration.";
const absSize = 11;
const absLeading = 15.5;
const absX = 66;
const absW = 470;
const absLines = wrap(abstract, times, absSize, absW);
const absTop = 562;
const absRects = [];
absLines.forEach((line, i) => {
  const baseline = absTop - i * absLeading;
  p1.drawText(line, { x: absX, y: baseline, size: absSize, font: times, color: INK });
  const lineW = times.widthOfTextAtSize(line, absSize);
  absRects.push({
    page: 0,
    x: absX / W,
    y: 1 - (baseline + absSize * 0.78) / H,
    w: lineW / W,
    h: (absSize * 1.28) / H,
  });
});
p1.drawText("Keywords: comets · celestial mechanics · apparition planning", { x: 66, y: absTop - absLines.length * absLeading - 2, size: 9, font: timesItalic, color: GRAY });

const colTop = 472;
const colLead = 13.4;
const colSize = 10;
const leftX = 66;
const rightX = 320;
const colW = 226;

const intro = [
  "Halley's comet is the only short-period comet that can be seen with the naked eye from Earth. Its orbit is retrograde and inclined by about 162 degrees to the ecliptic, which gives the two apparitions a very different geometry. The 1986 return was unfavourable from the northern hemisphere; the 2061 return will be far more generous.",
  "Predicting the exact perihelion time is harder than it looks. Jets of sublimating ice push the nucleus off its purely gravitational path, and the size and direction of that push change with the rotation of the nucleus. Each apparition therefore begins with a search over non-gravitational parameters.",
  "In this note we use the archived positions from 1835, 1910 and 1986, together with a new outgassing law fitted to the light curve of the 1986 apparition. The combined fit reduces the uncertainty of the 2061 perihelion time to nine hours, a factor of three better than the previous estimate.",
];
const windows = [
  "The 2061 apparition favours observers in the northern hemisphere. Perihelion falls at the end of July, when the comet sits low in the evening sky in the constellation of Gemini. By September it has moved into the morning sky and brightens to roughly magnitude zero.",
  "A second, longer window opens in the spring of 2062 for southern observers, although the comet will then be fading quickly. Telescope programmes should reserve dark time in both windows: the narrowest constraint is not brightness but the geometry of the tail relative to the Sun.",
  "Timing matters. A shift of nine hours moves the apparition date by only a fraction of a degree, but it directly changes the illumination geometry at close approach. Missions that plan to intercept the nucleus need the arrival time to within an hour.",
];

function column(page, x, top, heading, paras) {
  let y = top;
  page.drawText(heading, { x, y, size: 12.5, font: timesBold, color: INK });
  y -= 8;
  page.drawLine({ start: { x, y }, end: { x: x + colW, y }, thickness: 0.5, color: RULE });
  y -= 16;
  for (const para of paras) {
    for (const line of wrap(para, times, colSize, colW)) {
      if (line) page.drawText(line, { x, y, size: colSize, font: times, color: INK });
      y -= colLead;
    }
    y -= 6;
  }
  return y;
}

column(p1, leftX, colTop, "1  Introduction", intro);
const rightEnd = column(p1, rightX, colTop, "2  Observation windows", windows);

// ---------------- Pages 2–4 ----------------
const sections = [
  [
    ["3  The outgassing model", [
      "A comet nucleus is a porous mixture of ice and dust. Sunlight heats the surface, volatile ices sublimate, and the escaping gas carries dust grains with it. The reaction force of the gas acts on the nucleus like a small, slowly varying rocket engine. Over one orbit the integrated effect can shift the arrival time by hours or even days.",
      "We describe the outgassing with two parameters that follow the classical Marsden model. The first sets the overall strength of the non-gravitational acceleration, the second sets the asymmetry between the morning and evening sides of the nucleus. Both are fitted to the observed positions.",
      "The archival positions are not equally reliable. The 1835 measurements carry uncertainties of several arcseconds, while the 1986 data include spacecraft tracking with errors below one arcsecond. We weight each observation by its published uncertainty and reject outliers beyond three standard deviations.",
    ]],
    ["4  Fitting the archive", [
      "The fit uses 214 positions spanning eleven months around each of the last three perihelia. Numerical integration runs backwards from 2061 and forwards from 1835, meeting at a common epoch in 1910. Convergence is reached in fewer than forty iterations from a wide range of starting values.",
      "Two solutions remain after the fit: a short-period family with stronger outgassing before perihelion, and a long-period family with the opposite asymmetry. Both reproduce the archive to within the stated errors. The difference between them is 2.4 hours in the 2061 arrival time, which is small compared with the nine-hour uncertainty we quote.",
      "The residual pattern shows no obvious trend with time, which suggests that the outgassing law captures most of the secular behaviour. A weak correlation remains between residuals and the heliocentric distance at observation, hinting at a seasonal term that we leave for future work.",
    ]],
  ],
  [
    ["5  What changes for observers", [
      "Observers planning for 2061 should treat the arrival time as a window rather than a fixed instant. A nine-hour uncertainty corresponds to roughly one quarter of a degree of motion on the sky at perihelion, which is well inside a wide-field image but not negligible for a narrow-slit spectrograph.",
      "The brightness forecast is also sensitive to the nucleus rotation. If the rotation period stays close to its 1986 value of 2.2 days, the light curve should repeat on that timescale during the first month after perihelion. A change in period would be an early sign that the outgassing geometry has changed.",
      "For the 1986 apparition the best viewing was from the southern hemisphere. The asymmetry between apparitions is a direct consequence of the retrograde orbit: the geometry repeats only every second return, so the 2134 apparition will resemble 2061 more than 2061 resembles 1986.",
    ]],
    ["6  Conclusions", [
      "A revised outgassing model together with the full archival astrometry narrows the 2061 perihelion window to nine hours. The improvement comes mostly from the weight given to the spacecraft tracking data and from allowing the morning and evening jet strengths to differ.",
      "The next step is to include a seasonal term that depends on the heliocentric latitude of the nucleus. That term should matter most near perihelion, when the sublimation rate is highest. We expect it to reduce the uncertainty by another hour or two.",
      "All data and scripts used in this note are available from the authors on request. We thank the observers who maintained the archive through three apparitions, some of them recorded with photographic plates.",
    ]],
  ],
  [
    ["7  Numerical details", [
      "The integrator is a symplectic scheme with an adaptive step that shrinks near perihelion. We checked convergence by halving and doubling the step size; the arrival times agree to better than four minutes in both cases. Planetary perturbations include the eight planets and the Earth–Moon barycentre.",
      "Relativistic corrections are included as a post-Newtonian term. They shift the 2061 perihelion by roughly forty minutes over the full arc, so they cannot be neglected when comparing with the archival positions from 1835.",
      "The uncertainty quoted throughout is the half-width of the 68 percent credible interval of the posterior distribution. Correlations between the outgassing strength and the orbital eccentricity are accounted for in the fit, although they are not shown in the summary table.",
    ]],
    ["8  Instrument notes", [
      "The light curve used to fit the outgassing law comes from an unfiltered photometer with a forty-second integration. Calibration frames were taken every twenty minutes and the sky background was subtracted using an annulus around the nucleus.",
      "Care must be taken when comparing unfiltered magnitudes across decades. The spectral response of photographic plates differs from that of modern detectors, and the coma colour changes as the comet moves away from the Sun. We apply a linear correction that is fitted jointly with the outgassing parameters.",
      "A short appendix lists the derived orbital elements and the residuals for a representative subset of observations.",
    ]],
  ],
];

sections.forEach((sectionPairs, pageIdx) => {
  const page = doc.addPage([W, H]);
  runningHead(page, pageIdx + 2);
  sectionPairs.forEach(([title, paras], col) => {
    column(page, col === 0 ? leftX : rightX, 736, title, paras);
  });
});

// ---------------- Page 5: references ----------------
{
  const page = doc.addPage([W, H]);
  runningHead(page, 5);
  let y = 736;
  page.drawText("References", { x: 66, y, size: 16, font: timesBold, color: INK });
  y -= 30;
  const refs = [
    "[1] Edmond Halley. A Synopsis of the Astronomy of Comets. London, 1705.",
    "[2] F. L. Whipple. A comet model. I. The acceleration of Comet Encke. Astrophysical Journal, 111:375–394, 1950.",
    "[3] B. G. Marsden, Z. Sekanina, and D. K. Yeomans. Comets and non-gravitational forces. Astronomical Journal, 78:211–225, 1973.",
    "[4] D. K. Yeomans and T. Kiang. The long-term motion of Comet Halley. Monthly Notices of the Royal Astronomical Society, 180:617–633, 1977.",
    "[5] Z. Sekanina and S. M. Larson. Coma morphology and dust-emission pattern of periodic Comet Halley. Astronomical Journal, 89:1408–1425, 1984.",
    "[6] R. L. Newburn, M. Neugebauer, and J. Rahe, editors. Comets in the Post-Halley Era. Kluwer, Dordrecht, 1991.",
    "[7] E. Everhart. Implicit single-sequence methods for integrating orbits. Celestial Mechanics, 10:35–55, 1974.",
    "[8] A. Milani and G. F. Gronchi. Theory of Orbit Determination. Cambridge University Press, 2010.",
    "[9] J. Oort. The structure of the cloud of comets and its relation to the solar system. Bulletin of the Astronomical Institutes of the Netherlands, 11:91, 1950.",
    "[10] M. A. Lindqvist. Secular deceleration of periodic comets from archival astrometry. Journal of Orbital Studies, 42:117–136, 2024.",
  ];
  for (const ref of refs) {
    for (const line of wrap(ref, times, 10.5, 470)) {
      page.drawText(line, { x: 76, y, size: 10.5, font: times, color: INK });
      y -= 15.5;
    }
    y -= 5;
  }
}

// ---------------- Page 6: appendix table ----------------
{
  const page = doc.addPage([W, H]);
  runningHead(page, 6);
  let y = 736;
  page.drawText("Appendix: Orbital elements", { x: 66, y, size: 16, font: timesBold, color: INK });
  y -= 26;
  for (const line of wrap(
    "Osculating elements at epoch 2061 July 28.0 TT, referred to the mean ecliptic and equinox of J2000.0. The non-gravitational parameters A1 and A2 follow the standard Marsden convention.",
    times,
    10.5,
    470,
  )) {
    page.drawText(line, { x: 66, y, size: 10.5, font: times, color: INK });
    y -= 15;
  }
  y -= 12;
  const rows = [
    ["Element", "Value", "Uncertainty"],
    ["Perihelion distance q", "0.5921 AU", "± 0.0004 AU"],
    ["Eccentricity e", "0.9673", "± 0.0002"],
    ["Inclination i", "162.24°", "± 0.03°"],
    ["Argument of perihelion", "111.33°", "± 0.05°"],
    ["Longitude of node", "58.42°", "± 0.04°"],
    ["Time of perihelion", "2061-07-28.31", "± 0.38 d"],
    ["A1 (radial)", "0.61e-8 AU/d²", "± 0.05"],
    ["A2 (transverse)", "-0.032e-8 AU/d²", "± 0.011"],
  ];
  const colX = [76, 296, 420];
  for (const [i, row] of rows.entries()) {
    if (i === 0) {
      page.drawRectangle({ x: 66, y: y - 5, width: 480, height: 20, color: rgb(0.955, 0.965, 0.985) });
    }
    row.forEach((cell, c) => {
      page.drawText(cell, { x: colX[c], y, size: 9.5, font: i === 0 ? helvBold : times, color: INK });
    });
    y -= 21;
    page.drawLine({ start: { x: 66, y: y + 6 }, end: { x: 546, y: y + 6 }, thickness: 0.4, color: RULE });
  }
  y -= 24;
  for (const line of wrap(
    "Note. The uncertainty in the time of perihelion corresponds to the nine-hour window discussed in the text. Values are rounded to the last significant digit.",
    times,
    9.5,
    470,
  )) {
    page.drawText(line, { x: 66, y, size: 9.5, font: timesItalic, color: GRAY });
    y -= 14;
  }
}

const bytes = await doc.save();
mkdirSync(resolve(root, "public"), { recursive: true });
writeFileSync(resolve(root, "public/sample.pdf"), bytes);

// ---------------- Demo anchors ----------------
const titleText = "The Long Return of Comet Halley";
const prefix = "The Long Return of ";
const swooshStart = 66 + timesBold.widthOfTextAtSize(prefix, 27);
const swooshEnd = 66 + timesBold.widthOfTextAtSize(titleText, 27) - 4;
const swoosh = [];
const N = 14;
for (let i = 0; i <= N; i++) {
  const t = i / N;
  const x = swooshStart + (swooshEnd - swooshStart) * t;
  const y = 688.5 - Math.sin(t * Math.PI) * 3.4 + Math.sin(t * Math.PI * 3) * 0.7;
  swoosh.push({ x: x / W, y: 1 - y / H });
}

const anchors = {
  highlightRects: absRects.slice(0, 2),
  textNote: {
    x: leftX / W,
    y: 1 - 140 / H,
    w: colW / W,
    text: "Next apparition: 28 July 2061. Book the northern window early.",
  },
  swoosh,
  formula: { x: rightX / W + 0.03, y: 1 - 200 / H, w: 0.33 },
  comment: { x: 562 / W, y: 1 - 478 / H },
};

const out = `// Generated by scripts/make-sample.mjs. Keep in sync with public/sample.pdf.\nexport const DEMO_ANCHORS = ${JSON.stringify(anchors, null, 2)} as const;\n`;
writeFileSync(resolve(root, "src/demoAnchors.ts"), out);
console.log(`Wrote public/sample.pdf (${bytes.length} bytes, ${doc.getPageCount()} pages) and src/demoAnchors.ts`);
console.log("abstract lines:", absLines.length, "right column ends at y =", rightEnd.toFixed(1));
