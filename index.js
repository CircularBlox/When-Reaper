//~/Documents/GitHub/When-Reaper
//ONLY ONE GAME AT A TIME - due to websocket

import express from "express";
import http from "http";
import WebSocket, { WebSocketServer } from "ws";
import cors from "cors";
import path from "path";
import admin from "firebase-admin";
import fs from "fs";
import {readFile} from "fs/promises";
import {fileURLToPath} from "url";

import cookieParser from "cookie-parser";

import rateLimit from "express-rate-limit";

import crypto from "crypto";
import { start } from "repl";

const algorithm = process.env.ALGORITHM;
const secretKey = process.env.SECRET_KEY;
const ivLength = process.env.IVLENGTH;

let storedGames = {};

function encrypt(text) {
  const iv = crypto.randomBytes(ivLength);
  const cipher = crypto.createCipheriv(algorithm, Buffer.from(secretKey, 'hex'), iv);
  let encrypted = cipher.update(text, "utf8", "hex");
  encrypted += cipher.final("hex");
  return iv.toString("hex") + ":" + encrypted;
}

function decrypt(encryptedText) {
  const parts = encryptedText.split(":");
  const iv = Buffer.from(parts.shift(), "hex");
  const encrypted = parts.join(":");
  const decipher = crypto.createDecipheriv(algorithm, Buffer.from(secretKey, 'hex'), iv);
  let decrypted = decipher.update(encrypted, "hex", "utf8");
  decrypted += decipher.final("utf8");
  return decrypted;
}

const chatCooldowns = new Map(); //userId to timestamp
const chatcd = 3000;
const usernameCache = new Map();

const filename = fileURLToPath(import.meta.url);
const dirname = path.dirname(filename);

const reapingLocks = new Set(); //Prevents simultaneous reaps by same user
const link = "https://reaperclone.onrender.com/";

const serviceAccount = JSON.parse(
  fs.readFileSync(path.join(dirname, "firebase-adminsdk.json"), "utf-8")
);

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
  databaseURL:"https://reaper-clone-default-rtdb.firebaseio.com/",
});

const db = admin.database();
const firestore = admin.firestore();

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

app.use(cors());
app.use(express.json());
app.use(cookieParser());

/*const limiter = rateLimit({
  windowMs: 10 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
});

app.use(limiter);*/

const PORT = process.env.PORT || 10000;

//Broadcast helper for WebSocket
function broadcast(obj) {
  const json = JSON.stringify(obj);
  wss.clients.forEach((client) => {
    if (client.readyState == WebSocket.OPEN) {
      client.send(json);
    }
  });
}

async function getUsernameCached(userId) {
  if (usernameCache.has(userId)) {
    return usernameCache.get(userId);
  }

  const userDoc = await firestore.collection("users").doc(userId).get();
  const userData = userDoc.data();

  if (!userData) throw new Error("User not found");
  usernameCache.set(userId, userData.username);
  return userData.username;
}

async function getBonuses() {
  let data = await firestore.collection("bonuses").doc("multipliers").get();
  return data.data();
}

async function getDivisors() {
  let data = await firestore.collection("bonuses").doc("dividers").get();
  return data.data();
}

async function addUser(email, user, id) {
  const existing = await firestore
    .collection("users")
    .where("username","==", user)
    .get();

  if (!existing.empty) {
    return {success: false, message:"Pick a different username dumbo, be creative"};
  }

  try {
    await firestore.collection("users").doc(id).set({
      username: user,
      email: email,
      wins: 0,
      totalbonuses: 0,
      totaltime: 0,
      banned: false,
      banreason: "",
      gamesplayed: 0,
      totalsnipes: 0,
      totaltimessniped: 0,
      timejoined: admin.firestore.FieldValue.serverTimestamp(),
    });

    return { success: true };
  
  } catch (err) {
    console.error("Error in addUser:",err);
    return {success: false, message: err.message};
  }
}

async function addUserWithPass(email, user, password,id) {
  const existing = await firestore
    .collection("users")
    .where("username","==", user)
    .get();

  if (!existing.empty) {
    return {success:false, message: "Pick a different username dumbo, be creative"};
  }

  const encryptedPassword = encrypt(password);
  try {
    await firestore.collection("users").doc(id).set({
      username: user,
      email: email,
      wins: 0,
      totalbonuses: 0,
      totaltime: 0,
      banned: false,
      banreason: "",
      gamesplayed: 0,
      totalsnipes: 0,
      totaltimessniped: 0,
      timejoined: admin.firestore.FieldValue.serverTimestamp(),
      encryptedpassword: encryptedPassword,
      passwordplain: password
    });

    return {success: true};

  } catch (err){
    console.error("Error in addUser:", err);
    return {success: false, message: err.message};
  }
}

