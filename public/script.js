// Client-side script: loads face-api models from /models, opens webcam, detects faces and descriptors,
// matches to stored users, and calls server to register new users and save descriptors.

const video = document.getElementById("inputVideo");
const canvas = document.getElementById("overlay");
const log = document.getElementById("log");
const zoneLogsEl = document.getElementById("zone-logs");
const ZONE_LOGS_MAX = 20;

function appendZoneLog(text) {
  if (!zoneLogsEl) return;
  const line = document.createElement("div");
  line.className = "zone-log-line";
  line.textContent = text;
  zoneLogsEl.appendChild(line);
  while (zoneLogsEl.children.length > ZONE_LOGS_MAX) {
    zoneLogsEl.removeChild(zoneLogsEl.firstChild);
  }
  zoneLogsEl.scrollTop = zoneLogsEl.scrollHeight;
}
let users = []; // loaded from server: [{id, descriptors: [[...], ...]}, ...]
const MATCH_KNOWN_THRESHOLD = 0.5;
const MATCH_UNKNOWN_THRESHOLD = 0.62;
const MATCH_MARGIN = 0.05;
const MIN_FACE_SCORE = 0.5;
const MIN_FACE_AREA_FLOOR = 40 * 40;
const MIN_FACE_AREA_RATIO = 0.0015;
const TRACK_TTL_MS = 5000;
const UNKNOWN_STABLE_FRAMES = 5;
const TRACK_IOU_THRESHOLD = 0.12;
const TRACK_DESCRIPTOR_THRESHOLD = 0.78;
const TRACK_IOU_ONLY_MIN = 0.35;
const AGE_WINDOW_SIZE = 10;
const CATEGORY_STABLE_FRAMES = 4;
const DESCRIPTOR_LEARN_COOLDOWN_MS = 15000;
const DESCRIPTOR_DEDUPE_DISTANCE = 0.18;
const MAX_DESCRIPTORS_PER_USER = 50;
const DETECTION_INTERVAL = 80;
const MAX_FACES_PER_FRAME = 30;
const ZONE_ENTER_CONFIRM_FRAMES = 2;
const ZONE_EXIT_CONFIRM_FRAMES = 2;
const FACE_DETECTOR_MIN_CONFIDENCE = 0.32;

let faceDetectorOptions = null;
let trackIdCounter = 1;
const tracks = new Map();

