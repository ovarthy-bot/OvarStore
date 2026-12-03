import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const INDEX_PATH = path.join(ROOT_DIR, "index.html");
const OUTPUT_PATH = path.join(ROOT_DIR, "releases.json");

function extractReposFromIndexHtml(html) {
  const match = html.match(/const\s+APPS_CONFIG\s*=\s*(\[[\s\S]*?\n\s*\]);/);
  if (!match) {
    throw new Error("index.html içinde APPS_CONFIG dizisi bulunamadı.");
  }
  const apps = new Function(`return (${match[1]});`)();
  return [
    ...new Set(
      apps
        .filter((app) => (app.type === "github" || app.type === "hybrid") && app.repo)
        .map((app) => app.repo.trim())
    )
  ];
}

function readExistingReleases() {
  try {
    if (!fs.existsSync(OUTPUT_PATH)) return {};
    const parsed = JSON.parse(fs.readFileSync(OUTPUT_PATH, "utf8"));
    return parsed && typeof parsed.releases === "object" ? parsed.releases : {};
  } catch {
    return {};
  }
}

async function fetchLatestRelease(repo, token, previousEntry) {
  const apiUrl = `https://api.github.com/repos/${repo}/releases/latest`;
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "OvarStore-Release-Sync"
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    const res = await fetch(apiUrl, { headers });

    if (res.status === 404) {
      return {
        status: "no_release",
        tagName: "",
        htmlUrl: `https://github.com/${repo}/releases`,
        publishedAt: "",
        assets: []
      };
    }

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const data = await res.json();
    const assets = Array.isArray(data.assets)
      ? data.assets.map((asset) => ({
          name: asset.name,
          size: asset.size,
          url: asset.browser_download_url
        }))
      : [];

    return {
      status: "ok",
      tagName: data.tag_name || data.name || "",
      htmlUrl: data.html_url || `https://github.com/${repo}/releases`,
      publishedAt: data.published_at || "",
      assets
    };
  } catch (err) {
    console.warn(`[WARN] ${repo} için sürüm çekilemedi (${err.message})`);
    if (previousEntry && previousEntry.status === "ok") {
      return previousEntry;
    }
    return {
      status: "error",
      tagName: "",
      htmlUrl: `https://github.com/${repo}/releases`,
      publishedAt: "",
      assets: []
    };
  }
}

async function main() {
  const html = fs.readFileSync(INDEX_PATH, "utf8");
  const repos = extractReposFromIndexHtml(html);
  const existing = readExistingReleases();
  const token = process.env.GITHUB_TOKEN || "";

  console.log(`Toplam ${repos.length} GitHub reposu kontrol ediliyor...`);
  const releases = {};

  for (const repo of repos) {
    const entry = await fetchLatestRelease(repo, token, existing[repo]);
    releases[repo] = entry;
    console.log(` - ${repo}: ${entry.status}${entry.tagName ? ` (${entry.tagName}, ${entry.assets.length} dosya)` : ""}`);
  }

  const output = {
    generatedAt: new Date().toISOString(),
    releases
  };

  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(output, null, 2)}\n`, "utf8");
  console.log(`releases.json güncellendi (${OUTPUT_PATH})`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
