// PM2 process file: `pm2 start ecosystem.config.cjs --env production`
module.exports = {
  apps: [{
    name: 'justplaygames',
    script: 'server/index.js',
    cwd: __dirname,
    instances: 1,            // SQLite + chokidar watcher: keep a single writer process
    exec_mode: 'fork',
    max_memory_restart: '600M',
    autorestart: true,
    time: true,
    env: { NODE_ENV: 'development' },
    env_production: { NODE_ENV: 'production' },
  }],
};
