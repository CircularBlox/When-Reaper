import { checkAuthAndRedirect } from "./authcheck.js";

let data = null;
let leaderboard = null;
let reaps = null;
let userlastreaps = null;
let user = null;
let username = null;

const link = "https://reaperclone.onrender.com/";
const gamenum = 1;

async function fetchJSON(path) {
  const idToken = await user.getIdToken();
  const res = await fetch(link + path, {
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
  return await res.json();
}

async function postJSON(path, body) {
  const idToken = await user.getIdToken();
  const res = await fetch(link + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(body),
  });
  return await res.json();
}

function makeLeaderboard() {
  if (data.starttime > Date.now()) return;

  const parent = document.getElementById("game");
  parent.innerHTML = "";

  const table = document.createElement("table");
  table.id = "lbtable";
  table.border = "1";
  table.style.tableLayout = "fixed";

  const headers = ["Rank", "Username", "Time", "Reaps", "Average"];
  const colWidths = ["1ch", "5ch", "3ch", "1ch", "2ch"];

  const thead = document.createElement("thead");
  const trow = document.createElement("tr");

  headers.forEach((text, i) => {
    const th = document.createElement("th");
    th.textContent = text;
    th.style.padding = "4px";
    th.style.width = colWidths[i];
    trow.appendChild(th);
  });

  thead.appendChild(trow);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");

  const entries = Object.entries(leaderboard || {});
  entries.sort((a, b) => b[1].time - a[1].time);

  entries.forEach(([name, stats], i) => {
    const tr = document.createElement("tr");
    tr.className = "lb-entry";

    tr.appendChild(cell(i + 1));
    tr.appendChild(cell(name));
    tr.appendChild(cell(stats.time.toFixed(3)));
    tr.appendChild(cell(stats.reapcount));
    tr.appendChild(cell((stats.time / stats.reapcount).toFixed(3)));

    tbody.appendChild(tr);
  });

  table.appendChild(tbody);
  parent.appendChild(table);

  function cell(content) {
    const td = document.createElement("td");
    td.textContent = content;
    td.style.padding = "4px";
    td.style.whiteSpace = "nowrap";
    return td;
  }
}

function mostrecentreapdisplay() {
  if (!reaps || reaps.length === 0) return;

  for (let i = 0; i < Math.min(reaps.length, 10); i++) {
    const reap = reaps[i];
    const element = document.getElementById(i + 1);
    if (!element) continue;

    const date = new Date(reap.timestamp);
    const formatted = date.toLocaleString();

    let text = reap.user + " reaped at " + formatted + " and gained " + timetoseconds(reap.timegain * 1000);

    if (reap.bonustext) {
      text += " " + reap.bonustext;
    }

    element.innerHTML = text;
  }
}

async function reaped() {
  const response = await postJSON("/reap?id=" + gamenum);

  if (response.error) {
    alert(response.error);
    return;
  }

  reaps.unshift(response.reap);
  userlastreaps = response.reap.timestamp;
  mostrecentreapdisplay();
}

function timetoseconds(ms) {
  let s = Math.floor(ms / 1000);
  let m = Math.floor(s / 60);
  let h = Math.floor(m / 60);
  let d = Math.floor(h / 24);

  s %= 60;
  m %= 60;
  h %= 24;

  if (d > 0) return `${d}d ${h}h ${m}m ${s}s`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function setupSocket() {
  const socket = new WebSocket(
    "wss://reaperclone.onrender.com?game=" + gamenum
  );

  socket.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);

    if (msg.type == "reap") {
      reaps.unshift(msg.reap);
      mostrecentreapdisplay();
      makeLeaderboard();
    }

    if (msg.type == "win") {
      data.winner = msg.winner;
      data.gamerunning = false;
    }
  });

  socket.addEventListener("close", () => {
    const banner = document.createElement("p");
    banner.innerHTML =
      "<b>Connection lost. Please refresh.</b>";
    document.body.appendChild(banner);
  });
}

async function pageLoad() {
  [data, leaderboard] = await Promise.all([
    fetchJSON("/gamedata?id=" + gamenum),
    fetchJSON("/leaderboard?id=" + gamenum),
  ]);

  if (data.starttime < Date.now()) {
    const [reapData, lastReap] = await Promise.all([
      fetchJSON("/reaps?id=" + gamenum),
      fetchJSON("/lastuserreap?id=" + gamenum),
    ]);

    reaps = Object.values(reapData || {}).sort(
      (a, b) => b.timestamp - a.timestamp
    );

    userlastreaps = lastReap || 0;

    makeLeaderboard();
    mostrecentreapdisplay();
  }
}


document.addEventListener("DOMContentLoaded", async () => {
  user = await checkAuthAndRedirect();

  const me = await fetchJSON("/me");
  username = me.username;

  await pageLoad();
  setupSocket();

  document.getElementById("desc").innerHTML = data.description;

  document.getElementById("reapbutton").addEventListener("click", (e) => {
      if (!e.isTrusted) return;
      reaped();
    });

  setInterval(() => {
    if (data.winner && !data.gamerunning && !document.getElementById("winscreen")) {
      const div = document.createElement("div");
      div.id = "winscreen";
      div.innerHTML = `
        <h2>${data.winner} has won Game ${gamenum} of When Reaper.</h2>
        <p>See you next time.</p>
      `;
      document.body.appendChild(div);
    }
  }, 1000);
});
