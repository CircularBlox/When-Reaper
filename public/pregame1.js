import { checkAuthAndRedirect } from "./authcheck.js";

let data = null;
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

async function pageLoad() {
  [data] = await Promise.all([
    fetchJSON("gamedata?id=" + gamenum)
  ]);
}

document.addEventListener("DOMContentLoaded", async () => {
  user = await checkAuthAndRedirect();

  const me = await fetchJSON("me");
  username = me.username;

  await pageLoad();

  document.getElementById("desc").innerHTML = data.description;

  setInterval(async function() {
    const res = "Game starts in " + timetoseconds(calcTime());
    document.getElementById("timeleft").innerHTML = res;

    if (calcTime() < 0) {
        location.reload();
    }
  }, 1000);
});