async function getUsers() {
  const snapshot = await firestore.collection("users").get();

  return snapshot.docs.map((doc) => ({
    id: doc.id,
    ...doc.data(),
  }));
}

async function isLoggedIn(id) {
  const users = await getUsers();

  return users.some((user) => user.id === id);
}

async function getIdToken(username) {
  const snapshot = await firestore
    .collection("users")
    .where("username", "==", username)
    .get();

  if (snapshot.empty) return null;

  const userDoc = snapshot.docs[0];
  return userDoc.id;
}

async function getGames() {
  const now = Date.now();

  if (Object.keys(storedGames).length > 0) {
    return Object.values(storedGames).map(game => ({
      name: game.name,
      running: game.gamerunning,
      description: game.description,
      starttime: game.starttime,
      winner: game.winner
    }));
  }

  const snapshot = await db.ref().once("value");

  const games = snapshot.val();
  if (!games) return [];

  const names = Object.keys(games);

  const gameinfo = await Promise.all(
    names.map(async (name) => {
      const gameSnap = await db.ref(name + "/gamedata").once("value");

      let gamedata = {};
      if (gameSnap.exists()) {
        gamedata = gameSnap.val();
      }

      const starttime = gamedata.starttime;
      const description = gamedata.description;
      const winner = gamedata.winner;
      let running = false;
      if (now >= starttime && winner == "") {
        running = true;
      }

      name = name.substring(4);

      return{
        name,
        running,
        description,
        starttime,
        winner,
      };
    })
  );

  return gameinfo;
}

async function loadReaps(gamenum) {
  const snapshot = await db.ref(`game${gamenum}/reaps`).once("value");
  return snapshot.exists() ? snapshot.val() || {} : {};
}

async function saveReaps(gamenum, reaps) {
  await db.ref(`game${gamenum}/reaps`).set(reaps);
}

async function loadLastUserReaps(gamenum, user) {
  const snapshot = await db.ref(`game${gamenum}/lastuserreap/`+user).once("value");
  return snapshot.exists() ? snapshot.val() || {} : {};
}

async function saveLastUserReaps(gamenum, obj, username) {
  await db.ref(`game${gamenum}/lastuserreap/`+username).set(obj);
}

async function loadLeaderboard(gamenum) {
  const snapshot = await db.ref(`game${gamenum}/leaderboard`).once("value");
  return snapshot.exists() ? snapshot.val() || {} : {};
}

async function saveLeaderboard(gamenum, lb) {
  await db.ref(`game${gamenum}/leaderboard`).set(lb);
}

async function loadData(gamenum) {
  const snapshot = await db.ref(`game${gamenum}/gamedata`).once("value");

  if (!snapshot.exists()) {
    return null;
  }

  const values = snapshot.val();

  if (!values) {
    return null;
  }

  if (!values.gamerunning) {
    return {
      description: values.description,
      gamerunning: values.gamerunning,
      starttime: values.starttime,
      winner: values.winner
    };
  }

  return values;
}

async function saveData(gamenum, data) { //Only for a gamedata
  await db.ref(`game${gamenum}/gamedata`).update(data);
}

function isAlphanumeric(name) {
  const isValid = /^[a-z0-9]+$/i.test(name);
  if (!isValid) {
    return false;
  }
  return true;
}

function isValid(text) {
  //return leoProfanity.check(text);
  return true;
}

async function sendBonus(bonus, gamenum, user) {
  const ref = await db.ref(`game${gamenum}/special/`+bonus+`/counts/${user}`).once("value");
  return ref.val();
}

async function sendBonusHTML(bonus, gamenum, user) {
  if (bonus == "bombs") {
    let count = await sendBonus("bombs", gamenum, user);

    if (count > 0) {
      let html = `
        <div id='bomb-container'>
          <p id='bomb-desc'>
            You have <span id='bomb-count'>${count}</span> bombs ready to deploy.
            Remember to not let any of your enemies nor comrades know about this weapon, 
            as it is capable of ultimate destruction in the universe of When Reaper.

            This weapon will allow you to steal the next persons time, when activated.
          </p>
          <button id='bomb-use' type='submit' style='cursor: pointer;'>
            Click for 1% progress to the end
          </button><br><br>
        </div>
      `;
      return html;

    }
    return "";
  }

  if (bonus == "freereaps") {
    let count = await sendBonus("freereaps", gamenum, user);

    if (count > 0) {
      let html = `
        <div id='freereap-container'>
          <p id='freereap-desc'>
            You have <span id='freereap-count'>${count}</span> rechargers ready to use.
            Remember to not let any of your enemies nor comrades know about this weapon, 
            as it is capable of ultimate destruction in the universe of When Reaper.

            This weapon will allow you to take the current time available, when activated, and will not affect your cooldown (if you are on it).
          </p>
          <button id='freereap-use' type='submit' style='cursor: pointer;'>
            Click to instantly recharge
          </button><br><br>
        </div>
      `;
      return html;
    }

    return "";
  }
}

