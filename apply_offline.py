#!/usr/bin/env python3
"""Local Firebase SDK, offline page cache and intro lessons. Keep this file in the project's root folder.

  python apply_offline.py                          apply (safe to rerun; needs internet the first time)
  python apply_offline.py --new-lesson "Variables"  create a new lesson page and link it on the login screen
"""
import html, json, pathlib, re, sys, urllib.request

ROOT = pathlib.Path(__file__).resolve().parent
if not (ROOT / "public/index.html").exists():
    ROOT = pathlib.Path.cwd()
PUB = ROOT / "public"

TEMPLATE = r'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>@@TITLE@@</title>
<style>
  body { margin: 0; font: 18px/1.6 "Segoe UI", Tahoma, sans-serif; background: #d4dce8; color: #111827; }
  header { display: flex; justify-content: space-between; gap: 12px; padding: 10px 20px; color: #fff; background: linear-gradient(90deg, #1b4475, #2c65a6); }
  header a { color: #fff; }
  main { max-width: 760px; margin: 24px auto; padding: 0 16px; }
  section { background: #fff; border: 1px solid #8fa1b8; padding: 8px 24px 20px; }
  pre { background: #f1f3f7; padding: 12px; overflow: auto; font: 16px/1.5 Consolas, monospace; }
  footer { display: flex; justify-content: space-between; align-items: center; margin-top: 12px; }
  button { font: inherit; padding: 4px 20px; cursor: pointer; }
</style>
</head>
<body>
<header><strong>@@TITLE@@</strong><a href="../index.html">Back to sign in</a></header>
<main>
  <!-- TEACHER: one <section> is one slide. Copy, edit or delete sections. -->
  <section>
    <h2>What you will learn</h2>
    <ul><li>First goal</li><li>Second goal</li></ul>
  </section>
  <section>
    <h2>Example</h2>
    <pre>lblOutput.Caption := 'Hello';</pre>
    <p>Explain the example here.</p>
  </section>
  <section>
    <h2>Check yourself</h2>
    <p>Which symbol assigns a value in Delphi?</p>
    <details><summary>Show the answer</summary><p><code>:=</code></p></details>
  </section>
  <footer><button id="prev" type="button">Back</button><span id="count"></span><button id="next" type="button">Next</button></footer>
</main>
<script>
  const slides = [...document.querySelectorAll("section")];
  const go = (n) => { location.hash = Math.min(slides.length, Math.max(1, n)); };
  const current = () => Math.min(slides.length, Math.max(1, Number(location.hash.slice(1)) || 1));
  function show() {
    const n = current();
    slides.forEach((s, i) => { s.hidden = i !== n - 1; });
    document.getElementById("count").textContent = n + " of " + slides.length;
    document.getElementById("prev").disabled = n === 1;
    document.getElementById("next").disabled = n === slides.length;
  }
  document.getElementById("prev").onclick = () => go(current() - 1);
  document.getElementById("next").onclick = () => go(current() + 1);
  addEventListener("keydown", (e) => { if (e.key === "ArrowLeft") go(current() - 1); if (e.key === "ArrowRight") go(current() + 1); });
  addEventListener("hashchange", show);
  show();
  navigator.serviceWorker?.register("../sw.js");
</script>
</body>
</html>
'''

LIST_JS = r'''/** @file lessons-list.js — shows lessons/lessons.json on the login screen and enables the offline cache. */
navigator.serviceWorker?.register("sw.js");
fetch("lessons/lessons.json", { cache: "no-cache" }).then((r) => r.json()).then((lessons) => {
  const box = document.getElementById("lessons");
  for (const { file, title } of lessons) {
    const a = Object.assign(document.createElement("a"), { href: `lessons/${encodeURIComponent(file)}`, textContent: title });
    const li = document.createElement("li"); li.append(a); box.querySelector("ul").append(li);
  }
  box.hidden = !lessons.length;
}).catch(() => {});
'''

SW_JS = r'''/* Network first, so updates show at once; the saved copy is used only when the network fails. Same-site files only. */
const CACHE = "inft-v1";
self.addEventListener("fetch", (e) => {
  const { request } = e;
  if (request.method !== "GET" || new URL(request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(request);
      if (response.ok) e.waitUntil(cache.put(request, response.clone()));
      return response;
    } catch (err) {
      const saved = await cache.match(request);
      if (saved) return saved;
      throw err;
    }
  })());
});
'''

def read(p):
    raw = p.read_bytes().decode("utf-8")
    return raw.replace("\r\n", "\n"), "\r\n" if "\r\n" in raw else "\n"

def write(p, text, eol="\n"):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(text.replace("\n", eol).encode("utf-8"))
    print("wrote", p.relative_to(ROOT).as_posix())

def add_lesson(title):
    slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")
    if not slug:
        sys.exit("The title needs at least one letter or number.")
    page, index = PUB / "lessons" / f"{slug}.html", PUB / "lessons/lessons.json"
    lessons = json.loads(index.read_text(encoding="utf-8")) if index.exists() else []
    if not page.exists():
        write(page, TEMPLATE.replace("@@TITLE@@", html.escape(title)))
    if all(x["file"] != page.name for x in lessons):
        write(index, json.dumps(lessons + [{"file": page.name, "title": title}], indent=2, ensure_ascii=False) + "\n")
    print("Edit", page, "then run: firebase deploy --only hosting")

def apply():
    config, config_eol = read(PUB / "js/firebase-config.js")
    index, index_eol = read(PUB / "index.html")
    version = re.search(r'PINNED_SDK_VERSION = "([\d.]+)"', config).group(1)
    cdn = f"https://www.gstatic.com/firebasejs/{version}"
    old_base, new_base = "const SDK_BASE = `https://www.gstatic.com/firebasejs/${PINNED_SDK_VERSION}`;", 'const SDK_BASE = new URL("../vendor/firebase", import.meta.url).href;'
    marker = '<p class="body msg" id="setup-link" hidden>'
    if new_base not in config and config.count(old_base) != 1:
        sys.exit("Nothing was changed: SDK_BASE line not found in firebase-config.js")
    if 'id="lessons"' not in index and index.count(marker) != 1:
        sys.exit("Nothing was changed: setup link not found in index.html")

    # Download everything before writing anything.
    sdk = {}
    for name in ("firebase-app.js", "firebase-auth.js", "firebase-firestore.js"):
        dest = PUB / "vendor/firebase" / name
        if new_base in config and dest.exists():
            continue
        print("downloading", name)
        with urllib.request.urlopen(f"{cdn}/{name}", timeout=60) as r:
            # the SDK files import each other by full web address; point them at the local copies
            sdk[dest] = r.read().decode("utf-8").replace(f"{cdn}/", "./")
    for dest, text in sdk.items():
        write(dest, text)

    write(PUB / "js/firebase-config.js", config.replace(old_base, new_base), config_eol)
    if 'id="lessons"' not in index:
        block = '<nav class="body" id="lessons" hidden><b>Intro lessons</b><ul></ul></nav>\n    '
        index = index.replace(marker, block + marker).replace("</body>", '  <script type="module" src="js/lessons-list.js"></script>\n</body>')
        write(PUB / "index.html", index, index_eol)
    write(PUB / "js/lessons-list.js", LIST_JS)
    write(PUB / "sw.js", SW_JS)
    if not (PUB / "lessons/lessons.json").exists():
        add_lesson("Getting started with Delphi")
    print("Done. Deploy with: firebase deploy --only hosting")

if __name__ == "__main__":
    if not (PUB / "index.html").exists():
        sys.exit("Put this file in the project's root folder (next to firebase.json).")
    if len(sys.argv) > 2 and sys.argv[1] == "--new-lesson":
        add_lesson(" ".join(sys.argv[2:]))
    elif len(sys.argv) == 1:
        apply()
    else:
        sys.exit(__doc__)
