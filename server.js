require("dotenv").config();
const express = require("express");
const bodyParser = require("body-parser");
const fs = require("fs");
const path = require("path");
const fetch = require("node-fetch");
const { createClient } = require("@supabase/supabase-js");
const { AdReinforcementModel, normalizeAgeCategory } = require("./ai/adReinforcementModel");

const app = express();
const PORT = process.env.PORT || 3002;
const IS_VERCEL = Boolean(process.env.VERCEL);
const MODELS_DIR = path.join(__dirname, "public", "models");
const SOURCE_DATA_DIR = path.join(__dirname, "data");
const DATA_DIR = IS_VERCEL ? path.join("/tmp", "shopiq-demo-data") : SOURCE_DATA_DIR;
const DATA_USERS_FILE = path.join(DATA_DIR, "users.json");
const DATA_ZONE_EVENTS_FILE = path.join(DATA_DIR, "zone_events.json");
const DATA_ZONES_FILE = path.join(DATA_DIR, "zones.json");
const DATA_AD_IMPRESSIONS_FILE = path.join(DATA_DIR, "ad_impressions.json");
const SOURCE_USERS_FILE = path.join(SOURCE_DATA_DIR, "users.json");
const SOURCE_ZONE_EVENTS_FILE = path.join(SOURCE_DATA_DIR, "zone_events.json");
const SOURCE_ZONES_FILE = path.join(SOURCE_DATA_DIR, "zones.json");
const SOURCE_AD_IMPRESSIONS_FILE = path.join(SOURCE_DATA_DIR, "ad_impressions.json");
const PUBLIC_USERS_LEGACY = path.join(__dirname, "public", "users.json");
const SYNC_INTERVAL_MS = 3 * 60 * 1000; // 3 minutes

const useSupabase =
  process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY;
const supabase = useSupabase
  ? createClient(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_SERVICE_ROLE_KEY
    )
  : null;
if (!useSupabase) {
  console.warn(
    "Supabase not configured (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY). DB sync disabled."
  );
}
if (IS_VERCEL && !useSupabase) {
  console.warn(
    "Running on Vercel without Supabase. File writes will use /tmp and are ephemeral."
  );
}

app.use(bodyParser.json({ limit: "5mb" }));
app.use(express.static(path.join(__dirname, "public")));
app.use("/asset", express.static(path.join(__dirname, "asset")));

// --- File-first store (DB-aligned JSON). All writes go here first; DB sync runs periodically. ---
// User shape for DB: { id, age_category_id, created_at, updated_at, descriptors, interests }
function normalizeUser(u) {
  return {
    id: u.id,
    age_category_id: u.age_category_id ?? null,
    created_at: u.created_at ?? null,
    updated_at: u.updated_at ?? null,
    descriptors: Array.isArray(u.descriptors) ? u.descriptors : [],
    interests: Array.isArray(u.interests) ? u.interests : [],
  };
}

let usersStore = [];
let zoneEventsBuffer = [];
let zonesStore = [];
let adImpressionsBuffer = [];
const adAiModel = new AdReinforcementModel(path.join(DATA_DIR, "ad_reinforcement_model.json"));

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

/** Copy bundled data/*.json into /tmp on cold start so demos work without prior writes. */
function bootstrapVercelData() {
  if (!IS_VERCEL) return;
  ensureDataDir();
  const seedFiles = [
    "users.json",
    "zone_events.json",
    "zones.json",
    "ad_impressions.json",
    "ad_reinforcement_model.json",
  ];
  for (const name of seedFiles) {
    const dest = path.join(DATA_DIR, name);
    const src = path.join(SOURCE_DATA_DIR, name);
    if (!fs.existsSync(dest) && fs.existsSync(src)) {
      fs.copyFileSync(src, dest);
    }
  }
}

let vercelSyncTimer = null;
let vercelSyncInFlight = false;

function scheduleSyncToSupabase() {
  if (!IS_VERCEL || !useSupabase) return;
  if (vercelSyncTimer) clearTimeout(vercelSyncTimer);
  vercelSyncTimer = setTimeout(async () => {
    if (vercelSyncInFlight) return;
    vercelSyncInFlight = true;
    try {
      await syncToSupabase();
    } finally {
      vercelSyncInFlight = false;
    }
  }, 8000);
}

function loadArrayFromFirstAvailable(paths) {
  const seen = new Set();
  for (const p of paths) {
    if (!p || seen.has(p)) continue;
    seen.add(p);
    if (!fs.existsSync(p)) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(p, "utf8"));
      return Array.isArray(raw) ? raw : [];
    } catch (e) {
      console.error("Load JSON array error for", p, e.message);
    }
  }
  return null;
}

