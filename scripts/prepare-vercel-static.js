const fs = require("fs");
const path = require("path");

const projectRoot = path.join(__dirname, "..");
const sourceAssetDir = path.join(projectRoot, "asset");
const targetAssetDir = path.join(projectRoot, "public", "asset");

function copyAssetTree() {
  if (!fs.existsSync(sourceAssetDir)) {
    console.log("[vercel-build] No asset directory found, skipping static asset copy.");
    return;
  }
  fs.mkdirSync(path.dirname(targetAssetDir), { recursive: true });
  fs.cpSync(sourceAssetDir, targetAssetDir, {
    recursive: true,
    force: true,
  });
  console.log("[vercel-build] Copied asset/ to public/asset for static serving.");
}

copyAssetTree();
