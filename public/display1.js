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

function inject(c,q,t){
  document.getElementById(q).insertAdjacentHTML(t,c);
}

async function reaped() {
  const data = await postJSON("/reap?id=" + gamenum);

  if (!response.ok) {
    alert(data.error || "Error during reaping");
    return;
  } else {
    const index = Object.keys(reaps).length + 1;

    reaps[index] = msgData.reap;
    const user = msgData.reap.user;
    userlastreaps[user] = msgData.reap.timestamp;

    displayCooldown(Date.now());
    mostrecentreapdisplay();
  }

  if (data.reap.h && !document.getElementById("bomb-container")) {
    inject(data.reap.h,"recentreaps", "afterend")
  }

  reaps.unshift(response.reap);
  userlastreaps = response.reap.timestamp;
  mostrecentreapdisplay();
}

function displayTime(ms){
  document.getElementById("timer").innerHTML = timetoseconds(getTimeFromUnix(ms));
}

function getTimeFromUnix(ms){
  let time = ms - data.starttime;
  if (reaps && Object.keys(reaps).length > 0){
    const [_, lastreap] = reaps[0];
    time = ms - lastreap.timestamp;
  }
  return time;
}

function displayCooldown(ms){
  let cooldownleft = data.cooldown + (userlastreaps[username] || 0) - Date.now();
  document.getElementById("cd").innerHTML = "Cooldown: " + timetoseconds(cooldownleft) + " left";
}

function calcTime(){
  return data.starttime - Date.now();
}

function timetoseconds(milliseconds){
  let seconds = Math.floor(milliseconds / 1000);
  let minutes = Math.floor(seconds / 60);
  let hours = Math.floor(minutes / 60);
  let days = Math.floor(hours / 24);
  seconds %= 60;
  minutes %= 60;
  hours %= 24;
  if (days > 0){
    return (
      days +
      " days, " +
      hours +
      " hours, " +
      minutes +
      " minutes, " +
      seconds +
      " seconds"
    );
  }
  if (hours > 0){
    return hours + " hours, " + minutes + " minutes, " + seconds + " seconds";
  }
  if (minutes > 0){
    return minutes + " minutes, " + seconds + " seconds";
  }
  return seconds + " seconds";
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
    fetchJSON("gamedata?id=" + gamenum),
    fetchJSON("leaderboard?id=" + gamenum),
  ]);

  if (data.starttime < Date.now()) {
    const [reapData, lastReap] = await Promise.all([
      fetchJSON("reaps?id=" + gamenum),
      fetchJSON("lastuserreap?id=" + gamenum),
    ]);

    reaps = Object.values(reapData || {}).sort(
      (a, b) => b.timestamp - a.timestamp
    );

    userlastreaps = lastReap || 0;

    makeLeaderboard();
    mostrecentreapdisplay();
    
    const bd = await fetchJSON("gb", gamenum, user);
    if (bd) {
      inject(bd,"recentreaps","afterend");
    }
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  user = await checkAuthAndRedirect();

  const me = await fetchJSON("me");
  username = me.username;

  await pageLoad();
  setupSocket();

  document.getElementById("desc").innerHTML = data.description;

  document.addEventListener("click", async (e) => {
    if (e.target && e.target.id == "bomb-use") {
      const response = await fetchJSON("/usebomb?id=" + gamenum)
  
      if(response.ok){
        const el = document.getElementById("bomb-count");
        let val = parseInt(el.textContent);
  
        if (!isNaN(val) && val > 0) {
          el.textContent = val - 1;
          if (val - 1 <= 0) {
            document.getElementById("bomb-container").remove();
          }
        }
  
      } else {
        const err = await response.json();
        alert(err.message || "Failed to use bomb.");
      }
    }
  
    if(e.target && e.target.id == "reapbutton"){
      //if (!e.isTrusted) return;
      reaped();
    }
  });

  setInterval(async function() {
    const now = Date.now();
    if (data.winner != "" && !data.gamerunning) {
      const finalUser = data.winner;
      if (!document.getElementById("winscreen")) {
        inject(`<div id="winscreen"><h2>${finalUser} has won Game ${gamenum.substring(4)} of When Reaper.</h2><p style="font-size:16px">See you next time (in an alternate universe)!</p></div>`,"desc","afterend");
        document.getElementById("game").remove();
        document.getElementById("wait").remove();
      }
    } else {
      if (data.starttime > now) {
        const res = "Game starts in " + timetoseconds(calcTime());
        document.getElementById("timeleft").innerHTML = res;
      } else {
        document.getElementById("wait").style.display = "none";
        document.getElementById("game").style.display = "block";
        displayTime(now);
        if (now - (userlastreaps[username] || 0) < data.cooldown) {
          document.getElementById("reapstuff").style.display = "none";
          document.getElementById("cooldown").style.display = "block";
          displayCooldown(now);
        } else {
          document.getElementById("reapstuff").style.display = "block";
          document.getElementById("cooldown").style.display = "none";
        }
      }
    }
  }, 1000);
});