function nextUserIdFromIds(ids) {
  const maxId = (ids || []).reduce((max, id) => {
    const match = typeof id === "string" ? id.match(/^user(\d+)$/i) : null;
    const num = match ? Number(match[1]) : 0;
    return Number.isFinite(num) && num > max ? num : max;
  }, 0);
  return `user${maxId + 1}`;
}

function loadUsersFromFile() {
  ensureDataDir();
  if (!fs.existsSync(DATA_USERS_FILE)) {
    const seeded = loadArrayFromFirstAvailable([SOURCE_USERS_FILE]);
    if (seeded) {
      usersStore = seeded.map(normalizeUser);
      return;
    }
    if (fs.existsSync(PUBLIC_USERS_LEGACY)) {
      try {
        const raw = JSON.parse(fs.readFileSync(PUBLIC_USERS_LEGACY, "utf8"));
        const arr = Array.isArray(raw) ? raw : [];
        usersStore = arr.map(normalizeUser);
        persistUsersToFile();
        console.log("Migrated", usersStore.length, "users from public/users.json to data/users.json");
      } catch (e) {
        console.error("Migration from public/users.json failed:", e.message);
        usersStore = [];
      }
    } else {
      usersStore = [];
    }
    return;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(DATA_USERS_FILE, "utf8"));
    const arr = Array.isArray(raw) ? raw : [];
    usersStore = arr.map(normalizeUser);
  } catch (e) {
    console.error("Load users.json error:", e.message);
    usersStore = [];
  }
}

function persistUsersToFile() {
  ensureDataDir();
  fs.writeFileSync(DATA_USERS_FILE, JSON.stringify(usersStore, null, 2), "utf8");
  scheduleSyncToSupabase();
}

function loadZoneEventsFromFile() {
  ensureDataDir();
  const loaded = loadArrayFromFirstAvailable([
    DATA_ZONE_EVENTS_FILE,
    SOURCE_ZONE_EVENTS_FILE,
  ]);
  if (loaded) {
    zoneEventsBuffer = loaded;
  } else {
    zoneEventsBuffer = [];
  }
}

function persistZoneEventsToFile() {
  ensureDataDir();
  fs.writeFileSync(DATA_ZONE_EVENTS_FILE, JSON.stringify(zoneEventsBuffer, null, 2), "utf8");
  scheduleSyncToSupabase();
}

function loadAdImpressionsFromFile() {
  ensureDataDir();
  const loaded = loadArrayFromFirstAvailable([
    DATA_AD_IMPRESSIONS_FILE,
    SOURCE_AD_IMPRESSIONS_FILE,
  ]);
  if (loaded) {
    adImpressionsBuffer = loaded;
  } else {
    adImpressionsBuffer = [];
  }
}

function persistAdImpressionsToFile() {
  ensureDataDir();
  fs.writeFileSync(DATA_AD_IMPRESSIONS_FILE, JSON.stringify(adImpressionsBuffer, null, 2), "utf8");
  scheduleSyncToSupabase();
}

const DEFAULT_ZONES = [
  {
    id: "zone_top_left",
    slug: "zone_top_left",
    name: "Top Left Zone",
    store_name: "Tech Corner",
    zone_category: "Electronics",
    color: "rgba(74, 222, 128, 0.25)",
    stroke: "#4ade80",
    points: [[0, 0], [0.245, 0], [0.245, 0.245], [0, 0.245]],
  },
  {
    id: "zone_top_right",
    slug: "zone_top_right",
    name: "Top Right Zone",
    store_name: "Style Hub",
    zone_category: "Fashion",
    color: "rgba(59, 130, 246, 0.25)",
    stroke: "#3b82f6",
    points: [[0.755, 0], [1, 0], [1, 0.245], [0.755, 0.245]],
  },
  {
    id: "zone_bottom_left",
    slug: "zone_bottom_left",
    name: "Bottom Left Zone",
    store_name: "Fresh Mart",
    zone_category: "Grocery",
    color: "rgba(245, 158, 11, 0.25)",
    stroke: "#f59e0b",
    points: [[0, 0.755], [0.245, 0.755], [0.245, 1], [0, 1]],
  },
  {
    id: "zone_bottom_right",
    slug: "zone_bottom_right",
    name: "Bottom Right Zone",
    store_name: "Fit Arena",
    zone_category: "Sports",
    color: "rgba(168, 85, 247, 0.25)",
    stroke: "#a855f7",
    points: [[0.755, 0.755], [1, 0.755], [1, 1], [0.755, 1]],
  },
];