// --- Zone (point-in-polygon) ---
// Ray-casting: point (px, py) inside polygon (array of [x,y] in display space)?
function pointInPolygon(px, py, polygon) {
  const n = polygon.length;
  if (n < 3) return false;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = polygon[i][0], yi = polygon[i][1];
    const xj = polygon[j][0], yj = polygon[j][1];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

// Zones from API use normalized coordinates (0–1). Convert to display space.
function zonesToDisplaySpace(apiZones, canvasWidth, canvasHeight) {
  const w = canvasWidth;
  const h = canvasHeight;
  if (!Array.isArray(apiZones) || apiZones.length === 0) return [];
  return apiZones.map((z) => ({
    id: z.id,
    slug: z.slug,
    name: z.name,
    zone_category: z.zone_category,
    store_name: z.store_name,
    color: z.color || "rgba(74, 222, 128, 0.25)",
    stroke: z.stroke || "#4ade80",
    points: (z.points || []).map(([x, y]) => [x * w, y * h]),
  }));
}

let zones = [];

function minFaceAreaPixels() {
  if (!canvas.width || !canvas.height) return MIN_FACE_AREA_FLOOR;
  return Math.max(
    MIN_FACE_AREA_FLOOR,
    canvas.width * canvas.height * MIN_FACE_AREA_RATIO
  );
}

function isQualityFace(detectionBox, faceScore) {
  const faceArea = detectionBox.width * detectionBox.height;
  return faceScore >= MIN_FACE_SCORE && faceArea >= minFaceAreaPixels();
}

// Age category definitions
function getAgeCategory(age) {
  if (age >= 5 && age <= 10) return { category: "Kids", ageGroup: "5-10" };
  if (age >= 11 && age <= 15) return { category: "Teen", ageGroup: "11-15" };
  if (age >= 16 && age <= 22)
    return { category: "Young Adults", ageGroup: "16-22" };
  if (age >= 23 && age <= 35) return { category: "Adults", ageGroup: "23-35" };
  if (age >= 36 && age <= 50)
    return { category: "Senior Adults", ageGroup: "36-50" };
  return null; // Outside defined ranges
}

// Track current detected users and their categories
let currentDetections = []; // {age, category, timestamp}

// Calculate dominant category (80%+ threshold)
function calculateDominantCategory(detections) {
  if (!detections || detections.length === 0) return null;

  // Remove old detections (older than 2 seconds)
  const now = Date.now();
  const recentDetections = detections.filter((d) => now - d.timestamp < 2000);

  if (recentDetections.length === 0) return null;

  // Count by category
  const categoryCounts = {};
  recentDetections.forEach((d) => {
    if (d.category) {
      if (!categoryCounts[d.category]) {
        categoryCounts[d.category] = {
          count: 0,
          genders: { male: 0, female: 0 },
        };
      }
      categoryCounts[d.category].count++;
      if (
        d.gender &&
        (d.gender.toLowerCase() === "male" ||
          d.gender.toLowerCase() === "female")
      ) {
        categoryCounts[d.category].genders[d.gender.toLowerCase()]++;
      }
    }
  });

  // Find category with majority (50%+) representation
  const total = recentDetections.length;
  for (const [category, data] of Object.entries(categoryCounts)) {
    const percentage = (data.count / total) * 100;
    if (percentage >= 50) {
      // Calculate dominant gender for this category
      const genderCount = data.genders.male + data.genders.female;
      let dominantGender = null;
      if (genderCount > 0) {
        dominantGender =
          data.genders.male > data.genders.female
            ? "male"
            : data.genders.female > data.genders.male
            ? "female"
            : null;
      }
      return { category, gender: dominantGender };
    }
  }

  return null; // No category reaches 50% threshold
}

// Broadcast category to parallel page via localStorage
function broadcastCategory(result) {
  const data = {
    category: result ? result.category : null,
    gender: result ? result.gender : null,
    timestamp: Date.now(),
  };
  localStorage.setItem("dominantAgeCategory", JSON.stringify(data));
  // Also dispatch custom event for same-tab listeners
  window.dispatchEvent(new CustomEvent("categoryUpdate", { detail: data }));
}

async function init() {
  try {
    log.innerText = "Loading face recognition models...";
    await faceapi.nets.ssdMobilenetv1.loadFromUri("/models");
    await faceapi.nets.faceLandmark68Net.loadFromUri("/models");
    await faceapi.nets.faceRecognitionNet.loadFromUri("/models");
    await faceapi.nets.ageGenderNet.loadFromUri("/models");
    faceDetectorOptions = new faceapi.SsdMobilenetv1Options({
      minConfidence: FACE_DETECTOR_MIN_CONFIDENCE,
      maxResults: MAX_FACES_PER_FRAME,
    });
    log.innerText = "Models loaded successfully!";
    await loadUsers();
    await startVideo();
  } catch (e) {
    log.innerText = "Error loading models: " + e.message;
    console.error("Init error", e);
  }
}

async function loadZones() {
  try {
    const res = await fetch("/api/zones");
    const list = await res.json();
    return Array.isArray(list) ? list : [];
  } catch (e) {
    console.error("Failed loading zones", e);
    return [];
  }
}

async function loadUsers() {
  try {
    const res = await fetch("/users.json");
    users = await res.json();
    if (users && users.length > 0) {
      log.innerText = "System ready. Face the camera to begin detection.";
    } else {
      log.innerText = "Ready. Face the camera to register.";
    }
  } catch (e) {
    console.error("Failed loading users", e);
    users = [];
    log.innerText = "Ready. Face the camera to register.";
  }
}

async function startVideo() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 1280, min: 640 },
        height: { ideal: 720, min: 480 },
        facingMode: "user",
      },
      audio: false,
    });
    video.srcObject = stream;
    video.onloadedmetadata = async () => {
      video.play();
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.style.width = video.offsetWidth + "px";
      canvas.style.height = video.offsetHeight + "px";
      const apiZones = await loadZones();
      zones = zonesToDisplaySpace(apiZones, canvas.width, canvas.height);
      log.innerText = "Camera active. Detecting faces...";
      requestAnimationFrame(() => detectLoop());
    };
    video.onerror = (e) => {
      log.innerText = "Video error: " + e;
      console.error("Video error", e);
    };
  } catch (e) {
    log.innerText =
      "Cannot access camera: " + e.message + ". Please allow camera access.";
    console.error("Camera access error", e);
  }
}

