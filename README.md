# FACS Analyzer

**Open the app: https://grltl.github.io/facs-analyzer/** — your files are analysed in your browser and never uploaded.

A small browser app for BD FACSDiva `.fcs` exports (FCS 2.0/3.0/3.1), written for a yeast synthetic-biology practical
(GFP/mNeonGreen and RFP/mScarlet reporters). It

- reads the files and shows their channels and metadata,
- gates single cells (P1 on SSC-W, optionally one shared gate as in FACSDiva) and draws a FACSDiva-style one-page
  report per sample, with events coloured by the fluorescent protein they express,
- compares samples, combines biological replicates into plasmid groups (mean, SD, SEM, CV, fold vs background),
  places them next to endogenously tagged control strains, and draws the comparison as a bar chart,
- writes results paragraphs and a draft lab-report Results and Discussion (single group or between groups),
- exports figures (PNG/SVG), tables (CSV), a printable/HTML report and a session file to continue later.

**Your data stays on your computer.** The app is plain HTML and JavaScript that runs entirely in your browser: files
are read locally, nothing is uploaded, and there is no server, account or internet connection involved. This
repository contains only the app — no `.fcs` files or exported results (see `.gitignore`).

## Start

Double-click **`index.html`** (opens in Chrome, Safari, Firefox or Edge). No installation, no internet needed.

If your browser blocks something when opened from a file, start a local server in this folder instead:

```
cd fcs-app
python3 -m http.server 8000
```

and open <http://localhost:8000>.

## Use

The sidebar follows the workflow: **1 Load files → 2 Samples → 3 Settings**. The sample list is grouped by role (P1 gate
reference, blanks, control strains, samples); sections can be collapsed and, with many files, the list can be filtered by
name. Settings (thresholds, gates, channels) are collapsible. The main area has five tabs: **Sample reports**, **Compare
samples**, **Plasmid groups** (bar chart first, then group statistics, control strains and — collapsed — the group
editor), **Lab report** and **Files & metadata**. Bar charts fit the window width so every group stays visible.

1. Drag `.fcs` files onto the drop area (or **Choose files**). Unreadable files are listed with the reason.
   Check the parsed channels and keywords under **Files & metadata**.
2. In the sample list, mark the **Negative control / blank** and any **Positive controls**. Tubes named *BY4741*,
   *YDK901*, *blank*, *neg*, *unstained* or *wt* are suggested as blanks automatically. The **Reference** radio
   button adds a "fold vs reference" column to the table.

   **Several strain backgrounds.** Mark one blank per background (e.g. BY4741 and YDK901). Each other sample then
   gets a **vs** menu: its thresholds (99th percentile) and fold changes come from that blank. This matters:
   YDK901 cells are larger and about 2× more autofluorescent than BY4741 (median GFP 105 vs 55, RFP 27 vs 13),
   so with BY4741 thresholds 26 % of the YDK901 blank would wrongly count as GFP+. The written comparison reports
   how the blanks differ and how each would be classified with the other's thresholds.
   Manual thresholds (slider or dragging a line) apply to all samples.
3. Name the fluorescence channels (default `488-B-A = GFP`, `561-C-A = RFP`).
4. Thresholds: by default the 99th percentile of the P1 events of the sample's negative control. Switch to *Manual* or simply
   drag the dashed line on a histogram / the 488-vs-561 plot.
