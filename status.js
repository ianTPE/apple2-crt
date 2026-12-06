// The status panel at the top left: a line for each thing worth knowing
// (the GPU, the uploads, the joystick...), which a button folds away, and a
// notice across the page when the screen can't work in this browser.
const log = document.getElementById("log");
const logText = log.querySelector("pre");
const logFold = document.getElementById("log-fold");
function foldLog(folded) {
  log.classList.toggle("folded", folded);
  logFold.textContent = folded ? "debug" : "–";
  logFold.title = folded ? "Show the status panel" : "Fold the status panel away";
  logFold.setAttribute("aria-expanded", String(!folded));
  try { localStorage.setItem("debug-folded", folded ? "1" : "0"); } catch {}
}
try { if (localStorage.getItem("debug-folded") === "1") foldLog(true); } catch {}
logFold.addEventListener("click", () => {
  foldLog(!log.classList.contains("folded"));
  // (looked up here: the page sets up its form and input after this runs)
  const command = document.getElementById("command");
  if (!command.closest("[inert]")) command.focus({ preventScroll: true });
});
const lines = {};
// A line that says something is wrong keeps the panel up on a phone, where it's hidden otherwise.
export function show(key, value, problem = /error|lost/.test(key)) {
  if (problem) { log.classList.add("problem"); if (log.classList.contains("folded")) foldLog(false); }
  lines[key] = value; logText.textContent = Object.entries(lines).map(([k, v]) => `${k}: ${v}`).join("\n"); }

// Without html-in-canvas or WebGPU the screen stays blank: say why, and
// point to the API.
export function notify(html) {
  if (document.getElementById("notice")) return;
  const notice = document.createElement("div");
  notice.id = "notice";
  notice.setAttribute("role", "status");
  notice.innerHTML = html + ' About <a href="https://github.com/WICG/html-in-canvas">html-in-canvas</a>.';
  document.body.append(notice);
}