function loadZonesFromFile() {
  ensureDataDir();
  const loaded = loadArrayFromFirstAvailable([DATA_ZONES_FILE, SOURCE_ZONES_FILE]);
  if (loaded) {
    zonesStore = loaded;
    if (!fs.existsSync(DATA_ZONES_FILE) && !IS_VERCEL) {
      persistZonesToFile();
    }
    return;
  }
  zonesStore = DEFAULT_ZONES.slice();
  persistZonesToFile();
}

function persistZonesToFile() {
  ensureDataDir();
  fs.writeFileSync(DATA_ZONES_FILE, JSON.stringify(zonesStore, null, 2), "utf8");
  scheduleSyncToSupabase();
}

bootstrapVercelData();
loadUsersFromFile();
loadZoneEventsFromFile();
loadZonesFromFile();
loadAdImpressionsFromFile();
adAiModel.loadFromDisk();

// Helper to download models if missing
const MODEL_BASE =
  "https://raw.githubusercontent.com/justadudewhohacks/face-api.js/master/weights";

async function downloadIfMissing() {
  if (!fs.existsSync(MODELS_DIR)) fs.mkdirSync(MODELS_DIR);

  // Download the manifest and shards by fetching manifest JSON and then corresponding .bin shards automatically.
  const manifests = [
    "ssd_mobilenetv1_model-weights_manifest.json",
    "face_landmark_68_model-weights_manifest.json",
    "face_recognition_model-weights_manifest.json",
    "age_gender_model-weights_manifest.json",
  ];

  // First, check what files we have and what we need
  const existingFiles = new Set(fs.readdirSync(MODELS_DIR));
  let needDownload = false;
  const requiredShards = new Set();

  // Read manifests to determine required shard files
  for (const m of manifests) {
    const manifestPath = path.join(MODELS_DIR, m);
    if (!fs.existsSync(manifestPath)) {
      needDownload = true;
      continue;
    }
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      for (const entry of manifest) {
        if (entry.paths && Array.isArray(entry.paths)) {
          for (const shardPath of entry.paths) {
            requiredShards.add(shardPath);
            if (!existingFiles.has(shardPath)) {
              needDownload = true;
            }
          }
        }
      }
    } catch (e) {
      console.error("Error reading manifest", m, e);
      needDownload = true;
    }
  }

  // If all files exist, skip download
  if (!needDownload) {
    console.log("All model files present; skipping download.");
    return;
  }

  console.log(
    "Downloading face-api.js models to public/models (this may take a while)..."
  );

  // Download manifests and shards
  for (const m of manifests) {
    const url = `${MODEL_BASE}/${m}`;
    const res = await fetch(url);
    if (!res.ok) {
      console.error("Failed to fetch", url, res.status);
      continue;
    }
    const text = await res.text();
    fs.writeFileSync(path.join(MODELS_DIR, m), text);
    console.log("Downloaded manifest:", m);

    // parse manifest to download shard files
    try {
      const manifest = JSON.parse(text);
      for (const entry of manifest) {
        if (entry.paths && Array.isArray(entry.paths)) {
          for (const shardPath of entry.paths) {
            const shardUrl = `${MODEL_BASE}/${shardPath}`;
            const shardRes = await fetch(shardUrl);
            if (!shardRes.ok) {
              console.error("Failed to fetch", shardUrl, shardRes.status);
              continue;
            }
            const arrayBuffer = await shardRes.arrayBuffer();
            fs.writeFileSync(
              path.join(MODELS_DIR, shardPath),
              Buffer.from(arrayBuffer)
            );
            console.log("Downloaded shard:", shardPath);
          }
        }
      }
    } catch (e) {
      console.error("Manifest parse error for", m, e);
    }
  }
  console.log("Model download finished.");
}

app.get("/api/zones", (req, res) => {
  res.json(zonesStore);
});

// Always serve from file-first store (seamless; DB sync runs in background)
async function getRecognitionUsers() {
  if (!useSupabase) {
    return usersStore.map((u) => ({
      id: u.id,
      descriptors: u.descriptors || [],
    }));
  }
  const { data: users, error: usersError } = await supabase.from("users").select("id");
  if (usersError) throw usersError;
  const { data: descriptors, error: descriptorsError } = await supabase
    .from("user_descriptors")
    .select("user_id,descriptor")
    .order("created_at", { ascending: true });
  if (descriptorsError) throw descriptorsError;
  const grouped = new Map();
  for (const user of users || []) {
    grouped.set(user.id, []);
  }
  for (const row of descriptors || []) {
    const list = grouped.get(row.user_id) || [];
    list.push(row.descriptor);
    grouped.set(row.user_id, list);
  }
  return Array.from(grouped.entries()).map(([id, descriptorsList]) => ({
    id,
    descriptors: descriptorsList,
  }));
}