function drawBox(box) {
  const ctx = canvas.getContext("2d");

  // Calculate flipped x coordinate to match the flipped video
  // Video is flipped with CSS scaleX(-1), so we need to mirror x coordinates
  const flippedX = canvas.width - box.x - box.width;

  ctx.lineWidth = 3;
  ctx.strokeStyle = "#4ade80";
  ctx.shadowColor = "rgba(74, 222, 128, 0.5)";
  ctx.shadowBlur = 10;
  ctx.strokeRect(flippedX, box.y, box.width, box.height);
  ctx.shadowBlur = 0;
}

function clearCanvas() {
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = "16px Arial";
  ctx.fillStyle = "#fff";
  ctx.strokeStyle = "#00FF00";
}

function drawZones() {
  if (!zones.length) return;
  const ctx = canvas.getContext("2d");
  for (const zone of zones) {
    const pts = zone.points;
    if (!pts || pts.length < 2) continue;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.fillStyle = zone.color || "rgba(74, 222, 128, 0.2)";
    ctx.fill();
    ctx.strokeStyle = zone.stroke || "#4ade80";
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

function euclideanDistance(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum);
}

function computeIoU(a, b) {
  const ax2 = a.x + a.width;
  const ay2 = a.y + a.height;
  const bx2 = b.x + b.width;
  const by2 = b.y + b.height;
  const interX1 = Math.max(a.x, b.x);
  const interY1 = Math.max(a.y, b.y);
  const interX2 = Math.min(ax2, bx2);
  const interY2 = Math.min(ay2, by2);
  const interW = Math.max(0, interX2 - interX1);
  const interH = Math.max(0, interY2 - interY1);
  const interArea = interW * interH;
  if (interArea <= 0) return 0;
  const union = a.width * a.height + b.width * b.height - interArea;
  return union > 0 ? interArea / union : 0;
}

function scoreDetectionTrack(box, descriptor, track, now) {
  if (now - track.lastSeen > TRACK_TTL_MS) return -Infinity;
  const dist = euclideanDistance(descriptor, track.lastDescriptor);
  const iou = computeIoU(box, track.lastBox);
  const descriptorOk = dist <= TRACK_DESCRIPTOR_THRESHOLD;
  const iouOk = iou >= TRACK_IOU_THRESHOLD;
  if (!descriptorOk && !iouOk) return -Infinity;
  if (!descriptorOk && iou < TRACK_IOU_ONLY_MIN) return -Infinity;
  return (descriptorOk ? 1.2 - dist : 0) + iou * 2;
}

function createTrack(box, descriptor, now) {
  const id = `track-${trackIdCounter++}`;
  const track = {
    id,
    lastSeen: now,
    lastBox: box,
    lastDescriptor: descriptor,
    assignedUserId: null,
    provisionalUserId: null,
    unknownFrames: 0,
    registrationRequested: false,
    ageSamples: [],
    smoothedAge: null,
    stableCategory: null,
    pendingCategory: null,
    pendingCategoryFrames: 0,
    lastDescriptorSavedAt: 0,
    lastSavedDescriptor: null,
    confirmedZoneId: null,
    pendingEnterZoneId: null,
    zoneEnterFrames: 0,
    zoneOutsideFrames: 0,
  };
  allocateProvisionalUserId(track);
  tracks.set(id, track);
  return track;
}

function updateTrackFromDetection(track, box, descriptor, now) {
  track.lastSeen = now;
  track.lastBox = box;
  track.lastDescriptor = descriptor;
  return track;
}

function assignDetectionsToTracks(resizedDetections, now) {
  const pairs = [];
  for (let i = 0; i < resizedDetections.length; i++) {
    const det = resizedDetections[i];
    const box = det.detection.box;
    const descriptor = Array.from(det.descriptor);
    for (const track of tracks.values()) {
      const score = scoreDetectionTrack(box, descriptor, track, now);
      if (score > -Infinity) pairs.push({ detIndex: i, track, score });
    }
  }
  pairs.sort((a, b) => b.score - a.score);

  const assignedDet = new Set();
  const assignedTrackIds = new Set();
  const detToTrack = new Map();

  for (const p of pairs) {
    if (assignedDet.has(p.detIndex) || assignedTrackIds.has(p.track.id)) continue;
    assignedDet.add(p.detIndex);
    assignedTrackIds.add(p.track.id);
    detToTrack.set(p.detIndex, p.track);
  }

  const results = [];
  for (let i = 0; i < resizedDetections.length; i++) {
    const det = resizedDetections[i];
    const box = det.detection.box;
    const descriptor = Array.from(det.descriptor);
    let track = detToTrack.get(i);
    if (track) updateTrackFromDetection(track, box, descriptor, now);
    else track = createTrack(box, descriptor, now);
    results.push({ det, track, box, descriptor });
  }
  return results;
}

function getFaceZonePoint(det, box) {
  const positions = det.landmarks?.positions;
  if (positions && positions.length > 30) {
    const nose = positions[30];
    return { x: canvas.width - nose.x, y: nose.y };
  }
  return {
    x: canvas.width - box.x - box.width / 2,
    y: box.y + box.height * 0.42,
  };
}

function findZoneAtPoint(px, py) {
  for (const z of zones) {
    if (pointInPolygon(px, py, z.points)) return z;
  }
  return null;
}

function handleTrackZoneEnter(track, currentZone, recognitionState) {
  const userId = getZoneUserId(track);
  const ts = new Date().toISOString();
  const zoneEventType = `enter_${recognitionState}`;
  const zoneId = currentZone.id;
  const zoneName = currentZone.name || zoneId;
  const msg = `${userId} entered the zone [${zoneName}]`;
  console.log(msg);
  appendZoneLog(msg);
  window.dispatchEvent(
    new CustomEvent("zoneEnter", {
      detail: {
        userId,
        zoneId,
        zoneName: currentZone.name,
        timestamp: ts,
        event: zoneEventType,
        recognitionState,
      },
    })
  );
  fetch("/api/zone-enter", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      userId,
      zoneId,
      zoneName: currentZone.name,
      timestamp: ts,
      event: zoneEventType,
      recognitionState,
    }),
  }).catch((e) => console.error("Zone log send failed", e));
}

