// Split-flap display: letters clatter through the alphabet and land left to right.
const AZ = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
export function setFlaps(el, text, { calm = false, onTick = null } = {}) {
  text = text.toUpperCase(); if (el.dataset.text === text) return; const old = el.dataset.text || ""; el.dataset.text = text; el.setAttribute("aria-label", text); el.style.setProperty("--n", Math.max(4, text.length));
  clearInterval(el._t); el.replaceChildren(...[...text].map((c, i) => { const s = document.createElement("span"); s.setAttribute("aria-hidden", "true"); s.textContent = calm ? c : old[i] || " "; return s; })); if (calm) return;
  let f = 0; const cells = [...el.children]; cells.forEach(c => c.classList.add("flip"));
  el._t = setInterval(() => { f++; let live = false; cells.forEach((s, i) => { const end = 3 + i; if (f >= end) { if (s.textContent !== text[i] || s.className) { s.textContent = text[i]; s.className = ""; } } else { live = true; s.textContent = AZ[(Math.random() * 26) | 0]; } }); if (f % 2) onTick?.(); if (!live) clearInterval(el._t); }, 42);
}
