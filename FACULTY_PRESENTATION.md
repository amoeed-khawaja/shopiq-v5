  # Faculty Presentation — ShopIQ Retail Intelligence Module

**How to use this document:** Each section is one slide. Copy the **Slide title** and bullets into PowerPoint or Google Slides. Replace bracketed placeholders before presenting.

**Placeholders:** `[Course Code / Title]` · `[Your Name]` · `[Institution]` · `[Date]`

---

## Slide 1 — Title slide

**ShopIQ: Face-Aware Retail Analytics and Reinforcement-Style Ad Optimization**

**[Course Code / Title]**  
**Presenter:** [Your Name] · [Institution]  
**Date:** [Date]

*(Optional subtitle: Integrated demo — computer vision, event analytics, and contextual bandits.)*

---

## Slide 2 — Agenda

1. **Context** — problem and scope  
2. **System overview** — end-to-end architecture  
3. **Computer vision pipeline** — detection, demographics, recognition  
4. **Spatial analytics** — zones and event logging  
5. **Learning component** — reinforcement-style ad selection  
6. **Ethics & limitations**  
7. **Demo** · **Conclusion** · **Questions**

---

## Slide 3 — Motivation

**Digital signage and smart retail** increasingly rely on **who** is in front of a screen and **how** they move through a space—not only on aggregate footfall.

**Typical needs:**

- Approximate **demographics** (e.g., age band) for content suitability  
- **Return visitors** (recognition) without issuing physical IDs  
- **Zone-level behavior** (which categories attract attention)  
- **Data-driven creative selection** (which ads perform better for which cohorts)

**Project scope:** A **demonstration system** that integrates vision, logging, analytics, and a **policy-learning layer** suitable for a course module on applied ML.

---

## Slide 4 — Problem statement

**Given:** A fixed camera view over a simplified “store floor” with distinct regions (zones), an ad inventory tagged by audience category, and a lightweight web backend.

**Goals:**

1. **Estimate** faces and coarse age/gender **in the browser** to reduce server load and latency.  
2. **Recognize** enrolled individuals via **embeddings** stored server-side (vectors only, not raw images).  
3. **Record** zone visits and ad exposures for **analytics**.  
4. **Learn** which ads are comparatively stronger **per age group** using a **reinforcement-learning-style** formulation (contextual bandit).

---

## Slide 5 — High-level architecture

**Client (browser)**

- Webcam capture · **face-api.js** (TensorFlow.js): detection, landmarks, **128-dimensional face descriptors**, age/gender  
- Canvas overlay · **polygon-based zones** (hit-testing)  
- POST requests for **zone_enter** and **ad_impression** events  

**Server (Node.js / Express)**

- Static hosting · REST APIs for **users**, **zones**, **statistics**  
- Optional **Supabase** sync for persistent analytics  
- **Ad reinforcement module:** trains from historical impressions + users + zone events; exposes **train**, **recommend**, **feedback**, **trends**

**Data**

- File-backed JSON (and optionally Postgres): users, zone events, ad impressions, learned policy snapshot  

*(Speaker note: Emphasize separation — raw frames stay local; only vectors and events leave the browser.)*

---

## Slide 6 — Face perception methodology

| Stage | Approach |
|--------|-----------|
| **Localization** | SSD MobileNet v1 — bounding boxes + confidence scores |
| **Structure** | 68-point facial landmarks |
| **Identity** | FaceRecognitionNet — **128-D descriptor**; matching via **Euclidean distance** with tuned thresholds |
| **Age / gender** | Dedicated CNN heads from face-api.js |

**Design choice:** Entire inference runs **client-side**, aligning with privacy-conscious prototyping and avoiding GPU servers for class demos.

---

## Slide 7 — Robustness of recognition UX

**Challenge:** Short drops in face quality (motion, exposure, partial occlusion) often cause recognition systems to oscillate between “known” and “unknown.”

**Mitigation implemented:**

- **Temporal tracking** of faces across frames (bounding-box association + descriptor similarity).  
- Once a track is linked to an assigned **user ID**, the UI maintains that identity under noise using a **memory state** (`known_memory`), rather than reverting to generic failure labels.

**Teaching point:** Engineering stability matters as much as raw classifier accuracy for **deployable** interfaces.

---

## Slide 8 — Age cohorts and downstream use

- Continuous age estimates are **binned** into predefined cohorts (e.g., Kids through Senior Adults).  
- **Temporal smoothing** (median over a sliding window + hysteresis for category changes) reduces jitter for downstream consumers—ads and aggregate analytics.

**Important caveat for faculty:** Webcam age estimation is **not** reliable for legal or high-stakes decisions; it is appropriate here only as a **coarse signal** for demonstration and research discussion.

---

## Slide 9 — Spatial layout: four categorized zones

**Implementation:**

- **Four polygons**, anchored at **corners** of the normalized frame, enlarged versus an earlier two-zone strip layout for clearer segmentation.  
- Metadata per zone: **slug**, **display name**, **commercial category** (e.g., Electronics, Fashion), optional store branding label.

**Role in the system:**