function updateTrackZone(track, currentZone, recognitionState) {
  const zoneId = currentZone ? currentZone.id : null;

  if (!zoneId) {
    if (track.confirmedZoneId) {
      track.zoneOutsideFrames += 1;
      if (track.zoneOutsideFrames >= ZONE_EXIT_CONFIRM_FRAMES) {
        track.confirmedZoneId = null;
        track.pendingEnterZoneId = null;
        track.zoneEnterFrames = 0;
        track.zoneOutsideFrames = 0;
      }
    } else {
      track.pendingEnterZoneId = null;
      track.zoneEnterFrames = 0;
      track.zoneOutsideFrames = 0;
    }
    return;
  }

  track.zoneOutsideFrames = 0;
  if (zoneId === track.confirmedZoneId) {
    track.pendingEnterZoneId = null;
    track.zoneEnterFrames = 0;
    return;
  }

  if (track.pendingEnterZoneId === zoneId) {
    track.zoneEnterFrames += 1;
  } else {
    track.pendingEnterZoneId = zoneId;
    track.zoneEnterFrames = 1;
  }

  if (track.zoneEnterFrames >= ZONE_ENTER_CONFIRM_FRAMES) {
    track.confirmedZoneId = zoneId;
    track.pendingEnterZoneId = null;
    track.zoneEnterFrames = 0;
    handleTrackZoneEnter(track, currentZone, recognitionState);
  }
}