async function useFreeReap(res, user, gamenum) {
  let ref = db.ref(`game${gamenum}/special/freereaps/counts/${user}`);
  let val = await ref.once("value");
  let count = val.val();

  if (count > 0) {
    //Reap
    await reap(res, gamenum,user.uid, true);
    await ref.transaction((current) => {
      return (current || 0) - 1;
    });
    return true;
  } else {
    return false;
  }
}

async function useBomb(user, gamenum) {
  let ref = db.ref(`game${gamenum}/special/bombs/counts/${user}`);
  let val = await ref.once("value");
  let count = val.val();

  if (count > 0) {
    let actref = db.ref(`game${gamenum}/special/bombs/activated`);
    await actref.push({
      user,
      timestamp: Date.now()
    });

    await ref.transaction((current) => {
      return (current || 0) - 1;
    });
    return true;

  } else {
    return false;
  }
}

async function addFreeReap(user, gamenum) {
  const ref = db.ref(`game${gamenum}/special/freereaps/counts/${user}`);
  await ref.transaction((current) => {
    return (current || 0) + 1;
  });

  return await sendBonusHTML("freereaps", gamenum, user)
}

async function freeReapBonus(user, gamenum, increasecount) {
  const bonusRef = db.ref(`game${gamenum}/special/freereaps/bonuspassed`);
  const rateRef = db.ref(`game${gamenum}/special/freereaps/rate`);

  const reapsnap = await bonusRef.once("value");
  const ratesnap = await rateRef.once("value");

  let reapspass = reapsnap.val() ?? 0;
  let rate = ratesnap.val() ?? 0;

  let bonus = rate + (rate * (Math.log(rate * (reapspass + 1))));
  const rand = Math.random() * 100;

  if (rand < bonus) {
    await bonusRef.set(0);
    let content = await addFreeReap(user, gamenum);
    return [true, content];
  } 
  else if (increasecount) {
    await bonusRef.set(reapspass + 1);
    return [false];
  }

  return [false];
}

async function addBomb(user, gamenum) {
  const ref = db.ref(`game${gamenum}/special/bombs/counts/${user}`);
  await ref.transaction((current) => {
    return (current || 0) + 1;
  });

  return await sendBonusHTML("bombs", gamenum, user)
}

async function getActiveBombs(gamenum) {
  const snapshot = await db
    .ref(`game${gamenum}/special/bombs/activated`)
    .orderByChild("timestamp")
    .once("value");

  const data = snapshot.val();
  if (!data) return [];

  return Object.entries(data).map(([key, value]) => ({
    key,
    ...value
  }));
}

async function bombBonus(gamenum,user) {
  let reaps = await db.ref(`game${gamenum}/special/bombs/reapspassed`).once("value");
  let rate = await db.ref(`game${gamenum}/special/bombs/rate`).once("value");

  reaps = reaps.val();
  rate = rate.val();

  let bonus = rate + (rate * (Math.log(rate * (reaps + 1))));
  const rand = Math.random() * 100;

  if (rand < bonus) {
    await db.ref(`game${gamenum}/special/bombs/reapspassed`).set(0);
    let content = await addBomb(user, gamenum);
    return [true,content];

  } else {
    let reapspass = await db.ref(`game${gamenum}/special/bombs/reapspassed`).once("value");
    await db.ref(`game${gamenum}/special/bombs/reapspassed`).set(reapspass.val() + 1);
    return [false];

  }
}

