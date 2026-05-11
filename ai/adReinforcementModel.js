const fs = require("fs");
const path = require("path");

const DEFAULT_MODEL = {
  version: 1,
  trainedAt: null,
  totalSamples: 0,
  ageGroups: {},
  adMetadata: {},
  metrics: {
    trainRewardMean: 0,
    trainRewardStd: 0,
  },
};

function normalizeAgeCategory(ageCategoryId) {
  if (!ageCategoryId || typeof ageCategoryId !== "string") return "unknown";
  return ageCategoryId.trim().toLowerCase().replace(/\s+/g, "_");
}

function normalizeCategory(value) {
  if (!value || typeof value !== "string") return "common";
  return value.trim().toLowerCase().replace(/\s+/g, "_");
}

function clampReward(value) {
  return Math.max(0, Math.min(1, value));
}

function randomNormal() {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

function sampleGamma(alpha) {
  if (alpha <= 0) return 0;
  if (alpha < 1) {
    const u = Math.random();
    return sampleGamma(alpha + 1) * Math.pow(u, 1 / alpha);
  }
  const d = alpha - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  while (true) {
    const x = randomNormal();
    const v = Math.pow(1 + c * x, 3);
    if (v <= 0) continue;
    const u = Math.random();
    if (u < 1 - 0.0331 * Math.pow(x, 4)) return d * v;
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

function sampleBeta(alpha, beta) {
  const x = sampleGamma(alpha);
  const y = sampleGamma(beta);
  if (x + y <= 0) return 0.5;
  return x / (x + y);
}

class AdReinforcementModel {
  constructor(modelPath) {
    this.modelPath =
      modelPath || path.join(__dirname, "..", "data", "ad_reinforcement_model.json");
    this.model = JSON.parse(JSON.stringify(DEFAULT_MODEL));
    this.ensureParentDir();
  }

  ensureParentDir() {
    const parent = path.dirname(this.modelPath);
    if (!fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true });
  }

  loadFromDisk() {
    try {
      if (!fs.existsSync(this.modelPath)) return;
      const raw = JSON.parse(fs.readFileSync(this.modelPath, "utf8"));
      this.model = {
        ...JSON.parse(JSON.stringify(DEFAULT_MODEL)),
        ...raw,
      };
    } catch (err) {
      console.error("[AI Model] Failed loading model from disk:", err.message);
    }
  }

  saveToDisk() {
    this.ensureParentDir();
    fs.writeFileSync(this.modelPath, JSON.stringify(this.model, null, 2), "utf8");
  }

  _ensureAgeAd(ageGroup, adPath, adCategory) {
    if (!this.model.ageGroups[ageGroup]) {
      this.model.ageGroups[ageGroup] = {};
    }
    if (!this.model.ageGroups[ageGroup][adPath]) {
      this.model.ageGroups[ageGroup][adPath] = {
        alpha: 1,
        beta: 1,
        impressions: 0,
        rewardSum: 0,
      };
    }
    if (!this.model.adMetadata[adPath]) {
      this.model.adMetadata[adPath] = {
        category: normalizeCategory(adCategory),
      };
    }
    return this.model.ageGroups[ageGroup][adPath];
  }

  _buildUserIndex(users) {
    const map = new Map();
    for (const u of users || []) {
      map.set(u.id, {
        ageCategory: normalizeAgeCategory(u.age_category_id),
        interests: Array.isArray(u.interests)
          ? u.interests.map((c) => normalizeCategory(c))
          : [],
      });
    }
    return map;
  }

  _buildZoneEventsIndex(zoneEvents) {
    const byUser = new Map();
    for (const ev of zoneEvents || []) {
      if (!ev.user_id || ev.user_id === "guest" || !ev.created_at) continue;
      const list = byUser.get(ev.user_id) || [];
      list.push({
        at: new Date(ev.created_at).getTime(),
        zoneCategory: normalizeCategory(ev.zone_category || ev.zone_name),
      });
      byUser.set(ev.user_id, list);
    }
    for (const list of byUser.values()) {
      list.sort((a, b) => a.at - b.at);
    }
    return byUser;
  }

  _hasPositiveFollowUp(zoneEventsByUser, userId, impressionTimeMs, adCategory) {
    const events = zoneEventsByUser.get(userId);
    if (!events || !events.length || !Number.isFinite(impressionTimeMs)) return false;
    const upperBound = impressionTimeMs + 15 * 60 * 1000;
    for (const ev of events) {
      if (ev.at < impressionTimeMs) continue;
      if (ev.at > upperBound) break;
      if (normalizeCategory(ev.zoneCategory) === normalizeCategory(adCategory)) {
        return true;
      }
    }
    return false;
  }

  train({ users, impressions, zoneEvents }) {
    this.model = JSON.parse(JSON.stringify(DEFAULT_MODEL));
    const userById = this._buildUserIndex(users || []);
    const zoneEventsByUser = this._buildZoneEventsIndex(zoneEvents || []);
    const rewards = [];

    for (const im of impressions || []) {
      if (!im.ad_path) continue;
      const user = userById.get(im.user_id) || null;
      const ageGroup = user ? user.ageCategory : "unknown";
      const adCategory = normalizeCategory(im.category);
      const node = this._ensureAgeAd(ageGroup, im.ad_path, adCategory);
      const impressionTimeMs = new Date(im.created_at).getTime();

      let reward = 0.05;
      if (ageGroup !== "unknown" && adCategory === ageGroup) reward += 0.35;
      if (user && user.interests.includes(adCategory)) reward += 0.35;
      if (
        user &&
        this._hasPositiveFollowUp(zoneEventsByUser, im.user_id, impressionTimeMs, adCategory)
      ) {
        reward += 0.6;
      }
      reward = clampReward(reward);

      node.alpha += reward;
      node.beta += 1 - reward;
      node.impressions += 1;
      node.rewardSum += reward;
      this.model.totalSamples += 1;
      rewards.push(reward);
    }

    const mean =
      rewards.length > 0 ? rewards.reduce((acc, r) => acc + r, 0) / rewards.length : 0;
    const variance =
      rewards.length > 0
        ? rewards.reduce((acc, r) => acc + Math.pow(r - mean, 2), 0) / rewards.length
        : 0;

    this.model.trainedAt = new Date().toISOString();
    this.model.metrics = {
      trainRewardMean: Number(mean.toFixed(4)),
      trainRewardStd: Number(Math.sqrt(variance).toFixed(4)),
    };
    this.saveToDisk();

    return {
      trainedAt: this.model.trainedAt,
      totalSamples: this.model.totalSamples,
      metrics: this.model.metrics,
      ageGroups: Object.keys(this.model.ageGroups).length,
      ads: Object.keys(this.model.adMetadata).length,
    };
  }

  recommend({ ageCategoryId, topK = 5 }) {
    const ageGroup = normalizeAgeCategory(ageCategoryId);
    const bucket = this.model.ageGroups[ageGroup] || this.model.ageGroups.unknown || {};
    const candidates = Object.entries(bucket).map(([adPath, stats]) => {
      const mean = stats.alpha / (stats.alpha + stats.beta);
      const sampled = sampleBeta(stats.alpha, stats.beta);
      return {
        adPath,
        category: this.model.adMetadata[adPath]?.category || "common",
        posteriorMean: Number(mean.toFixed(4)),
        sampledScore: Number(sampled.toFixed(4)),
        impressions: stats.impressions,
      };
    });
    const sorted = candidates.sort((a, b) => b.sampledScore - a.sampledScore);
    return {
      ageGroup,
      recommendations: sorted.slice(0, topK),
      candidateCount: sorted.length,
      trainedAt: this.model.trainedAt,
    };
  }

  updateWithFeedback({ ageCategoryId, adPath, reward, category }) {
    if (!adPath) throw new Error("adPath is required");
    const ageGroup = normalizeAgeCategory(ageCategoryId);
    const safeReward = clampReward(Number(reward));
    const node = this._ensureAgeAd(ageGroup, adPath, category || "common");

    node.alpha += safeReward;
    node.beta += 1 - safeReward;
    node.impressions += 1;
    node.rewardSum += safeReward;
    this.model.totalSamples += 1;
    this.model.trainedAt = new Date().toISOString();
    this.saveToDisk();

    return {
      ageGroup,
      adPath,
      reward: safeReward,
      posteriorMean: Number((node.alpha / (node.alpha + node.beta)).toFixed(4)),
      trainedAt: this.model.trainedAt,
    };
  }

  trendsByAge({ topK = 5 }) {
    const result = {};
    for (const [ageGroup, adStats] of Object.entries(this.model.ageGroups)) {
      const rows = Object.entries(adStats)
        .map(([adPath, stats]) => {
          const score = stats.alpha / (stats.alpha + stats.beta);
          return {
            adPath,
            category: this.model.adMetadata[adPath]?.category || "common",
            score: Number(score.toFixed(4)),
            impressions: stats.impressions,
          };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, topK);
      result[ageGroup] = rows;
    }
    return {
      trainedAt: this.model.trainedAt,
      totalSamples: this.model.totalSamples,
      trends: result,
    };
  }

  getStatus() {
    return {
      modelPath: this.modelPath,
      trainedAt: this.model.trainedAt,
      totalSamples: this.model.totalSamples,
      ageGroups: Object.keys(this.model.ageGroups),
      adsTracked: Object.keys(this.model.adMetadata).length,
      metrics: this.model.metrics,
    };
  }
}

module.exports = {
  AdReinforcementModel,
  normalizeAgeCategory,
  normalizeCategory,
};
