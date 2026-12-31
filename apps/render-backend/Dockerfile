# Build from the repository root:
# docker build -f apps/render-backend/Dockerfile --build-arg LUPI_BUILD_SHA=<40-hex-sha> .

FROM node:22-bookworm AS web-build
RUN corepack enable && corepack prepare pnpm@9.0.0 --activate
WORKDIR /repo
COPY . .
ARG LUPI_BUILD_SHA
ENV VITE_LUPI_BUILD_SHA=${LUPI_BUILD_SHA}
RUN pnpm install --frozen-lockfile --config.dedupe-peer-dependents=false --filter lupi-live --filter @atlas/web...
RUN pnpm --filter @atlas/web build

FROM mcr.microsoft.com/playwright:v1.59.1-noble AS runtime
WORKDIR /app
COPY apps/render-backend/package.json ./package.json
RUN npm install --omit=dev --no-audit --no-fund --workspaces=false
# Only the two field modules from the reviewed Rhizo revision. Verify
# their contents before importing or running any code in the image.
ENV RHIZO_PYTHON=/opt/rhizo/bin/python
RUN apt-get update && apt-get install --no-install-recommends -y python3-venv ca-certificates \
    && rm -r /var/lib/apt/lists/* \
    && python3 -m venv /opt/rhizo \
    && /opt/rhizo/bin/pip install --only-binary=:all: --no-cache-dir \
       numpy==2.3.5 scipy==1.17.0 h5py==3.16.0 pyscf==2.15.1 setuptools==80.9.0
ARG RHIZO_REV=6a9620fab50ad8ee44d9545e7f0c64c827cffbaf
RUN mkdir lupine_distill && cd lupine_distill \
    && node -e "Promise.all(['fields','field_server'].map(async name=>{const r=await fetch('https://raw.githubusercontent.com/alexwelcing/lupine-rhizo/${RHIZO_REV}/python/lupine_distill/'+name+'.py');if(!r.ok)throw Error('Rhizo source unavailable');require('node:fs').writeFileSync(name+'.py',Buffer.from(await r.arrayBuffer()))}))" \
    && echo 'd6471336cc6f7e33c8adb4ae85ec8cfe04fd6fa3eecf377ea0bb10afd46c70db  fields.py' | sha256sum -c - \
    && echo 'a01e31e980709eadc8758cf5308940c858bd2c3320bb6e9e75bbf72e02da3ed0  field_server.py' | sha256sum -c -
COPY apps/render-backend/field_job.py apps/render-backend/test_field_job.py ./
COPY LICENSE ./LICENSE
COPY apps/render-backend/src ./src
COPY --from=web-build /repo/apps/web/dist ./web-dist

ENV NODE_ENV=production \
    PORT=8080 \
    VIEWER_PORT=4173 \
    WEB_DIST=/app/web-dist \
    RENDER_DEADLINE_MS=85000

USER pwuser
RUN /opt/rhizo/bin/python -B -m unittest test_field_job && node --test src/fields.test.mjs
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "src/supervisor.mjs"]