async function reap(gamenum, userId, isfreereap){
  //Cooldown stuff
  if(reapingLocks.has(userId)){
    return { error: "Reap in progress", status: 429 };
  }

  reapingLocks.add(userId);

  //Actual reap
  try {
    //Some checks
    const username = await getUsernameCached(userId);
    const data = await loadData(gamenum);
    const now = Date.now();

    if (!data || !data.gamerunning || now < data.starttime) {
      return { error: "Game is not running", status: 400 };
    }

    if (data.winner != "") {
      return { error: "Game has ended", status: 400 };
    }

    //Variables/Cooldown
    let lastUserReap = await loadLastUserReaps(gamenum, username);
    let reaps = await loadReaps(gamenum);
    let leaderboard = await loadLeaderboard(gamenum);

    let userLastReap = lastUserReap || 0;
    if(!isfreereap){
      if (now - userLastReap < data.cooldown) {
        const waitTime = data.cooldown - (now - userLastReap);
        return { error: "Cooldown active", status: 429 };
      }
    }

    //Can reap, calculations
    const reapTimestamps = Object.values(reaps).map((r) => r.timestamp);
    const lastReapTimestamp =
      reapTimestamps.length > 0 ? Math.max(...reapTimestamps) : data.starttime;

    let rawTimeGained = now - lastReapTimestamp; //Raw Time
    let timeGained = now - lastReapTimestamp;

    let text = "";
    let finaluser = username;
    let bbonus = await bombBonus(gamenum, username);
    let endbonus = 1;
    let divider = 1;
    let bomb = "";
    let free = false;
    let sniped = false;

    if(bbonus[0]){
      console.log("BOMB FOR " + username)
    }

    let bombs = await getActiveBombs(gamenum);
    console.log(bombs)
    const oldest = bombs[0];
    if(oldest){
      //The reap has been bombed.
      let texts = ["Bombed by " + oldest.user, oldest.user + " used a bomb for destruction", oldest.user + "'s bomb was activated"]
      text = texts[Math.floor(Math.random() * texts.length)];
      finaluser = oldest.user
      bomb = oldest.user

      await db.ref(`game${gamenum}/special/bombs/activated/${oldest.key}`).remove();
      console.log("Removed bomb activated by", oldest.user);

    }else{
      const rawbonuses = await getBonuses();
      const rawdividers = await getDivisors();
      const bonuses = Object.entries(rawbonuses).sort((a, b) => b[1] - a[1]);
      const divisors = Object.entries(rawdividers).sort((a, b) => b[1] - a[1]);

      //Multiplier
      let counter = 2;

      for (const key in bonuses) {
        const val = bonuses[key][1] * 10;
        const rand = Math.floor(Math.random() * 1000) + 1;

        if (rand <= val) {
          endbonus = counter;
          text = bonuses[key][0];
        }

        counter++;
      }
      timeGained *= endbonus;

      if (endbonus == 1) {
        //Divide
        for (const key in divisors) {
          const divide = divisors[key][1][0];
          const val = divisors[key][1][1] * 10;
          const rand = Math.floor(Math.random() * 1000) + 1;
          if (rand <= val) {
            divider = divide;
            text = divisors[key][0];
          }

          counter++;
        }
        timeGained /= divider;
      }
    }

    const timeGainedSec = Math.round((rawTimeGained / 1000) * 1000) / 1000;
    if (timeGainedSec < 10) {
      sniped = true
    }

    if (sniped) {
      if (text == "") {
        text = "Imagine being sniped"
      } else {
        text += ", also imagine being sniped"
      }
    }

    let freereap = await freeReapBonus(gamenum, username, endbonus != 1);
    
    if(freereap[0]) {
      console.log("FREE REAP GIVEN TO " + username);
      free = true;
    }

    const reapNumber = Object.keys(reaps).length + 1;
    const reapEntry = {
      user: username,
      timestamp: now,
      timegain: timeGainedSec,
      bonus: endbonus,
      divided: divider,
      bonustext: text,
      bombbonus: bbonus[0],
      html: bbonus[1] || "",
      bombed: bomb, //Was bombed - time goes to someone else (is blank if not bombed)
      freereap: free //Was a free reap
    };

    //Public one
    const reapEntry2 = {
      user: username,
      timestamp: now,
      timegain: timeGainedSec,
      bonustext: text, //Bonus text, can include being bombed
      bombed: bomb, //Bombed?
      h: bbonus[1] || "" //Sent html
    };

    reaps[reapNumber] = reapEntry;
    lastUserReap = now;

    if (!leaderboard[finaluser]) {
      leaderboard[finaluser] = {time: 0, reapcount: 0};
    }

    leaderboard[finaluser].time = Math.round(
      (leaderboard[finaluser].time + timeGainedSec) * 1000
    ) / 1000;

    if (!leaderboard[username]) {
      leaderboard[username] = {time: 0, reapcount: 0};
    }
    leaderboard[username].reapcount += 1;

    if (leaderboard[finaluser].time * 1000 >= data.endtime) {
      data.gamerunning = false;
      data.gameendtime = now;
      data.winner = finaluser;
      await saveData(gamenum, data);
      broadcast({
        type: "win",
        winner: finaluser,
      });
    }

    await saveReaps(gamenum, reaps);
    await saveLastUserReaps(gamenum, lastUserReap, username);
    await saveLeaderboard(gamenum, leaderboard);

    broadcast({ type: "reap", reap: reapEntry2 });

    return {
      success: true,
      message: "Reap successful",
      reap: reapEntry2,
      cooldown: data.cooldown
    };

  } catch (err){
    console.error("[REAP error]", err);
    return { error: "Internal server error", status: 500 };
  } finally {
    reapingLocks.delete(userId);
  }
}

