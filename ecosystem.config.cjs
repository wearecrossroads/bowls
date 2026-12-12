// PM2 config for the Hetzner box. Secrets live in .env next to this file (not in git).
module.exports = {
  apps: [{
    name: "bowl-pickem",
    script: "src/server.js",
    node_args: "--env-file=.env",
    env: { NODE_ENV: "production", PORT: "3101", DB_PATH: "/home/deploy/bowl-pickem-data/pickem.db" },
    max_memory_restart: "300M",
  }],
};
