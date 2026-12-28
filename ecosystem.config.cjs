module.exports = {
  apps: [
    {
      name: 'astro-ai-editor',
      script: './dist/server/entry.mjs',
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '512M',
      restart_delay: 3000,
      kill_timeout: 5000,
      time: true,
      node_args: '--env-file-if-exists=.env',
      env: {
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: 4321,
        LOG_LEVEL: 'info'
      }
    }
  ]
};