app.get("/users.json", async (req, res) => {
  try {
    const result = await getRecognitionUsers();
    res.json(result);
  } catch (e) {
    console.error("users.json error", e);
    return res.status(500).json({ error: "users fetch failed" });
  }
});

app.post("/save", async (req, res) => {
  try {
    const payload = req.body;
    if (!payload || !payload.id || !payload.descriptor) {
      return res.status(400).json({ error: "Invalid payload" });
    }
    if (IS_VERCEL && useSupabase) {
      const now = new Date().toISOString();
      const { error: userError } = await supabase.from("users").upsert(
        {
          id: payload.id,
          created_at: now,
          updated_at: now,
        },
        { onConflict: "id" }
      );
      if (userError) throw userError;
      const { error: descriptorError } = await supabase.from("user_descriptors").insert({
        user_id: payload.id,
        descriptor: payload.descriptor,
      });
      if (descriptorError) throw descriptorError;
      return res.json({ ok: true });
    }
    let existing = usersStore.find((u) => u.id === payload.id);
    const now = new Date().toISOString();
    if (!existing) {
      usersStore.push({
        id: payload.id,
        age_category_id: null,
        created_at: now,
        updated_at: now,
        descriptors: [payload.descriptor],
        interests: [],
      });
    } else {
      if (!existing.descriptors) existing.descriptors = [];
      existing.descriptors.push(payload.descriptor);
      existing.updated_at = now;
    }
    persistUsersToFile();
    return res.json({ ok: true, usersCount: usersStore.length });
  } catch (e) {
    console.error("Save error", e);
    return res.status(500).json({ error: "save failed" });
  }
});

app.post("/api/zone-enter", async (req, res) => {
  try {
    const { userId, zoneId, zoneName, timestamp, event, recognitionState } = req.body || {};
    const name = zoneName || zoneId || "zone";
    const ts = timestamp || new Date().toISOString();
    const eventType =
      typeof event === "string" && event.trim()
        ? event.trim()
        : `enter_${recognitionState || "unknown"}`;
    console.log(`${userId || "user"} entered ${name} [${eventType}] at ${ts}`);

    const zone = zonesStore.find((z) => z.id === zoneId || z.slug === zoneId);
    const zone_category = zone ? zone.zone_category : null;
    if (IS_VERCEL && useSupabase) {
      const isUuid =
        zoneId &&
        typeof zoneId === "string" &&
        /^[0-9a-f-]{36}$/i.test(zoneId);
      const { error: zoneError } = await supabase.from("zone_events").insert({
        user_id: userId || "guest",
        zone_id: isUuid ? zoneId : null,
        zone_name: name,
        event: eventType,
        created_at: ts,
      });
      if (zoneError) throw zoneError;
      if (userId && userId !== "guest" && zone_category) {
        const { error: interestError } = await supabase.from("user_interests").upsert(
          {
            user_id: userId,
            category: zone_category,
            zone_id: isUuid ? zoneId : null,
            first_entered_at: ts,
            created_at: ts,
          },
          { onConflict: "user_id,category", ignoreDuplicates: true }
        );
        if (interestError) throw interestError;
      }
      return res.json({ ok: true });
    }
    if (userId && userId !== "guest" && zone_category) {
      const user = usersStore.find((u) => u.id === userId);
      if (user) {
        if (!user.interests) user.interests = [];
        if (!user.interests.includes(zone_category)) {
          user.interests.push(zone_category);
          persistUsersToFile();
        }
      }
    }

    const isUuid =
      zoneId &&
      typeof zoneId === "string" &&
      /^[0-9a-f-]{36}$/i.test(zoneId);
    zoneEventsBuffer.push({
      user_id: userId || "guest",
      zone_id: isUuid ? zoneId : null,
      zone_name: name,
      event: eventType,
      created_at: ts,
      zone_category: zone_category || null,
      recognition_state: recognitionState || null,
    });
    persistZoneEventsToFile();
    return res.json({ ok: true });
  } catch (e) {
    console.error("Zone enter log error", e);
    return res.status(500).json({ error: "log failed" });
  }
});

app.post("/register_new", async (req, res) => {
  try {
    if (IS_VERCEL && useSupabase) {
      const { data: users, error } = await supabase.from("users").select("id");
      if (error) throw error;
      const newId = nextUserIdFromIds((users || []).map((u) => u.id));
      const now = new Date().toISOString();
      const { error: insertError } = await supabase.from("users").insert({
        id: newId,
        age_category_id: null,
        created_at: now,
        updated_at: now,
      });
      if (insertError) throw insertError;
      return res.json({ id: newId });
    }
    const newId = nextUserIdFromIds(usersStore.map((u) => u.id));
    const now = new Date().toISOString();
    usersStore.push({
      id: newId,
      age_category_id: null,
      created_at: now,
      updated_at: now,
      descriptors: [],
      interests: [],
    });
    persistUsersToFile();
    return res.json({ id: newId });
  } catch (e) {
    console.error("register error", e);
    return res.status(500).json({ error: "register failed" });
  }
});

