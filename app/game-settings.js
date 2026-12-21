"use strict";
const gamePanel = $("gamePanel");
const gameDefaults = {
  gameX: 100,
  gameY: 46,
  gameCount: 4,
  gameSize: 14,
  gameOpacity: 64,
  gameWidth: 322,
};
const gameInputs = all("[data-game]");
let staged;
function showGameSettings() {
  if (!state || gamePanel.open || dialog.open) return;
  staged = Object.fromEntries(
    Object.keys(gameDefaults).map((key) => [key, state.prefs[key]]),
  );
  $("gameKey").textContent = state.hotkeys.includes(3)
    ? state.prefs.keys[3]
    : "Занято · через трей";
  $("restoreKey").textContent = state.hotkeys.includes(0)
    ? state.prefs.keys[0]
    : "Кот в трее";
  $("gameTip").textContent = "В Dota 2 выбери оконный режим без рамки.";
  $("startGame").textContent =
    demo || !state.view.ready ? "Попробовать в демо" : "Включить";
  gamePanel.showModal();
  drawSettings();
}
function drawSettings() {
  const p = staged;
  for (const input of gameInputs) input.value = p[input.dataset.game];
  $("outOpacity").value = p.gameOpacity + "%";
  $("outSize").value = p.gameSize + " px";
  $("outCount").value = String(p.gameCount);
  $("outWidth").value = p.gameWidth + " px";
  const block = $("anchor");
  block.style.width = Math.min(100, (p.gameWidth / screen.width) * 100) + "%";
  block.style.height =
    Math.min(
      100,
      (((Math.ceil(p.gameSize * 1.4) * 2 + 4) * p.gameCount + 12) /
        screen.height) *
        100,
    ) + "%";
  block.style.left = p.gameX + "%";
  block.style.top = p.gameY + "%";
  block.style.transform = "translate(-" + p.gameX + "%, -" + p.gameY + "%)";
  const lines = $("sampleLines");
  lines.style.width = p.gameWidth + "px";
  lines.style.opacity = p.gameOpacity / 100;
  lines.style.fontSize = p.gameSize + "px";
  lines.replaceChildren(
    ...examples.slice(-p.gameCount).map(([who, text]) => {
      const row = el("div");
      row.append(el("bdi", who), "  " + text);
      return row;
    }),
  );
}
for (const input of gameInputs) {
  input.oninput = () => {
    staged[input.dataset.game] = Number(input.value);
    drawSettings();
  };
  input.onchange = () => prefs({ [input.dataset.game]: Number(input.value) });
}
const field = $("field");
function place(x, y) {
  staged.gameX = Math.max(0, Math.min(100, Math.round(x)));
  staged.gameY = Math.max(0, Math.min(100, Math.round(y)));
  drawSettings();
}
function savePoint() {
  prefs({ gameX: staged.gameX, gameY: staged.gameY });
}
field.onpointerdown = (e) => {
  if (e.button !== 0) return;
  field.setPointerCapture(e.pointerId);
  const r = field.getBoundingClientRect(),
    a = $("anchor").getBoundingClientRect();
  const dx = e.target === $("anchor") ? e.clientX - a.left : a.width / 2,
    dy = e.target === $("anchor") ? e.clientY - a.top : a.height / 2;
  field.onpointermove = (ev) =>
    place(
      ((ev.clientX - r.left - dx) / Math.max(1, r.width - a.width)) * 100,
      ((ev.clientY - r.top - dy) / Math.max(1, r.height - a.height)) * 100,
    );
  field.onpointermove(e);
  field.onlostpointercapture = () => {
    field.onpointermove = null;
    savePoint();
  };
};
field.onkeydown = (e) => {
  const shift = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  }[e.key];
  if (!shift) return;
  e.preventDefault();
  const step = e.shiftKey ? 1 : 5;
  place(staged.gameX + step * shift[0], staged.gameY + step * shift[1]);
  savePoint();
};
$("resetGame").onclick = () => {
  staged = { ...gameDefaults };
  drawSettings();
  prefs(staged);
};
$("startGame").onclick = async () => {
  if (!state.view.ready && !demo) toggleDemo();
  if (demo) await syncGameDemo();
  gamePanel.close();
  await run("game");
};
$("game").onclick = $("gameSettings").onclick = showGameSettings;