5. Gates: P1 is detected automatically on the SSC-W singlet peak of each sample. The box under the SSC-W
   histogram shows the P1 count and %, and lets you type the exact SSC-W limits (inclusive), re-run
   **Auto P1**, **Apply P1 to all**, or **Match FACSDiva P1 count**: type the P1 #Events from FACSDiva and the gate
   is widened/narrowed about the singlet peak (keeping its left/right proportions) until it holds exactly that
   many events. You can also drag the ends of the P1 bracket. The optional FSC/SSC cell gate removes debris before P1.
   **Shared gate from a reference tube** (as in FACSDiva, where one P1 is drawn on one tube and used for all):
   set a tube's role to **P1 gate reference** (a tube named *Mix…* is suggested, e.g. `Mix_002`). Every tube then
   uses that gate; moving it on any report moves it everywhere. The reference is left out of the comparison and the
   groups. **Auto P1 on <reference>** finds its singlet peak (the Mix tube has a large doublet/clump peak at
   SSC-W ≈ 82k; the automatic gate takes the left-most peak ≥ 25 % of the tallest and stops at the valley before the
   next one). **All tubes stopped at N P1 events → Fit** finds the one SSC-W range that gives every tube N P1
   events (least squares) — for this experiment (stopping gate 10,000) it gives SSC-W 60,235–71,871 and
   9,999–10,002 events in all 22 tubes (G4 #1-1: 10,000 = 47.3 %, as in FACSDiva).
6. Display (row above the plots): fluorescence axes **Log** (10¹–262,144, FACSDiva's default) or
   **Biexponential (logicle)**, which is linear around zero so values ≤ 0 are spread out instead of piling on the
   axis (W is estimated from the 5th percentile of the negative values of all loaded samples, M = 4.5,
   T = 262,144; hover the menu to see W). Histograms use 256 bins over the displayed range, like FACSDiva, with
   y as **Count** or **% of max**. **Show events outside P1** adds them in black underneath the 488-vs-561 plot.
   In the FSC-A vs SSC-A plot the outside-P1 events are always drawn first, so P1 events are on top.
7. **Check against FACSDiva** (under the tables): type FACSDiva's All Events, P1 count and FSC-A/SSC-A means
   for the tube; the table shows FACSDiva vs app values, the difference and the % difference. It is included in
   the printed/HTML report.
8. **Compare samples** shows overlaid histograms, % per class, medians with fold change, a sortable table and a
   written comparison (replicates such as `G3#1-1, G3#1-2` are grouped as mean ± SD).

9. **Plasmid groups** combines biological replicates. Groups are suggested from the tube name without a trailing
   “-number” (`G4 #1-1`, `G4 #1-2` → `G4 #1`; names without a numeric suffix such as `G3-PDR5-MNG` stay alone).
   Rename groups, move/remove/add samples by hand. For each group and channel: the replicate values (median,
   geometric mean or mean of P1), their mean (each replicate counts once, events are never pooled), SD (n − 1),
   SEM = SD/√n, CV = SD/mean, the background-subtracted value and the fold change vs the group's negative control
   with propagated error (sub: √(e² + e_c²); fold: fold·√((e/m)² + (e_c/c)²); a single control tube has no error).
   Groups with CV > 20 % (two replicates ≈ 30 % apart) in a channel with signal (≥ 2× the control) are flagged.
   Optional % positive per class (mean ± SD). **Groups CSV** exports the table.
   **Background control**: all negative controls combined (default; e.g. BY4741 + YDK901 → mean ± SD of the two,
   and that SD is propagated), each sample's own control ("vs" menu), or one chosen control.
10. **Control strains** (`js/controls.js`, list `FACS.controls.STRAINS`): PGK1, ENO2, CDC19 (cytoplasm), SEM1, MSN5
   (nucleus), PDR5 (plasma membrane), each tagged with mNG and mSc, one tube each. Recognised by gene + fluorophore
   tokens in the tube or file name (case and separators ignored: `G2 #ENO2 mNG`, `G2#ENO2 mSc`, `G3-PDR5-MSC`), marked as
   positive controls and never grouped as replicates. The table shows tube name, file, intensity and fold vs
   background; the order check tests the expected high → low order within each localization (mNG in GFP, mSc in RFP).
11. **Instrument settings**: detector voltages ($PnV), gains ($PnG), threshold, laser delays and area scaling,
   window extension, CST setup, compensation and cytometer configuration are compared across the files; any
   difference is shown as a warning (intensities then are not directly comparable).
12. **Compare plasmids** bar chart: one bar per group (mean of the replicates), error bars SD or SEM (named in the
   axis title and legend), replicate dots, linear or log y (log by default because controls and plasmids span
   > 4 decades), GFP / RFP / both side by side, values as intensity, fold vs the negative control or relative to a
   reference group (= 1, errors propagated). Controls are grey with a coloured outline and stay at the left;
   choose the shown plasmids and drag them into order. The written comparison lists highest/lowest, neighbouring
   ratios, groups overlapping within the error, where each plasmid lies among the control strains, groups at
   background, the control order check and the settings check — without significance claims (n = 2).
   In **Compare samples**, *Overlay: Groups* draws each group in one colour (replicate 1 solid, 2 dashed).
13. **Ratio calculator** (Plasmid groups tab): any number of ratios numerator ÷ denominator, each side a plasmid group
   (mean of the replicates), a control or a single tube, in GFP, RFP, GFP ÷ RFP or RFP ÷ GFP. Uses the intensity metric
   and background control chosen for the groups; optional background subtraction first (the background SD is then
   included). Shows the ratio ± SD or SEM propagated from both sides (r · √((e_a/a)² + (e_b/b)²)), log₂ ratio, the two
   input values with n, and the ratio of each numerator replicate to the denominator mean. Warnings: a side at
   background (< 2× the negative control), single tubes (no replicate error), different channels, and "n.d." when a
   side is ≤ 0. ⇄ swaps the two sides; **Ratios CSV** exports the table; the ratios are kept in the session file.
14. **Lab report** tab (`js/labreport.js`): in *Single group vs controls* mode choose a plasmid group
   and get a draft Results + Discussion in lab-report style, with a figure of the group next to the blanks and control
   strains. Optional inputs: construct, expected reporter (green / red / both / none) and expected localization;
   they are stored per group and in the session file. The text is written by fixed rules from the numbers (no AI
   service, nothing leaves the computer):
   - *Results*: replicates and P1 counts; per channel mean ± SD, fold vs background with propagated SD and a level
     (< 2× none, 2–5× weak, 5–20× clear, ≥ 20× strong; "borderline" if mean − SD < 2×); % positive cells and whether
     they form a separate population (bimodal, part of the cells non-fluorescent) or a shifted single peak;
     replicate CV; position among the control strains of the same fluorophore; rank among the plasmid groups and
     which groups overlap within ± SD; possible spillover.
   - *Discussion*: agreement with the expected reporter; what detectable fluorescence means (DNA → mRNA → folded,
     mature protein) and what flow cytometry cannot separate (transcription vs mRNA stability vs translation); causes
     to check when there is no signal; comparison with the endogenous genes (native promoter, one genomic copy;
     plasmid copy number; only within one fluorophore); a non-fluorescent subpopulation (plasmid loss); localization
     needs microscopy; control strains out of the expected order; limitations (n, single time point) and next steps.
   **Compare groups** mode writes Results and Discussion for the comparison between plasmid groups: choose the groups
   (default: those shown in Compare plasmids) and the channel; metric, error bars and reference come from Compare
   plasmids. Plasmids are recognised as `<group> <promoter>-<reporter>` (`G1 synP-RFP`); groups still named by tube
   number (`G1 #3`, `G3#3`, `g3#4`, `G1-#2`) get their construct from the editable map #1–#4 (default, inferred from the
   data: #1 synP-GFP, #2 TEF-GFP, #3 synP-RFP, #4 TEF-RFP) — **Rename groups to constructs** applies it to the names.
   Results: overview; ranking with fold vs the reference (if the panel's reference has no signal in that channel, the
   first TEF group with signal is used and this is said); background check (mean < 2× the brighter negative control →
   "not above background", excluded from all ratios); synP / TEF within each student group with propagated error and
   the summary across groups (direction, range, mean ± SD); the same construct across student groups (range, fold
   spread, highest/lowest); position on the control ladder; replicates differing by > 30 % ((max − min) / mean).
   Discussion: synP vs TEF in words and its consistency, variation between student groups and its possible causes
   (with an explicit statement whether detector voltages $PnV differ), failed constructs, limitations, and a marked
   placeholder for your own interpretation. **Normalize synP to its own group's TEF** adds a second chart of the ratios.
   **Copy text** copies it as plain text; **Download (HTML)** saves text and figure(s) (opens in Word). Check and edit
   the draft — it only knows what is in the data and in the fields you fill in.

**Save session** (top bar) downloads a small `.json` file with your analysis choices: sample names, roles,
included samples, "vs" controls, every P1 gate (and the shared gate / Fit), thresholds, cell gate, display options,
FACSDiva values typed in, groups, background choice, chart settings and bar order. It does not contain the event
data. To continue later, drop the session file together with the same `.fcs` files (or before/after them); tubes
are matched by file name and any tube that is missing is listed. Nothing is uploaded; the browser keeps nothing
when the page is closed, so save a session before closing.

Exports: **PNG / SVG** under every figure, **Print / save PDF** (choose "Save as PDF" in the print dialog),
**Download report (HTML)**, **Summary CSV** and **Populations CSV**.

## Event classes and colours

| Class | Rule (within P1) | Colour |
|---|---|---|
| Green protein only | green > threshold, red ≤ threshold | green |
| Red protein only | red > threshold, green ≤ threshold | magenta-red |
| Double positive | both > threshold | orange |
| Negative | both ≤ threshold | grey |
| Outside P1 | — | black |

Without any negative control the thresholds are **provisional**: every fluorescence plot and the written
summary say so. The summary also checks whether the events above a threshold form their own peak or are only
the upper tail of the negative peak (no peak above the threshold in the smoothed log histogram, populations
< 2 % of P1 are not counted as peaks), e.g. "No distinct RFP+ population: the 5.5% above the threshold is the
upper tail of the negative population".

Log axes run from 10¹ to 262,144 like FACSDiva; events ≤ 10 (including negative values after baseline
subtraction) are drawn at the left/bottom edge and counted ("≤10¹: n" above the histogram).

## Code layout

The numbers never depend on the drawing code:

| File | Role |
|---|---|
| `js/fcs-parser.js` | FCS reader: HEADER/TEXT/DATA, `$PnN/$PnS/$PnB/$PnR/$PnE/$PnG`, little/big endian, I/F/D data, FACSDiva keywords |
| `js/stats.js` | mean, median, quantiles, histograms, smoothing, peak finding, correlation |
| `js/gating.js` | automatic P1, range and FSC/SSC gates, classification, population table |
| `js/analysis.js` | per-sample statistics, QC flags (thresholds in `FACS.analysis.QC`) and the written summary |
| `js/compare.js` | summary table, fold changes, replicate groups, written comparison |
| `js/logicle.js` | biexponential (logicle) display transform, display only |
| `js/groups.js` | replicate groups: per-replicate metric, mean/SD/SEM/CV, background, fold change, chart data, written comparison |
| `js/controls.js` | control-strain list and name matching, expected-order check, instrument-settings comparison |
| `js/labreport.js` | rule-based Results and Discussion text for one plasmid group |
| `js/ratio.js` | ratio of two samples/groups with propagated error, background subtraction and warnings |
| `js/plots.js` | drawing only (one renderer for canvas/PNG and SVG) |
| `js/export.js` | PNG / SVG / CSV / printable report |
| `js/app.js` | user interface |

## Checking the numbers

The statistics run without a browser using macOS's built-in JavaScript engine:

```
cd fcs-app
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
$JSC js/fcs-parser.js js/stats.js js/gating.js js/analysis.js js/compare.js tests/analysis-check.js -- "$PWD"/../*.fcs
$JSC js/fcs-parser.js tests/parse-report.js -- "$PWD"/../*.fcs        # channels, metadata, raw channel stats
D="$PWD/.."                                                              # replicate group statistics (G4 #1 vs BY4741)
$JSC js/fcs-parser.js js/stats.js js/gating.js js/analysis.js js/groups.js tests/groups-check.js -- "$D/Samples_G4 #1-1_018.fcs" "$D/Samples_G4 #1-2_019.fcs" "$D/Samples_G4 BY4741_046.fcs"
$JSC js/fcs-parser.js js/stats.js js/gating.js js/analysis.js js/groups.js js/controls.js tests/controls-check.js -- "$PWD"/../*.fcs   # strain matching, order, settings
$JSC js/fcs-parser.js js/stats.js js/gating.js js/analysis.js js/groups.js js/controls.js js/labreport.js tests/labreport-check.js -- "$PWD"/../*.fcs   # lab-report text, every plasmid group
$JSC js/stats.js js/analysis.js js/groups.js js/ratio.js tests/ratio-check.js   # ratio calculator (hand-checked values, edge cases)
$JSC js/stats.js js/logicle.js js/plots.js tests/plots-edge-check.js   # axes/bar chart with 0, negative, NaN, empty groups, mean − SD < 0
```

(Use absolute paths: `jsc` treats `#` in a relative path as a URL fragment.)

Bar charts on a log axis use only finite values > 0 for the axis range; values ≤ 0 are labelled "below bg" and missing
values "n.d." instead of a bar; an error bar whose lower end is ≤ 0 is clipped at the axis with an arrow; if nothing
> 0 is left the chart switches to a linear axis (with a note), and with no finite value at all it says "no data to
plot". Axis tick generation never throws and returns at most 50 ticks.

Validation against FACSDiva for tube **G3#1-2** (FACSDiva report: 30,238 events, P1 = 13,038 = 43.1 %,
FSC-A mean 65,506 all events / 46,812 P1):

| | FACSDiva | This app |
|---|---|---|
| Events | 30,238 | 30,238 |
| FSC-A mean, all events | 65,506 | 65,506 |
| P1 events (automatic gate) | 13,038 (43.1 %) | 13,029 (43.1 %) |
| FSC-A mean, P1 | 46,812 | 46,886 |

Tube **G4 #1-1** (FACSDiva: P1 = 10,000 / 21,123 = 47.3 %): the automatic gate gives 9,480 (44.9 %);
**Match FACSDiva P1 count** with 10,000 gives SSC-W 58,540–71,757 and exactly 10,000 events (47.3 %). FACSDiva
recorded exactly 10,000 P1 events, which suggests P1 was the stopping gate for this tube.

The spillover warning is raised only when double-positive events lie on a diagonal **and** are bright
(≥ 5× the threshold in one channel). Dim, correlated double-positives — as in the YDK901 blank with BY4741
thresholds — are autofluorescence of large cells and are described as such instead.

The event count and all-event mean match exactly (they do not depend on gating). P1 differs by 9 events because
the FACSDiva gate bounds are not stored in the FCS file; the automatic gate (SSC-W ≈ 60,668–71,899) was tuned to
reproduce it. Typing the original bounds (≈ 60,258–71,870) reproduces 13,038 exactly.

`tests/browser-test.html` is a headless-browser smoke test (serve the parent `FACS` folder over HTTP and open
`/fcs-app/tests/browser-test.html?files=<file1.fcs>,<file2.fcs>`). It also runs without a server from `file://` in
Chrome started with `--allow-file-access-from-files` (add `maxwait=1000000` with `--virtual-time-budget`); `session=1`
checks that a saved session restores identically; `alltabs=1` visits every tab and renders every Compare-plasmids
setting combination (channel × scale × values × error bars, metrics, background choices, both lab-report modes) and
reports any exception.
