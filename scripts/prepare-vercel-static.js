const fs = require("fs");
const path = require("path");

const projectRoot = path.join(__dirname, "..");
const sourceAssetDir = path.join(projectRoot, "asset");
const targetAssetDir = path.join(projectRoot, "public", "asset");
const modelsDir = path.join(projectRoot, "public", "models");

function copyAssetTree() {
  if (!fs.existsSync(sourceAssetDir)) {
    console.log("[vercel-build] No asset/ directory found, skipping copy.");
    return;
  }
  fs.mkdirSync(path.dirname(targetAssetDir), { recursive: true });
  fs.cpSync(sourceAssetDir, targetAssetDir, {
    recursive: true,
    force: true,
  });
  console.log("[vercel-build] Copied asset/ → public/asset/");
}

function checkModels() {
  if (!fs.existsSync(modelsDir)) {
    console.warn(
      "[vercel-build] WARNING: public/models/ is missing. Face detection will fail until models are committed or downloaded locally."
    );
    return;
  }
  const manifests = [
    "ssd_mobilenetv1_model-weights_manifest.json",
    "face_landmark_68_model-weights_manifest.json",
    "face_recognition_model-weights_manifest.json",
    "age_gender_model-weights_manifest.json",
  ];
  const missing = manifests.filter((m) => !fs.existsSync(path.join(modelsDir, m)));
  if (missing.length) {
    console.warn(
      "[vercel-build] WARNING: Missing model manifests:",
      missing.join(", ")
    );
  } else {
    console.log("[vercel-build] Face-api model manifests present.");
  }
}

copyAssetTree();
checkModels();