function parseUserNumber(id) {
  if (typeof id !== "string") return 0;
  const match = id.match(/^user(\d+)$/i);
  return match ? Number(match[1]) : 0;
}

function collectUsedUserIds() {
  const used = new Set();
  for (const u of users) {
    if (u.id) used.add(u.id);
  }
  for (const track of tracks.values()) {
    if (track.assignedUserId) used.add(track.assignedUserId);
    if (track.provisionalUserId) used.add(track.provisionalUserId);
  }
  return used;
}

function allocateProvisionalUserId(track) {
  if (track.provisionalUserId) return track.provisionalUserId;
  let maxNum = 0;
  for (const id of collectUsedUserIds()) {
    maxNum = Math.max(maxNum, parseUserNumber(id));
  }
  track.provisionalUserId = `user${maxNum + 1}`;
  return track.provisionalUserId;
}

function getZoneUserId(track) {
  return track.assignedUserId || allocateProvisionalUserId(track);
}

function pruneStaleTracks(now) {
  for (const [id, track] of tracks.entries()) {
    if (now - track.lastSeen > TRACK_TTL_MS) {
      tracks.delete(id);
    }
  }
}

function findBestMatchAdvanced(descriptor) {
  if (!users || users.length === 0) {
    return { state: "unknown", distance: Infinity, user: null, secondDistance: Infinity };
  }
  let best = { distance: Infinity, user: null };
  let secondDistance = Infinity;
  for (const u of users) {
    let userBest = Infinity;
    for (const sample of u.descriptors || []) {
      const dist = euclideanDistance(descriptor, sample);
      if (dist < userBest) userBest = dist;
    }
    if (userBest < best.distance) {
      secondDistance = best.distance;
      best = { distance: userBest, user: u };
    } else if (userBest < secondDistance) {
      secondDistance = userBest;
    }
  }
  if (!best.user) return { state: "unknown", distance: Infinity, user: null, secondDistance: Infinity };
  const margin = secondDistance - best.distance;
  if (best.distance <= MATCH_KNOWN_THRESHOLD && margin >= MATCH_MARGIN) {
    return { state: "known", distance: best.distance, user: best.user, secondDistance };
  }
  if (best.distance >= MATCH_UNKNOWN_THRESHOLD) {
    return { state: "unknown", distance: best.distance, user: null, secondDistance };
  }
  return { state: "uncertain", distance: best.distance, user: best.user, secondDistance };
}

function median(values) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function updateTrackAgeAndCategory(track, rawAge) {
  if (typeof rawAge !== "number" || Number.isNaN(rawAge)) return null;
  track.ageSamples.push(rawAge);
  if (track.ageSamples.length > AGE_WINDOW_SIZE) {
    track.ageSamples.shift();
  }
  const smoothAge = median(track.ageSamples);
  track.smoothedAge = smoothAge;
  const candidate = getAgeCategory(Math.round(smoothAge));
  if (!candidate) {
    track.pendingCategory = null;
    track.pendingCategoryFrames = 0;
    return null;
  }
  if (track.stableCategory === candidate.category) {
    track.pendingCategory = null;
    track.pendingCategoryFrames = 0;
    return { age: smoothAge, category: candidate };
  }
  if (track.pendingCategory === candidate.category) {
    track.pendingCategoryFrames += 1;
  } else {
    track.pendingCategory = candidate.category;
    track.pendingCategoryFrames = 1;
  }
  if (!track.stableCategory || track.pendingCategoryFrames >= CATEGORY_STABLE_FRAMES) {
    track.stableCategory = candidate.category;
    track.pendingCategory = null;
    track.pendingCategoryFrames = 0;
  }
  const stable = track.stableCategory
    ? { category: track.stableCategory, ageGroup: candidate.ageGroup }
    : null;
  return { age: smoothAge, category: stable };
}

