"use strict";
// This window is read-only. No Studio bridge or outbound IPC.
const { ipcRenderer } = require("electron");
ipcRenderer.on("lines", (_, { rows, size, opacity }) => {
  const box = document.getElementById("lines");
  box.style.fontSize = size + "px";
  box.style.opacity = opacity / 100;
  box.replaceChildren(
    ...rows.map(({ author, text }) => {
      const row = document.createElement("div"),
        name = document.createElement("bdi");
      name.textContent = author;
      row.append(name, "  " + text);
      return row;
    }),
  );
});
