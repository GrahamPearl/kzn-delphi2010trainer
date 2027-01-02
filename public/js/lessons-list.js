/** @file lessons-list.js — shows lessons/lessons.json on the login screen and enables the offline cache. */
navigator.serviceWorker?.register("sw.js");
fetch("lessons/lessons.json", { cache: "no-cache" }).then((r) => r.json()).then((lessons) => {
  const box = document.getElementById("lessons");
  for (const { file, title } of lessons) {
    const a = Object.assign(document.createElement("a"), { href: `lessons/${encodeURIComponent(file)}`, textContent: title });
    const li = document.createElement("li"); li.append(a); box.querySelector("ul").append(li);
  }
  box.hidden = !lessons.length;
}).catch(() => {});
