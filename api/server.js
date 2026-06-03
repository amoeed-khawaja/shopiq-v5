/**
 * Single Vercel serverless entry: Express app from ../server.js
 * All API and legacy paths (/save, /users.json, etc.) are rewritten here via vercel.json
 */
module.exports = require("../server");