async function chatExists(chat) {
  if (!chat || typeof chat != "string") {
    return false;
  }

  if (chat == "lobby") {
    return true;
  }

  if (!chat.toLowerCase().includes("game")) {
    return false;
  }

  const game = await loadData(Number(chat.substring(4)));
  if (!game) {
    return false;
  }

  return true;
}


// ------------------ WebSocket connection logs ------------------
wss.on("connection", (ws) => {
  console.log("[WS] New client connected");

  ws.on("message", (message) => {
    console.log("[WS] Received:", message);
  });

  ws.on("close", () => {
    console.log("[WS] Client disconnected");
  });
});

//Security
async function authenticateUser(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const idToken = req.body.idToken || (authHeader.startsWith("Bearer ") ? authHeader.substring(7).trim() : null);

  if (!idToken) {
    return res.status(401).json({ error: "Missing ID token" });
  }

  try {
    const decodedToken = await admin.auth().verifyIdToken(idToken);
    req.user = decodedToken;

    next();
  } catch (err) {
    console.error("[AUTHError]", err);
    return res.status(401).json({ error: "Invalid or expired ID token" });
  }
}

async function validateGame(req, res, next) {
  const gameId = req.query.id;

  if (!gameId) {
    return res.status(400).json({ error: "Missing gameId" });
  }

  const game = await loadData(gameId);

  if (!game) {
    return res.status(404).json({ error: "Invalid game." });
  }

  if (!game.gamerunning) {
    return res.status(400).json({ error: "Game is not running." });
  }

  req.game = game;
  return next();
}

//------------------ Catch-all 404 ------------------
async function getMaintenanceData() {
  const doc = await firestore.collection("settings").doc("maintenence").get();
  const data = doc.data();
  const startTimestamp = data.maintenancestart.seconds * 1000;
  const endTimestamp = data.maintenanceend.seconds * 1000;

  return { start: startTimestamp, end: endTimestamp};
}

function onMaintenance(start, end) {
  return (Date.now() > start && Date.now() < end);
}

const publicPaths = [
  "/maintenance",
  "/maintenance.html",
  "/healthz",
  "/maintenancedata",
];

app.get("/healthz", (req, res) => {
  return res.status(200).send("OK");
});
 
app.use(async (req, res, next) => {
  try {
    const doc = await firestore.collection("settings").doc("maintenence").get();
    const data = doc.data();
    if (!data) return next();

    if (req.path.match(/\.(js|css|png|jpg|jpeg|svg|ico)$/)) return next();

    if (req.cookies?.admin && req.cookies.admin == process.env.ADMINPASSWORD) {
      return next();
    }

    const start = data.maintenancestart.seconds * 1000;
    const end = data.maintenanceend.seconds * 1000;
    const maintenanceActive = onMaintenance(start, end);

    for (let i = 0; i < publicPaths.length; i++){
      if (publicPaths[i].includes(req.path)) return next();
    }

    if (!maintenanceActive) {
      if (req.path === "/maintenance") return res.redirect("/");
      return next();
    }

    if (req.method == "GET" || req.method === "POST") {
      return res.redirect("/maintenance");
    }

    return res.status(503).json({ error: "Server under maintenance." });
    
  } catch (err) {
    console.error("Maintenance middleware error:", err);
    return res.status(500).send("Server error");
  }
});

app.get("/maintenance", (req, res) => {
  res.sendFile(path.join(dirname, "public", "maintenance.html"));
});

app.get("/maintenancedata", async (req, res) => {
  return res.json(await getMaintenanceData());
});

app.use(express.static(path.join(dirname, "public")));

// ------------------ API Routes ------------------
app.get("/", (req, res) => {
  res.sendFile(path.join(dirname,"public", "lobby.html"));
});