app.get("/api/ads/:category", (req, res) => {
  // Return list of image files for a category
  try {
    const category = req.params.category;
    const categoryFolderMap = {
      kids: "kids",
      teen: "teen",
      "young-adults": "young adults",
      adults: "adults",
      "senior-adults": "senior adults",
      common: "common",
    };

    const folderName = categoryFolderMap[category];
    if (!folderName) {
      return res.json({ images: [] });
    }

    let folderPath;
    if (req.query.gender && folderName === "adults") {
      folderPath = path.join(
        __dirname,
        "asset",
        "ads",
        folderName,
        req.query.gender.toLowerCase()
      );
    } else {
      folderPath = path.join(__dirname, "asset", "ads", folderName);
    }

    if (!fs.existsSync(folderPath)) {
      return res.json({ images: [] });
    }

    const files = fs.readdirSync(folderPath);
    const imageExtensions = [".jpg", ".jpeg", ".png", ".webp", ".gif"];
    const imageFiles = files
      .filter((file) =>
        imageExtensions.some((ext) => file.toLowerCase().endsWith(ext))
      )
      .map((file) => {
        if (req.query.gender && folderName === "adults") {
          return `/asset/ads/${folderName}/${req.query.gender.toLowerCase()}/${file}`;
        }
        return `/asset/ads/${folderName}/${file}`;
      });

    return res.json({ images: imageFiles });
  } catch (e) {
    console.error("Error listing ads:", e);
    return res.status(500).json({ error: "Failed to list ads" });
  }
});

function parseTimeRange(req) {
  const now = new Date();
  const preset = req.query.preset || "day";
  const fromQuery = req.query.from;
  const toQuery = req.query.to;
  const date = req.query.date; // yyyy-mm-dd

  let from;
  let to;
  if (fromQuery && toQuery) {
    from = new Date(fromQuery);
    to = new Date(toQuery);
  } else if (date) {
    from = new Date(`${date}T00:00:00.000Z`);
    to = new Date(`${date}T23:59:59.999Z`);
  } else if (preset === "week") {
    from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    to = now;
  } else if (preset === "month") {
    from = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    to = now;
  } else {
    from = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    to = now;
  }
  return { from, to, preset };
}

function bucketForTimestamp(ts, preset) {
  const d = new Date(ts);
  if (preset === "month") {
    return d.toISOString().slice(0, 10); // daily buckets
  }
  if (preset === "week") {
    return d.toISOString().slice(0, 10); // daily buckets
  }
  return d.toISOString().slice(0, 13) + ":00"; // hourly buckets
}