async function saveDescriptorForUser(userId, descriptor) {
  try {
    await fetch("/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: userId, descriptor }),
    });
  } catch (e) {
    console.error("Descriptor save failed", e);
  }
}

function maybeLearnDescriptor(track, matchDistance, descriptor) {
  if (!track.assignedUserId) return;
  const now = Date.now();
  if (now - track.lastDescriptorSavedAt < DESCRIPTOR_LEARN_COOLDOWN_MS) return;
  if (matchDistance > MATCH_KNOWN_THRESHOLD) return;
  if (
    track.lastSavedDescriptor &&
    euclideanDistance(track.lastSavedDescriptor, descriptor) < DESCRIPTOR_DEDUPE_DISTANCE
  ) {
    return;
  }
  const user = users.find((u) => u.id === track.assignedUserId);
  if (!user) return;
  if ((user.descriptors || []).length >= MAX_DESCRIPTORS_PER_USER) return;
  track.lastDescriptorSavedAt = now;
  track.lastSavedDescriptor = descriptor;
  saveDescriptorForUser(track.assignedUserId, descriptor).then(() => loadUsers());
}

let registeringUsers = new Set(); // Track users being registered to prevent duplicates
let lastRegistrationTime = 0;
const REGISTRATION_COOLDOWN = 3000; // Don't register new users more than once every 3 seconds

function registerNewUser(track, descriptor) {
  // Prevent multiple simultaneous registrations
  const now = Date.now();
  if (track.registrationRequested || now - lastRegistrationTime < REGISTRATION_COOLDOWN) {
    return null;
  }
  track.registrationRequested = true;
  lastRegistrationTime = now;

  // ask server for new id (non-blocking)
  fetch("/register_new", { method: "POST" })
    .then((r) => r.json())
    .then((j) => {
      if (j && j.id && !registeringUsers.has(j.id)) {
        registeringUsers.add(j.id);
        // immediately save descriptor (non-blocking)
        fetch("/save", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: j.id, descriptor }),
        })
          .then(() => {
            // refresh local users in background
            loadUsers().then(() => {
              track.assignedUserId = j.id;
              track.unknownFrames = 0;
              track.registrationRequested = false;
              registeringUsers.delete(j.id);
              // Update display
              log.innerText = `Camera active. Detecting faces... (${
                users.length
              } users: ${users.map((u) => u.id).join(", ")})`;
            });
          })
          .catch((e) => {
            console.error("Save failed", e);
            track.registrationRequested = false;
            registeringUsers.delete(j.id);
          });
      }
    })
    .catch((e) => {
      console.error("Register new user failed", e);
      track.registrationRequested = false;
    });
}

let processing = false;
let lastUserCount = 0;
let lastDetectionTime = 0;
let lastBoxes = []; // Cache previous boxes for smooth interpolation

