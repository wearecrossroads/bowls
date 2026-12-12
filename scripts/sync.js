import { syncFromEspn } from "../src/espn.js";
console.log("games stored:", await syncFromEspn());
