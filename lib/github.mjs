// Commits files straight to the repo's main branch (one commit for all of them),
// so owner edits made on the site go live on the next Vercel deploy.
// Needs GITHUB_TOKEN in Vercel: a fine-grained token with "Contents: read and write"
// on this repository only.
const REPO = process.env.GITHUB_REPO || "ninar12/black-friday-deal-hunter";
const BRANCH = process.env.GITHUB_BRANCH || "main";

async function gh(path, init = {}) {
  const res = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      accept: "application/vnd.github+json",
      "content-type": "application/json",
      "user-agent": "black-friday-hunter",
      ...(init.headers || {}),
    },
  });
  if (!res.ok) throw new Error(`GitHub ${res.status} on ${path}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

export const canCommit = () => !!process.env.GITHUB_TOKEN;

// The text of a file on main (or at a given commit).
export async function readFile(path, ref = BRANCH) {
  const f = await gh(`/contents/${path}?ref=${ref}`);
  return Buffer.from(f.content, "base64").toString("utf8");
}

// build() returns [{ path, text } | { path, buffer }]; it runs again if main moved meanwhile,
// so it should read the files it edits fresh each time.
export async function commitFiles(message, build, { attempts = 3 } = {}) {
  for (let i = 0; i < attempts; i++) {
    const ref = await gh(`/git/ref/heads/${BRANCH}`);
    const files = await build(ref.object.sha);
    const head = await gh(`/git/commits/${ref.object.sha}`);
    const tree = [];
    for (const f of files) {
      const blob = await gh(`/git/blobs`, { method: "POST", body: JSON.stringify(f.buffer ? { content: f.buffer.toString("base64"), encoding: "base64" } : { content: f.text, encoding: "utf-8" }) });
      tree.push({ path: f.path, mode: "100644", type: "blob", sha: blob.sha });
    }
    const newTree = await gh(`/git/trees`, { method: "POST", body: JSON.stringify({ base_tree: head.tree.sha, tree }) });
    const commit = await gh(`/git/commits`, { method: "POST", body: JSON.stringify({ message, tree: newTree.sha, parents: [head.sha] }) });
    try {
      await gh(`/git/refs/heads/${BRANCH}`, { method: "PATCH", body: JSON.stringify({ sha: commit.sha }) });
      return commit.sha;
    } catch (e) {
      if (i === attempts - 1) throw e;
    }
  }
}