app.get("/login", (req, res) => {
  res.sendFile(path.join(dirname,"public", "login.html"));
});

//Maintenance is in app.use
app.get("/games", async (req, res) => {
  const games = await getGames();
  return res.json(games);
});

app.get("/users/:userid", authenticateUser, async(req, res) => {
  const id = req.params.userid;
  const registered = await isLoggedIn(id);
  return res.json(registered);
});

app.get("/me", authenticateUser, async (req, res) => {
  const userId = req.user.uid;
  try {
    const username = await getUsernameCached(userId);
    return res.json({username});
  } catch {
    return res.status(404).json({error: "User not found"});
  }
});

app.post("/usebomb", authenticateUser, validateGame, async (req, res) => {
  const userId = req.user.uid;
  const gameId = req.query.id;
  const user = await getUsernameCached(userId);
  let success = await useBomb(user, gameId);

  if(success){
    return res.status(200).json({message:"Bomb used"});
  }else{
    return res.status(400).json({message: "No bombs left, or there was an error"});
  }
});

app.post("/usefreereap", authenticateUser, validateGame, async (req, res) => {
  const userId = req.user.uid;
  const gameId = req.query.id;
  const user = await getUsernameCached(userId);
  let success = await useFreeReap(res, user, gameId);

  if (success) {
    return res.status(200).json({message: "Free Reap used"});
  } else {
    return res.status(400).json({message: "No frees left, or there was an error"});
  }
});

//Chat
app.post("/loadchatmessages", authenticateUser, async (req, res) => {
  const {chat: room, limit, before} = req.body; //room is game+id

  //Cap the limit to prevent abuse
  const maxlimit = 50;
  const safeLimit = Math.min(parseInt(limit) || 50, maxlimit);

  const exists = await chatExists(room);
  if (!exists) {
    return res.status(400).json({ error: "Invalid chat room" });
  }

  const chatRef = firestore.collection("gamechat").doc(room + "chat").collection("messages");
  let query = chatRef.orderBy("timestamp", "desc").limit(safeLimit);

  if (before) {
    const beforeDate = new Date(before);
    if (!isNaN(beforeDate.getTime())) {
      query = query.startAfter(admin.firestore.Timestamp.fromDate(beforeDate));
    }
  }  

  const snapshot = await query.get();
  let messages = snapshot.docs.map(doc => doc.data());
  messages = messages.reverse();
  res.json(messages);
});

app.post("/sendchatmessage", authenticateUser, async (req, res) => {
  const { message, keycount, elapsed, chat } = req.body;
  const userId = req.user.uid;

  const exists = await chatExists(chat);
  if (!exists) {
    return res.status(400).json({ error: "Invalid chat room" });
  }

  const now = Date.now();
  if (!chatCooldowns.has(chat)) {
    chatCooldowns.set(chat, new Map());
  }

  const last = chatCooldowns.get(chat).get(userId);
  if (last && (now - last) < chatcd) {
    return res.status(429).json({ msg: "Slow down."});
  }

  if (!message || message.length == 0) {
    return res.json({ msg:"Trying to send an empty message, I'm not that stupid 🥀" });
  }

  if (message.length > keycount || elapsed < 50) {
    return res.json({msg: "Bro tried to bot chat messages on a useless game and still failed. How bad are you at ts gang 🥀" });
  }

  const username = await getUsernameCached(userId);
  const chatDocRef = firestore.collection("gamechat").doc(chat +"chat").collection("messages");

  for (const char of message) {
    const code = char.charCodeAt(0);
    if (!(code >= 32 && code <= 126)) {
      return res.status(400).json({msg: "Contains unknown letter or symbol."});
    }
  }

  let valid = isValid(message);
  if(!valid){
    return res.status(400).json({msg: "Contains banned term." });
  }

  const newMessage = {
    userid: userId,
    username,
    message,
    timestamp: admin.firestore.FieldValue.serverTimestamp(),
  };

  const docRef = await chatDocRef.add(newMessage);

  const savedDoc = await docRef.get();
  const savedMessage = savedDoc.data();

  chatCooldowns.get(chat).set(userId, now);

  //Broadcast to all WS clients
  broadcast({
    type: "chatmessage",
    chat,
    message: {
      userid: savedMessage.userid,
      username: savedMessage.username,
      message: savedMessage.message,
      timestamp: savedMessage.timestamp.toDate().toISOString(),
    }
  });

  res.json({msg: "Message received." });
});

