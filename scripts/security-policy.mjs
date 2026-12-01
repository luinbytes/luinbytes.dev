export const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self' 'sha256-v0QORsdOcgJZZqn5tLcR0ppt2vf1G6UfGzOj56//hjE='",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
].join("; ");
