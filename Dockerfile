# ═══════════════════════════════════════════════════════════════
#  Autonomous Constellation Manager — Docker Image
#  National Space Hackathon 2026 | IIT Delhi
#
#  MANDATORY per spec: ubuntu:22.04 base image
# ═══════════════════════════════════════════════════════════════
FROM ubuntu:22.04

# Prevent interactive prompts
ENV DEBIAN_FRONTEND=noninteractive

# Install Node.js 20 LTS via NodeSource
RUN apt-get update && \
    apt-get install -y curl ca-certificates --no-install-recommends && \
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash - && \
    apt-get install -y nodejs && \
    apt-get clean && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install dependencies (cached layer if package.json unchanged)
COPY package.json ./
RUN npm install --omit=dev

# Copy application source
COPY src/    ./src/
COPY public/ ./public/

# Runtime config
ENV PORT=8000
ENV LOG_LEVEL=info
ENV NODE_ENV=production

# MANDATORY: export port 8000 for grader scripts
EXPOSE 8000

# Health check — grading scripts poll /health
HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -f http://localhost:8000/health || exit 1

# MANDATORY: app must bind to 0.0.0.0:8000
CMD ["node", "src/app.js"]
