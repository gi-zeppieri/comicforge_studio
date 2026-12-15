# ComicForge Studio — End-to-End Tutorial Walkthrough

This step-by-step walkthrough guides you through creating, rendering, lettering, and exporting a complete 2-page comic issue (**Chrome Couriers: Issue #1**) across all four production tabs in **ComicForge Studio**.

---

## Phase 1: Workspace Setup & Cast/World Locking (Tab 1)

This phase verifies project initialization, global Style Anchor conditioning, 4-view Character Turnaround ("Soul ID") generation, and 16:9 Location Reference sheets.

1. **Create the 2-Page Project**  
   Click **`+ New Project`** (or **`+ Create Your First Comic Project`**), fill in the modal with the details below, and click **`Create Project`**:
   * **Comic Title:** `Chrome Couriers: Issue #1`
   * **Story Synopsis / Premise:** `Two rival couriers race across an orbital scrapyard station to secure a stolen memory core.`
   * **Starter Art Preset:** `Cyberpunk Noir`
   * **Initial Pages:** `2`

2. **Test & Lock the Global Style Anchor**
   * Paste the following prompt into the bottom-right input box next to **`✨ Generate Sample`**:
     ```text
     Rain-slicked orbital corridor lit by sodium lanterns and cyan holograms
     ```
   * Click **`✨ Generate Sample`** (this also saves your loaded preset settings automatically).
   * Wait for the reference thumbnail to appear in the **Style Reference Anchor Images** box.
   * Click the green **`Lock Global Style`** button in the top-right corner.

3. **Create & Lock Character 1 (Kael Voss)**  
   Click **`+ New Character`**, enter the details below, keep **"Immediately generate 4-View Character Turnaround Sheet using Style Anchor"** checked, and click **`Create Character`**:
   * **Character Name:** `Kael Voss`
   * **Immutable Physical Traits:** `Male, late 20s, undercut jet-black hair with one white front streak, glowing amber cybernetic left eye, small chin scar, lean athletic build`
   * **Default Outfit & Gear:** `Weathered cobalt courier jacket with reflective shoulder stripes, charcoal cargo pants, fingerless gloves, magnetic boots`

4. **Create & Lock Character 2 (Mira Solis)**  
   *(Note: Wait for or save Character 1 first before clicking `+ New Character` again, or run them once each draft is created.)* Click **`+ New Character`**, fill in the fields below, and click **`Create Character`**:
   * **Character Name:** `Mira Solis`
   * **Immutable Physical Traits:** `Female, mid-20s, copper-red braided ponytail, freckled cheeks, sharp green eyes, round brass tech-goggles pushed up on forehead`
   * **Default Outfit & Gear:** `Olive mechanic jumpsuit tied at the waist over a black tank top, heavy leather tool belt, steel-toe boots`

5. **Lock Both Soul IDs**  
   Click each 4-view turnaround sheet to inspect it full-screen (use **`↻ Regenerate Turnaround`** if you want another take), then click **`Lock Character`** on both Kael and Mira until both display **`🔒 SOUL ID LOCKED`**.

6. **Create & Lock 2 Recurring Locations**  
   Create and lock both recurring 16:9 environment sheets one at a time using **`+ New Location`**:
   * **Location 1 (`Rust-Dock Noodle Stall`):**
     ```text
     Cramped industrial dockside noodle counter beneath hanging red paper lanterns, rising steam vents, wet metal grating, dark steel bulkheads, night
     ```
   * **Location 2 (`Catwalk Gantry 7`):**
     ```text
     High suspended steel catwalk spanning a deep vertical station shaft, yellow hazard railings, volumetric searchlight beams cutting through mist
     ```

> **Checkpoint:** Confirm the top project banner now displays **`🔒 Style Locked`**, **`Cast Locked: 2/2`**, and **`Locations Locked: 2/2`**.

---

## Phase 2: 2-Page Script Breakdown & Reference Routing (Tab 2)

Click **`2. Script & Storyboard`** in the top workflow bar and paste the following 2-page test script into the left **Story & Script Editor**:

```text
PAGE 1 — RUST-DOCK NOODLE STALL

NARRATOR: Cycle 44 on Orbital Scrapyard Helios. Everything has a price—especially stolen memories.

1. Wide establishing shot at Rust-Dock Noodle Stall. Kael Voss leans against the steam-wrapped counter under the red lanterns, sliding a glowing data cylinder into his palm.
KAEL VOSS: Ten thousand credits, Mira. That was the deal.

2. Medium close-up across the counter at Rust-Dock Noodle Stall. Mira Solis steps out from the steam with arms crossed and a wry smirk.
MIRA SOLIS: Price went up when Station Security locked down the docking ring.
MIRA SOLIS (THOUGHT): Three patrol drones just dropped into the upper shaft... we have thirty seconds.

3. Low-angle dramatic shot inside Rust-Dock Noodle Stall. Crimson warning strobes flash overhead as Kael Voss spins toward the alley exit while Mira Solis vaults over a metal stool.
KAEL VOSS: You brought patrol drones to a trade?!

4. Close-up on Mira Solis grinning back over her shoulder as sparks shower from an overhead conduit in Rust-Dock Noodle Stall.
MIRA SOLIS: Follow me if you want to keep that core!

PAGE 2 — CATWALK GANTRY 7

1. Wide high-angle action shot on Catwalk Gantry 7. Kael Voss and Mira Solis sprint side-by-side across the narrow suspended steel bridge while white searchlights slice through the chasm mist below.
NARRATOR: Three hundred meters above the reactor core—no safety nets.

2. Over-the-shoulder shot on Catwalk Gantry 7 looking past Kael Voss as Mira Solis pries open an emergency hatch panel at the end of the rail.
KAEL VOSS: Hatch is magnetically sealed! Toss me the bypass spike!

3. Extreme close-up on Kael Voss jamming a sparking brass spike into the lock plate on Catwalk Gantry 7, eyes fierce in the electric glare.
MIRA SOLIS: DUCK! DRONE LOCK-ON!

4. Dynamic Dutch-tilt shot on Catwalk Gantry 7 as the hatch blasts open and Kael Voss and Mira Solis dive through into safety ahead of a blinding laser flare.
KAEL VOSS: Next time we meet on solid ground!
```

### Run & Verify the Storyboard Parser

1. Below the script editor, configure the parser options:
   * **Target Page Count:** `2`
   * **Storyboard Mode:** `Replace Storyboard`
   * Check **`☑ Route strictly to Locked Characters & Locations only`**
   * Click **`✨ Generate Storyboard Plan`**
2. On the right pane, verify that **`PAGE 1`** and **`PAGE 2`** cards appear with **4 panels each**, clean staging-only prompts, **`Kael Voss 🔒`** / **`Mira Solis 🔒`** pills under *Routed Cast References*, **`Rust-Dock Noodle Stall 🔒`** (Page 1) and **`Catwalk Gantry 7 🔒`** (Page 2) under *Routed Location Reference*, and extracted speech/thought/narration bubbles.
3. Test dragging any panel's **`⋮⋮`** handle (or clicking **`↑`** / **`↓`**) and drag it back to confirm **`Panel 1.x`** order and **`↪ P1.1`** continuity badges re-index automatically.

---

## Phase 3: Multi-Reference Rendering, Visual QA & Inpainting (Tab 3)

Click **`3. Panel Studio`** to test multi-reference generation, sequential continuity chaining, automated Visual QA, and masked brush repair.

1. **Render Panel 1.1 & Run Visual QA**
   * Click **`Page 1`** in the **Pages:** filter bar.
   * On **Panel 1.1**, verify the **Priority Reference Stack** lists `Img 1 (Kael Voss)`, `Img 2 (Rust-Dock Noodle Stall)`, and `Img 3 (Style Bible)`.
   * Select **`2x`** under *Parallel Variations* and click **`✨ Generate 2 Variations`**.

2. **Inspect Drift & Approve**
   * Click **`🔍 QA`** on your preferred take.
   * If Visual QA flags any character drift, click **`🛠 1-Click Auto-Fix`** to test automated repair; once satisfied, click **`Approve`**.

3. **Verify Continuity Chaining on Panel 1.2**
   * Check **Panel 1.2's** *Priority Reference Stack* — with **`☑ Chain Previous Panel`** checked, **`4. Continuity`** now activates with `Panel 1.1 (Chained Approved)` attached.

4. **Test Brush Mask Inpainting & Layer Cutouts**  
   Generate **Panel 1.2**, then click **`🖌 Edit / Inpaint`** on any candidate take to open the full-screen canvas studio:
   * **Masked Inpainting:** Paint a brush mask over Mira's face, type `Change facial expression to shocked` in **Edit Prompt**, and click **`✨ Generate Inpaint`**. Verify a new **`• Inpainted`** take is added while unmasked background pixels remain untouched.
   * **Subject Extraction (`rembg`):** Click **`✂ Extract Transparent Subject Layer`** to verify `rembg` extracts the transparent `_fg.png` subject cutout and populates both **`⬇ Subject (_fg.png)`** and **`⬇ Clean BG (_bg.png)`** in the right-hand tray, then press **`Esc`** to close the modal.  
     *(Note: The very first run downloads the 1.02 GB `bria-rmbg-2.0.onnx` model to `~/.rembg` so local cutouts work offline afterward.)*

5. **Finish Remaining Panels**
   * Switch the page filter back to **`All Pages`**.
   * Render the remaining unrendered panels across Pages 1 and 2 *(tip: render 1–2 panels at a time if you hit Vertex AI `429 RESOURCE_EXHAUSTED` burst rate limits on **`✨ Render Unrendered`**)*.
   * Click **`Approve`** on one candidate per panel until the Tab 3 badge reads **`8/8 ✓`** (100%).

---

## Phase 4: 2-Page Assembly, Speech Bubbles & 300 DPI Export (Tab 4)

Click **`4. Page Layout & Export`** to assemble both pages, fine-tune speech bubbles, and export print/digital archives.

1. **Assemble Page 1**
   * With **`P1`** selected, set **Template** to **`2x2 Classic (4 Panels)`** (or auto-fill slots if not yet populated).
   * Click **`Slot #1`** and adjust **Zoom**, **Pan X**, and **Pan Y** in **1. Grid Slot & Artwork Framing**, plus the **Gutter** slider in the top bar to test live panel spacing and framing.

2. **Style & Aim Page 1 Speech Bubbles**  
   Click each speech bubble on the canvas to edit its text, style, and pointer in **2. Speech Bubble & Lettering Editor**:
   * **Standard Dialogue (`Speech Oval`):** Drag the bubble into open background headroom, ensure **`☑ Show Tail`** is checked, and drag the orange circular tip handle (or click **`🎯 Click Page to Aim Tail`**) toward the speaker's mouth.
   * **Narrator Caption (`Narration Box`):** Select the `Cycle 44...` caption, set style to **`Narration Box`** (warm parchment rectangle, no tail), and drag its corner handle horizontally if you want to reflow its width while height auto-fits snugly around the text.
   * **Internal Monologue (`Thought Cloud`):** Select Mira's `Three patrol drones...` bubble, switch style to **`Thought Cloud`** (scalloped cloud with trailing puffs), and aim the puff trail toward Mira.
   * Save your layout (`Ctrl+S` or **`💾 Save Page Layout`**).

3. **Assemble Page 2**
   * Click **`P2`** in the top **PAGE** bar, test switching **Template** between **`Webtoon Vertical Strip (4 Panels)`** and **`2x2 Classic (4 Panels)`**, and confirm all 4 slots are populated.
   * Select Mira's `DUCK! DRONE LOCK-ON!` bubble, switch its style to **`Shout Burst`** (jagged comic burst), adjust its size using the bottom-right corner handle, aim the speech tails toward each speaker, and save the page layout.

4. **Export 300 DPI PDF & CBZ**
   * In **3. 300 DPI PDF & CBZ Issue Exporter**, set **Archive Filename** to `chrome_couriers_01`.
   * Keep **Print Resolution** set to **`300 DPI (Print / Etsy / KDP)`**.
   * Click **`🚀 Export 300 DPI PDF & CBZ`**.

5. **Verify Final Outputs**
   * Download/open **`chrome_couriers_01.pdf`** to confirm both composited pages render as a crisp 2-page $2480 \times 3508\text{ px}$ (300 DPI) PDF without any editor UI handles.
   * Download/open **`chrome_couriers_01.cbz`** to verify the comic reader archive (`page_001.png`, `page_002.png`, `ComicInfo.xml`) and inspect full-resolution lettering fidelity.