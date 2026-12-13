// Local kickoff times
const fmtD = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "numeric", day: "numeric" });
const fmtT = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const fmt = { format: (d) => `${fmtD.format(d).replace(",", "")} · ${fmtT.format(d)}` };
function rel(ms) {
  const d = ms - Date.now();
  if (d <= 0) return "now";
  const h = Math.floor(d / 3600e3), m = Math.floor((d % 3600e3) / 60e3);
  if (h >= 48) return `in ${Math.round(h / 24)} days`;
  return h ? `in ${h}h ${m}m` : `in ${m}m`;
}
document.querySelectorAll("time[data-rel]").forEach((t) => (t.textContent = rel(Number(t.dataset.rel))));
setTimeout(() => document.querySelector(".flash[role=status]")?.classList.add("fade"), 3000);
document.querySelectorAll("time[data-ts]").forEach((t) => (t.textContent = fmt.format(new Date(Number(t.dataset.ts)))));

async function post(url, body) {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", "x-bp": "1" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong");
  return data;
}
function toast(msg, bad) {
  const el = document.createElement("div");
  el.className = "toast" + (bad ? " bad" : "");
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}
function applyPicks(picks) {
  document.querySelectorAll(".game").forEach((card) => {
    const id = card.id.slice(1);
    const p = picks[id];

    const sel = card.querySelector("select[data-conf]");
    if (sel) {
      sel.disabled = !p;
      if (p && sel.value !== String(p.confidence)) {
        sel.value = String(p.confidence);
        const chip = sel.closest(".chip");
        chip.classList.remove("bump"); void chip.offsetWidth; chip.classList.add("bump");
      }
    }
  });
  const c = document.querySelector(".pdone");
  if (c) {
    c.textContent = Object.keys(picks).length;
    const prog = c.closest(".prog"), bar = prog?.querySelector("i");
    if (bar) bar.style.setProperty("--p", `${Math.round((Object.keys(picks).length / Number(prog.dataset.total || 1)) * 100)}%`);
  }
  document.querySelectorAll(".game").forEach((card) => {
    const p = picks[card.id.slice(1)];
    card.classList.toggle("picked", !!p);
    card.querySelectorAll(".slab").forEach((b) => {
      const on = !!p && b.dataset.team === p.team_id;
      if (on && !b.classList.contains("chosen")) { b.classList.remove("just"); void b.offsetWidth; b.classList.add("just"); }
      if (!on) b.classList.remove("just");
      b.classList.toggle("chosen", on); b.classList.toggle("dim", !!p && !on); b.setAttribute("aria-pressed", on);
    });
    const conf = card.querySelector(".conf");
    if (conf) { conf.classList.toggle("off", !p); conf.querySelectorAll("button").forEach((x) => (x.disabled = !p)); }
    const sel = card.querySelector("select[data-conf]");
    if (sel && p && sel.options[0]?.textContent === "–") sel.options[0].remove();
  });
}

document.addEventListener("click", async (e) => {
  const step = e.target.closest("[data-step]");
  if (step && !step.disabled) {
    const sel = document.querySelector(`select[data-conf="${step.dataset.g}"]`);
    const v = Number(sel.value) + Number(step.dataset.step);
    if (v >= 1 && v <= sel.options.length) {
      try { const d = await post("/api/confidence", { gameId: step.dataset.g, value: v }); applyPicks(d.picks); } catch (err) { toast(err.message, true); }
    }
    return;
  }
  const b = e.target.closest(".slab[data-team]");
  if (b && !b.disabled) {
    try { const d = await post("/api/pick", { gameId: b.dataset.game, teamId: b.dataset.team }); applyPicks(d.picks); }
    catch (err) { toast(err.message, true); }
  }
  const copy = e.target.closest("[data-copy]");
  if (copy) { navigator.clipboard.writeText(copy.dataset.copy); toast("Copied"); }
});
document.addEventListener("change", async (e) => {
  const s = e.target.closest("select[data-conf]");
  if (!s) return;
  try { const d = await post("/api/confidence", { gameId: s.dataset.conf, value: Number(s.value) }); applyPicks(d.picks); toast(`Set to ${s.value}`); }
  catch (err) { toast(err.message, true); location.reload(); }
});
const tb = document.getElementById("tiebreaker");
if (tb) tb.addEventListener("change", async () => {
  try { await post("/api/tiebreaker", { value: Number(tb.value) }); toast("Tiebreaker saved"); } catch (err) { toast(err.message, true); }
});

// Auto-rank buttons
document.querySelectorAll("[data-autorank]").forEach((b) => b.addEventListener("click", async () => {
  const fill = b.dataset.autorank === "1";
  if (fill && !confirm("Pick the Vegas favorite in every game you haven't picked, then rank all your open picks by the line? You can change anything after.")) return;
  try { await post("/api/autorank", { fill }); location.reload(); } catch (err) { toast(err.message, true); }
}));

// Drag-to-rank page
const list = document.getElementById("ranklist");
if (list) {
  const renumber = () => {
    const vals = [...list.querySelectorAll(".rval")].map((v) => Number(v.textContent)).sort((a, b) => b - a);
    list.querySelectorAll(".rval").forEach((v, i) => (v.textContent = vals[i]));
  };
  if (window.Sortable) Sortable.create(list, { handle: ".handle", animation: 150, onEnd: renumber });
  list.addEventListener("click", (e) => {
    const li = e.target.closest("li");
    if (e.target.closest("[data-up]") && li.previousElementSibling) li.parentNode.insertBefore(li, li.previousElementSibling);
    if (e.target.closest("[data-down]") && li.nextElementSibling) li.parentNode.insertBefore(li.nextElementSibling, li);
    renumber();
  });
  document.getElementById("saveorder").addEventListener("click", async () => {
    try { await post("/api/order", { gameIds: [...list.children].map((li) => li.dataset.id) }); toast("Order saved"); setTimeout(() => (location.href = "/picks"), 700); }
    catch (err) { toast(err.message, true); }
  });
}

