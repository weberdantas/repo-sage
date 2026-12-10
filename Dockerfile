# repo-sage in one image: the MCP server, the index command and the agent, with
# the embedding model already inside. Nothing is downloaded when it runs.
#
#   docker build -t repo-sage .
#   docker run --rm -v "$PWD:/repo:ro" -v repo-sage-index:/data/index repo-sage index
#
# See docs/docker.md.

# --- Production dependencies only ------------------------------------------
FROM node:24-slim AS deps
WORKDIR /app
# The model runs on the CPU: skip the optional GPU binaries.
ENV ONNXRUNTIME_NODE_INSTALL=skip
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# --- Compile the TypeScript ------------------------------------------------
FROM node:24-slim AS build
WORKDIR /app
ENV ONNXRUNTIME_NODE_INSTALL=skip
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# --- Download the embedding model ------------------------------------------
# Indexing a one-file folder is what makes the index command fetch the model,
# at the revision pinned in src/rag/local-embedder.ts.
FROM deps AS model
COPY package.json ./
COPY --from=build /app/dist ./dist
RUN mkdir /seed && printf '# Seed\n\nA file to make the index command download the model.\n' > /seed/README.md \
 && REPO_SAGE_MODEL_DIR=/models REPO_SAGE_INDEX_DIR=/tmp/index node dist/rag/cli.js index /seed

# --- What runs -------------------------------------------------------------
FROM node:24-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    REPO_SAGE_MODEL_DIR=/opt/repo-sage/models \
    REPO_SAGE_INDEX_DIR=/data/index
COPY package.json ./
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY prompts ./prompts
COPY docker/entrypoint.sh ./entrypoint.sh
COPY --from=model /models /opt/repo-sage/models
# The index outlives the container: mount a volume here. The repository to read
# is mounted at /repo, read only.
RUN mkdir -p /data/index /repo && chown node:node /data/index
USER node
ENTRYPOINT ["sh", "/app/entrypoint.sh"]
CMD ["help"]
