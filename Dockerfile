# ============================================
# STAGE 1: Build Stage (Multi-stage build)
# ============================================
FROM node:24-alpine AS builder

# Install build dependencies
RUN apk add --no-cache python3 make g++ git

WORKDIR /app

# Copy package files
COPY package*.json ./
COPY tsconfig*.json ./

# Installe TOUTES les dépendances (y compris Vite et TypeScript)
RUN npm ci --prefer-offline --no-audit && \
    npm cache clean --force

# Copy source files
COPY src/ ./src/
COPY public/ ./public/
COPY index.html ./
COPY vite.config.ts ./
COPY postcss.config.js ./
COPY tailwind.config.js ./
COPY api.js ./
COPY server/ ./server/

# Build the React application
RUN npm run build

# ============================================
# STAGE 2: Production Stage (Minimal runtime)
# ============================================
FROM node:24-alpine AS runtime

# Install runtime dependencies
RUN apk add --no-cache \
    curl \
    ca-certificates \
    iputils \
    fping \
    tini \
    bind-tools

# Install official Ookla Speedtest CLI (accurate — same engine as speedtest.net).
# Ookla publishes no checksum: this pins the archive the image was built from
# (2026-12), so a tampered or swapped download fails the build.
ARG SPEEDTEST_SHA256=5690596c54ff9bed63fa3732f818a05dbc2db19ad36ed68f21ca5f64d5cfeeb7
RUN curl -fsSL "https://install.speedtest.net/app/cli/ookla-speedtest-1.2.0-linux-x86_64.tgz" \
      -o /tmp/speedtest.tgz && \
    echo "$SPEEDTEST_SHA256  /tmp/speedtest.tgz" | sha256sum -c - && \
    tar -xzf /tmp/speedtest.tgz -C /usr/local/bin speedtest && \
    rm /tmp/speedtest.tgz && \
    chmod +x /usr/local/bin/speedtest

# Non-root user. No docker group: Docker is reached through the read-only socket proxy
RUN addgroup -g 1001 app && \
    adduser -D -u 1001 -G app app

WORKDIR /app

# Copy package files only
COPY package*.json ./

# Install production dependencies only
ENV NODE_ENV=production
RUN npm ci --omit=dev --prefer-offline && \
    npm cache clean --force

# Copy built application from builder stage
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/api.js ./api.js
COPY --from=builder /app/server ./server

# Create directories for logging and data
RUN mkdir -p /app/logs /app/data && \
    chown -R app:app /app

# Switch to non-root user
USER app

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
    CMD curl -f http://localhost:3000/api/health || exit 1

# Single port: Express serves both the API and the built frontend
EXPOSE 3000

# Use tini as PID 1 for proper signal handling
ENTRYPOINT ["/sbin/tini", "--"]

CMD ["node", "api.js"]

# ============================================
# Build metadata
# ============================================
LABEL maintainer="DevOps Team"
LABEL description="MEDIAHUB Dashboard - Real-time Monitoring with Docker & Tailscale"
LABEL version="1.0.0"