document.querySelectorAll("[data-roastme]").forEach((b) => b.addEventListener("click", async () => {
  const out = document.getElementById("myroast");
  b.disabled = true; out.textContent = "Roasting…";
  try { const d = await post("/api/roast-me", {}); out.innerHTML = d.html; }
  catch (err) { out.textContent = err.message; }
}));

// Picks page: jump past locked games to the next one that still needs a pick (or the next open one).
(() => {
  const saved = JSON.parse(sessionStorage.getItem("bpScroll") || "null"); sessionStorage.removeItem("bpScroll");
  if (saved && saved[0] === location.pathname) return scrollTo(0, saved[1]);
  if (!document.querySelector(".pickspage") || location.hash) return;
  const open = [...document.querySelectorAll(".game:not(.locked)")];
  const target = open.find((c) => !c.classList.contains("picked")) || open[0];
  if (target && document.querySelector(".game.locked")) target.closest(".day")?.scrollIntoView({ block: "start" });
})();

// Share a scouting report as an image (for group texts). Drawn on a canvas so it works without any server work.
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-share]");
  if (!b) return;
  const d = b.dataset, W = 1080, H = 1350, P = 72;
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const x = cv.getContext("2d");
  await document.fonts.ready;
  const wrap = (text, font, maxW, lh, y0, maxLines = 99) => {
    x.font = font; const words = text.split(/\s+/); let line = "", y = y0, n = 0;
    for (const w of words) {
      const t = line ? line + " " + w : w;
      if (x.measureText(t).width > maxW && line) { x.fillText(line, P, y); y += lh; line = w; if (++n >= maxLines - 1) break; } else line = t;
    }
    if (line) { x.fillText(line, P, y); y += lh; }
    return y;
  };
  x.fillStyle = "#F1EADB"; x.fillRect(0, 0, W, H);
  x.fillStyle = "#FBF7EE"; x.strokeStyle = "#17150F"; x.lineWidth = 6;
  x.fillRect(40, 40, W - 80, H - 80); x.strokeRect(40, 40, W - 80, H - 80);
  x.fillStyle = d.color; x.fillRect(43, 43, W - 86, 110);
  x.fillStyle = "#fff"; x.font = "600 30px 'IBM Plex Mono', monospace";
  x.fillText(`SCOUTING REPORT · ${d.name.toUpperCase()}`, P, 112);
  x.font = "900 34px 'Big Shoulders Display', sans-serif";
  const lw = x.measureText(d.label.toUpperCase()).width + 30;
  x.fillStyle = "#FBF7EE"; x.fillRect(W - P - lw, 72, lw, 54); x.strokeRect(W - P - lw, 72, lw, 54);
  x.fillStyle = "#17150F"; x.fillText(d.label.toUpperCase(), W - P - lw + 15, 112);
  x.fillStyle = "#17150F";
  let y = wrap(d.title.toUpperCase(), "900 110px 'Big Shoulders Display', sans-serif", W - 2 * P, 104, 300, 3);
  x.fillStyle = d.color; x.fillRect(P, y - 50, 140, 10);
  x.fillStyle = "#17150F";
  y = wrap(d.roast, "italic 500 48px 'Source Serif 4', Georgia, serif", W - 2 * P, 66, y + 40, 9);
  for (const [lbl, val] of [["SIGNATURE PICK", d.sig], ["IF THIS HITS", d.if]]) {
    if (!val || y > H - 300) continue;
    x.fillStyle = "#5E574A"; x.font = "600 26px 'IBM Plex Mono', monospace"; x.fillText(lbl, P, y + 30);
    x.fillStyle = "#17150F"; y = wrap(val, "600 38px 'Barlow', sans-serif", W - 2 * P, 48, y + 80, 2);
  }
  x.fillStyle = "#17150F"; x.fillRect(43, H - 150, W - 86, 107);
  x.fillStyle = "#FFD43B"; x.font = "900 54px 'Big Shoulders Display', sans-serif"; x.fillText("BOWL MADNESS", P, H - 78);
  x.fillStyle = "#FBF7EE"; x.font = "600 26px 'IBM Plex Mono', monospace";
  const url = location.host; x.fillText(url, W - P - x.measureText(url).width, H - 84);
  const blob = await new Promise((r) => cv.toBlob(r, "image/png"));
  const file = new File([blob], `${d.name.replace(/\W+/g, "-").toLowerCase()}-scouting-report.png`, { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: `${d.name}: ${d.title}` }); } catch {}
  } else {
    const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
});

// While a game is live, refresh the page every minute (only when the tab is visible and nobody is typing).
if (document.querySelector("[data-live], .game .live")) {
  setInterval(() => {
    if (document.visibilityState === "visible" && !document.activeElement?.matches("input, textarea, select")) {
      sessionStorage.setItem("bpScroll", JSON.stringify([location.pathname, scrollY])); location.reload();
    }
  }, 60e3);
}
// Tap a pick count in the bracket to see who.
document.addEventListener("click", (e) => { const n = e.target.closest(".brow .bn"); if (n && n.title) toast(n.title); });