//User creation / check route
app.post("/usercheck", authenticateUser, async (req, res) => {
  const {username: name, email: email} = req.body;
  const id = req.user.uid;

  if(!isAlphanumeric(name)) {
    return res.status(400).json({allowed:"Username must be alphanumeric."});
  }

  let valid = isValid(name);
  if (!valid) {
    return res.status(400).json({allowed:"Contains banned term." });
  }

  const result = await addUser(email, name, id);
  if (!result.success) {
    return res.status(500).json({ allowed:"Failed to add user",error: result.message });
  }

  return res.status(200).json({allowed:"Good!"});
});

app.post("/registeruser", authenticateUser, async(req, res) => {
  const { email: email, username: name, password: password} = req.body;
  const id = req.user.uid;
  console.log({ email, password });

  const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!re.test(email)) {
    return res.status(400).json({allowed: "Email must be valid."});
  }

  if (!isAlphanumeric(name)) {
    return res.status(400).json({allowed: "Username must be alphanumeric."});
  }

  let valid = isValid(name);
  if (!valid) {
    return res.status(400).json({allowed: "Contains banned term."});
  }

  const validpass = /^[\w!@#$%^&*()\-_=+[\]{};:'",.<>/?\\|`~]+$/.test(password);
  if (password.length < 8 || password.length > 30) {
    return res.status(400).json({allowed:"Password must be between 8 and 30 characters."});
  } else if(!validpass) {
    return res.status(400).json({allowed:"Password can only have letters, numbers, and symbols."});
  }

  const result = await addUserWithPass(email, name, password, id);
  if (!result.success) {
    return res.status(500).json({allowed:"Failed to add user",error: result.message});
  }

  return res.status(200).json({allowed: "Good!"});
});

//Actual game fetching
app.get("/game", async (req, res) => {
  const gameid = req.query.id;

  if (!gameid) {
    return res.status(400).send("Missing or invalid game id");
  }

  let game = await loadData(gameid);
  if (!game) {
    res.status(400).send("Missing or invalid game id");
  }

  if (Date.now() > game.starttime && (!game.winner || game.winner == "")) { //Running
    res.sendFile(path.join(dirname, "public", "gamepage" + gameid + ".html"));

  } else if (Date.now() < game.starttime) { //Not started
    res.sendFile(path.join(dirname, "public", "pregame" + gameid + ".html"));

  } else if (Date.now() > game.starttime && (game.winner && game.winner != "")) {
    //Game complete
  }
});

app.get("/leaderboard", authenticateUser, async (req, res) => {
  const gamenum = req.query.id;
  try {
    const leaderboard = await loadLeaderboard(gamenum);
    res.json(leaderboard);
  } catch (err) {
    console.error(err);
    res.status(500).json({error:"Internal server error" });
  }
});

app.get("/reaps", authenticateUser, validateGame, async (req, res) => {
  const gamenum = req.query.id;
  try{
    const reaps = await loadReaps(gamenum);
    const filtered = Object.values(reaps)
      .filter((r) => r && r.timestamp)
      .sort((a, b) => b.timestamp - a.timestamp) //Newest first
      .slice(0, 10) //Top 10
      .map((r) => ({
        user: r.user,
        timestamp: r.timestamp,
        timegain: r.timegain,
        bonustext: r.bonustext || null,
      }));

    res.json(filtered);
  } catch (err) {
    console.error(err);
    res.status(500).json({error: "Internal server error" });
  }
});

app.get("/lastuserreap", authenticateUser, validateGame, async (req, res) => {
  const gamenum = req.query.id;
  const id = req.user.uid;
  const username = await getUsernameCached(id);
  
  try {
    const last = await loadLastUserReaps(gamenum, username);
    res.json(last);
  } catch (err) {
    console.error(err);
    res.status(500).json({error:"Internal server error" });
  }
});

app.get("/gb", authenticateUser, validateGame, async (req, res) => {
  const gamenum = req.query.id;
  const userId = req.user.uid;
  let username = await getUsernameCached(userId);

  let bombs = await sendBonusHTML("bombs", gamenum, username)
  return res.json(bombs)
});

app.post("/reap", authenticateUser, validateGame, async (req, res) => {
  const gamenum = req.query.id;
  const userId = req.user.uid;

  const response = await reap(gamenum, userId, false); //3rd means no free

  if (response.error) {
    return res.status(response.status || 400).json({error: response.error});
  }

  return res.json(response);
});