- Zone crossings generate **timestamped events** tied to user ID or guest.  
- Categories contribute to **user interest vectors** and to **reward proxies** in the ad-learning module.

---

## Slide 10 — Analytics layer

- **REST endpoints** aggregate zone visits, ad impressions, and summary KPIs over configurable time windows.  
- A dedicated **statistics view** supports visualization for demos and inspection of logged behavior.

**Pedagogical value:** Students see the full path from **raw events** to **aggregates** suitable for reporting and for **training** a policy.

---

## Slide 11 — Reinforcement learning framing (course requirement)

**Formalism used:** **Contextual multi-armed bandit**

- **Context:** Age group (and extensions such as inferred cohort from impression metadata when user demographics are missing).  
- **Actions:** Discrete ads identified by **asset path**.  
- **Feedback:** Scalar **reward** in **[0, 1]** derived from rule-based alignment with demographics/interests and short-horizon behavioral proxies (e.g., related zone activity after an impression).

**Posterior:** Each **(context, action)** arm maintains **Beta(α, β)** sufficient statistics updated as \(\alpha \mathrel{+}= r\), \(\beta \mathrel{+}= 1 - r\).

**Policy:** **Thompson sampling** draws from \(\mathrm{Beta}(\alpha,\beta)\) per candidate ad to balance **exploration** and **exploitation**.

*(Speaker note: Clarify this is not full MDP deep RL—it is the standard bandit abstraction used in recommendation and ad allocation pedagogy.)*

---

## Slide 12 — Training protocol and APIs

**Offline / batch learning**

- **`POST /api/ai/train-ad-model`** rebuilds the policy from **users**, **ad impressions**, and **zone events** (manual trigger—controlled experimentation).

**Online refinement**

- **`POST /api/ai/feedback`** accepts explicit rewards for continuous improvement.

**Inference & diagnostics**

- **`GET /api/ai/recommend-ad`** — ranked recommendations by sampled posterior scores  
- **`GET /api/ai/trends-by-age`** — interpretable “popular ads by cohort”  
- **`GET /api/ai/model-status`** — training metadata and scale indicators  

**Artifact:** Learned parameters persisted to **`data/ad_reinforcement_model.json`**.

---

## Slide 13 — Ethics, privacy, and deployment realism

**Privacy**

- **Face descriptors** (numerical vectors) may still be **sensitive**; treatment should follow institutional guidance and consent norms.  
- Demonstrations should use **voluntary participants** and disclose recording/analysis.

**Accuracy & fairness**

- Age and gender models carry **dataset biases**; demographic routing for ads raises **fairness** questions worthy of classroom debate.

**Security**

- Liveness and spoofing are **not** addressed; production systems would require additional controls.

*(This slide signals maturity—faculty often look for explicit acknowledgment of limits.)*

---

## Slide 14 — Limitations (technical)

- Age/gender and recognition accuracy depend on **lighting, pose, and hardware**.  
- Reward signals are **proxies**, not ground-truth commercial outcomes (unless extended with real KPIs).  
- Bandit model assumes **stationarity** to some degree; non-stationary crowds would need refreshes or forgetting.

---

## Slide 15 — What we demonstrated / contributed

1. **Integrated prototype:** vision → events → analytics → learned ad ranking.  
2. **RL pedagogy:** concrete **beta–Bernoulli bandit** + Thompson sampling tied to **domain events**.  
3. **Software engineering:** clear API boundaries, persistence, optional DB sync.  
4. **HCI consideration:** **stable identity display** under noisy sensing.

---

## Slide 16 — Demo outline (optional live)

1. Show live overlay: **detection**, **ID**, **age band**, **zones**.  
2. Trigger zone crossings → **logged activity**.  
3. Open **statistics** view → aggregates.  
4. Run **manual train** → show **trends-by-age** and **recommend-ad**.  
5. Optionally inject **feedback** → illustrate online update.

**Fallback:** Screen recording if hardware/network is unreliable.

---

## Slide 17 — Conclusion

ShopIQ delivers a **coherent module** suitable for presenting **applied machine learning in retail analytics**: client-side perception, structured instrumentation, and a **principled reinforcement-style** layer for content selection.

The implementation prioritizes **teaching clarity**, **modularity**, and **discussion of ethics** over production-grade scale.

---

## Slide 18 — Thank you / Questions

**Thank you.**

**Questions?**

**Contact:** [Your email]

---

### Appendix A — Optional backup slide (equation)

**Beta update after observing reward \(r \in [0,1]\):**

\[
\alpha \leftarrow \alpha + r, \quad \beta \leftarrow \beta + (1 - r)
\]

**Posterior mean:** \(\mathbb{E}[p] = \alpha / (\alpha + \beta)\).

---

### Appendix B — File map (if asked)

| Area | Location |
|------|-----------|
| Client vision & UI | `public/script.js`, `public/index.html` |
| Server & APIs | `server.js` |
| RL model | `ai/adReinforcementModel.js`, `data/ad_reinforcement_model.json` |
| Zones config | `data/zones.json` |

---

*End of faculty deck source.*