function fillAdTrendBuckets(from, to, preset, byBucket) {
  const trend = [];
  const end = new Date(to);
  if (preset === "month" || preset === "week") {
    const cursor = new Date(from);
    cursor.setUTCHours(0, 0, 0, 0);
    const endDay = new Date(end);
    endDay.setUTCHours(0, 0, 0, 0);
    while (cursor <= endDay) {
      const bucket = cursor.toISOString().slice(0, 10);
      trend.push({ bucket, impressions: byBucket[bucket] || 0 });
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return trend;
  }
  const cursor = new Date(from);
  cursor.setUTCMinutes(0, 0, 0);
  const endHour = new Date(end);
  endHour.setUTCMinutes(0, 0, 0);
  while (cursor <= endHour) {
    const bucket = cursor.toISOString().slice(0, 13) + ":00";
    trend.push({ bucket, impressions: byBucket[bucket] || 0 });
    cursor.setUTCHours(cursor.getUTCHours() + 1);
  }
  return trend;
}

function fillUserTrendBuckets(from, to, preset, byBucket) {
  const trend = [];
  const end = new Date(to);
  if (preset === "month" || preset === "week") {
    const cursor = new Date(from);
    cursor.setUTCHours(0, 0, 0, 0);
    const endDay = new Date(end);
    endDay.setUTCHours(0, 0, 0, 0);
    while (cursor <= endDay) {
      const bucket = cursor.toISOString().slice(0, 10);
      const entry = byBucket[bucket];
      trend.push({
        bucket,
        visits: entry?.visits || 0,
        activeUsers: entry?.uniqueUsers ? entry.uniqueUsers.size : 0,
      });
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return trend;
  }
  const cursor = new Date(from);
  cursor.setUTCMinutes(0, 0, 0);
  const endHour = new Date(end);
  endHour.setUTCMinutes(0, 0, 0);
  while (cursor <= endHour) {
    const bucket = cursor.toISOString().slice(0, 13) + ":00";
    const entry = byBucket[bucket];
    trend.push({
      bucket,
      visits: entry?.visits || 0,
      activeUsers: entry?.uniqueUsers ? entry.uniqueUsers.size : 0,
    });
    cursor.setUTCHours(cursor.getUTCHours() + 1);
  }
  return trend;
}

function withinRange(isoTs, from, to) {
  const t = new Date(isoTs).getTime();
  return !Number.isNaN(t) && t >= from.getTime() && t <= to.getTime();
}

async function getZoneEventsInRange(from, to) {
  if (!useSupabase) {
    return zoneEventsBuffer.filter((e) => withinRange(e.created_at, from, to));
  }
  const { data, error } = await supabase
    .from("zone_events")
    .select("user_id,zone_name,event,created_at,zone_id")
    .gte("created_at", from.toISOString())
    .lte("created_at", to.toISOString())
    .order("created_at", { ascending: true });
  if (error) throw error;
  const buffered = zoneEventsBuffer.filter((e) => withinRange(e.created_at, from, to));
  return [...(data || []), ...buffered];
}

async function getAdImpressionsInRange(from, to) {
  if (!useSupabase) {
    return adImpressionsBuffer.filter((e) => withinRange(e.created_at, from, to));
  }
  const { data, error } = await supabase
    .from("ad_impressions")
    .select("ad_path,category,gender,user_id,screen,created_at")
    .gte("created_at", from.toISOString())
    .lte("created_at", to.toISOString())
    .order("created_at", { ascending: true });
  if (error) throw error;
  const buffered = adImpressionsBuffer.filter((e) => withinRange(e.created_at, from, to));
  return [...(data || []), ...buffered];
}

async function getUsersSnapshot() {
  if (!useSupabase) {
    return usersStore;
  }
  const { data: users, error: usersError } = await supabase
    .from("users")
    .select("id,age_category_id,created_at,updated_at");
  if (usersError) throw usersError;

  const { data: interests, error: interestsError } = await supabase
    .from("user_interests")
    .select("user_id,category");
  if (interestsError) throw interestsError;

  const interestMap = new Map();
  for (const row of interests || []) {
    const list = interestMap.get(row.user_id) || [];
    list.push(row.category);
    interestMap.set(row.user_id, list);
  }

  return (users || []).map((u) => ({
    ...u,
    descriptors: [],
    interests: interestMap.get(u.id) || [],
  }));
}

async function getAllZoneEvents() {
  if (!useSupabase) return zoneEventsBuffer;
  const { data, error } = await supabase
    .from("zone_events")
    .select("user_id,zone_name,event,created_at,zone_id")
    .order("created_at", { ascending: true });
  if (error) throw error;
  return [...(data || []), ...zoneEventsBuffer];
}

async function getAllAdImpressions() {
  if (!useSupabase) return adImpressionsBuffer;
  const { data, error } = await supabase
    .from("ad_impressions")
    .select("ad_path,category,gender,user_id,screen,created_at")
    .order("created_at", { ascending: true });
  if (error) throw error;
  return [...(data || []), ...adImpressionsBuffer];
}

app.post("/api/ad-impression", async (req, res) => {
  try {
    const {
      adPath,
      category = null,
      gender = null,
      userId = "guest",
      screen = "ad-runner",
      timestamp,
    } = req.body || {};
    if (!adPath) {
      return res.status(400).json({ error: "adPath is required" });
    }
    if (IS_VERCEL && useSupabase) {
      const { error } = await supabase.from("ad_impressions").insert({
        ad_path: adPath,
        category,
        gender,
        user_id: userId,
        screen,
        created_at: timestamp || new Date().toISOString(),
      });
      if (error) throw error;
      return res.json({ ok: true });
    }
    const record = {
      ad_path: adPath,
      category,
      gender,
      user_id: userId,
      screen,
      created_at: timestamp || new Date().toISOString(),
    };
    adImpressionsBuffer.push(record);
    persistAdImpressionsToFile();
    return res.json({ ok: true });
  } catch (e) {
    console.error("Ad impression log error", e);
    return res.status(500).json({ error: "log failed" });
  }
});

app.get("/api/stats/user-activity", async (req, res) => {
  try {
    const { from, to, preset } = parseTimeRange(req);
    const events = await getZoneEventsInRange(from, to);
    const uniqueUsers = new Set(events.map((e) => e.user_id).filter((u) => u && u !== "guest"));
    const byCategory = {};
    const byBucket = {};
    for (const ev of events) {
      const category = ev.zone_category || ev.zone_name || "Uncategorized";
      byCategory[category] = (byCategory[category] || 0) + 1;
      const bucket = bucketForTimestamp(ev.created_at, preset);
      if (!byBucket[bucket]) byBucket[bucket] = { visits: 0, uniqueUsers: new Set() };
      byBucket[bucket].visits += 1;
      if (ev.user_id && ev.user_id !== "guest") byBucket[bucket].uniqueUsers.add(ev.user_id);
    }
    const trend = fillUserTrendBuckets(from, to, preset, byBucket);

    return res.json({
      from: from.toISOString(),
      to: to.toISOString(),
      preset,
      totals: {
        totalVisits: events.length,
        totalActiveUsers: uniqueUsers.size,
      },
      categoryVisits: byCategory,
      eventTypeVisits: events.reduce((acc, ev) => {
        const key = ev.event || "enter_unknown";
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, {}),
      trend,
    });
  } catch (e) {
    console.error("User activity stats error", e);
    return res.status(500).json({ error: "stats failed" });
  }
});

app.get("/api/stats/ad-wise", async (req, res) => {
  try {
    const { from, to, preset } = parseTimeRange(req);
    const impressions = await getAdImpressionsInRange(from, to);
    const byAdPath = {};
    const byCategory = {};
    const byBucket = {};
    for (const im of impressions) {
      byAdPath[im.ad_path] = (byAdPath[im.ad_path] || 0) + 1;
      const category = im.category || "common";
      byCategory[category] = (byCategory[category] || 0) + 1;
      const bucket = bucketForTimestamp(im.created_at, preset);
      byBucket[bucket] = (byBucket[bucket] || 0) + 1;
    }
    const topAds = Object.entries(byAdPath)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([adPath, count]) => ({ adPath, impressions: count }));
    const trend = fillAdTrendBuckets(from, to, preset, byBucket);

    return res.json({
      from: from.toISOString(),
      to: to.toISOString(),
      preset,
      totals: {
        totalImpressions: impressions.length,
        uniqueAds: Object.keys(byAdPath).length,
      },
      byCategory,
      topAds,
      trend,
    });
  } catch (e) {
    console.error("Ad-wise stats error", e);
    return res.status(500).json({ error: "stats failed" });
  }
});

app.get("/api/stats/overview", (req, res) => {
  try {
    const { from, to } = parseTimeRange(req);
    Promise.all([getZoneEventsInRange(from, to), getAdImpressionsInRange(from, to)])
      .then(([visits, impressions]) => {
        const activeUsers = new Set(
          visits
            .map((e) => e.user_id)
            .filter((id) => id && id !== "guest")
        ).size;
        return res.json({
          from: from.toISOString(),
          to: to.toISOString(),
          totals: {
            activeUsers,
            zoneVisits: visits.length,
            adImpressions: impressions.length,
          },
        });
      })
      .catch((err) => {
        console.error("Overview stats error", err);
        return res.status(500).json({ error: "stats failed" });
      });
  } catch (e) {
    console.error("Overview stats error", e);
    return res.status(500).json({ error: "stats failed" });
  }
});

app.post("/api/ai/train-ad-model", async (req, res) => {
  try {
    const users = await getUsersSnapshot();
    const impressions = await getAllAdImpressions();
    const zoneEvents = await getAllZoneEvents();
    const training = adAiModel.train({ users, impressions, zoneEvents });
    return res.json({
      ok: true,
      message: "Ad reinforcement model trained successfully",
      training,
    });
  } catch (e) {
    console.error("AI model training error", e);
    return res.status(500).json({ error: "training failed" });
  }
});

app.get("/api/ai/trends-by-age", (req, res) => {
  try {
    const topK = Number(req.query.topK || 5);
    return res.json({
      ok: true,
      ...adAiModel.trendsByAge({ topK: Number.isFinite(topK) ? topK : 5 }),
    });
  } catch (e) {
    console.error("AI trends error", e);
    return res.status(500).json({ error: "trends failed" });
  }
});

app.get("/api/ai/recommend-ad", async (req, res) => {
  try {
    const userId = req.query.userId;
    const ageCategoryIdFromQuery = req.query.ageCategoryId || req.query.ageGroup;
    let resolvedAgeCategory = ageCategoryIdFromQuery || "unknown";

    if ((!ageCategoryIdFromQuery || ageCategoryIdFromQuery === "unknown") && userId) {
      const users = await getUsersSnapshot();
      const user = users.find((u) => u.id === userId);
      if (user?.age_category_id) resolvedAgeCategory = user.age_category_id;
    }

    const topK = Number(req.query.topK || 5);
    const recommendation = adAiModel.recommend({
      ageCategoryId: normalizeAgeCategory(resolvedAgeCategory),
      topK: Number.isFinite(topK) ? topK : 5,
    });
    return res.json({ ok: true, ...recommendation });
  } catch (e) {
    console.error("AI recommend error", e);
    return res.status(500).json({ error: "recommendation failed" });
  }
});

app.post("/api/ai/feedback", (req, res) => {
  try {
    const { userId, ageCategoryId, adPath, reward, category } = req.body || {};
    if (!adPath || reward === undefined || reward === null) {
      return res.status(400).json({ error: "adPath and reward are required" });
    }
    const result = adAiModel.updateWithFeedback({
      ageCategoryId: ageCategoryId || "unknown",
      adPath,
      reward,
      category,
    });
    return res.json({
      ok: true,
      userId: userId || null,
      update: result,
    });
  } catch (e) {
    console.error("AI feedback error", e);
    return res.status(500).json({ error: "feedback update failed" });
  }
});

app.get("/api/ai/model-status", (req, res) => {
  try {
    return res.json({ ok: true, ...adAiModel.getStatus() });
  } catch (e) {
    console.error("AI status error", e);
    return res.status(500).json({ error: "status failed" });
  }
});

async function syncToSupabase() {
  if (!useSupabase) return;
  try {
    for (const z of zonesStore) {
      await supabase.from("zones").upsert(
        {
          slug: z.slug || z.id,
          name: z.name,
          zone_category: z.zone_category,
          store_name: z.store_name,
          color: z.color,
          stroke: z.stroke,
          points: z.points,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "slug" }
      );
    }
    for (const u of usersStore) {
      await supabase.from("users").upsert(
        {
          id: u.id,
          age_category_id: u.age_category_id,
          created_at: u.created_at || new Date().toISOString(),
          updated_at: u.updated_at || new Date().toISOString(),
        },
        { onConflict: "id" }
      );
      await supabase.from("user_descriptors").delete().eq("user_id", u.id);
      for (const descriptor of u.descriptors || []) {
        await supabase.from("user_descriptors").insert({
          user_id: u.id,
          descriptor,
        });
      }
      for (const category of u.interests || []) {
        await supabase.from("user_interests").upsert(
          {
            user_id: u.id,
            category,
            first_entered_at: u.updated_at || new Date().toISOString(),
            created_at: u.updated_at || new Date().toISOString(),
          },
          { onConflict: "user_id,category", ignoreDuplicates: true }
        );
      }
    }
    const zoneToSync = zoneEventsBuffer.slice();
    zoneEventsBuffer = [];
    persistZoneEventsToFile();
    for (const ev of zoneToSync) {
      await supabase.from("zone_events").insert({
        user_id: ev.user_id,
        zone_id: ev.zone_id,
        zone_name: ev.zone_name,
        event: ev.event,
        created_at: ev.created_at,
      });
      const category = ev.zone_category || (ev.zone_id && (await supabase.from("zones").select("zone_category").eq("id", ev.zone_id).single()).data?.zone_category);
      if (category && ev.user_id && ev.user_id !== "guest") {
        await supabase.from("user_interests").upsert(
          {
            user_id: ev.user_id,
            category,
            zone_id: ev.zone_id,
            first_entered_at: ev.created_at,
            created_at: ev.created_at,
          },
          { onConflict: "user_id,category", ignoreDuplicates: true }
        );
      }
    }
    const adsToSync = adImpressionsBuffer.slice();
    adImpressionsBuffer = [];
    persistAdImpressionsToFile();
    for (const im of adsToSync) {
      await supabase.from("ad_impressions").insert({
        ad_path: im.ad_path,
        category: im.category,
        gender: im.gender,
        user_id: im.user_id,
        screen: im.screen,
        created_at: im.created_at,
      });
    }
    if (
      usersStore.length > 0 ||
      zoneToSync.length > 0 ||
      adsToSync.length > 0 ||
      zonesStore.length > 0
    ) {
      console.log(
        "[Sync] DB updated: users=" +
          usersStore.length +
          ", zones=" +
          zonesStore.length +
          ", zone_events=" +
          zoneToSync.length +
          ", ad_impressions=" +
          adsToSync.length
      );
    }
  } catch (e) {
    console.error("[Sync] Error:", e.message);
  }
}

if (require.main === module) {
  // start server and download models if needed
  downloadIfMissing()
    .catch((e) => console.error("Model download failed:", e))
    .finally(() => {
      app.listen(PORT, () => {
        console.log(`Server running on http://localhost:${PORT}`);
        if (useSupabase) {
          setInterval(syncToSupabase, SYNC_INTERVAL_MS);
          console.log("DB sync every", SYNC_INTERVAL_MS / 60000, "minutes");
        }
      });
    });
} else {
  module.exports = app;
}
