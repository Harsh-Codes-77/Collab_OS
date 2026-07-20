module.exports = {
  apps: [
    {
      name: 'collabos-backend',
      script: './backend/server.js',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '1G',
      env: {
        NODE_ENV: 'production',
        PORT: 5000,
      }
    },
    {
      name: 'collabos-frontend',
      script: 'npm',
      args: 'run preview -- --port 4173 --host 0.0.0.0',
      cwd: './frontend',
      instances: 1,
      autorestart: true,
      watch: false,
      env: {
        NODE_ENV: 'production',
      }
    }
  ]
}
