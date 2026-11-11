ARG NODE_IMAGE
FROM ${NODE_IMAGE}
RUN apt-get update && apt-get install -y --no-install-recommends python3 poppler-utils ca-certificates git openssl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /workspace
