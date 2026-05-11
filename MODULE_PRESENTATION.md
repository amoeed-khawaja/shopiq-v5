# ShopIQ Module — Slide Deck Content

*(Face stack: **face-api.js** only — SSD MobileNet, landmarks, **FaceRecognitionNet** 128-D, age/gender. No ONNX / no hybrid embedding path.)*

---

## Slide 1 — Title

**ShopIQ Retail Intelligence Module**

Face-aware storefront demo · Zone analytics · Reinforcement-style ad optimization

---

## Slide 2 — Problem / motivation

- Retail screens need **who is viewing** (approximate age cohort, returning visitors) without heavy infra.
- Merchants need **which zones draw traffic** and **which creatives resonate by cohort**.
- Project constraints: **browser-first**, simple backend (Express), optional DB sync.

---

## Slide 3 — Solution overview

1. **Live camera pipeline** — detect faces, estimate age/gender, recognize returning users.
2. **Floor map overlay** — **four corner zones** with fixed **product categories**.
3. **Event logging** — zone enters + ad impressions → JSON / Supabase.
4. **RL-style ad model** — learns **ad × age-group** preferences from history + feedback APIs.

---

## Slide 4 — Face detection & recognition stack

**Library:** **face-api.js** (TensorFlow.js models, runs **client-side**).

| Stage | Model |
|--------|--------|
| Face localization | **SSD MobileNet v1** |
| Alignment | **68-point landmarks** |
| Identity | **FaceRecognitionNet** → **128-D descriptor** |
| Demographics | **Age & gender** nets |

**Matching:** Euclidean distance between descriptors; thresholds separate **known**, **unknown**, **uncertain**.

---

## Slide 5 — UX improvement: stable identity

- After the system assigns a **user ID**, brief low-quality frames **no longer flip** the label to “uncertain” / “low-quality.”
- **Track-level memory** keeps showing the **same ID** (`known_memory`) for smoother demos and fewer false “unknown” states.

---

## Slide 6 — Age & category signal

- Estimated age → **fixed buckets** (Kids, Teen, Young Adults, Adults, Senior Adults).
- **Rolling median** over recent age samples + **stability counters** before switching bucket → less flicker for downstream ads/analytics.

---

## Slide 7 — Store zones (layout)

- **Four zones**, one per **corner** (normalized polygon coordinates on video overlay).
- Each zone: **name**, **slug**, **category** (e.g. Electronics, Fashion, Grocery, Sports), **brand label**, color/stroke.
- Zone footprint scaled for visibility (~**1.5×** original corner area vs early two-strip layout).

**Purpose:** map physical movement to **semantic interests** (used in RL rewards and stats).

---

## Slide 8 — Event pipeline

- **Zone enter:** client POST → server buffers → optional Supabase `zone_events`.
- **Ad impressions:** POST with `ad_path`, category, optional gender/user → `ad_impressions`.
- **Users:** descriptors + optional `age_category_id`, **interests** derived from zone categories.

---

## Slide 9 — Statistics dashboard

- Pages/APIs for **user activity**, **ad-wise impressions**, **overview KPIs** over time ranges.
- Supports filtering presets (day/week/month) for demos and reports.

---

## Slide 10 — Reinforcement-style ad model (design)

- Formalism: **contextual multi-armed bandit**
  - **Context:** age group (from user DB or inferred from impression category when unknown).
  - **Action:** which **ad asset** to prefer.
  - **Outcome:** scalar **reward ∈ [0, 1]** built from rules + behavior proxies.

- Each **(age_group, ad_path)** keeps **Beta(α, β)** statistics → mean strength ≈ **α / (α + β)**.

---

## Slide 11 — Rewards & training protocol

**Bulk training:** manual trigger only — `POST /api/ai/train-ad-model` (reads users, impressions, zone events).

**Reward ideas encoded in training:**

- Baseline for any impression; **boost** if ad category matches **user age cohort** or **stored interests**.
- **Boost** if a **zone event** in a short window aligns with ad category (engagement proxy).
- **Dampen** base signal when cohort is known but ad targets a **different** non-generic slice.

**Online:** `POST /api/ai/feedback` with explicit **reward** updates α, β immediately.

---

## Slide 12 — Policy & exploration

- Recommendations: **Thompson sampling** over Beta posteriors → balances **exploit** (good ads) vs **explore** (uncertain arms).
- **Cold-start:** fall back to broader buckets if an age arm has no history yet.

---

## Slide 13 — API summary (AI + analytics)

| Endpoint | Role |
|----------|------|
| `POST /api/ai/train-ad-model` | Full retrain from stored history |
| `GET /api/ai/trends-by-age` | Top ads per age group |
| `GET /api/ai/recommend-ad` | Sample next ads (query: age or user id) |
| `POST /api/ai/feedback` | Live reward update |
| `GET /api/ai/model-status` | Health / counts |
| `GET /api/stats/*` | Dashboard aggregates |

**Persistence:** `data/ad_reinforcement_model.json`

---

## Slide 14 — Architecture diagram (speaker notes / optional slide)

```
Browser (face-api.js)
  → video → detect / landmarks / descriptor / age-gender
  → overlay + zone hit-test → POST zone-enter / ad-impression

Express (server.js)
  → JSON stores + optional Supabase sync
  → stats APIs + AI train / recommend / feedback
```

---

## Slide 15 — Demo checklist (2 minutes)

1. Open main page → models load from `/models`.
2. Show **bounding boxes**, **user ID**, **age bucket**, **zones**.
3. Move through zones → **zone log** updates.
4. Open **stats** → impressions / visits.
5. Trigger **`POST /api/ai/train-ad-model`** → show **`/api/ai/trends-by-age`**.
6. Call **`/api/ai/recommend-ad`** for one cohort → explain Thompson sampling.

---

## Slide 16 — Limitations & honesty

- **Age from RGB webcam** is approximate; use for **coarse routing**, not legal age verification.
- **128-D face-api** embeddings are good for demos; enterprise systems often use newer matchers + anti-spoofing.
- **RL rewards** are **proxy-based** unless wired to real KPIs (clicks, dwell, conversions).
- **Model / data licenses** must be respected if datasets or weights are restricted.

---

## Slide 17 — Conclusion

- Delivered an **end-to-end retail demo**: perception → zones → analytics → **learned ad policy**.
- **Practical ML ops:** manual train, persisted posteriors, feedback loop for iteration.
- **Clear scope:** browser vision with **face-api.js**, lightweight Node API, optional cloud DB.

---

*End of deck — copy slides as needed or merge slides 4–6 / 10–12 for a shorter talk.*