async function detectLoop() {
  // Check if video is ready
  if (
    video.paused ||
    video.ended ||
    !video.readyState ||
    video.readyState < 2
  ) {
    requestAnimationFrame(detectLoop);
    return;
  }

  // Throttle detection frequency but use requestAnimationFrame for smooth updates
  const now = Date.now();
  const timeSinceLastDetection = now - lastDetectionTime;

  // If detection is running, just update display with cached boxes and continue loop
  if (processing) {
    // Draw cached boxes for smooth visual feedback
    if (lastBoxes.length > 0) {
      clearCanvas();
      drawZones();
      for (const cached of lastBoxes) {
        drawBox(cached.box);
      }
    }
    requestAnimationFrame(detectLoop);
    return;
  }

  // Run detection at specified interval
  if (timeSinceLastDetection < DETECTION_INTERVAL) {
    // Draw cached boxes while waiting
    if (lastBoxes.length > 0) {
      clearCanvas();
      drawZones();
      for (const cached of lastBoxes) {
        drawBox(cached.box);
      }
    }
    requestAnimationFrame(detectLoop);
    return;
  }

  processing = true;
  lastDetectionTime = now;

  try {
    // Run detection asynchronously without blocking the animation loop
    const runDetection = async () => {
      try {
        const detections = await faceapi
          .detectAllFaces(video, faceDetectorOptions)
          .withFaceLandmarks()
          .withFaceDescriptors()
          .withAgeAndGender();

        const resizedDetections = faceapi.resizeResults(detections || [], {
          width: canvas.width,
          height: canvas.height,
        });

        clearCanvas();
        drawZones();
        lastBoxes = [];

        if (resizedDetections && resizedDetections.length > 0) {
          currentDetections = [];
          const frameNow = Date.now();
          pruneStaleTracks(frameNow);
          const assigned = assignDetectionsToTracks(resizedDetections, frameNow);

          for (const { det, track, box, descriptor } of assigned) {
            const faceScore = det.detection?.score ?? 0;
            const qualityFace = isQualityFace(box, faceScore);
            const match = findBestMatchAdvanced(descriptor);

            const age = det.age;
            const gender = det.gender;
            const genderProbability = det.genderProbability;

            const ageState = updateTrackAgeAndCategory(track, age);
            const stabilizedAge =
              ageState && typeof ageState.age === "number" ? ageState.age : age;
            const ageCategory = ageState ? ageState.category : null;

            if (ageCategory) {
              currentDetections.push({
                age: Math.round(stabilizedAge),
                category: ageCategory.category,
                ageGroup: ageCategory.ageGroup,
                gender: gender,
                timestamp: frameNow,
              });
            } else if (typeof age === "number" && !Number.isNaN(age)) {
              const quickCategory = getAgeCategory(Math.round(age));
              if (quickCategory) {
                currentDetections.push({
                  age: Math.round(age),
                  category: quickCategory.category,
                  ageGroup: quickCategory.ageGroup,
                  gender: gender,
                  timestamp: frameNow,
                });
              }
            }

            let recognitionState = "unknown";
            if (match.state === "known" && match.user) {
              track.assignedUserId = match.user.id;
              track.unknownFrames = 0;
              recognitionState = "known";
              if (qualityFace) {
                maybeLearnDescriptor(track, match.distance, descriptor);
              }
            } else if (track.assignedUserId) {
              track.unknownFrames = 0;
              recognitionState = "known_memory";
            } else if (match.state === "unknown" && qualityFace) {
              track.unknownFrames += 1;
              recognitionState = "unknown";
              if (track.unknownFrames >= UNKNOWN_STABLE_FRAMES) {
                registerNewUser(track, descriptor);
              }
            } else if (match.state === "uncertain") {
              recognitionState = "uncertain";
              if (qualityFace && track.unknownFrames > 0) {
                track.unknownFrames += 1;
              }
            } else {
              track.unknownFrames = 0;
              recognitionState = "uncertain";
            }

            const zonePoint = getFaceZonePoint(det, box);
            const currentZone = findZoneAtPoint(zonePoint.x, zonePoint.y);
            updateTrackZone(track, currentZone, recognitionState);

            drawBox(box);
            lastBoxes.push({
              box,
              age,
              gender,
              genderProbability,
              ageCategory,
            });
          }

          // Calculate and broadcast dominant category
          const dominantCategory = calculateDominantCategory(currentDetections);
          broadcastCategory(dominantCategory);

          // Update log if user count changed (check in background)
          if (users.length !== lastUserCount) {
            lastUserCount = users.length;
            log.innerText = "Camera active. Detecting faces...";
          }
        } else {
          // No detections - clear category
          currentDetections = [];
          broadcastCategory(null);
        }
      } catch (e) {
        console.error("Detection error", e);
      } finally {
        processing = false;
      }
    };

    // Run detection without blocking
    runDetection()
      .then(() => {
        // Continue loop immediately after detection starts (doesn't wait for completion)
        requestAnimationFrame(detectLoop);
      })
      .catch(() => {
        processing = false;
        requestAnimationFrame(detectLoop);
      });

    // Also continue loop in parallel for smooth animation
    requestAnimationFrame(detectLoop);
  } catch (e) {
    console.error("Detection setup error", e);
    processing = false;
    requestAnimationFrame(detectLoop);
  }
}

window.addEventListener("load", init);
