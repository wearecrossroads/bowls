// Local kickoff times
const fmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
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
    card.querySelectorAll(".team").forEach((b) => b.classList.toggle("chosen", !!p && b.dataset.team === p.team_id));
    const sel = card.querySelector("select[data-conf]");
    if (sel) { sel.disabled = !p; if (p) sel.value = String(p.confidence); }
  });
  const c = document.getElementById("pickcount");
  if (c) c.textContent = Object.keys(picks).length;
}

document.addEventListener("click", async (e) => {
  const b = e.target.closest(".team[data-team]");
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
