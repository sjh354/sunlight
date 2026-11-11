ARG NODE_IMAGE
FROM ${NODE_IMAGE}
RUN apt-get update && apt-get install -y --no-install-recommends python3 poppler-utils ca-certificates git openssl \
    libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 libxcomposite1 \
    libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2 libx11-6 libxcb1 libxext6 libatspi2.0-0 \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /workspace