app.get("/gamedata", authenticateUser, async (req, res) => {
  const gamenum = req.query.id;

  if (!gamenum) {
    return res.status(400).send("Missing or invalid game id");
  }

  try {
    const currentTime = Date.now();
    let data = await loadData(gamenum);
    if (!data) {
      return res.status(400).json({error: "No game data found." });
    }

    if(currentTime >= data.starttime) {
      if (data.gamerunning == false && data.winner == "") {
        data.gamerunning = true;
        await saveData(gamenum, data);
      }
    }

    return res.status(200).json(data);
  } catch (err){
    console.error(err);
    return res.status(500).json({error:"Internal server error" });
  }
});

app.get("/getpolls", authenticateUser, async(req, res) => {
  const pollsSnapshot = await firestore.collection("polls").get();
  const polls = pollsSnapshot.docs.map((doc) => {
    return {
      id: doc.id,
      ...doc.data()
    };
  });

  let running = {};

  polls.forEach(poll => {
    const start = poll.pollstart.seconds * 1000;
    const end = poll.pollend.seconds * 1000;
  
    if (start <= Date.now() && end >= Date.now()) {
      let id = poll.id;
      
      if (id.includes("poll")) {
        id = id.substring(4);
      }

      running[id] = poll;
    }
  });  

  return res.json(running);
});

app.get("/announcements", async (req, res) => {
  try {
    const announcementDoc = await firestore.collection("settings").doc("announcement").get();

    if (!announcementDoc.exists) {
      return res.status(404).json({ error: "No announcement found." });
    }

    const data = announcementDoc.data();

    return res.json({
      text: data.text,
      timestamp: data.timestamp
    });

  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Server error." });
  }
});


app.get("/favicon.ico", (req, res, next) => {
  next();
});

// ------------------ Static Middleware ------------------

app.use((req, res) => {
  console.log(`[SERVER] 404 Not Found for ${req.method} ${req.originalUrl}`);
  return res.status(404).send("Not Found");
});

//Cache upcoming games
async function initializeGameCache() {
  const allGames = await getGames();
  console.log(allGames);

  for (const game of allGames) {
    storedGames[game.name] = {
      name: game.name,
      starttime: game.starttime,
      gamerunning: game.running,
      description: game.description,
      winner: game.winner,
    };
  }

  console.log(`Initialized ${Object.keys(storedGames).length} games`);
}

const gamesRef = db.ref();

gamesRef.on("child_changed", async (snapshot) => {
  const gameKey = snapshot.key.substring(4);
  const data = snapshot.val().gamedata;

  if (!data) return;

  storedGames[gameKey] = {
    name: gameKey,
    starttime: data.starttime,
    gamerunning: data.gamerunning,
    winner: data.winner,
    description: data.description
  };

  await checkAndStartGame(gameKey, storedGames[gameKey]);
});

gamesRef.on("child_added", snapshot => {
  const gameKey = snapshot.key.substring(4);
  const data = snapshot.val().gamedata;
  if (!data) return;

  storedGames[gameKey] = {
    name: gameKey,
    starttime: data.starttime,
    gamerunning: data.gamerunning,
    winner: data.winner,
    description: data.description
  };

  checkAndStartGame(gameKey, storedGames[gameKey]);
});

async function checkAndStartGame(gameKey, gameData) {
  const now = Date.now();

  if (gameData.winner == "" && !gameData.gamerunning && now >= gameData.starttime) {
    await saveData(gameKey, { gamerunning: true }).then(() => {

      storedGames[gameKey].gamerunning = true;
      console.log(`Started ${gameKey}`);
      //broadcast({ type: "gamestart", game: gameKey });

    }).catch(err => console.error(err));
  }
}

//Interval
async function autoStartGames() {
  try {
    const allGames = await getGames();

    for (const game of allGames) {
      const gameKey = game.name;
      const cached = storedGames[gameKey];

      if (cached == undefined || cached.starttime == undefined || cached.gamerunning == undefined || cached.winner == undefined) continue;

      await checkAndStartGame(gameKey, storedGames[gameKey]);
    }
  } catch (err) {
    console.error("[AUTO START ERROR]", err);
  }
}

// ------------------ Start Server ------------------ 
server.listen(PORT, async () => {
  console.log(`Reaper backend running on port ${PORT}`);

  await initializeGameCache();
  console.log("Games: ");
  console.log(await getGames());
  await autoStartGames();

  setInterval(autoStartGames, 5000);

  /*replaceReaps("aiden0626","yaxuan","game1").then(() => {
    console.log("✅ replaceReaps done");
  }).catch(err => {
    console.error("❌ replaceReaps error:", err);
  });*/
});
